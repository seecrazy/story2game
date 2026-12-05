// 无头测试 harness：LLM 写的游戏程序在 Node vm 沙箱里被脚本化地跑几局，不过关就出可读的失败项
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { testGame, lintGame, loadGame, extractCode } from '../server/game-test.mjs';
import { EXAMPLE_GAME_SRC } from '../public/app/prompts.js';
import { wrapGame, kernelSimSource, designDoc } from '../server/codegen.mjs';

/** 最小可加载的游戏：只替换 update 体 */
const game = (update, meta = {}) => `globalThis.GAME = {
  meta: { title: '测试', goal: '目标', controls: ['WASD 移动'], perspective: 'tp', view: '3d', ...${JSON.stringify(meta)} },
  update: function (ctx, dt) { ${update} },
};`;

const PLAN = { perspective: 'tp', view: '3d', entities: [{ kind: 'orb', role: '收集品' }, { kind: 'shade', role: '敌人' }] };

test('示例游戏通过无头测试：0 错误，且胜利分支可达', () => {
  const r = testGame(EXAMPLE_GAME_SRC, { plan: PLAN });
  assert.equal(r.pass, true, r.summary);
  assert.equal(r.errors.length, 0);
  assert.deepEqual(r.checks.map((c) => c.id), ['lint', 'load', 'shape', 'afk', 'goal', 'random', 'progress', 'win']);
  assert.ok(r.checks.every((c) => c.ok), JSON.stringify(r.checks.filter((c) => !c.ok)));
  assert.equal(r.metrics.winProbe.reached, true);
  assert.match(r.summary, /通过 8 项检查/);
});

test('违禁 API 被静态检查拦下；注释里的字样不误判', () => {
  const bad = lintGame(game('document.title = "x";'));
  assert.match(bad.errors.join('\n'), /禁止访问 document/);
  assert.equal(lintGame(game('ctx.player.x = 1; // 这里提到 window 没关系')).errors.length, 0);
  assert.match(lintGame(game('ctx.player.x = Math.random();')).warnings.join('\n'), /Math\.random/);
  const r = testGame(game('setTimeout(function () {}, 10);'));
  assert.equal(r.pass, false);
  assert.match(r.errors[0], /禁止 setTimeout/);
});

test('运行期抛错：失败项点名在哪一局、带堆栈行号', () => {
  const r = testGame(game('throw new Error("boom");'));
  assert.equal(r.pass, false);
  assert.match(r.errors[0], /挂机 6 秒：update 抛错：boom/);
  assert.match(r.metrics.failureStack, /game\.js:\d+/);
  assert.equal(r.checks.find((c) => c.id === 'afk').ok, false);
});

test('坐标出现 NaN：不变量检查报出是哪个实体、哪个字段', () => {
  const r = testGame(game('ctx.player.x = NaN;'));
  assert.equal(r.pass, false);
  assert.match(r.errors[0], /玩家坐标\/血量出现非有限数/);
});

test('update 里死循环：单步超时被拦下，报告给出改法', () => {
  const r = testGame(game('for (;;) {}'));
  assert.equal(r.pass, false);
  assert.match(r.errors[0], /死循环（超过 1000ms 未返回）/);
});

test('加载期死循环与语法错误：给出指向源码的报错', () => {
  const loop = testGame('globalThis.GAME = {}; while (true) {}\n');
  assert.equal(loop.pass, false);
  assert.match(loop.errors[0], /加载时死循环/);
  const syntax = testGame(['globalThis.GAME = {', '  meta: { title: "a", ', '};'].join('\n'));
  assert.equal(syntax.pass, false);
  assert.match(syntax.errors[0], /语法错误（第 \d+ 行）/);
});

test('没导出 GAME / 形状不合规：报缺什么，而不是直接崩', () => {
  assert.match(testGame('var x = 1;').errors[0], /没有导出 globalThis\.GAME/);
  const noGoal = testGame(game('', { goal: '' }));
  assert.equal(noGoal.pass, false);
  assert.match(noGoal.errors.join('\n'), /meta\.goal 缺失/);
});

