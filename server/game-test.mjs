// 无头测试 harness：在 Node vm 沙箱里跑 LLM 写的游戏程序，脚本化输入驱动，检查不变量。
// 产出的报告既用于作业门禁（不过关就带着失败项让模型修），也原样展示给用户。
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { wrapGame } from './codegen.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 内核是浏览器/Node 共用的纯 JS：import 后挂在 globalThis.S2G
await import(pathToFileURL(path.join(__dirname, '..', 'public', 'app', 'kernel', 'kernel.js')).href);
const S2G = globalThis.S2G;

const DT = 1 / 60;
const STEP_TIMEOUT_MS = 1000;  // 单次 update 的执行上限（拦截死循环）
const INIT_TIMEOUT_MS = 3000;

// ---------- 静态检查 ----------

/** 去掉注释（用于静态检查，避免把注释里的字样误判；字符串原样保留） */
function stripComments(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  while (i < n) {
    const c = code[i];
    if (c === '/' && code[i + 1] === '/') { while (i < n && code[i] !== '\n') i++; continue; }
    if (c === '/' && code[i + 1] === '*') { i += 2; while (i < n && !(code[i] === '*' && code[i + 1] === '/')) i++; i += 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      out += c;
      i++;
      while (i < n && code[i] !== q) { if (code[i] === '\\') { out += code[i]; i++; } out += code[i]; i++; }
      if (i < n) { out += code[i]; i++; }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

const FORBIDDEN = [
  [/\bwindow\b/, '禁止访问 window：游戏逻辑只能用 ctx API（渲染由视图适配器负责）'],
  [/\bdocument\b/, '禁止访问 document：游戏逻辑只能用 ctx API'],
  [/\brequire\s*\(/, '禁止 require：只能用纯 JS'],
  [/\bfetch\s*\(/, '禁止 fetch：游戏内不能发网络请求'],
  [/\bsetTimeout\b|\bsetInterval\b/, '禁止 setTimeout / setInterval：计时请用 ctx.time 与 ctx.data'],
  [/\blocalStorage\b|\bsessionStorage\b/, '禁止访问浏览器存储'],
  [/\bimport\s+[\w{*'"[]|\bexport\s+(default\s+)?(const|let|var|function|class|\{)/, '禁止 import / export：以 globalThis.GAME = {...} 导出即可'],
  [/\bprocess\s*\./, '禁止访问 process'],
  [/\beval\s*\(|new\s+Function\b/, '禁止 eval / new Function'],
];

/** 从模型输出里取出代码：容忍 ``` 围栏与前后解释；多段代码取最长的一段 */
export function extractCode(text) {
  const t = String(text || '').trim();
  const fences = [...t.matchAll(/```(?:javascript|js)?\s*([\s\S]*?)```/gi)].map((m) => m[1].trim());
  if (fences.length) return fences.reduce((a, b) => (b.length > a.length ? b : a));
  return t;
}

export function lintGame(code) {
  const errors = [], warnings = [];
  const bare = stripComments(code);
  for (const [re, msg] of FORBIDDEN) if (re.test(bare)) errors.push(msg);
  if (/\bMath\.random\b/.test(bare)) warnings.push('用了 Math.random：请改用 ctx.rng()（种子随机，测试可复现）');
  // 导出形式交给加载器判定（容忍 const GAME / module.exports），这里只查违禁 API
  if (/\bTODO\b|\bFIXME\b|占位/.test(bare)) warnings.push('代码里留有 TODO / 占位：每个机制都要完整实现');
  return { errors, warnings };
}

// ---------- 加载 ----------

const isTimeout = (err) => /timed out|timeout/i.test(String(err && err.message));

/**
 * 在沙箱里加载游戏程序。加载的是与产物相同的包裹形式（严格模式 + 遮蔽全局名），
 * 保证「测的就是发的」；堆栈行号经过校正，仍对应模型输出的原始行号。
 * @returns {{ ok:boolean, error?:string, GAME?:object, run?:Function, logs?:string[] }}
 */
export function loadGame(code) {
  const wrapped = wrapGame(code);
  const headerLines = wrapped.split('\n').findIndex((l) => l.includes('/* ==================== 游戏程序')) + 1; // 包裹头的行数
  let script;
  try {
    script = new vm.Script(wrapped, { filename: 'game.js', lineOffset: -headerLines });
  } catch (err) {
    // 包裹后报错位置可能落在包裹尾部：单独编译原始代码，拿到指向真实出错处的报错
    let message = `语法错误：${err.message}`;
    try {
      new vm.Script(String(code), { filename: 'game.js' });
    } catch (rawErr) {
      const where = /game\.js:(\d+)/.exec(String(rawErr.stack));
      message = `语法错误（第 ${where ? where[1] : '?'} 行）：${rawErr.message}`;
    }
    return { ok: false, error: message };
  }
  const logs = [];
  const push = (...a) => {
    if (logs.length >= 100) return;
    logs.push(a.map((v) => { if (typeof v === 'string') return v; try { return JSON.stringify(v); } catch { return String(v); } }).join(' ').slice(0, 300));
  };
  const context = vm.createContext({ console: { log: push, info: push, warn: push, error: push, debug: push } });
  context.__call = (fn, a, b) => fn(a, b);
  try {
    script.runInContext(context, { timeout: 3000 });
  } catch (err) {
    return { ok: false, error: isTimeout(err) ? '加载时死循环（3 秒未返回）：顶层不要有循环，初始化请放进 init(ctx)' : `加载时抛错：${err.message}`, logs, stack: errStack(err) };
  }
  let GAME = context.S2G_GAME;
  if (!GAME || typeof GAME !== 'object') GAME = context.GAME;
  if (!GAME || typeof GAME !== 'object') {
    return { ok: false, error: '没有导出 globalThis.GAME（文件应以 globalThis.GAME = { meta, world, stats, init, update } 收尾）', logs };
  }
  const run = (fn, a, b) => {
    context.__fn = fn;
    context.__a = a;
    context.__b = b;
    return vm.runInContext('__fn(__a, __b)', context, { timeout: fn === GAME.init ? INIT_TIMEOUT_MS : STEP_TIMEOUT_MS });
  };
  return { ok: true, GAME, run, logs };
}

// ---------- 跑一局 ----------

const finite = (...vals) => vals.every((v) => typeof v === 'number' && Number.isFinite(v));

/** 不变量：玩家与实体坐标、血量、HUD 属性必须是有限数 */
function checkFinite(s) {
  const p = s.player;
  if (p && !finite(p.x, p.y, p.z, p.vx, p.vy, p.vz, p.hp)) return `玩家坐标/血量出现非有限数（x=${p.x} y=${p.y} z=${p.z} hp=${p.hp}）`;
  for (const e of s.entities) {
    if (!finite(e.x, e.y, e.z, e.hp)) return `实体 "${e.kind}" 坐标/血量出现非有限数（x=${e.x} y=${e.y} z=${e.z} hp=${e.hp}）`;
  }
  for (const id of s.statOrder) {
    if (!finite(s.stats[id].value)) return `HUD 属性 "${s.stats[id].name}" 出现非有限数（${s.stats[id].value}）`;
  }
  return null;
}

function statsSnapshot(s) {
  const out = {};
  for (const id of s.statOrder) out[s.stats[id].name || id] = s.stats[id].value;
  return out;
}

function progressOf(sim) {
  const m = sim.state.metrics;
  return { removed: m.removed, statChanges: m.statChanges, spawned: m.spawned, sfx: m.sfx };
}

function errText(err, ms = STEP_TIMEOUT_MS) {
  return isTimeout(err)
    ? `死循环（超过 ${ms}ms 未返回）：检查 init / update 里的 while / for 循环，不要在单帧里做无界迭代`
    : `抛错：${String(err && err.message).slice(0, 400)}`;
}
function errStack(err) {
  return String(err && err.stack).split('\n').slice(0, 4).join('\n');
}

/** 把方向需求转成按键：按各视角的相机位姿映射到屏幕方向 */
function keysFor(persp, dx, dz, player) {
  const input = { up: false, down: false, left: false, right: false, jump: false, fire: false, action: false, digit: 0 };
  if (persp === 'side') { input.right = dx > 0.25; input.left = dx < -0.25; }
  else if (persp === 'iso') {
    const right = (dx - dz) * Math.SQRT1_2, up = (-dx - dz) * Math.SQRT1_2;
    input.right = right > 0.25; input.left = right < -0.25; input.up = up > 0.25; input.down = up < -0.25;
  } else if (persp === 'top-down') { input.right = dx > 0.25; input.left = dx < -0.25; input.up = dz < -0.25; input.down = dz > 0.25; }
  else if (persp === 'tp') { input.right = dx < -0.25; input.left = dx > 0.25; input.up = dz > 0.25; input.down = dz < -0.25; }
  else { // fp：转向对准再前进（face 随「右键」减小）
    let diff = Math.atan2(dx, dz) - (player.face || 0);
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    if (diff > 0.2) input.left = true; else if (diff < -0.2) input.right = true;
    if (Math.abs(diff) < 0.9) input.up = true;
  }
  return input;
}

/**
 * 跑一局。
 * mode: 'afk'（不按键）| 'goal'（朝最近的非实心非玩家实体走，25% 随机）| 'random'（乱按）
 * @returns {{ error?:string, nonFinite?:string, ended?:object, seconds, travel, entities, avgStepMs, maxStepMs, progress }}
 */
function play({ loaded, seed, mode, seconds }) {
  const G = loaded.GAME;
  const invoke = (fn, a, b) => loaded.run(fn, a, b);
  let sim;
  try {
    sim = S2G.createSim(G, { seed, invoke });
  } catch (err) {
    return { error: `init ${errText(err, INIT_TIMEOUT_MS)}`, stack: errStack(err), stage: 'init' };
  }
  const rng = S2G.mulberry32(seed ^ 0x9e3779b9);
  const state = sim.state;
  const persp = state.world.perspective;
  const randomInput = () => ({
    up: rng() < 0.3, down: rng() < 0.2, left: rng() < 0.3, right: rng() < 0.3,
    jump: rng() < 0.1, fire: rng() < 0.25, action: rng() < 0.06, digit: rng() < 0.04 ? 1 + Math.floor(rng() * 3) : 0,
  });
  function decide() {
    const p = state.player;
    if (mode === 'random') return randomInput();
    if (mode === 'afk') return null;
    if (rng() < 0.25) return randomInput();
    let target = null, best = Infinity;
    for (const e of state.entities) {
      if (e === p || e.solid || !e.alive) continue;
      const d = Math.hypot(e.x - p.x, e.z - p.z);
      if (d < best) { best = d; target = e; }
    }
    if (!target) { const input = randomInput(); input.fire = true; return input; }
    const input = keysFor(persp, target.x - p.x, target.z - p.z, p);
    input.jump = rng() < 0.06;
    input.fire = rng() < 0.25;
    input.action = rng() < 0.05;
    input.digit = rng() < 0.02 ? 1 + Math.floor(rng() * 3) : 0;
    return input;
  }

  let maxStepMs = 0, totalMs = 0, steps = 0, travel = 0;
  let last = state.player ? { x: state.player.x, z: state.player.z } : { x: 0, z: 0 };
  const frames = Math.round(seconds * 60);
  try {
    for (let f = 0; f < frames; f++) {
      if (state.ended) break;
      const input = decide();
      sim.resetInput();
      if (input) sim.setInput(input);
      const t0 = process.hrtime.bigint();
      sim.step(DT);
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      totalMs += ms; steps++;
      if (ms > maxStepMs) maxStepMs = ms;
      const p = state.player;
      if (p) { travel += Math.hypot(p.x - last.x, p.z - last.z); last.x = p.x; last.z = p.z; }
      if (state.overflow) return { error: `实体数超过上限 ${S2G.MAX_ENTITIES}（spawn 返回了 null）：请控制生成频率`, stage: 'overflow', frame: state.frame, progress: progressOf(sim) };
      if (f % 15 === 14) {
        const nf = checkFinite(state);
        if (nf) return { nonFinite: nf, stage: 'finite', frame: state.frame, progress: progressOf(sim) };
      }
    }
  } catch (err) {
    return { error: `update ${errText(err)}`, stack: errStack(err), stage: 'update', frame: state.frame, seconds: +state.t.toFixed(2), progress: progressOf(sim) };
  }
  return {
    ended: state.ended ? state.overlay : null, seconds: +state.t.toFixed(2), travel: +travel.toFixed(1),
    entities: state.entities.length, avgStepMs: +(totalMs / Math.max(1, steps)).toFixed(3), maxStepMs: +maxStepMs.toFixed(2),
    progress: progressOf(sim), stats: statsSnapshot(state),
  };
}

// ---------- 通关探针 ----------

const HOSTILE = /敌|怪|兽|影|魔|鬼|刺客|追|猎|杀手|爪牙|护卫|士兵|反派|妖|煞|灾|疫|毒|陷阱|炸弹|危险|守卫|打手|boss/i;
const PICKUP = /收集|拾|宝|道具|碎片|珠|钥匙|补给|材料|资源|coin|pickup|orb|gem/i;

/** 从玩法计划的实体表里猜哪些 kind 是收集品、哪些是危险物（只影响探针顺序，不影响判定） */
function kindHints(plan) {
  const out = { pickup: [], hostile: [] };
  for (const ent of (plan && Array.isArray(plan.entities) ? plan.entities : [])) {
    if (!ent || !ent.kind) continue;
    const text = `${ent.role || ''}${ent.behavior || ''}`;
    if (HOSTILE.test(text)) out.hostile.push(String(ent.kind));
    else if (PICKUP.test(text)) out.pickup.push(String(ent.kind));
  }
  return out;
}

function nearestOfKind(state, kind) {
  const p = state.player;
  let best = null, bd = Infinity;
  for (const e of state.entities) {
    if (e.kind !== kind || !e.alive) continue;
    const d = p ? Math.hypot(e.x - p.x, e.z - p.z) : 0;
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

/**
 * 通关探针（作弊模式）：依次把玩家「瞬移」到每一类目标实体身边，并保持开火/互动，
 * 用于验证胜利分支确实可达。在某类实体旁掉血就把它标记为危险并避开。最多重开 3 局。
 */
function winProbe({ loaded, plan, seed }) {
  const hints = kindHints(plan);
  for (let attempt = 1; attempt <= 3; attempt++) {
    let sim;
    try {
      sim = S2G.createSim(loaded.GAME, { seed: seed + 77 + attempt * 13, invoke: (fn, a, b) => loaded.run(fn, a, b) });
    } catch (err) {
      return { error: `init ${errText(err, INIT_TIMEOUT_MS)}` };
    }
    const state = sim.state;
    const hostile = new Set(hints.hostile);
    let poolKey = '', holdUntil = 0, hpBefore = 0, curKind = '', nextAt = 0;
    try {
      for (let f = 0; f < 50 * 60 && !state.ended; f++) {
        const p = state.player;
        if (f >= holdUntil) {
          const all = [...new Set(state.entities.filter((e) => e !== p && !e.solid && e.alive).map((e) => e.kind))];
          const safe = all.filter((k) => !hostile.has(k));
          const pool = safe.length ? safe : all;
          const key = pool.join('|');
          if (key !== poolKey) { poolKey = key; nextAt = 0; }
          if (pool.length) {
            // 计划里标为收集品的优先；之后轮转各类
            const first = hints.pickup.find((k) => pool.includes(k));
            const idx = f < 12 && first ? pool.indexOf(first) : nextAt;
            curKind = pool[idx % pool.length];
            nextAt = (idx + 1) % pool.length;
            const target = nearestOfKind(state, curKind);
            if (target && p) { p.x = target.x; p.z = target.z; p.y = target.y; p.vx = 0; p.vy = 0; p.vz = 0; }
            hpBefore = p ? p.hp : 0;
            holdUntil = f + 24; // 每类停约 0.4 秒
          }
        }
        sim.resetInput();
        sim.setInput({ fire: true, action: f % 30 < 6, jump: f % 50 < 2, digit: f % 180 < 3 ? 1 + (Math.floor(f / 180) % 3) : 0 });
        sim.step(DT);
        if (state.overflow) return { error: '实体数超过上限', attempt };
        if (f % 30 === 29) {
          const nf = checkFinite(state);
          if (nf) return { error: nf, attempt };
        }
        if (p && curKind && p.hp < hpBefore - 1e-6) hostile.add(curKind);
      }
    } catch (err) {
      return { error: `update ${errText(err)}`, stack: errStack(err), attempt };
    }
    if (state.ended && state.overlay.kind === 'win') return { reached: true, seconds: +state.t.toFixed(1), attempt };
    if (!state.ended || state.overlay.kind === 'lose' && attempt === 3) {
      return { reached: false, seconds: +state.t.toFixed(1), ended: state.ended ? state.overlay : null, attempt };
    }
  }
  return { reached: false };
}

// ---------- 主入口 ----------

function describeRun(r) {
  const parts = [`${r.seconds}s`, `位移 ${r.travel} 单位`, `${r.entities} 实体`];
  if (r.ended) parts.push(`「${r.ended.kind === 'win' ? '通关' : '失败'}」${r.ended.text || ''}`);
  return parts.join(' · ');
}

/**
 * 测试一份游戏代码。
 * @param {string} code  game.js 全文
 * @param {{ stack?: string, plan?: object, seed?: number }} opts
 * @returns {{ pass:boolean, errors:string[], warnings:string[], checks:{id,ok,note}[], metrics:object, summary:string }}
 */
export function testGame(code, { stack = 'web-3d', plan = null, seed = 20241204 } = {}) {
  const errors = [], warnings = [], checks = [], metrics = {};
  let loaded = null;
  const add = (list, note) => { if (note && !list.includes(note)) list.push(note); };
  const finish = () => {
    if (loaded && loaded.logs && loaded.logs.length) metrics.console = loaded.logs.slice(0, 20); // 游戏里的 console 输出（排错线索）
    const pass = errors.length === 0;
    return {
      pass, errors, warnings, checks, metrics,
      summary: pass
        ? `通过 ${checks.filter((c) => c.ok).length} 项检查${warnings.length ? `，${warnings.length} 条警告` : ''}`
        : `未通过：${errors[0]}${errors.length > 1 ? `（另 ${errors.length - 1} 项）` : ''}`,
    };
  };

  // 静态检查：违禁 API、导出形式
  const lint = lintGame(code);
  lint.errors.forEach((e) => add(errors, e));
  lint.warnings.forEach((w) => add(warnings, w));
  checks.push({ id: 'lint', ok: lint.errors.length === 0, note: lint.errors.join('；') || '无违禁 API' });

  loaded = loadGame(code);
  if (!loaded.ok) {
    add(errors, loaded.error);
    if (loaded.stack) metrics.failureStack = loaded.stack;
    checks.push({ id: 'load', ok: false, note: loaded.error });
    return finish();
  }
  checks.push({ id: 'load', ok: true, note: '可加载，已导出 globalThis.GAME' });

  // 形状：元信息与技术栈约束
  const G = loaded.GAME;
  const meta = G.meta || {}, world = G.world || {};
  const stackView = stack === 'web-2d' ? '2d' : '3d';
  const persp = world.perspective || meta.perspective;
  const shape = [];
  if (typeof meta.title !== 'string' || !meta.title.trim()) shape.push('meta.title 缺失');
  if (typeof meta.goal !== 'string' || !meta.goal.trim()) shape.push('meta.goal 缺失（HUD 上的一句目标）');
  if (!Array.isArray(meta.controls) || !meta.controls.length) shape.push('meta.controls 至少 1 条');
  if (typeof G.update !== 'function') shape.push('缺少 update(ctx, dt)'); // init 可省略：逻辑可以全在 update 里
  if ((world.view || meta.view || stackView) !== stackView) shape.push(`view 必须为 "${stackView}"（当前 ${world.view || meta.view}）`);
  if (stack === 'web-2d' && !['top-down', 'side'].includes(persp)) shape.push('Web 2D 技术栈下 perspective 必须为 "top-down" 或 "side"');
  if (plan && persp !== plan.perspective) warnings.push(`perspective 是 "${persp}"，与计划的 "${plan.perspective}" 不一致`);
  checks.push({ id: 'shape', ok: shape.length === 0, note: shape.join('；') || `《${meta.title}》· ${persp} · ${meta.controls.length} 条操作说明` });
  shape.forEach((s) => add(errors, s));
  if (shape.length) return finish();

  // 美术落实（plan 带规整后的 art 时）：生成代码的 world.palette / world.mood 要照计划落地——
  // 缺失即失败（CODE_RULES 第 9 条），色值/氛围偏离记警告进报告（小改是取舍，丢方向是问题）
  if (plan && plan.art) {
    const art = plan.art;
    const pal = world.palette && typeof world.palette === 'object' ? world.palette : null;
    const mo = world.mood && typeof world.mood === 'object' ? world.mood : null;
    const miss = [];
    if (!pal) miss.push('world.palette 未声明（照计划 art 的 hex 逐键设置）');
    if (!mo) miss.push('world.mood 未声明（照计划 art.mood 六字段填写）');
    const devs = [];
    const hexKeys = Object.keys(art).filter((k) => k !== 'mood' && k !== 'notes');
    if (pal) {
      for (const k of hexKeys) {
        const got = String(pal[k] ?? '').trim().toLowerCase();
        const want = String(art[k]).toLowerCase();
        if (!got) devs.push(`palette.${k} 未设置（计划是 ${art[k]}，不设会用内核默认色）`);
        else if (!/^#[0-9a-f]{6}$/.test(got)) devs.push(`palette.${k} 的 "${pal[k]}" 不是 #RRGGBB，会被内核回落默认色`);
        else if (got !== want) devs.push(`palette.${k} 是 "${pal[k]}"，计划 art 是 "${art[k]}"`);
      }
    }
    if (mo) {
      const want = art.mood || {};
      for (const f of ['fog', 'light', 'warm']) {
        if (mo[f] == null || mo[f] === '') devs.push(`mood.${f} 未设置（计划是 ${want[f]}，不设按内核默认渲染）`);
        else if (Math.abs(Number(mo[f]) - Number(want[f])) > 0.15) devs.push(`mood.${f} 是 ${mo[f]}，计划是 ${want[f]}`);
      }
      if (mo.mountains == null || mo.mountains === '') devs.push(`mood.mountains 未设置（计划是 ${want.mountains}）`);
      else if (Math.abs(Number(mo.mountains) - Number(want.mountains)) >= 1) devs.push(`mood.mountains 是 ${mo.mountains}，计划是 ${want.mountains}`);
      for (const f of ['celestial', 'particles']) {
        if (String(mo[f] ?? '') !== String(want[f])) devs.push(`mood.${f} 是 "${mo[f] ?? ''}"，计划是 "${want[f]}"`);
      }
    }
    const hit = hexKeys.filter((k) => String(pal?.[k] ?? '').trim().toLowerCase() === String(art[k]).toLowerCase()).length;
    checks.push({
      id: 'art',
      ok: miss.length === 0,
      note: miss.join('；') || (devs.length
        ? `与计划 art 偏离 ${devs.length} 处（见警告）`
        : `palette ${hit}/${hexKeys.length} 键与计划一致 · mood 六字段一致`),
    });
    miss.forEach((m) => add(errors, `美术未落实：${m}`));
    devs.forEach((d) => add(warnings, `美术偏离计划：${d}`));
  }

  // 三局：挂机 / 主动游玩 / 乱按
  const runs = [
    ['afk', '挂机 6 秒', 6],
    ['goal', '主动游玩 60 秒', 60],
    ['random', '随机操作 25 秒', 25],
  ];
  let goalRun = null, chaosRun = null;
  for (const [mode, label, seconds] of runs) {
    const r = play({ loaded, seed: seed + runs.findIndex((x) => x[0] === mode) + 1, mode, seconds });
    if (r.error) {
      add(errors, `${label}：${r.error}`);
      if (r.stack) metrics.failureStack = r.stack;
      checks.push({ id: mode, ok: false, note: `${label}：${r.error}` });
      return finish();
    }
    if (r.nonFinite) {
      add(errors, `${label}：第 ${r.frame} 帧 ${r.nonFinite}`);
      checks.push({ id: mode, ok: false, note: `${label}：${r.nonFinite}` });
      return finish();
    }
    checks.push({ id: mode, ok: true, note: `${label}无异常 · ${describeRun(r)}` });
    metrics[mode] = r;
    if (mode === 'goal') goalRun = r;
    if (mode === 'random') chaosRun = r;
  }
  if (goalRun.ended && goalRun.ended.kind === 'lose' && goalRun.seconds < 8) {
    add(warnings, `主动游玩 ${goalRun.seconds.toFixed(1)} 秒就失败：失败条件是否公平？建议敌人比玩家慢、伤害有间隔`);
  }
  if (goalRun.travel < 0.8) add(warnings, '玩家几乎不动：确认输入映射与移动速度（用 ctx.inputDir() 设置 player.vx/vz，再调用 ctx.stepBody(player, dt)）');
  if (goalRun.avgStepMs > 4) add(warnings, `每帧平均耗时 ${goalRun.avgStepMs}ms（建议 < 4ms，否则掉帧）：减少每帧的实体遍历与生成`);

  // 可观测进展
  const prog = (r) => r.progress.removed + r.progress.statChanges;
  const hasProgress = prog(goalRun) + prog(chaosRun) > 0 || Boolean(goalRun.ended || chaosRun.ended);
  checks.push({ id: 'progress', ok: hasProgress, note: hasProgress ? `收集/消灭 ${goalRun.progress.removed + chaosRun.progress.removed} 次 · HUD 属性变化 ${goalRun.progress.statChanges + chaosRun.progress.statChanges} 次` : '85 秒里没有任何可观测进展' });
  if (!hasProgress) add(warnings, '两局共 85 秒里没有任何可观测进展：没有实体被收集/消灭，HUD 属性从未变化。请确认机制真的在 update 里生效');

  // 通关探针
  const probe = winProbe({ loaded, plan, seed });
  if (probe.error) {
    add(errors, `通关探针：${probe.error}`);
    if (probe.stack) metrics.failureStack = probe.stack;
    checks.push({ id: 'win', ok: false, note: `通关探针：${probe.error}` });
    return finish();
  }
  checks.push({
    id: 'win', ok: probe.reached,
    note: probe.reached
      ? `胜利分支可达（探针第 ${probe.attempt} 局，${probe.seconds}s 通关）`
      : `未能自动验证胜利可达${probe.ended ? `（探针在第 ${probe.attempt} 局「${probe.ended.kind === 'win' ? '通关' : '失败'}」于 ${probe.seconds}s）` : ''}`,
  });
  if (!probe.reached) add(warnings, '自动探针没能在 50 秒内走到胜利：请确认胜利条件在正常游玩 1~3 分钟内可达成（收集品别太多、波次别太长）');
  metrics.winProbe = { reached: probe.reached, seconds: probe.seconds, attempt: probe.attempt };

  return finish();
}
