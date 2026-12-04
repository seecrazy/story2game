// 玩家内核：纯函数状态机（无 DOM，供浏览器试玩器 / 独立导出 / 测试共用）

export function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export function createState(script, { keepUnlocked = [] } = {}) {
  const stats = {};
  for (const s of script.stats) stats[s.id] = s.init;
  return {
    sceneId: script.start,
    stats,
    path: [script.start],
    // 结局图鉴跨局累计：重开时由调用方传入已解锁记录
    unlockedEndings: [...keepUnlocked],
    finished: false,
  };
}

export function sceneOf(script, sceneId) {
  return script.scenes.find((s) => s.id === sceneId) || null;
}

/** 计算某场景下的可选项（含解锁条件判断与给玩家的提示文案） */
export function availableChoices(script, state) {
  const sc = sceneOf(script, state.sceneId);
  if (!sc || !Array.isArray(sc.choices)) return [];
  return sc.choices.map((c, index) => {
    let met = true;
    let hint = c.hint || '';
    if (c.require) {
      const cur = state.stats[c.require.stat] ?? 0;
      met = cur >= c.require.gte;
      const name = script.stats.find((s) => s.id === c.require.stat)?.name || c.require.stat;
      hint = `需 ${name} ≥ ${c.require.gte}`;
    }
    return { index, choice: c, met, hint };
  });
}

function applyEffects(script, stats, effects) {
  const next = { ...stats };
  for (const ef of effects || []) {
    const def = script.stats.find((s) => s.id === ef.stat);
    if (!def) continue;
    next[ef.stat] = clamp(Math.round((next[ef.stat] ?? def.init) + ef.delta), def.min, def.max);
  }
  return next;
}

/** 选择某个选项，返回全新 state（不可变） */
export function choose(script, state, choiceIndex) {
  const sc = sceneOf(script, state.sceneId);
  if (!sc || state.finished) return state;
  const opts = availableChoices(script, state);
  const opt = opts.find((o) => o.index === choiceIndex);
  if (!opt || !opt.met) return state;
  const c = opt.choice;
  const stats = applyEffects(script, state.stats, c.effects);
  return enter(script, state, c.next, stats);
}

/** 无选项场景直接前进 */
export function advance(script, state) {
  const sc = sceneOf(script, state.sceneId);
  if (!sc || state.finished || sc.choices?.length || !sc.next) return state;
  return enter(script, state, sc.next, state.stats);
}

function enter(script, state, nextId, stats) {
  const target = sceneOf(script, nextId);
  if (!target) return state;
  const finished = Boolean(target.ending);
  const unlockedEndings = state.unlockedEndings.filter((e) => e.id !== target.id);
  if (finished) {
    unlockedEndings.push({
      id: target.id,
      title: target.ending.title,
      kind: target.ending.kind || 'neutral',
      at: Date.now(),
    });
  }
  return {
    sceneId: target.id,
    stats,
    path: [...state.path, target.id],
    unlockedEndings,
    finished,
  };
}

/** 当前是否刚落到结局场景（配合 finished 使用） */
export function currentEnding(script, state) {
  const sc = sceneOf(script, state.sceneId);
  return sc?.ending ? { id: sc.id, ...sc.ending } : null;
}

/** 全剧本结局总表（图鉴用） */
export function allEndings(script) {
  return script.scenes.filter((s) => s.ending).map((s) => ({ id: s.id, ...s.ending }));
}

/** 通关进度：去重已到访场景 / 总场景 */
export function progressOf(script, state) {
  const visited = new Set(state.path);
  return { visited: visited.size, total: script.scenes.length, ratio: visited.size / script.scenes.length };
}

/** 存档序列化（localStorage 用） */
export function serializeSave(script, state, extra = {}) {
  return JSON.stringify({
    v: 1,
    gameTitle: script.title,
    savedAt: Date.now(),
    state,
    ...extra,
  });
}
