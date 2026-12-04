// 技术栈适配：注册表（public/app/prompts.js 的 STACKS）只描述「能力」——能做什么视角、适合什么；
// 这里描述「怎么落地」——游戏程序写成哪个文件、由谁打包成可玩产物。
// 新增一种技术栈四步：
//   1. prompts.js 的 STACKS 登记（id / name / tech / brief / fit / views / perspectives）；
//   2. env.mjs 的 detectEnv 补本机检测（纯 Web 栈 always:true，恒为可用）；
//   3. 这里补适配器：pack（把游戏程序产出成该技术栈的产物）与 codeFile（游戏程序所在文件）；
//   4. package.mjs 实现 pack。
// 规划、写码、无头测试、修复循环对所有技术栈通用，不需要改。
import { stackOf } from '../public/app/prompts.js';
import { normalizeProfile } from '../public/app/genres.js';
import { packageWeb, packageCocos } from './package.mjs';

export class StackError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'StackError';
    this.status = status;
  }
}

/** 各技术栈的落地方式（key 与 STACKS 的 id 一致） */
export const ADAPTERS = {
  'web-3d': { codeFile: 'game.js', pack: (args) => packageWeb({ ...args, stack: 'web-3d' }) },
  'web-2d': { codeFile: 'game.js', pack: (args) => packageWeb({ ...args, stack: 'web-2d' }) },
  'cocos-creator': { codeFile: 'assets/scripts/GameMain.ts', pack: (args, env) => packageCocos({ ...args, creator: env.cocos }) },
};

export function adapterOf(id) {
  return ADAPTERS[id] || null;
}

/** 本机可用的技术栈（交给模型选型的那一批） */
export function availableStacks(env) {
  return (env.stacks || []).filter((s) => s.available);
}

/** 用户指定的技术栈：必须在注册表里且本机可用——在花模型调用量之前就拦住 */
export function forcedStack(requested, env) {
  if (!requested || requested === 'auto') return null;
  const st = (env.stacks || []).find((s) => s.id === requested);
  if (!st) throw new StackError(`未知技术栈：${requested}`);
  if (!st.available) throw new StackError(st.detail || `本机暂不可用：${st.name}`);
  return st;
}

const PERSP_OF = { fp: 'fp', tp: 'tp', 'top-down': 'top-down', 'side-scroll': 'side', isometric: 'iso' };
const VISUAL_LABEL = { '2d': '2D', '2.5d': '2.5D', '3d': '3D', pixel: '像素风' };

/** 模型没选、或选了本机不可用的技术栈时才用的规则兜底 */
export function fallbackStack(project, env) {
  const usable = availableStacks(env);
  const byId = (id) => usable.find((s) => s.id === id) || null;
  const prof = normalizeProfile(project?.genreProfile || {});
  const visual = (prof.visual || [])[0] || '';
  const persp = PERSP_OF[(prof.perspective || [])[0]] || '';
  let pick = byId('web-3d'), reason = '按默认用立体场景（表现力最好）';
  if ((visual === 'pixel' || visual === '2d') && !persp) {
    const twoD = byId('web-2d');
    if (twoD) { pick = twoD; reason = `按类型配置里的画面「${VISUAL_LABEL[visual]}」用平面技术`; }
  }
  if (!pick) {
    pick = usable[0] || null;
    reason = '默认技术栈在本机不可用，改用本机可用的那一个';
  }
  if (!pick) throw new StackError('本机没有一个可用的技术栈', 500);
  return { stack: pick, reason, origin: 'fallback' };
}

/**
 * 把模型的选型落定。
 *  - 用户指定：按指定；
 *  - 模型选得对（可用技术栈之一）：采用并保留它给的理由；
 *  - 模型没选 / 选了本机不可用的：规则兜底，并说明为什么没用模型的。
 * @returns {{ stack: object, reason: string, origin: 'user'|'model'|'fallback' }}
 */
export function settleStack(plan, { env, forced = null, project = {} } = {}) {
  if (forced) return { stack: forced, reason: '按指定', origin: 'user' };
  // 可用性以本机环境快照为准（注册表里只有能力，没有 available）
  const picked = availableStacks(env).find((s) => s.id === plan?.stack) || null;
  if (picked) {
    return { stack: picked, reason: String(plan.stackReason || '').trim().slice(0, 160) || '模型未说明理由', origin: 'model' };
  }
  const fb = fallbackStack(project, env);
  const registered = stackOf(plan?.stack);
  const why = !plan?.stack ? '模型没有给出技术栈，' : registered ? `模型选的「${registered.name}」在本机不可用，` : `模型选的「${String(plan.stack).slice(0, 40)}」不在技术栈注册表里，`;
  return { ...fb, reason: `${why}${fb.reason}` };
}
