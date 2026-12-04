// 端到端：用假上游把整条后台作业跑通——
// 解析原稿 → 推荐类型 → 设计案 → 规划玩法（含技术栈选型）→ 写码 → 无头测试 → 打包输出，经真实 HTTP 路由驱动。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.mjs';
import { STACKS, EXAMPLE_GAME_SRC } from '../public/app/prompts.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = 'sk-e2e-secret-9876543210';
const exists = async (p) => { try { await stat(p); return true; } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 服务端关闭后可能还有一次异步落盘在途：删目录时重试几次
async function rmRetry(dir) {
  for (let i = 0; i < 8; i++) {
    try { await rm(dir, { recursive: true, force: true }); return; } catch { await sleep(150); }
  }
}

const SOURCE = '三藏勒马道：「悟空，前面山高路远，坑水深，须要仔细。」行者道：「师父，我老孙火眼金睛，自有道理。」'.repeat(6);
const project = (over = {}) => ({ id: 'p_e2e', title: '三打白骨精', sourceType: 'novel', source: SOURCE, references: [{ name: '哈迪斯' }], ...over });

const ANALYSIS = {
  worldview: '取经途中，山高路远，妖氛起伏；肉眼与火眼之间隔着一层皮相。',
  tone: ['诡谲', '紧张'],
  characters: [
    { name: '孙悟空', role: '主角', line: '火眼金睛，三打妖尸', traits: ['刚烈', '忠勇'] },
    { name: '唐僧', role: '师父', line: '慈悲为怀，肉眼难辨', traits: ['慈悲', '固执'] },
    { name: '白骨夫人', role: '反派', line: '三变惑僧', traits: ['狡诈', '执念'] },
  ],
  conflicts: ['真相与皮相之争', '忠心与误解之争'],
  hooks: ['三次变化的识破循环', '紧箍咒下的克制'],
};
const RECS = { candidates: [
  { type: '动作 · 识破', tagline: 'a', fit: 88, loop: 'l1', why: 'w1' },
  { type: '解谜 · 变化', tagline: 'b', fit: 78, loop: 'l2', why: 'w2' },
  { type: '文字冒险 · 检定制', tagline: 'c', fit: 66, loop: 'l3', why: 'w3' },
] };
const GDD = {
  title: '火眼', logline: '火眼金睛，三打白骨',
  coreLoop: ['观察', '识破', '出手', '承受'],
  characters: [
    { name: '孙悟空', role: '主角', stats: { 眼力: 9, 定力: 4 }, skills: ['火眼金睛：看破变化'] },
    { name: '唐僧', role: '师父', stats: { 慈悲: 9, 眼力: 2 }, skills: ['紧箍咒：约束徒弟'] },
  ],
  chapters: [{ title: '一变', objective: 'o', beats: ['a', 'b'] }, { title: '二变', objective: 'o', beats: ['a', 'b'] }],
  economy: { resources: [{ name: '功德', source: 's', sink: 'k' }, { name: '信任', source: 's', sink: 'k' }], progression: 'p' },
  artDirection: { concept: 'c', keywords: ['水墨', '诡谲'], palette: [{ hex: '#112233', usage: '夜' }], references: ['r'] },
  differentiators: ['d1', 'd2'],
};
const PLAN_2D = {
  stack: 'web-2d', stackReason: '像素风俯视玩法，Canvas 2D 最轻',
  title: '火眼·拾妖', goal: '收集 6 颗灵珠，别被影傀追上', view: '2d', perspective: 'top-down', stylized: 'plain',
  controls: ['WASD / 方向键 移动', 'Space 跳跃'], coreLoop: '拾珠 → 躲避影傀 → 集齐通关',
  mechanics: ['拾取灵珠累积灵力', '影傀苏醒后追击，碰到掉血'], stats: [{ id: 'power', name: '灵力', value: 0, max: 6 }],
  entities: [{ kind: 'orb', role: '收集品', behavior: '原地漂浮' }, { kind: 'shade', role: '敌人', behavior: '追击' }],
  win: '集齐六颗灵珠', lose: '灵力耗尽', art: { sky: '#87a6c4' }, sessionSeconds: 150,
};
const PLAN_3D = { ...PLAN_2D, stack: 'web-3d', stackReason: '', view: '3d', perspective: 'tp' };

// 示例程序的 2D 俯视版（与 2D 计划对得上）
const CODE_2D = EXAMPLE_GAME_SRC.replace("perspective: 'tp'", "perspective: 'top-down'").replace("view: '3d'", "view: '2d'");

/** 本机环境的替身：纯 Web 栈恒可用，Cocos 可用与否由参数决定 */
const fakeEnv = (cocos = false) => ({
  stacks: STACKS.map((s) => ({ ...s, available: s.always || cocos, detail: s.always ? '' : '未检测到 Cocos Creator：安装后在「设置」里指定路径' })),
  cocos: { available: cocos, version: cocos ? '3.8.8' : '', exe: '', dir: '', editors: [] },
});

/**
 * 假上游：按 system 提示词分流到各环节；非 LLM 的外链请求返回一页小说正文。
 * overrides 里靠后的规则优先，便于单个用例覆盖某一步。
 */
function mockUpstream(overrides = []) {
  const real = globalThis.fetch;
  const calls = []; // 每次上游调用 { kind, payload, auth }
  const pages = []; // 抓取过的链接
  const rules = [
    [/剧本医生/, () => JSON.stringify(ANALYSIS), 'analyze'],
    [/游戏类型顾问/, () => JSON.stringify(RECS), 'recommend'],
    [/主策划，写一份/, () => JSON.stringify(GDD), 'gdd'],
    [/决定用什么技术实现/, () => JSON.stringify(PLAN_2D), 'plan'],
    // 写码：按提示词里的技术约束给对应视角的程序（包在围栏里，前后带解释，考验抽取）
    [/资深游戏程序员/, (payload) => '好的，程序如下：\n```js\n' + (/view = "2d"/.test(payload.messages[1].content) ? CODE_2D : EXAMPLE_GAME_SRC) + '\n```\n以上。', 'code'],
    ...overrides,
  ];
  globalThis.fetch = async (url, init) => {
    const href = String(url);
    if (href.startsWith('http://127.0.0.1:')) return real(url, init); // 测试客户端访问本地服务
    if (!href.includes('/chat/completions')) {
      pages.push(href);
      return new Response('<html><head><title>白虎岭 · 第一章</title></head><body><p>' + '山高路远，坑水深。'.repeat(20) + '</p></body></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    const payload = JSON.parse(init.body);
    const sys = payload.messages[0].content;
    const rule = [...rules].reverse().find(([re]) => re.test(sys));
    if (!rule) throw new Error('没有对应的假上游规则：' + sys.slice(0, 30));
    calls.push({ kind: rule[2], payload, auth: init.headers.Authorization });
    // raw 规则：自己拿 init（含 abort 信号）造 Response，用来模拟长时间不返回
    if (rule[1].raw) return rule[1](payload, init);
    return new Response(JSON.stringify({ choices: [{ message: { content: rule[1](payload) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { calls, pages, of: (kind) => calls.filter((c) => c.kind === kind), restore: () => { globalThis.fetch = real; } };
}

async function withApp(fn, { cocos = false, overrides = [] } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 's2g-e2e-'));
  const stateDir = path.join(root, 'state');
  const gamesDir = path.join(root, 'games');
  const server = createApp({ stateDir, gamesDir, env: async () => fakeEnv(cocos) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const up = mockUpstream(overrides);
  try {
    return await fn({ base, root, stateDir, gamesDir, up });
  } finally {
    up.restore();
    server.close();
    await rmRetry(root);
  }
}

const startJob = async (base, body) => {
  const res = await fetch(`${base}/api/jobs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const getJson = async (url) => (await fetch(url)).json();

async function waitJob(base, id, { timeout = 60000 } = {}) {
  const until = Date.now() + timeout;
  for (;;) {
    const { job } = await getJson(`${base}/api/jobs/${id}`);
    if (!['queued', 'running'].includes(job.status)) return job;
    if (Date.now() > until) throw new Error(`作业超时：${job.status} / ${job.stage}`);
    await sleep(100);
  }
}

test('自动选型端到端：模型自己选了 Web 2D → 产出 2D 静态游戏，理由写进日志与文档；密钥全程不出内存', async () => {
  await withApp(async ({ base, stateDir, gamesDir, up }) => {
    const started = await startJob(base, { projectId: 'p_e2e', project: project(), stack: 'auto', llm: { baseUrl: 'https://llm.test/v1', apiKey: SECRET, model: 'glm-test' } });
    assert.equal(started.status, 200);
    assert.equal(started.data.job.status, 'queued');
    const job = await waitJob(base, started.data.job.id);
    assert.equal(job.status, 'done', job.error);
    const r = job.result;

    // 技术栈是模型定的，理由原样保留
    assert.equal(r.stack, 'web-2d');
    assert.equal(r.stackName, 'Web 2D');
    assert.equal(r.stackOrigin, 'model');
    assert.match(r.stackReason, /Canvas 2D/);
    assert.equal(job.stackResolved, 'web-2d');
    assert.equal(job.stackResolvedLabel, 'Web 2D');
    assert.equal(job.model, 'glm-test');
    assert.equal(r.testPassed, true);
    assert.equal(r.attempts, 1);
    assert.equal(job.progress, 100);

    // 全链路都走了一遍，且上游拿到的是规范化端点 + Bearer 头
    assert.deepEqual(up.calls.map((c) => c.kind), ['analyze', 'recommend', 'gdd', 'plan', 'code']);
    assert.ok(up.calls.every((c) => c.auth === `Bearer ${SECRET}`));
    // 规划提示词：带本机可用技术栈的能力表；没有 Cocos 就不让模型选它；参考游戏与类型配置都进了提示词
    const planMsgs = up.of('plan')[0].payload.messages;
    assert.match(planMsgs[1].content, /"web-3d"：Web 3D/);
    assert.match(planMsgs[1].content, /"web-2d"：Web 2D/);
    assert.doesNotMatch(planMsgs[1].content, /"cocos-creator"：/);
    assert.match(planMsgs[1].content, /《哈迪斯》/);
    assert.match(planMsgs[1].content, /动作 · 识破/, '自动采用的类型要进后续提示词');
    assert.equal(up.of('plan')[0].payload.thinking.type, 'disabled');
    // 写码提示词带上模型选定的视角约束
    assert.match(up.of('code')[0].payload.messages[1].content, /view = "2d"，perspective = "top-down"/);

    // 日志：技术栈一行写明「模型选择」与理由
    const lines = job.log.map((l) => l.m);
    assert.ok(lines.some((l) => /^技术栈：Web 2D（模型选择：.*Canvas 2D/.test(l)), lines.join('\n'));
    assert.ok(lines.includes('未指定类型，自动采用推荐第 1 名：动作 · 识破（88） / 解谜 · 变化（78） / 文字冒险 · 检定制（66）'));

    // 产物：落在输出目录下，以游戏名 + 时间戳命名的子文件夹
    assert.equal(r.entry, 'index.html');
    assert.ok(r.outDir.startsWith(gamesDir + path.sep));
    assert.match(path.basename(r.outDir), /^火眼·拾妖-\d{8}-\d{6}$/);
    for (const f of ['index.html', 'kernel.js', 'view-2d.js', 'game.js', 'start.bat', 'README.md', 'GAME-DESIGN.md', 'build-report.json']) {
      assert.ok(await exists(path.join(r.outDir, f)), `缺 ${f}`);
    }
    assert.equal(await exists(path.join(r.outDir, 'three.min.js')), false, '2D 栈不该带 three.js');
    const design = await readFile(path.join(r.outDir, 'GAME-DESIGN.md'), 'utf8');
    assert.match(design, /# 《火眼·拾妖》设计文档/);
    assert.match(design, /技术栈：Web 2D（Canvas）（模型选择：/);
    assert.match(design, /《哈迪斯》/);
    const info = JSON.parse(await readFile(path.join(r.outDir, 'build-report.json'), 'utf8'));
    assert.match(info.stackReason, /^模型选择：/);
    assert.equal(info.test.pass, true);

    // 过程产物与计划挂在作业上（供回写工案）
    assert.deepEqual(Object.keys(job.artifacts).sort(), ['analysis', 'gdd', 'recommendations']);
    assert.equal(job.artifacts.analysis.characters[0].name, '孙悟空');
    assert.equal(job.plan.stack, 'web-2d');

    // 密钥：列表 / 详情 / 落盘 / 产物文档里都不能出现；视图不带 spec
    await sleep(200); // 等落盘队列刷完
    const list = await getJson(`${base}/api/jobs`);
    const disk = await readFile(path.join(stateDir, 'jobs.json'), 'utf8');
    for (const [name, text] of [['列表', JSON.stringify(list)], ['详情', JSON.stringify(job)], ['jobs.json', disk]]) {
      assert.ok(!text.includes(SECRET), `${name}里出现了密钥`);
    }
    assert.equal(list.jobs[0].spec, undefined);
    assert.equal(job.spec, undefined);
    assert.equal(JSON.parse(disk)[0].spec.llm.apiKey, '');
    assert.equal(list.jobs[0].result.plan.title, '火眼·拾妖', '列表摘要带游戏名');
    assert.equal(list.jobs[0].result.testReport, undefined, '列表不带测试报告正文');
    assert.ok(!(design + JSON.stringify(info)).includes(SECRET), '产物文档里不能有密钥');

    // 试玩：产物可经作业路由取回，并带 CSP sandbox（不透明源，读不到主应用的 localStorage）
    const play = await fetch(`${base}/play/by-job/${job.id}/index.html`);
    assert.equal(play.status, 200);
    assert.match(play.headers.get('content-security-policy'), /^sandbox allow-scripts allow-pointer-lock; default-src 'none'/);
    assert.match(await play.text(), /S2G\.boot\(/);
    assert.equal((await fetch(`${base}/play/by-job/${job.id}/game.js`)).status, 200);
    assert.equal((await fetch(`${base}/play/by-job/${job.id}/..%2f..%2f..%2fserver.mjs`)).status, 404, '试玩路由不能穿越出产物目录');
    assert.equal((await fetch(`${base}/play/by-job/nope/index.html`)).status, 404);

    // 产物目录清单 + 历史产物也能试玩
    const games = await getJson(`${base}/api/games`);
    assert.equal(games.gamesDir, gamesDir);
    assert.equal(games.games.length, 1);
    assert.equal(games.games[0].title, '火眼·拾妖');
    assert.equal(games.games[0].stack, 'Web 2D（Canvas）');
    assert.equal(games.games[0].testPassed, true);
    const historic = await fetch(`${base}/play/game/${encodeURIComponent(path.basename(r.outDir))}/index.html`);
    assert.equal(historic.status, 200);
    assert.match(historic.headers.get('content-security-policy'), /^sandbox /);
  });
});

test('用户指定 Web 3D：模型先规划了 2D 视角被打回重规划，最终按指定产出 3D；理由记为「按指定」', async () => {
  let planCalls = 0;
  await withApp(async ({ base, up }) => {
    const started = await startJob(base, { project: project(), stack: 'web-3d', llm: { apiKey: SECRET, model: 'm' } });
    const job = await waitJob(base, started.data.job.id);
    assert.equal(job.status, 'done', job.error);
    assert.equal(planCalls, 2, '视角越出指定技术栈的能力范围 → 带着错误清单重规划一次');
    assert.equal(job.result.stack, 'web-3d');
    assert.equal(job.result.stackOrigin, 'user');
    assert.equal(job.result.stackReason, '按指定');
    assert.equal(job.result.plan.view, '3d');
    assert.equal(job.result.plan.perspective, 'tp');
    assert.equal(job.result.testPassed, true);
    assert.ok(job.log.some((l) => l.m === '技术栈：Web 3D（按指定）'), '指定的技术栈在开工前就写进日志');
    assert.ok(job.log.every((l) => !/模型选择/.test(l.m)), '按指定时不该出现「模型选择」');
    // 重规划那一轮：消息里带着上一轮的输出与错误清单
    const repair = up.of('plan')[1].payload.messages;
    assert.equal(repair.length, 4);
    assert.match(repair[3].content, /view 必须为 "3d"/);
    assert.ok(await exists(path.join(job.result.outDir, 'three.min.js')));
  }, {
    overrides: [[/决定用什么技术实现/, () => JSON.stringify(++planCalls === 1 ? PLAN_2D : PLAN_3D), 'plan']],
  });
});

test('用户指定本机没有的技术栈：开工前就被拦下，不浪费一次模型调用', async () => {
  await withApp(async ({ base, up }) => {
    const started = await startJob(base, { project: project(), stack: 'cocos-creator', llm: { apiKey: SECRET } });
    const job = await waitJob(base, started.data.job.id);
    assert.equal(job.status, 'failed');
    assert.match(job.error, /未检测到 Cocos Creator/);
    assert.equal(up.calls.length, 0);
    assert.equal(job.result, null);
  });
});

test('写码阶段失败：前面算好的解析 / 设计案 / 玩法计划仍挂在作业上，能带回工案', async () => {
  await withApp(async ({ base }) => {
    const started = await startJob(base, { project: project(), stack: 'auto', llm: { apiKey: SECRET } });
    const job = await waitJob(base, started.data.job.id);
    assert.equal(job.status, 'failed');
    assert.match(job.error, /没有输出游戏程序/);
    assert.equal(job.result, null);
    assert.deepEqual(Object.keys(job.artifacts).sort(), ['analysis', 'gdd', 'recommendations']);
    assert.equal(job.plan.stack, 'web-2d');
    assert.equal(job.stackResolvedLabel, 'Web 2D');
    assert.equal(job.stages.find((s) => s.id === 'code').state, 'failed');
    assert.equal(job.stages.find((s) => s.id === 'plan').state, 'done');
  }, { overrides: [[/资深游戏程序员/, () => '抱歉，这个需求我无法完成。', 'code']] });
});

test('链接原稿：没粘贴正文时由服务端抓取；已粘贴足够正文时不再抓取', async () => {
  await withApp(async ({ base, up }) => {
    const a = await startJob(base, { project: project({ source: '', sourceUrl: 'https://novel.example.com/ch1' }), stack: 'auto', llm: { apiKey: SECRET } });
    const ja = await waitJob(base, a.data.job.id);
    assert.equal(ja.status, 'done', ja.error);
    assert.equal(up.pages.length, 1);
    assert.equal(ja.result.sourceMeta.title, '白虎岭 · 第一章');
    assert.equal(ja.result.sourceMeta.url, 'https://novel.example.com/ch1');
    assert.match(up.of('analyze')[0].payload.messages[1].content, /山高路远/, '解析拿到的是抓取来的正文');
    assert.ok(ja.log.some((l) => l.m === '抓取链接：https://novel.example.com/ch1'));
    assert.equal(ja.stages.find((s) => s.id === 'fetch').state, 'done');

    up.pages.length = 0;
    const b = await startJob(base, { project: project({ sourceUrl: 'https://novel.example.com/ch1' }), stack: 'auto', llm: { apiKey: SECRET } });
    const jb = await waitJob(base, b.data.job.id);
    assert.equal(jb.status, 'done', jb.error);
    assert.equal(up.pages.length, 0, '已粘贴正文就不再抓取');
    assert.ok(jb.log.some((l) => l.m === '已有原稿正文，不再抓取链接'));
    assert.equal(jb.result.sourceMeta, null);
    assert.equal(jb.stages.find((s) => s.id === 'fetch').state, 'skipped');
  });
});

test('链接抓不到：作业失败并说明原因（本机地址被拒），不吞错也不硬跑', async () => {
  await withApp(async ({ base, up }) => {
    const started = await startJob(base, { project: project({ source: '', sourceUrl: 'http://127.0.0.1/x' }), stack: 'auto', llm: { apiKey: SECRET } });
    const job = await waitJob(base, started.data.job.id);
    assert.equal(job.status, 'failed');
    assert.match(job.error, /抓取链接失败：不允许抓取本机或内网地址/);
    assert.equal(up.calls.length, 0);
  });
});

test('POST /api/jobs 入参校验：缺标题 / 没原稿 / 未知技术栈 / 缺密钥 / 非法输出目录', async () => {
  await withApp(async ({ base, up }) => {
    const post = (body) => startJob(base, body);
    assert.equal((await post({ project: { title: '  ' }, llm: { apiKey: SECRET } })).status, 400);
    assert.equal((await post({ project: { title: '无原稿' }, llm: { apiKey: SECRET } })).status, 400);
    assert.equal((await post({ project: project(), stack: 'unity', llm: { apiKey: SECRET } })).status, 400);
    assert.equal((await post({ project: project() })).status, 401);
    assert.equal((await post({ project: project(), gamesDir: 'relative/dir', llm: { apiKey: SECRET } })).status, 400);
    assert.equal((await post({ project: project(), gamesDir: path.join(ROOT, 'public'), llm: { apiKey: SECRET } })).status, 400);
    assert.equal((await post({})).status, 400);
    assert.equal(up.calls.length, 0, '被拒的请求不应触发模型调用');
    assert.equal((await getJson(`${base}/api/jobs`)).jobs.length, 0);
  });
});

test('作业可以指定输出目录（默认目录之外）', async () => {
  await withApp(async ({ base, gamesDir, root }) => {
    const custom = path.join(root, 'elsewhere', '我的游戏');
    const started = await startJob(base, { project: project(), stack: 'auto', gamesDir: custom, llm: { apiKey: SECRET } });
    assert.equal(started.status, 200);
    const job = await waitJob(base, started.data.job.id);
    assert.equal(job.status, 'done', job.error);
    assert.ok(job.result.outDir.startsWith(custom + path.sep));
    assert.equal(await exists(gamesDir), false, '指定了目录就不该再写默认目录');
  });
});

async function waitUntil(fn, { timeout = 20000 } = {}) {
  const until = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('waitUntil 超时');
    await sleep(40);
  }
}

test('作业中途取消：上游调用收到 abort，状态记为已取消，不产出', async () => {
  // 解析这一步一直不返回，直到请求被取消
  const hang = (payload, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  });
  hang.raw = true;
  await withApp(async ({ base, up }) => {
    const started = await startJob(base, { project: project(), stack: 'auto', llm: { apiKey: SECRET } });
    const id = started.data.job.id;
    await waitUntil(async () => up.of('analyze').length === 1 && (await getJson(`${base}/api/jobs/${id}`)).job.status === 'running');
    assert.equal((await fetch(`${base}/api/jobs/${id}/cancel`, { method: 'POST' })).status, 200);
    const job = await waitJob(base, id);
    assert.equal(job.status, 'cancelled');
    assert.equal(job.error, '已取消');
    assert.equal(job.result, null);
    assert.equal(up.calls.length, 1, '取消后不再有后续模型调用');
    // 取一个不存在的作业：404
    assert.equal((await fetch(`${base}/api/jobs/nope/cancel`, { method: 'POST' })).status, 404);
    assert.equal((await fetch(`${base}/api/jobs/nope`)).status, 404);
  }, { overrides: [[/剧本医生/, hang, 'analyze']] });
});
