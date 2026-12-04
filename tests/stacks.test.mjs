// 技术栈选型：注册表 → 模型自主选型（stack / stackReason）→ 落定 → 用户指定的门禁与兜底
import test from 'node:test';
import assert from 'node:assert/strict';
import { STACKS, stackOf, buildPlanPrompt, validatePlan, coercePlan } from '../public/app/prompts.js';
import { ADAPTERS, adapterOf, availableStacks, forcedStack, settleStack, fallbackStack } from '../server/stacks.mjs';

const envWith = (cocos = true) => ({
  stacks: STACKS.map((s) => ({
    ...s,
    available: s.always || cocos,
    detail: s.always ? '' : '未检测到 Cocos Creator：安装后在「设置」里指定 CocosCreator.exe 的路径',
  })),
  cocos: { available: cocos },
});
const project = { title: '三打白骨精', chosenType: '动作 · 识破', analysis: { worldview: '取经路上' } };

const plan = (over = {}) => ({
  stack: 'web-2d', stackReason: '像素风横版玩法，Canvas 2D 最轻',
  title: '火眼·拾妖', goal: '收集 6 颗灵珠', view: '2d', perspective: 'side', stylized: 'plain',
  controls: ['WASD 移动', 'Space 跳跃'], coreLoop: '收集 → 躲避', mechanics: ['机制一', '机制二'],
  stats: [], entities: [{ kind: 'orb', role: '收集品' }], win: '集齐六颗', lose: '血量归零', art: {}, sessionSeconds: 120,
  ...over,
});

test('注册表完整：id 唯一、必填字段齐全，且每个技术栈都有落地适配器', () => {
  const ids = STACKS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, 'id 不能重复');
  for (const s of STACKS) {
    for (const key of ['id', 'name', 'tech', 'brief', 'fit', 'views', 'perspectives']) assert.ok(s[key], `${s.id} 缺 ${key}`);
    assert.ok(s.perspectives.length >= 1 && s.views.length >= 1, `${s.id} 没有声明能力范围`);
    assert.ok(adapterOf(s.id), `${s.id} 没有适配器（server/stacks.mjs）`);
    assert.ok(ADAPTERS[s.id].codeFile && typeof ADAPTERS[s.id].pack === 'function', `${s.id} 适配器不完整`);
  }
  assert.equal(stackOf('nope'), null);
});

test('自动选型：规划提示词带上可用技术栈能力表，并要求模型给出 stack 与理由', () => {
  const env = envWith(false);
  const { system, user, validate } = buildPlanPrompt({ project, stacks: availableStacks(env) });
  assert.match(system, /决定用什么技术实现/);
  // 可用的进表（含「适合」说明）；本机没装的 Cocos 不进表
  assert.match(user, /"web-3d"：Web 3D/);
  assert.match(user, /"web-2d"：Web 2D/);
  assert.match(user, /立体表现|像素风/);
  assert.doesNotMatch(user, /"cocos-creator"：/);
  assert.match(user, /"stackReason"/);
  assert.match(user, /stackReason 说明理由|并用 stackReason 说明理由/);
  assert.equal(validate(plan()).ok, true, '模型选了可用技术栈 → 通过');
});

test('计划校验：选了本机不可用 / 注册表外的技术栈会被打回，并列出可选项', () => {
  const { validate } = buildPlanPrompt({ project, stacks: availableStacks(envWith(false)) });
  const unavailable = validate(plan({ stack: 'cocos-creator' }));
  assert.equal(unavailable.ok, false);
  assert.match(unavailable.errors.join('\n'), /stack 必须从可用技术栈里选.*"web-3d" \/ "web-2d"/);
  assert.equal(validate(plan({ stack: 'unity' })).ok, false);
});

test('计划校验：view / perspective 越出所选技术栈的能力范围会被打回', () => {
  const { validate } = buildPlanPrompt({ project, stacks: availableStacks(envWith(true)) });
  const bad = validate(plan({ stack: 'web-2d', view: '3d', perspective: 'fp' }));
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join('\n'), /view 必须为 "2d"/);
  assert.match(bad.errors.join('\n'), /perspective 必须为 "top-down" \/ "side"/);
  assert.equal(validate(plan({ stack: 'cocos-creator', view: '3d', perspective: 'fp' })).ok, true);
});

test('用户指定：只能在指定技术栈的能力范围内规划', () => {
  const { user, validate } = buildPlanPrompt({ project, stacks: STACKS, forced: 'web-2d' });
  assert.match(user, /技术栈已由用户指定为 "web-2d"/);
  assert.equal(validate(plan({ stack: 'web-2d' })).ok, true);
  // stack 字段填了别的也不算错——调用方 coercePlan 会纠正，玩法不越界才是关键
  assert.equal(validate(plan({ stack: 'web-3d' })).ok, true);
  assert.equal(validate(plan({ stack: 'web-3d', view: '3d', perspective: 'fp' })).ok, false, '指定 2D 栈却规划第一人称');
});

test('coercePlan：按计划自己的 stack 纠正视角与画面，并收紧字段边界', () => {
  const out = coercePlan(plan({ view: '3d', perspective: 'fp', stylized: 'neon', sessionSeconds: 9999, goal: 'x'.repeat(200) }));
  assert.equal(out.stack, 'web-2d');
  assert.equal(out.view, '2d');
  assert.equal(out.perspective, 'top-down');
  assert.equal(out.stylized, 'plain');
  assert.equal(out.sessionSeconds, 300);
  assert.equal(out.goal.length, 80);
  assert.match(out.stackReason, /Canvas 2D/);
  // 没选技术栈：落到注册表第一个，视角跟着改
  const orphan = coercePlan({ title: 't', goal: 'g', controls: ['a'], mechanics: ['a', 'b'], win: 'w', lose: 'l', perspective: 'side' });
  assert.equal(orphan.stack, STACKS[0].id);
  assert.equal(orphan.perspective, 'side'); // Web 3D 支持横版，保留
});

