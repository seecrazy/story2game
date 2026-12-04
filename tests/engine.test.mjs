import test from 'node:test';
import assert from 'node:assert/strict';
import { validateScript } from '../public/app/engine/schema.js';
import {
  createState, choose, advance, availableChoices, currentEnding,
  allEndings, progressOf, serializeSave,
} from '../public/app/engine/player-core.js';

function fixture() {
  return {
    title: '三打白骨精 · 试玩',
    protagonist: { name: '孙悟空' },
    stats: [
      { id: 'eye', name: '慧眼', init: 5, min: 0, max: 10 },
      { id: 'mercy', name: '慈悲', init: 5, min: 0, max: 10 },
    ],
    start: 's1',
    scenes: [
      {
        id: 's1', speaker: '旁白',
        text: ['山道上来了一位提篮的村姑。'],
        choices: [
          { text: '举棒便打', effects: [{ stat: 'eye', delta: 2 }, { stat: 'mercy', delta: -2 }], next: 's2' },
          { text: '暗中观察', effects: [{ stat: 'eye', delta: 1 }], next: 's2' },
        ],
      },
      {
        id: 's2',
        text: ['白骨现出原形，冷笑三声。'],
        choices: [
          { text: '第三棒打出真火', require: { stat: 'eye', gte: 7 }, next: 'end_good' },
          { text: '收手回阵', next: 'end_bad' },
        ],
      },
      { id: 'end_good', text: ['白骨化沙，山道重归平静。'], ending: { title: '火眼定乾坤', kind: 'good' } },
      { id: 'end_bad', text: ['师徒生隙，行者被逐。'], ending: { title: '逐出师门', kind: 'bad' } },
    ],
  };
}

test('合法脚本通过校验', () => {
  const r = validateScript(fixture());
  assert.equal(r.ok, true);
});

test('重复场景 id 被拦截', () => {
  const s = fixture();
  s.scenes[3].id = 'end_good'; // 与第二个结局重复
  const r = validateScript(s);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('重复')));
});

test('悬空 next 被拦截', () => {
  const s = fixture();
  s.scenes[0].choices[0].next = 'nowhere';
  const r = validateScript(s);
  assert.ok(r.errors.some((e) => e.includes('不存在') || e.includes('不可达')));
});

test('不可达结局被拦截', () => {
  const s = fixture();
  s.scenes.push({ id: 'end_lost', text: ['孤岛结局'], ending: { title: '失落', kind: 'neutral' } });
  const r = validateScript(s);
  assert.ok(r.errors.some((e) => e.includes('结局不可达')));
});

test('只有一个结局被拦截', () => {
  const s = fixture();
  s.scenes = s.scenes.slice(0, 3);
  const r = validateScript(s);
  assert.ok(r.errors.some((e) => e.includes('至少需要 2')));
});

test('引用不存在的属性被拦截', () => {
  const s = fixture();
  s.scenes[0].choices[0].effects.push({ stat: 'power', delta: 1 });
  const r = validateScript(s);
  assert.ok(r.errors.some((e) => e.includes('不存在的属性')));
});

test('init 越界被拦截', () => {
  const s = fixture();
  s.stats[0].init = 99;
  const r = validateScript(s);
  assert.ok(r.errors.some((e) => e.includes('min ≤ init ≤ max') || e.includes('数值非法')));
});

// ---------- 玩家内核 ----------

test('createState 初始化属性与入口', () => {
  const s = fixture();
  const st = createState(s);
  assert.equal(st.sceneId, 's1');
  assert.equal(st.stats.eye, 5);
  assert.deepEqual(st.unlockedEndings, []);
});

test('choose 应用效果并钳制到上下限', () => {
  const s = fixture();
  let st = createState(s);
  st = choose(s, st, 0); // eye +2, mercy -2
  assert.equal(st.stats.eye, 7);
  assert.equal(st.stats.mercy, 3);
  // 连续选暴力路线，把 mercy 打到下限
  s.scenes[0].choices[0].effects = [{ stat: 'mercy', delta: -99 }];
  st = createState(s);
  st = choose(s, st, 0);
  assert.equal(st.stats.mercy, 0); // 钳制到 min
});

test('require 未达标时选项不可选', () => {
  const s = fixture();
  let st = createState(s);
  st = choose(s, st, 1); // 暗中观察：eye 5→6 <7
  const opts = availableChoices(s, st);
  assert.equal(opts[0].met, false);
  assert.ok(opts[0].hint.includes('慧眼'));
  const before = st.sceneId;
  st = choose(s, st, 0); // 不满足，应原地不动
  assert.equal(st.sceneId, before);
});

test('require 达标后可以进入对应结局并解锁图鉴', () => {
  const s = fixture();
  let st = createState(s);
  st = choose(s, st, 0); // eye 7
  st = choose(s, st, 0); // 需 eye>=7，达成
  assert.equal(st.finished, true);
  const e = currentEnding(s, st);
  assert.equal(e.title, '火眼定乾坤');
  assert.equal(allEndings(s).length, 2);
  assert.equal(st.unlockedEndings.length, 1);
});

test('advance 只对无选项场景生效', () => {
  const s = fixture();
  let st = createState(s);
  assert.equal(advance(s, st), st); // s1 有选项，不动
  const auto = {
    ...s,
    scenes: [
      { id: 'a', text: ['过场'], next: 'end_good' },
      ...s.scenes.slice(2),
    ],
    start: 'a',
  };
  let st2 = createState(auto);
  st2 = advance(auto, st2);
  assert.equal(st2.sceneId, 'end_good');
});

test('重复解锁同一结局不重复计数', () => {
  const s = fixture();
  let st = createState(s);
  st = choose(s, st, 0);
  st = choose(s, st, 0);
  st = choose(s, st, 0); // finished 后任何 choose 原地不动
  assert.equal(st.unlockedEndings.length, 1);
});

test('progressOf 与 serializeSave 输出可用', () => {
  const s = fixture();
  const st = createState(s);
  const p = progressOf(s, st);
  assert.equal(p.total, 4);
  const saved = JSON.parse(serializeSave(s, st));
  assert.equal(saved.gameTitle, s.title);
  assert.equal(saved.state.sceneId, 's1');
});

test('createState 传入 keepUnlocked 时结局图鉴跨局保留（QA-2）', () => {
  const s = fixture();
  let st = createState(s);
  st = choose(s, st, 0);
  st = choose(s, st, 0); // 解锁 e_good
  assert.equal(st.unlockedEndings.length, 1);
  const reopened = createState(s, { keepUnlocked: st.unlockedEndings });
  assert.deepEqual(reopened.unlockedEndings, st.unlockedEndings);
  assert.equal(reopened.sceneId, s.start); // 场景重置、图鉴保留
  const fresh = createState(s);
  assert.deepEqual(fresh.unlockedEndings, []); // 默认行为不变
});

test('所有选项都带 require 的死锁场景被拦截（QA-4）', () => {
  const s = fixture();
  s.scenes[1].choices = [
    { text: '甲', require: { stat: 'eye', gte: 9 }, next: 'end_good' },
    { text: '乙', require: { stat: 'mercy', gte: 8 }, next: 'end_bad' },
  ];
  const r = validateScript(s);
  assert.ok(r.errors.some((e) => e.includes('死锁')));
  // 混合场景（至少一个无门槛选项）不受影响
  const ok = fixture();
  ok.scenes[1].choices = [
    { text: '甲', require: { stat: 'eye', gte: 9 }, next: 'end_good' },
    { text: '乙', next: 'end_bad' },
  ];
  assert.equal(validateScript(ok).ok, true);
});
