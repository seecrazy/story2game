// 智能体：作业的执行体。story2game 自己「设计 → 开发 → 测试 → 修复 → 打包」一款游戏。
// 流程：获取原稿 → 解析原稿 → 推荐类型 → 撰写设计案 → 规划玩法（含技术栈选型）→ 编写游戏程序 → 无头测试（不过关就带着报告让模型修）→ 打包输出。
// 技术栈：用户指定就按指定；没指定就由模型在「规划玩法」时按本机可用技术栈的能力表自己选（见 stacks.mjs）。
import path from 'node:path';
import { chatJson } from '../public/app/llm-core.js';
import { normalizeProfile } from '../public/app/genres.js';
import {
  buildAnalyzePrompt, buildRecommendPrompt, buildGddPrompt,
  buildPlanPrompt, coercePlan, buildCodePrompt, buildFixPrompt,
} from '../public/app/prompts.js';
import { makeTransport, chatText } from './llm.mjs';
import { fetchPage, FetchError } from './fetcher.mjs';
import { testGame, extractCode } from './game-test.mjs';
import { forcedStack, settleStack, adapterOf, availableStacks } from './stacks.mjs';

const MAX_FIX_ROUNDS = 3;
/** 粘贴的原稿超过这个长度就以它为准，不再抓取链接 */
const MIN_PASTED_SOURCE = 200;
const ORIGIN_LABEL = { user: '按指定', model: '模型选择', fallback: '兜底' };

export class AgentError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'AgentError';
    this.status = status;
  }
}

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

function aborted() {
  const e = new Error('已取消');
  e.name = 'AbortError';
  return e;
}

/** 给修复提示词的精简指标（不带庞大的原始数据） */
function slimMetrics(report) {
  if (!report) return undefined;
  const m = report.metrics || {};
  const run = (r) => (r ? { seconds: r.seconds, travel: r.travel, entities: r.entities, ended: r.ended ? r.ended.kind : '' } : undefined);
  return { afk: run(m.afk), active: run(m.goal), random: run(m.random), winProbe: m.winProbe, console: m.console };
}

/**
 * 执行一个作业。
 * @param job 作业对象（读写 outDir / result / stackResolved）
 * @param io { log, stage, isCancelled, signal }
 * @param deps { env: (spec) => env, settings: { get() } }
 */
