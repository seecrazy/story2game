// 内核氛围配置：world.mood 解析与钳制——设计案美术方向落进渲染的入口
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import url from 'node:url';
import fs from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));
await import(url.pathToFileURL(path.join(here, '..', 'public', 'app', 'kernel', 'kernel.js')).href);
const S2G = globalThis.S2G;

const Game = { meta: { title: 't' }, world: {}, init() {}, update() {} };

test('world.mood：各字段按域钳制，枚举字段非法回落默认', () => {
  const sim = S2G.createSim({
    ...Game,
    world: { mood: { fog: 5, light: -1, warm: 0.3, celestial: 'ufo', mountains: 9, particles: ' frogs' } },
  });
  const m = sim.state.world.mood;
  assert.equal(m.fog, 1, 'fog 超上限钳到 1');
  assert.equal(m.light, 0, 'light 负值钳到 0');
  assert.equal(m.warm, 0.3);
  assert.equal(m.celestial, 'none', '非法天体回落 none');
  assert.equal(m.mountains, 4, 'mountains 超上限钳到 4');
  assert.equal(m.particles, 'motes', '非法粒子回落 motes');
});

test('world.mood：合法取值原样通过（水墨志怪的典型配置）', () => {
  const sim = S2G.createSim({
    ...Game,
    world: { mood: { fog: 0.75, light: 0.4, warm: 0.2, celestial: 'moon', mountains: 3, particles: 'snow' } },
  });
  const m = sim.state.world.mood;
  assert.deepEqual({ ...m }, { fog: 0.75, light: 0.4, warm: 0.2, celestial: 'moon', mountains: 3, particles: 'snow' });
});

test('旧游戏兼容：没有 mood 字段也有缺省氛围，可正常跑帧', () => {
  const sim = S2G.createSim({ ...Game, world: { bounds: 10 } });
  const m = sim.state.world.mood;
  assert.equal(m.fog, 0.45);
  assert.equal(m.mountains, 2);
  assert.equal(m.particles, 'motes');
  assert.equal(m.celestial, 'none');
  for (let i = 0; i < 30; i++) sim.step(1 / 60);
  assert.equal(sim.state.frame, 30, '模拟照常推进');
});

test('mood 声明在 meta 上不生效：只认 world.mood（与 palette/stylized 的口径一致）', () => {
  const sim = S2G.createSim({ ...Game, meta: { mood: { fog: 1 } }, world: {} });
  assert.equal(sim.state.world.mood.fog, 0.45);
});

test('mood 是普通配置对象：数值字段非法（字符串/NaN）回落默认而不是崩', () => {
  const sim = S2G.createSim({ ...Game, world: { mood: { fog: '浓', light: NaN, mountains: '三' } } });
  const m = sim.state.world.mood;
  assert.equal(m.fog, 0.45);
  assert.equal(m.light, 0.7);
  assert.equal(m.mountains, 2);
});

test('mood 显式空值（null/空串）回落默认而不是被 Number() 折成区间最小值（QA-09）', () => {
  const m = S2G.createSim({ ...Game, world: { mood: { fog: null, light: '', warm: undefined, mountains: null } } }).state.world.mood;
  assert.equal(m.fog, 0.45, 'fog:null 不该等于无雾（0）');
  assert.equal(m.light, 0.7, "light:'' 不该等于全黑（0）");
  assert.equal(m.warm, 0.5);
  assert.equal(m.mountains, 2, 'mountains:null 不该等于无远山（0）');
});

test('mood 两层同口径：prompts.coerceMood 与内核 normalizeMood 对同一输入给出同一输出', async () => {
  // prompts.js 是 ES Module，动态导入；coerceMood 未导出，经 coercePlan 的 art.mood 间接取
  const { coercePlan } = await import(url.pathToFileURL(path.join(here, '..', 'public', 'app', 'prompts.js')).href);
  const cases = [
    { fog: '0.8', light: 0.6, warm: '0.25', celestial: 'moon', mountains: '3', particles: 'snow' },
    { fog: 2, light: -1, warm: 0.5, celestial: 'none', mountains: 9, particles: 'embers' },
    { fog: null, light: '', warm: undefined, mountains: null },
    {},
  ];
  for (const mood of cases) {
    const fromPlan = coercePlan({ title: 't', goal: 'g', controls: ['a'], mechanics: ['a', 'b'], win: 'w', lose: 'l', art: { mood } }).art.mood;
    const fromKernel = S2G.createSim({ ...Game, world: { mood } }).state.world.mood;
    assert.deepEqual({ ...fromKernel }, fromPlan, `口径漂移：${JSON.stringify(mood)}`);
  }
});

test('运行时氛围切换：S2G.normalizeMood 已导出（视图层热切换用它钳制运行时写入），坏值不炸', () => {
  assert.equal(typeof S2G.normalizeMood, 'function', '视图层每帧对 world.mood 做规整，必须从内核导出');
  const m = S2G.normalizeMood({ fog: 2, light: '暗', warm: null, celestial: 'ufo', mountains: 7, particles: 'ash' });
  assert.deepEqual({ ...m }, { fog: 1, light: 0.7, warm: 0.5, celestial: 'none', mountains: 4, particles: 'motes' });
  assert.deepEqual({ ...S2G.normalizeMood(null) }, { ...S2G.normalizeMood({}) }, 'null/空对象给同一套默认氛围');
});

test('运行时氛围切换：两个视图都带 syncMood 每帧对比（改 ctx.world.mood 画面实时跟随的契约）', () => {
  for (const file of ['view-3d.js', 'view-2d.js']) {
    const src = fs.readFileSync(path.join(here, '..', 'public', 'app', 'kernel', file), 'utf8');
    assert.match(src, /function syncMood\(\)/, `${file} 要有 syncMood`);
    assert.match(src, /S2G\.normalizeMood\(world\.mood\)/, `${file} 运行时读取要经 normalizeMood 钳制`);
    assert.match(src, /render\(s, fxList\)\s*\{\s*syncMood\(\);/, `${file} 的 render 每帧先 syncMood`);
  }
});

test('palette 校验：非法色值回落默认，合法自定义色键保留（视图层 .slice 不再被坏值炸）', () => {
  const sim = S2G.createSim({
    ...Game,
    world: { palette: { sky: 12345, ground: 'green', player: '#E8C86A', shrine: '#F0C838' } },
  });
  const P = sim.state.palette;
  assert.equal(P.sky, '#87a6c4', '数值型 sky 回落默认');
  assert.equal(P.ground, '#7a9b5e', '色名型 ground 回落默认');
  assert.equal(P.player, '#E8C86A', '合法色保留（大小写不敏感语义，原样保真）');
  assert.equal(P.shrine, '#F0C838', '自定义色键（如 shrine/monk）合法则保留');
  assert.equal(P.fog, '#a8bcd0', '未提供的标准键补默认');
  // 模拟能照常推进（坏值不再让视图层抛错卡死在错误页）
  for (let i = 0; i < 10; i++) sim.step(1 / 60);
  assert.equal(sim.state.frame, 10);
});
