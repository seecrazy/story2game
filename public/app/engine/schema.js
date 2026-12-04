// 剧本脚本 schema 校验器（同构：浏览器与 node --test 共用）
// LLM 输出的脚本必须先过这一关；错误清单会原样回传给模型驱动自动修复。

const ENDING_KINDS = new Set(['good', 'neutral', 'bad']);

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}
function isNonEmptyStr(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

/**
 * @returns {{ok: true} | {ok: false, errors: string[]}}
 */
export function validateScript(script) {
  const errors = [];
  const fail = (msg) => errors.push(msg);

  if (!script || typeof script !== 'object') return { ok: false, errors: ['脚本不是对象'] };
  if (!isNonEmptyStr(script.title)) fail('缺少 title（游戏标题）');
  if (!script.protagonist || !isNonEmptyStr(script.protagonist?.name)) fail('缺少 protagonist.name（主角名）');

  // ---- 属性 ----
  const statIds = new Set();
  if (Array.isArray(script.stats) && script.stats.length >= 1 && script.stats.length <= 6) {
    script.stats.forEach((s, i) => {
      const tag = `stats[${i}]`;
      if (!isNonEmptyStr(s?.id)) return fail(`${tag} 缺少 id`);
      if (statIds.has(s.id)) return fail(`${tag} id 重复：${s.id}`);
      statIds.add(s.id);
      if (!isNonEmptyStr(s?.name)) fail(`${tag}(${s.id}) 缺少 name`);
      if (![s.min, s.init, s.max].every(isNum)) fail(`${tag}(${s.id}) min/init/max 必须全是数字`);
      else if (!(s.min <= s.init && s.init <= s.max && s.min < s.max)) {
        fail(`${tag}(${s.id}) 数值非法：需满足 min ≤ init ≤ max 且 min < max`);
      }
    });
  } else {
    fail('stats 必须是 1~6 个属性的数组');
  }

  // ---- 场景 ----
  const scenes = script.scenes;
  if (!Array.isArray(scenes) || scenes.length === 0) return { ok: false, errors: [...errors, 'scenes 不能为空'] };
  const ids = new Set();
  scenes.forEach((sc, i) => {
    const tag = `scenes[${i}]`;
    if (!isNonEmptyStr(sc?.id)) return fail(`${tag} 缺少 id`);
    if (ids.has(sc.id)) return fail(`${tag} id 重复：${sc.id}`);
    ids.add(sc.id);
    if (!Array.isArray(sc.text) || sc.text.length === 0 || !sc.text.every(isNonEmptyStr)) {
      fail(`${tag}(${sc.id}) text 必须是非空字符串数组`);
    }
    if (sc.speaker !== undefined && !isNonEmptyStr(sc.speaker)) fail(`${tag}(${sc.id}) speaker 若填写必须非空`);
  });
  if (ids.size === 0) return { ok: false, errors: [...errors, '没有任何合法场景'] };

  // ---- 引用完整性：所有 next 必须指向已存在的场景 ----
  for (const sc of scenes) {
    const refs = [];
    if (sc.next !== undefined) refs.push(sc.next);
    if (Array.isArray(sc.choices)) for (const c of sc.choices) if (c?.next !== undefined) refs.push(c.next);
    for (const r of refs) {
      if (!isNonEmptyStr(r)) fail(`场景 ${sc.id} 存在空的 next`);
      else if (!ids.has(r)) fail(`场景 ${sc.id} 指向不存在的场景：${r}`);
    }
  }

  const endings = [];
  scenes.forEach((sc, i) => {
    const tag = `scenes[${i}](${sc.id})`;
    const hasChoices = Array.isArray(sc.choices) && sc.choices.length > 0;
    const hasNext = sc.next !== undefined;
    if (sc.ending !== undefined) {
      const e = sc.ending;
      if (!isNonEmptyStr(e?.title)) fail(`${tag} 结局缺少 title`);
      if (e.kind !== undefined && !ENDING_KINDS.has(e.kind)) fail(`${tag} 结局 kind 只能是 good/neutral/bad`);
      if (hasChoices || hasNext) fail(`${tag} 结局场景不能再有 choices/next`);
      endings.push(sc);
      return;
    }
    if (!hasChoices && !hasNext) fail(`${tag} 非结局场景必须有 choices 或 next`);
    if (hasChoices && hasNext) fail(`${tag} choices 与 next 不能同时存在`);
    if (hasChoices && sc.choices.every((c) => c.require)) {
      fail(`${tag} 所有选项都带 require 检定——属性不足的玩家会在此死锁；至少保留一个无门槛选项`);
    }
    if (hasNext && sc.next === sc.id) fail(`${tag} next 指向自己，会死循环`);
    if (hasChoices) {
      sc.choices.forEach((c, j) => {
        const ctag = `${tag}.choices[${j}]`;
        if (!isNonEmptyStr(c?.text)) fail(`${ctag} 缺少 text`);
        if (!isNonEmptyStr(c?.next)) fail(`${ctag} 缺少 next`);
        if (Array.isArray(c.effects)) {
          c.effects.forEach((ef, k) => {
            if (!statIds.has(ef?.stat)) fail(`${ctag}.effects[${k}] 引用了不存在的属性：${ef?.stat}`);
            if (!isNum(ef?.delta)) fail(`${ctag}.effects[${k}] delta 必须是数字`);
          });
        }
        if (c.require !== undefined) {
          if (!statIds.has(c.require?.stat)) fail(`${ctag}.require 引用了不存在的属性：${ef_stat(c)}`);
          if (!isNum(c.require?.gte)) fail(`${ctag}.require.gte 必须是数字`);
        }
      });
    }
  });

  if (endings.length < 2) fail(`结局场景只有 ${endings.length} 个，至少需要 2 个`);

  // ---- 入口 ----
  if (!isNonEmptyStr(script.start)) fail('缺少 start（入口场景 id）');
  else if (!ids.has(script.start)) fail(`start 指向不存在的场景：${script.start}`);
  else if (scenes.find((s) => s.id === script.start)?.ending) fail('start 不能直接是结局场景');

  // ---- 连通性：从 start 出发，所有场景可达，所有结局可达 ----
  if (ids.has(script.start)) {
    const graph = new Map();
    for (const sc of scenes) {
      if (sc.ending) continue;
      const outs = [];
      if (sc.next) outs.push(sc.next);
      if (Array.isArray(sc.choices)) for (const c of sc.choices) if (isNonEmptyStr(c?.next)) outs.push(c.next);
      graph.set(sc.id, outs);
    }
    const seen = new Set([script.start]);
    const queue = [script.start];
    while (queue.length) {
      const cur = queue.shift();
      for (const nx of graph.get(cur) || []) {
        if (!seen.has(nx)) {
          seen.add(nx);
          queue.push(nx);
        }
      }
    }
    for (const sc of scenes) {
      if (!seen.has(sc.id)) fail(`场景不可达：${sc.id}`);
    }
    for (const e of endings) {
      if (!seen.has(e.id)) fail(`结局不可达：${e.id}（${e.ending?.title || ''}）`);
    }
    // 至少存在一条通往结局的路径（防全员环）
    const canEnd = [...seen].some((id) => endings.some((e) => e.id === id));
    if (!canEnd) fail('从 start 出发无法到达任何结局');
  }

  return errors.length ? { ok: false, errors } : { ok: true };
}

function ef_stat(c) {
  return c?.require?.stat;
}
