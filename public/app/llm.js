// LLM 客户端（浏览器）：走本地网关 /api/chat；JSON 抽取与重试逻辑在同构的 llm-core.js
import { loadSettings } from './store.js';
import { LLMError, extractJson, chatJson as chatJsonCore, textOfUpstream } from './llm-core.js';

export { LLMError, extractJson };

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
  const text = textOfUpstream(data?.body);
  if (text) return text;
  throw new LLMError('上游没有返回任何内容', { status: res.status, detail: data?.body });
}

export async function chatJson(args) {
  return chatJsonCore({ ...args, transport: ({ messages, temperature, maxTokens, signal }) => callChat({ messages, temperature, maxTokens, signal }) });
}
