// 改编管线（浏览器交互流程）：解析原稿 → 类型推荐 → 设计案（GDD）→ 可玩剧本脚本
// 提示词与校验器在同构的 prompts.js；后台开发作业的服务端走同一套口径。
import { chatJson } from './llm.js';
import { validateScript } from './engine/schema.js';
import { buildAnalyzePrompt, validateAnalysis, buildRecommendPrompt, validateRecommend, buildGddPrompt, validateGdd, buildScriptPrompt } from './prompts.js';

export { refsBlock, profileBlock } from './prompts.js';

// ---------- 第一步：解析原稿 ----------
export async function analyzeSource(project, { signal } = {}) {
  const { system, user, validate } = buildAnalyzePrompt(project);
  return chatJson({ system, user, validate, temperature: 0.4, maxTokens: 3000, signal });
}

// ---------- 第二步：类型推荐 ----------
export async function recommendTypes(project, { signal } = {}) {
  const { system, user, validate } = buildRecommendPrompt(project);
  const data = await chatJson({ system, user, validate, temperature: 0.7, maxTokens: 2000, signal });
  data.candidates.sort((a, b) => b.fit - a.fit);
  return data;
}

// ---------- 第三步：设计案（GDD） ----------
export async function generateGdd(project, { signal } = {}) {
  const { system, user, validate } = buildGddPrompt(project);
  return chatJson({ system, user, validate, temperature: 0.7, maxTokens: 5000, signal });
}

// ---------- 第四步：可玩剧本脚本 ----------
export async function generateScript(project, { signal } = {}) {
  const { system, user } = buildScriptPrompt(project);
  return chatJson({ system, user, validate: validateScript, retries: 3, temperature: 0.8, maxTokens: 6500, signal });
}
