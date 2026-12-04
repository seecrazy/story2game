// LLM 调用核（浏览器 / 服务端同构）：JSON 抽取 + 校验驱动的自动修复重试。
// 传输层由调用方注入：transport({ messages, temperature, maxTokens, signal }) → Promise<string>
export class LLMError extends Error {
  constructor(message, { status, detail } = {}) {
    super(message);
    this.name = 'LLMError';
    this.status = status;
    this.detail = detail;
  }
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

/** 上游响应体 → 助手正文（空正文回退思维链；多模态分段拼接） */
export function textOfUpstream(body) {
  const message = body?.choices?.[0]?.message;
  const content = message?.content;
  if (typeof content === 'string' && content.trim()) return content;
  if (Array.isArray(content) && content.length) {
    const joined = content.map((seg) => (typeof seg === 'string' ? seg : seg?.text ?? '')).join('');
    if (joined.trim()) return joined;
  }
  // 兜底：思考链没烧完预算/端点不支持禁思考时，正文可能为空但 reasoning_content
  // 里往往已经写好完整答案——把思维链文本交出去，让上层的 JSON 抽取器试试。
  const reasoning = message?.reasoning_content;
  if (typeof reasoning === 'string' && reasoning.trim()) return reasoning;
  return '';
}

/**
 * 结构化生成：system+user → JSON → validate(data)→{ok,errors}；
 * 不合法就把错误清单回传模型修复，最多 retries 次。
 */
export async function chatJson({ transport, system, user, validate, retries = 2, temperature = 0.6, maxTokens, signal }) {
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
  let lastErrors = [];
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) {
      const e = new Error('已取消');
      e.name = 'AbortError';
      throw e;
    }
    const text = await transport({ messages, temperature, maxTokens, signal });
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