test('技术栈约束：Web 2D 下 view 必须是 2d、视角只能是俯视或横版', () => {
  const flat = (view, perspective) => game('ctx.player.x = 0;', { view, perspective });
  assert.equal(testGame(flat('2d', 'top-down'), { stack: 'web-2d' }).pass, true);
  const bad = testGame(flat('3d', 'fp'), { stack: 'web-2d' });
  assert.equal(bad.pass, false);
  assert.match(bad.errors.join('\n'), /view 必须为 "2d"/);
  assert.match(bad.errors.join('\n'), /perspective 必须为 "top-down" 或 "side"/);
});

test('美术落实：world.palette / world.mood 照 plan.art 一致时通过，记一项 art 检查', () => {
  const ART = {
    sky: '#F5EFE0', fog: '#2E4057', ground: '#7FA98C', player: '#E8C86A', enemy: '#D94F4F', accent: '#D94F4F',
    mood: { fog: 0.75, light: 0.65, warm: 0.6, celestial: 'moon', mountains: 4, particles: 'motes' },
  };
  const src = `globalThis.GAME = {
  meta: { title: '测试', goal: '目标', controls: ['WASD 移动'], perspective: 'tp', view: '3d' },
  world: {
    perspective: 'tp', view: '3d',
    palette: { sky: '#f5efe0', fog: '#2E4057', ground: '#7FA98C', player: '#E8C86A', enemy: '#D94F4F', accent: '#D94F4F' },
    mood: { fog: 0.75, light: 0.65, warm: 0.6, celestial: 'moon', mountains: 4, particles: 'motes' },
  },
  update: function (ctx, dt) { ctx.player.x = 0; },
};`;
  const r = testGame(src, { plan: { ...PLAN, art: ART } });
  assert.equal(r.pass, true, r.summary);
  const art = r.checks.find((c) => c.id === 'art');
  assert.ok(art.ok, art.note);
  assert.match(art.note, /6\/6 键与计划一致/);
  assert.equal(r.warnings.filter((w) => w.startsWith('美术')).length, 0);
  // 大小写不敏感：#f5efe0 与 #F5EFE0 视为一致
});

test('美术落实：缺 world.palette / world.mood 直接不过，错误里带改法', () => {
  const ART = { sky: '#F5EFE0', mood: { fog: 0.75, light: 0.65, warm: 0.6, celestial: 'moon', mountains: 4, particles: 'motes' } };
  const r = testGame(game('ctx.player.x = 0;'), { plan: { ...PLAN, art: ART } });
  assert.equal(r.pass, false);
  assert.match(r.errors.join('\n'), /美术未落实：world\.palette 未声明/);
  assert.match(r.errors.join('\n'), /美术未落实：world\.mood 未声明/);
  assert.equal(r.checks.find((c) => c.id === 'art').ok, false);
});

test('美术落实：hex 偏离 / mood 超容差 / 漏键记警告不拦合格，容差内漂移不报', () => {
  const ART = {
    sky: '#F5EFE0', fog: '#2E4057', ground: '#7FA98C', player: '#E8C86A', enemy: '#D94F4F', accent: '#D94F4F',
    mood: { fog: 0.75, light: 0.65, warm: 0.6, celestial: 'moon', mountains: 4, particles: 'motes' },
  };
  const src = `globalThis.GAME = {
  meta: { title: '测试', goal: '目标', controls: ['WASD 移动'], perspective: 'tp', view: '3d' },
  world: {
    perspective: 'tp', view: '3d',
    palette: { sky: '#F5EFE0', fog: '#123456', player: '#E8C86A', enemy: '#D94F4F', accent: '#D94F4F' },
    mood: { fog: 0.8, light: 0.65, warm: 0.9, celestial: 'sun', mountains: 4, particles: 'motes' },
  },
  update: function (ctx, dt) { ctx.player.x = 0; },
};`;
  const r = testGame(src, { plan: { ...PLAN, art: ART } });
  assert.equal(r.pass, true, r.summary);
  const w = r.warnings.join('\n');
  assert.match(w, /palette\.fog 是 "#123456"，计划 art 是 "#2E4057"/);
  assert.match(w, /palette\.ground 未设置/);
  assert.match(w, /mood\.warm 是 0\.9，计划是 0\.6/);
  assert.match(w, /mood\.celestial 是 "sun"，计划是 "moon"/);
  assert.doesNotMatch(w, /mood\.fog/, 'fog 0.8 对 0.75 在容差内，不应告警');
  assert.match(r.checks.find((c) => c.id === 'art').note, /偏离 4 处/);
});