export async function runAgent(job, io, deps) {
  const spec = job.spec || {};
  const llm = spec.llm || {};
  if (!llm.apiKey) throw new AgentError('缺少 API Key：请在「设置」里填写后再发起开发', 401);
  const project = JSON.parse(JSON.stringify(spec.project || {}));
  const transport = makeTransport(llm, { signal: io.signal });
  const call = (prompt, opts = {}) => chatJson({ ...prompt, ...opts, transport, signal: io.signal });
  const env = await deps.env(spec);
  const settings = await deps.settings.get();
  // 过程产物挂在作业对象上：任务中途失败时，已经算出来的解析/设计案也能带回工案
  const artifacts = {};
  job.artifacts = artifacts;
  let sourceMeta = project.sourceMeta ? { ...project.sourceMeta } : null;

  // ---- 技术栈：用户指定就先验本机可用（别等模型跑完才发现不可用）；自动则由模型在「规划玩法」时选 ----
  const forced = forcedStack(spec.stack, env);
  if (forced) {
    Object.assign(job, { stackResolved: forced.id, stackResolvedLabel: forced.name, stackReason: '按指定' });
    io.log(`技术栈：${forced.name}（按指定）`);
  } else {
    io.log('技术栈：自动选择，规划玩法时由模型决定');
  }

  // ---- 1. 获取原稿：有链接、又没有粘贴够长的正文时，才由服务端抓取 ----
  let source = String(project.source || '').trim();
  if (project.sourceUrl && source.length < MIN_PASTED_SOURCE) {
    io.stage('fetch', 0);
    io.log(`抓取链接：${project.sourceUrl}`);
    try {
      const page = await fetchPage(project.sourceUrl);
      source = page.text;
      sourceMeta = { url: page.url, title: page.title, chars: source.length, truncated: page.truncated };
      io.log(`已获取「${page.title || page.url}」约 ${page.text.length} 字（${page.charset}）${page.truncated ? '，原文过长已截断' : ''}`);
    } catch (err) {
      if (err instanceof FetchError) throw new AgentError(`抓取链接失败：${err.message}`);
      throw err;
    }
    io.stage('fetch', 1);
  } else if (project.sourceUrl) {
    io.log('已有原稿正文，不再抓取链接');
  }
  if (!source) throw new AgentError('没有原稿：请在第一步粘贴正文，或提供可抓取的链接');
  project.source = source;
  if (io.isCancelled()) throw aborted();

  // ---- 2. 解析原稿 ----
  if (!project.analysis) {
    io.stage('analyze', 0);
    io.log('解析原稿：提取世界观、角色、冲突与改编抓手…');
    project.analysis = await call(buildAnalyzePrompt(project), { temperature: 0.4, maxTokens: 3000 });
    artifacts.analysis = project.analysis;
    io.log(`解析完成：${project.analysis.characters.length} 个角色，${project.analysis.hooks.length} 个改编抓手`);
  }
  io.stage('analyze', 1);

  // ---- 3. 类型：用户没选就自动采用推荐第 1 名 ----
  const hasChoice = Boolean(project.chosenType) || normalizeProfile(project.genreProfile || {}).gameplay.length > 0;
  if (!hasChoice) {
    io.stage('recommend', 0);
    const rec = await call(buildRecommendPrompt(project), { temperature: 0.7, maxTokens: 2000 });
    rec.candidates.sort((a, b) => b.fit - a.fit);
    artifacts.recommendations = rec.candidates;
    project.recommendations = { candidates: rec.candidates };
    project.chosenType = rec.candidates[0].type;
    io.log(`未指定类型，自动采用推荐第 1 名：${rec.candidates.map((c) => `${c.type}（${c.fit}）`).join(' / ')}`);
  }
  io.stage('recommend', 1);

  // ---- 4. 设计案 ----
  if (!project.gdd) {
    io.stage('design', 0);
    io.log('撰写设计案：核心循环、角色、章节、经济、美术方向…');
    project.gdd = await call(buildGddPrompt(project), { temperature: 0.7, maxTokens: 5000 });
    artifacts.gdd = project.gdd;
    io.log(`设计案完成：《${project.gdd.title}》— ${project.gdd.logline}`);
  }
  io.stage('design', 1);
  if (io.isCancelled()) throw aborted();

  // ---- 5. 规划玩法：自动模式下，技术栈由模型在这一步自己选定 ----
  io.stage('plan', 0);
  io.log(forced ? '规划玩法原型：目标、机制、实体、胜负条件、色板…' : '规划玩法原型：先选技术栈，再定目标、机制、实体、胜负条件、色板…');
  const rawPlan = await call(buildPlanPrompt({ project, stacks: availableStacks(env), forced: forced?.id || '' }), { temperature: 0.6, maxTokens: 3000 });
  const settled = settleStack(rawPlan, { env, forced, project });
  const stack = settled.stack;
  const adapter = adapterOf(stack.id);
  if (!adapter) throw new AgentError(`技术栈「${stack.id}」没有落地适配器（server/stacks.mjs）`, 500);
  const plan = coercePlan({ ...rawPlan, stack: stack.id });
  job.plan = plan;
  Object.assign(job, { stackResolved: stack.id, stackResolvedLabel: stack.name, stackReason: settled.reason });
  if (settled.origin !== 'user') io.log(`技术栈：${stack.name}（${ORIGIN_LABEL[settled.origin]}：${settled.reason}）`);
  io.log(`玩法规划：《${plan.title}》· ${plan.perspective}${plan.stylized === 'voxel' ? ' · 像素风' : ''} · ${plan.mechanics.length} 条机制`);
  io.log(`  ${plan.coreLoop}`);
  plan.mechanics.forEach((m, i) => io.log(`  ${i + 1}. ${m}`));
  io.stage('plan', 1);

  // ---- 6. 写码 + 无头测试：不过关就带着报告让模型修，最多 MAX_FIX_ROUNDS 轮 ----
  let code = '', report = null, attempts = 0;
  for (let attempt = 1; attempt <= MAX_FIX_ROUNDS; attempt++) {
    if (io.isCancelled()) throw aborted();
    attempts = attempt;
    io.stage('code', (attempt - 1) / MAX_FIX_ROUNDS);
    io.log(attempt === 1 ? `编写游戏程序（${stack.name}）…` : `第 ${attempt} 轮：按测试报告修复游戏程序…`);
    const prompt = attempt === 1
      ? buildCodePrompt({ project, plan })
      : buildFixPrompt({ project, plan, code, errors: report.errors, warnings: report.warnings, metrics: slimMetrics(report) });
    const out = await chatText(llm, { ...prompt, temperature: attempt === 1 ? 0.5 : 0.3, maxTokens: 12000, signal: io.signal }, { maxTokensFallback: 4096 });
    code = extractCode(out);
    if (code.length < 40 || !/GAME\s*=/.test(code)) throw new AgentError('模型没有输出游戏程序（返回内容里没有 globalThis.GAME = …），请重试或换个模型');
    io.stage('test', (attempt - 1) / MAX_FIX_ROUNDS);
    io.log(`无头测试（沙箱运行，脚本化操作${attempt === 1 ? '' : '复测'}）…`);
    report = testGame(code, { stack: stack.id, plan });
    for (const c of report.checks) io.log(`  ${c.ok ? '✓' : '✗'} ${CHECK_NAMES[c.id] || c.id}：${c.note}`);
    report.warnings.forEach((w) => io.log(`  ⚠ ${w}`));
    if (report.pass) break;
  }
  io.stage('test', 1);
  if (io.isCancelled()) throw aborted();

  // ---- 7. 打包输出到指定目录（默认 <项目>/games）----
  io.stage('package', 0);
  const gamesDir = spec.gamesDir || settings.gamesDir;
  const outDir = path.join(gamesDir, `${safeFolderName(plan.title)}-${stamp()}`);
  io.log(`输出到：${outDir}`);
  const packed = await adapter.pack({
    outDir, gameCode: code, project, plan, sourceMeta, testReport: report, references: project.references,
    stackReason: `${ORIGIN_LABEL[settled.origin]}：${settled.reason}`,
    attempts, log: io.log, signal: io.signal, stack: stack.id,
  }, env);
  if (stack.id === 'cocos-creator') io.log(`Cocos Creator：${packed.build.summary}`);
  job.outDir = outDir;
  job.result = {
    outDir,
    entry: packed.entry,
    launch: packed.launch,
    playUrl: packed.entry ? `/play/by-job/${job.id}/${packed.entry}` : '',
    codeFile: adapter.codeFile,
    stack: stack.id,
    stackName: stack.name,
    stackReason: settled.reason,
    stackOrigin: settled.origin,
    plan,
    attempts,
    testReport: report,
    testPassed: Boolean(report.pass),
    sourceMeta,
    build: packed.build || null,
    finishedAt: Date.now(),
  };
  io.stage('package', 1);
  if (!report.pass) {
    throw new AgentError(`自动测试 ${attempts} 轮后仍未通过：${report.errors[0]}。产物已输出（可能有错误），可在进度页查看测试报告`);
  }
  return job.result;
}

const CHECK_NAMES = { lint: '违禁 API 检查', load: '加载', shape: '结构', afk: '挂机', goal: '主动游玩', random: '随机操作', progress: '可观测进展', win: '通关可达性' };

/** 目录名：保留中文，去掉文件系统不允许的字符 */
export function safeFolderName(title) {
  const s = String(title || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 24);
  return s || 'game';
}
