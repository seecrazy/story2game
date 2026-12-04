// LLM 传输层（服务端）：OpenAI 兼容端点调用 + 探活。
// 无论成败都读取并返回上游响应体（排错必需，不允许只看状态码）。密钥只经内存转发，不落盘、不打印。
import { LLMError, textOfUpstream, chatJson } from '../public/app/llm-core.js';

export const DEFAULT_BASE_URL = 'https://open.bigmodel.cn/api/paas/v4';
export const DEFAULT_MODEL = 'glm-4.6';
const UPSTREAM_TIMEOUT_MS = 300000; // 写码可能很长，给足 5 分钟

/** 规整上游地址：容忍带/不带尾斜杠、带或不带 /chat/completions 的粘贴习惯 */
export function endpointOf(baseUrl) {
  let url = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  if (!/\/chat\/completions$/.test(url)) url += '/chat/completions';
  return url;
}

/** 从请求体与环境变量里解析接入配置（请求优先） */
export function resolveLlm(input = {}) {
  return {
    baseUrl: input.baseUrl || process.env.S2G_BASE_URL || DEFAULT_BASE_URL,
    apiKey: input.apiKey || process.env.S2G_API_KEY || '',
    model: input.model || process.env.S2G_MODEL || DEFAULT_MODEL,
  };
}

/** 上游错误体 → 人话 */
export function upstreamMessage(body, fallback) {
  const msg = body?.error?.message || body?.message || body?.error || (typeof body === 'string' ? body : '');
  return (typeof msg === 'string' && msg.trim()) || fallback;
}

/**
 * 调用上游 chat completions。@returns {Promise<{status:number, body:object}>}（status 0 = 网络层失败）
 */
export async function callUpstream({ baseUrl, apiKey, model, messages, temperature, maxTokens, thinking, signal }) {
  const url = endpointOf(baseUrl);
  const payload = {
    model,
    messages,
    temperature: typeof temperature === 'number' ? temperature : 0.7,
  };
  if (Number.isFinite(maxTokens)) payload.max_tokens = maxTokens;
  // 思考开关透传（智谱系原生支持 disabled；不支持的 OpenAI 兼容端点会忽略未知字段）
  if (thinking) payload.thinking = thinking;

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(payload),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]) : AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    if (err && err.name === 'AbortError' && signal && signal.aborted) throw err; // 调用方主动取消
    // 网络层失败：DNS / TLS / 拒绝连接 / 超时等，归一化为统一结构
    return { status: 0, body: { error: { message: `无法连接上游：${err && err.name === 'TimeoutError' ? `超过 ${UPSTREAM_TIMEOUT_MS / 1000} 秒未响应` : err.message}` } } };
  }

  const text = await res.text(); // 永远读响应体
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { error: { message: text.slice(0, 800) || `上游返回非 JSON（HTTP ${res.status}）` } };
  }
  return { status: res.status, body };
}

/** 供 llm-core.chatJson 使用的传输函数：非 2xx 或空正文直接抛 LLMError */
export function makeTransport({ baseUrl, apiKey, model }, { signal } = {}) {
  return async ({ messages, temperature, maxTokens }) => {
    const out = await callUpstream({ baseUrl, apiKey, model, messages, temperature, maxTokens, thinking: { type: 'disabled' }, signal });
    if (out.status === 0) throw new LLMError(upstreamMessage(out.body, '无法连接上游'), { status: 0, detail: out.body });
    if (out.status < 200 || out.status >= 300) {
      throw new LLMError(`上游返回 HTTP ${out.status}：${upstreamMessage(out.body, '请求失败')}`, { status: out.status, detail: out.body });
    }
    const text = textOfUpstream(out.body);
    if (!text) throw new LLMError('上游没有返回任何内容（正文为空）', { status: out.status, detail: summarizeBody(out.body) });
    return text;
  };
}

/** 供「只要一段文本」的环节（写码/修复）使用。部分模型的输出上限较小：上游明确拒绝 max_tokens 时退回较小预算重试一次 */
export async function chatText(llm, { system, user, temperature, maxTokens, signal }, { maxTokensFallback } = {}) {
  const ask = (mt) => makeTransport(llm, { signal })({
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    temperature, maxTokens: mt,
  });
  try {
    return await ask(maxTokens);
  } catch (err) {
    const rejected = err instanceof LLMError && err.status === 400
      && /max_tokens|maximum context|context length|too large|超出|超过/i.test(err.message);
    if (rejected && maxTokensFallback && maxTokensFallback < maxTokens) return ask(maxTokensFallback);
    throw err;
  }
}

export async function chatJsonWith(llm, args) {
  return chatJson({ ...args, transport: makeTransport(llm, { signal: args.signal }) });
}

function summarizeBody(body) {
  const choice = body?.choices?.[0];
  return { finish_reason: choice?.finish_reason, usage: body?.usage };
}

/** /api/probe：连接测试。必须读取响应体并带回模型的实际回复片段。 */
export async function probeLlm({ baseUrl, apiKey, model }) {
  const out = await callUpstream({
    baseUrl,
    apiKey,
    model,
    messages: [{ role: 'user', content: '连接测试。请只回复八个字：戏造网关连接成功' }],
    temperature: 0,
    maxTokens: 256, // 思考型模型的思维链会先消耗预算，32 太小导致正文恒为空
    thinking: { type: 'disabled' }, // 探活要快速回显正文，禁用思考（不支持的端点会忽略此字段）
  });
  // 思考型模型（如 glm-4.6 默认开思考）可能把预算全花在思维链上：
  // 正文为空但通道已连通，回退展示思维链片段作为「模型确实应答」的证据。
  const message = out.body?.choices?.[0]?.message;
  // content 为空串时也要回退到 reasoning_content（?? 只认 null/undefined），故用「取首个非空值」语义
  const rawContent = [message?.content, message?.reasoning_content].find((v) => {
    if (Array.isArray(v)) return v.length > 0;
    return typeof v === 'string' && v.trim();
  }) ?? '';
  // 多模态分段 content：拼接各 text 段
  const flat = Array.isArray(rawContent)
    ? rawContent.map((seg) => (typeof seg === 'string' ? seg : seg?.text ?? '')).join('')
    : rawContent;
  const reply = String(flat).trim().slice(0, 120).replace(/[\uD800-\uDBFF]$/, ''); // 先截断，再去掉可能被切成孤立高位的代理对
  return { status: out.status, model, reply, endpoint: endpointOf(baseUrl), body: out.body };
}

/** 把错误文案里意外出现的密钥抹掉（防御性：任何日志都不该带 Key） */
export function redact(text, secret) {
  const t = String(text ?? '');
  return secret && secret.length > 5 ? t.split(secret).join('***') : t;
}
