// LLM 客户端：走本地网关 /api/chat；JSON 抽取 + 校验驱动的自动修复重试
import { loadSettings } from './store.js';

export class LLMError extends Error {
  constructor(message, { status, detail } = {}) {
    super(message);
    this.name = 'LLMError';
    this.status = status;
    this.detail = detail;
  }
}

/**
 * 基础对话调用。网关会带回上游响应体，这里负责把它变成人话。
 * @returns {Promise<string>} assistant 文本
 */
export async function callChat({ messages, temperature, maxTokens, settings, signal } = {}) {
  const s = settings || loadSettings();
  let res;
  try {
    res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        baseUrl: s.baseUrl,
        model: s.model,
        apiKey: s.apiKey || undefined,
        messages,
        temperature,
        maxTokens,
        // 管线要的是结构化正文而非思考过程：默认禁用思考（智谱系原生支持，其他端点忽略未知字段）
        thinking: { type: 'disabled' },
      }),
      signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err; // 用户取消：原样上抛，不当错误处理
    throw new LLMError(`无法访问本地网关（服务是否在运行？）：${err.message}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // 网关/上游错误：优先展示上游响应体里的真实 message
    const msg = data?.error?.message || data?.body?.error?.message || `请求失败（HTTP ${res.status}）`;
    throw new LLMError(msg, { status: res.status, detail: data?.body });
  }
  const message = data?.body?.choices?.[0]?.message;
  const content = message?.content;
  if (typeof content === 'string' && content.trim()) return content;
  // 兜底：思考链没烧完预算/端点不支持禁思考时，正文可能为空但 reasoning_content
  // 里往往已经写好完整答案——把思维链文本交出去，让上层的 JSON 抽取器试试。
  const reasoning = message?.reasoning_content;
  if (typeof reasoning === 'string' && reasoning.trim()) return reasoning;
  throw new LLMError('上游没有返回任何内容', { status: res.status, detail: data?.body });
}

/** 从模型输出里抠出 JSON：容忍 ```json 围栏、前后解释性文字 */
export function extractJson(text) {
  let t = String(text).trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  // 去掉围栏外仍残留的首尾说明
  const first = Math.min(...['{', '['].map((c) => (t.indexOf(c) === -1 ? Infinity : t.indexOf(c))));
  if (first !== Infinity) t = t.slice(first);
  const lastBrace = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
  if (lastBrace !== -1) t = t.slice(0, lastBrace + 1);
  return JSON.parse(t);
}

/**
 * 结构化生成：system+user → JSON → validate(data)→{ok,errors}；
 * 不合法就把错误清单回传模型修复，最多 retries 次。
 */
export async function chatJson({ system, user, validate, retries = 2, temperature = 0.6, maxTokens, settings, signal }) {
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
  let lastErrors = [];
  for (let attempt = 0; attempt <= retries; attempt++) {
    const text = await callChat({ messages, temperature, maxTokens, settings, signal });
    let data;
    try {
      data = extractJson(text);
    } catch (err) {
      lastErrors = [`输出不是合法 JSON：${err.message}`];
    }
    if (data !== undefined) {
      const check = validate ? validate(data) : { ok: true };
      if (check.ok) return data;
      lastErrors = check.errors || ['校验未通过'];
    }
    if (attempt < retries) {
      messages.push({ role: 'assistant', content: text });
      messages.push({
        role: 'user',
        content:
          `上面的 JSON 存在以下问题：\n- ${lastErrors.join('\n- ')}\n` +
          '请只输出修正后的完整 JSON（不要任何解释文字、不要围栏），保持字段结构与之前一致。',
      });
    }
  }
  throw new LLMError(
    `模型多次输出仍不合规：\n- ${lastErrors.join('\n- ')}\n提示：若您使用思考型模型（如 glm-4.6），思维链可能挤占输出预算——可在「设置」换用 glm-4.5-air 等非思考模型后重试。`,
  );
}