test('extractCode：容忍围栏与前后解释；多段代码取最长的一段', () => {
  assert.equal(extractCode('```js\nvar a = 1;\n```'), 'var a = 1;');
  assert.equal(extractCode('好的，如下：\n```javascript\nvar answer = 42;\n```\n希望有帮助'), 'var answer = 42;');
  assert.equal(extractCode('```\nvar a = 1;\n```\n```\nvar b = 22;\n```'), 'var b = 22;');
  assert.equal(extractCode('var a = 1;'), 'var a = 1;');
});

test('隔离包裹：游戏程序里按名字拿不到浏览器 / 网络 / 计时器，两种导出写法都能取到', () => {
  // 说明：包裹是卫生措施（挡住模型顺手写的 window/document），不是安全边界——真正的边界是
  // 试玩路由的 CSP sandbox（不透明源，读不到主应用的 localStorage）。
  const names = ['window', 'document', 'fetch', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'setTimeout', 'Function', 'navigator', 'Worker'];
  const probe = `globalThis.GAME = { meta: {}, update: function () {}, leaked: [${names.map((n) => `typeof ${n}`).join(', ')}].join(",") };`;
  const ctx = vm.createContext({});
  vm.runInContext(wrapGame(probe), ctx);
  assert.equal(ctx.S2G_GAME.leaked, names.map(() => 'undefined').join(','), '遮蔽名单里的全局必须全是 undefined');
  // 严格模式：给未声明的变量赋值直接报错，不会悄悄泄漏成全局
  const sloppy = vm.createContext({});
  assert.throws(() => vm.runInContext(wrapGame('globalThis.GAME = { meta: {}, update: function () {} };\nleak = 1;'), sloppy), /not defined/);
  // const GAME = … 的写法同样被导出
  const ctx3 = vm.createContext({});
  vm.runInContext(wrapGame('const GAME = { meta: {}, update: function () {} };'), ctx3);
  assert.equal(typeof ctx3.S2G_GAME.update, 'function');
});

test('内核切片与设计文档：Cocos 共用的模拟内核不含浏览器启动器；文档写明技术栈与选型理由', async () => {
  const sim = await kernelSimSource();
  assert.match(sim, /createSim/);
  assert.doesNotMatch(sim, /document\./);
  const doc = designDoc({
    project: { title: '三打白骨精', sourceType: 'novel', chosenType: '动作' },
    plan: { title: '火眼', coreLoop: '观察 → 识破', goal: 'g', win: 'w', lose: 'l', controls: ['WASD'], mechanics: ['m'], perspective: 'top-down', view: '2d', entities: [{ kind: 'orb', role: '收集品|是', behavior: 'b' }] },
    stackName: 'Web 2D（Canvas）', stackReason: '模型选择：像素风俯视玩法',
    sourceMeta: { url: 'https://example.com/n/1', title: '第一章', chars: 3000 },
    testReport: { pass: true, summary: '通过', checks: [{ id: 'lint', ok: true, note: '无' }] },
    references: [{ name: '哈迪斯' }],
  });
  assert.match(doc, /# 《火眼》设计文档/);
  assert.match(doc, /技术栈：Web 2D（Canvas）（模型选择：像素风俯视玩法）/);
  assert.match(doc, /来源链接：https:\/\/example\.com\/n\/1/);
  assert.match(doc, /参考游戏：《哈迪斯》/);
  assert.ok(doc.includes('| `orb` | 收集品\\|是 | b |'), '表格单元格里的竖线要转义，否则表格列错位');
});