test('coercePlan：art 的 mood 收敛到合法域，色值须是 #RRGGBB（水墨志怪典型配置原样通过）', () => {
  const good = coercePlan(plan({
    art: {
      sky: '#2E4057', fog: '#8FA3B8', player: '#E8C86A', accent: '#D94F4F', broken: 'red',
      mood: { fog: 0.75, light: 0.4, warm: 0.2, celestial: 'moon', mountains: 3, particles: 'snow' },
      notes: '远山冷月，妖气与佛光对比',
    },
  }));
  assert.deepEqual(good.art.mood, { fog: 0.75, light: 0.4, warm: 0.2, celestial: 'moon', mountains: 3, particles: 'snow' });
  assert.equal(good.art.sky, '#2E4057');
  assert.equal(good.art.broken, undefined, '非 hex 色直接丢弃，交给内核默认');
  assert.equal(good.art.notes, '远山冷月，妖气与佛光对比');

  const messy = coercePlan(plan({
    art: { sky: '蓝色', mood: { fog: 9, light: -2, warm: '暖', celestial: 'ufo', mountains: 12, particles: 'flies' } },
  }));
  assert.deepEqual(messy.art.mood, { fog: 1, light: 0, warm: 0.5, celestial: 'none', mountains: 4, particles: 'motes' });
  assert.equal(messy.art.sky, undefined);

  // art 缺省时不硬造，validatePlan 也不要求
  assert.equal(coercePlan(plan({ art: undefined })).art, undefined);
});

test('规划提示词：art 结构带 mood 六字段，并要求落实设计案 artDirection', () => {
  const { user } = buildPlanPrompt({ project, stacks: STACKS });
  assert.match(user, /"mood":\{"fog"/);
  assert.match(user, /artDirection\.palette/);
  assert.match(user, /水墨云雾→fog 0\.6~0\.9/);
  assert.match(user, /celestial 用 "moon" 或 "none"/);
});

test('落定选型：模型选得对 → 采用并保留它的理由', () => {
  const r = settleStack(plan(), { env: envWith(false) });
  assert.equal(r.origin, 'model');
  assert.equal(r.stack.id, 'web-2d');
  assert.match(r.reason, /Canvas 2D/);
  // 模型没写理由也要落定，不能卡住
  assert.equal(settleStack(plan({ stackReason: '' }), { env: envWith(false) }).reason, '模型未说明理由');
});

test('落定选型：模型没选 / 选了本机不可用的 → 规则兜底，并说明为什么没用模型的', () => {
  const env = envWith(false);
  const none = settleStack(plan({ stack: '', stackReason: '' }), { env, project });
  assert.equal(none.origin, 'fallback');
  assert.equal(none.stack.id, 'web-3d');
  assert.match(none.reason, /模型没有给出技术栈/);
  const gone = settleStack(plan({ stack: 'cocos-creator' }), { env, project });
  assert.equal(gone.origin, 'fallback');
  assert.match(gone.reason, /「Cocos Creator」在本机不可用/);
  const odd = settleStack(plan({ stack: 'unity' }), { env, project });
  assert.equal(odd.origin, 'fallback');
  assert.match(odd.reason, /不在技术栈注册表里/);
});

test('落定选型：用户指定 → 按指定，不再看模型填了什么', () => {
  const env = envWith(true);
  const r = settleStack(plan(), { env, forced: forcedStack('cocos-creator', env) });
  assert.equal(r.origin, 'user');
  assert.equal(r.reason, '按指定');
  assert.equal(r.stack.id, 'cocos-creator');
});

test('指定门禁：未知 / 本机不可用的技术栈在花模型调用量之前就拦住', () => {
  const env = envWith(false);
  assert.equal(forcedStack('auto', env), null);
  assert.equal(forcedStack('', env), null);
  assert.equal(forcedStack('web-2d', env).id, 'web-2d');
  assert.throws(() => forcedStack('unity', env), /未知技术栈：unity/);
  assert.throws(() => forcedStack('cocos-creator', env), /未检测到 Cocos Creator/);
});

test('规则兜底：像素 / 平面画面且没指定立体视角 → 2D 栈；其余 → 3D 栈', () => {
  const env = envWith(false);
  const pixel = { genreProfile: { visual: ['pixel'] } };
  assert.equal(fallbackStack(pixel, env).stack.id, 'web-2d');
  // 画面是像素，但类型配置里要第一人称：2D 栈做不了，用 3D 栈
  const fp = { genreProfile: { visual: ['pixel'], perspective: ['fp'] } };
  assert.equal(fallbackStack(fp, env).stack.id, 'web-3d');
  assert.equal(fallbackStack({}, env).stack.id, 'web-3d');
  // 3D 栈在本机不可用（假想环境）→ 用可用的那一个
  const only2d = { stacks: STACKS.map((s) => ({ ...s, available: s.id === 'web-2d' })) };
  assert.equal(fallbackStack({}, only2d).stack.id, 'web-2d');
  assert.throws(() => fallbackStack({}, { stacks: [] }), /没有一个可用的技术栈/);
});
