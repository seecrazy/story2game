import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.mjs';

function listen() {
  return new Promise((resolve) => {
    const server = createApp();
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/** 只拦截发往上游 /chat/completions 的请求；本地服务器访问走真实 fetch */
function withServer(fn) {
  return async () => {
    const server = await listen();
    const base = `http://127.0.0.1:${server.address().port}`;
    const realFetch = globalThis.fetch;
    try {
      await fn(base, (mockFn) => {
        globalThis.fetch = (url, init) =>
          String(url).includes('/chat/completions') ? mockFn(url, init) : realFetch(url, init);
        return () => (globalThis.fetch = realFetch);
      });
    } finally {
      globalThis.fetch = realFetch;
      server.close();
    }
  };
}

test('GET /api/health', withServer(async (base) => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
}));

test('GET / 返回 index.html', withServer(async (base) => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(await res.text(), /戏造/);
}));

test('路径穿越被拒绝', withServer(async (base) => {
  const res = await fetch(`${base}/..%2f..%2fserver.mjs`);
  assert.ok([403, 404].includes(res.status));
}));

test('/api/chat 代理转发鉴权与报文，并回传上游响应体', withServer(async (base, mock) => {
  let captured;
  mock((url, init) => {
    captured = { url, init };
    return new Response(JSON.stringify({ choices: [{ message: { content: '你好' } }] }), { status: 200 });
  });
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4/',
      apiKey: 'sk-test',
      model: 'glm-4.6',
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.body.choices[0].message.content, '你好');
  assert.equal(data.model, 'glm-4.6');
  // 上游收到规范化端点 + Bearer 头
  assert.equal(captured.url, 'https://open.bigmodel.cn/api/paas/v4/chat/completions');
  assert.equal(captured.init.headers.Authorization, 'Bearer sk-test');
  const payload = JSON.parse(captured.init.body);
  assert.deepEqual(payload.messages, [{ role: 'user', content: 'hi' }]);
}));

test('/api/chat 上游 401 时把上游响应体原样带回（读响应体，不只看状态码）', withServer(async (base, mock) => {
  mock(() => new Response(JSON.stringify({ error: { code: '1002', message: 'API Key 无效' } }), { status: 401 }));
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: 'sk-bad', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(res.status, 401);
  const data = await res.json();
  assert.equal(data.body.error.message, 'API Key 无效');
}));

test('/api/chat 网络层失败归一化为可读错误', withServer(async (base, mock) => {
  mock(() => { throw new Error('getaddrinfo ENOTFOUND broken.host'); });
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseUrl: 'https://broken.host', apiKey: 'sk-x', messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(res.status, 502);
  const data = await res.json();
  assert.match(data.body.error.message, /无法连接上游/);
}));

test('/api/chat 缺 Key 且无环境变量时给出指引', withServer(async (base) => {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
  });
  assert.equal(res.status, 401);
  const data = await res.json();
  assert.match(data.error.message, /API Key/);
}));

test('超大请求体返回 413 而不是重置连接（QA-7）', withServer(async (base) => {
  const big = 'x'.repeat(9 * 1024 * 1024);
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: 'sk-x', messages: [{ role: 'user', content: big }] }),
  });
  assert.equal(res.status, 413);
  const data = await res.json();
  assert.match(data.error.message, /8MB/);
}));

test('/api/probe 读取响应体并返回模型实际回复', withServer(async (base, mock) => {
  let captured;
  mock((url, init) => {
    captured = { payload: JSON.parse(init.body) };
    return new Response(JSON.stringify({ choices: [{ message: { content: '  戏造网关连接成功  ' } }] }), { status: 200 });
  });
  const res = await fetch(`${base}/api/probe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: 'sk-ok', model: 'glm-4.6', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.reply, '戏造网关连接成功');
  assert.equal(data.endpoint, 'https://open.bigmodel.cn/api/paas/v4/chat/completions');
  // 响应体完整带回，前端可展示细节
  assert.ok(data.body.choices);
  // 探活默认禁用思考（思考型模型不至于把预算烧在思维链上）
  assert.deepEqual(captured.payload.thinking, { type: 'disabled' });
}));

test('/api/chat 透传 thinking 字段到上游（思考型模型三层修复）', withServer(async (base, mock) => {
  let captured;
  mock((url, init) => {
    captured = { payload: JSON.parse(init.body) };
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 });
  });
  await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: 'sk-x', messages: [{ role: 'user', content: 'hi' }], thinking: { type: 'disabled' } }),
  });
  assert.deepEqual(captured.payload.thinking, { type: 'disabled' });
}));

/** 带临时状态目录的服务：设置类接口会落盘，不能污染真实的 .story2game/config.json */
function withTempServer(fn) {
  return async () => {
    const stateDir = await mkdtemp(path.join(os.tmpdir(), 's2g-api-'));
    const server = createApp({ stateDir });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const realFetch = globalThis.fetch;
    try {
      // 访问本地服务走真实 fetch；本地服务向外发起的请求交给用例指定的替身
      await fn({ base, stateDir }, (outbound) => {
        globalThis.fetch = (url, init) => (String(url).startsWith(base) ? realFetch(url, init) : outbound(url, init));
        return () => (globalThis.fetch = realFetch);
      });
    } finally {
      globalThis.fetch = realFetch;
      server.close();
      await rm(stateDir, { recursive: true, force: true });
    }
  };
}

const postJson = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('GET /api/env 返回本机技术栈快照与默认输出目录', withTempServer(async ({ base }) => {
  const data = await (await fetch(`${base}/api/env`)).json();
  const ids = data.env.stacks.map((s) => s.id);
  assert.deepEqual(ids, ['web-3d', 'web-2d', 'cocos-creator']);
  for (const s of data.env.stacks) {
    assert.equal(typeof s.available, 'boolean');
    assert.ok(s.fit && s.detail && s.tech && s.perspectives.length, `${s.id} 快照不完整`);
  }
  assert.equal(data.env.stacks.find((s) => s.id === 'web-3d').available, true, '纯 Web 栈恒为可用');
  assert.ok(path.isAbsolute(data.env.gamesDir));
  assert.equal(data.settings.gamesDir, data.env.gamesDir);
  assert.equal(data.settings.apiKey, undefined, '设置里不存密钥');
}));

test('POST /api/env/settings 保存默认输出目录并落盘；非法目录被拒', withTempServer(async ({ base, stateDir }) => {
  const dir = path.join(os.tmpdir(), `s2g-out-${Date.now()}`);
  try {
    const res = await postJson(`${base}/api/env/settings`, { gamesDir: dir });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.settings.gamesDir, dir);
    assert.equal(data.env.gamesDir, dir, '环境快照立即反映新目录');
    assert.equal((await (await fetch(`${base}/api/env`)).json()).env.gamesDir, dir);
    const raw = JSON.parse(await readFile(path.join(stateDir, 'config.json'), 'utf8'));
    assert.deepEqual(raw, { gamesDir: dir, cocosPath: '' });
    // 指定 Cocos 路径后可清空
    assert.equal((await postJson(`${base}/api/env/settings`, { cocosPath: 'D:/cocos/CocosCreator.exe' })).status, 200);
    assert.equal((await postJson(`${base}/api/env/settings`, { cocosPath: '' })).status, 200);
    assert.equal(JSON.parse(await readFile(path.join(stateDir, 'config.json'), 'utf8')).cocosPath, '');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const bad = await postJson(`${base}/api/env/settings`, { gamesDir: 'relative/x' });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error.message, /绝对路径/);
}));

test('POST /api/fetch：缺链接 / 内网链接 / 站点报错按 400 带回原因；公网网页返回抽好的正文', withTempServer(async ({ base }, outbound) => {
  assert.equal((await postJson(`${base}/api/fetch`, {})).status, 400);
  const local = await postJson(`${base}/api/fetch`, { url: 'http://127.0.0.1:4173/x' });
  assert.equal(local.status, 400, '内网地址是用户侧错误，不该报 500');
  assert.match((await local.json()).error.message, /内网/);
  outbound(() => new Response('nope', { status: 404 }));
  const gone = await postJson(`${base}/api/fetch`, { url: 'https://example.com/404' });
  assert.equal(gone.status, 400);
  assert.match((await gone.json()).error.message, /HTTP 404/);

  outbound(() => new Response('<html><head><title>第一章 · 白虎岭</title></head><body><p>' + '山高路远，坑水深。'.repeat(10) + '</p></body></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }));
  const ok = await (await postJson(`${base}/api/fetch`, { url: 'https://example.com/ch1' })).json();
  assert.equal(ok.ok, true);
  assert.equal(ok.title, '第一章 · 白虎岭');
  assert.equal(ok.url, 'https://example.com/ch1');
  assert.equal(ok.chars, ok.text.length);
  assert.ok(ok.chars > 20);
  assert.equal(ok.truncated, false);
  assert.equal(ok.charset, 'utf-8');
}));

test('GET /api/jobs 初始为空列表；对不存在的作业返回 404', withTempServer(async ({ base }) => {
  const data = await (await fetch(`${base}/api/jobs`)).json();
  assert.deepEqual(data.jobs, []);
  assert.equal((await fetch(`${base}/api/jobs/nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/jobs/nope/cancel`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${base}/play/by-job/nope/index.html`)).status, 404);
  assert.equal((await fetch(`${base}/api/games`)).status, 200);
}));

test('静态资源带禁缓存头；未知接口返回 404 或 405', withTempServer(async ({ base }) => {
  const js = await fetch(`${base}/app/main.js`);
  assert.equal(js.status, 200);
  assert.equal(js.headers.get('cache-control'), 'no-store');
  assert.match(js.headers.get('content-type'), /javascript/);
  assert.equal((await fetch(`${base}/api/nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/env`, { method: 'POST', body: '{}' })).status, 405, '只支持 GET 的接口收到 POST 返回 405');
}));

test('/api/probe 上游报错时带回上游 message', withServer(async (base, mock) => {
  mock(() => new Response(JSON.stringify({ error: { message: '模型不存在: foo-1' } }), { status: 400 }));
  const res = await fetch(`${base}/api/probe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: 'sk-ok', model: 'foo-1' }),
  });
  assert.equal(res.status, 400);
  const data = await res.json();
  assert.equal(data.body.error.message, '模型不存在: foo-1');
  assert.equal(data.reply, '');
}));

test('/api/probe 思考型模型正文为空时回退到思维链（修复「200 连接失败」）', withServer(async (base, mock) => {
  // max_tokens 全部耗在 reasoning 上：content 空、reasoning_content 有内容
  mock(() => new Response(JSON.stringify({
    choices: [{ message: { content: '', reasoning_content: '  用户要求回显，我先确认格式……  ' } }],
  }), { status: 200 }));
  const res = await fetch(`${base}/api/probe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: 'sk-ok' }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.reply, '用户要求回显，我先确认格式……');
  assert.ok(data.body.choices, '响应体完整带回');
}));

test('/api/probe 200 但正文与思维链都为空时，状态与响应体如实带回', withServer(async (base, mock) => {
  mock(() => new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), { status: 200 }));
  const res = await fetch(`${base}/api/probe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: 'sk-ok' }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.reply, '');
  assert.equal(data.status, 200);
  assert.ok(data.body.choices, '有 choices 即代表通道连通，由前端给成功文案');
}));

test('/api/probe 多模态数组 content 拼接 text 段而非 [object Object]（QA-R1）', withServer(async (base, mock) => {
  mock(() => new Response(JSON.stringify({
    choices: [{ message: { content: [{ type: 'text', text: '你好' }, { type: 'text', text: '，戏造' }] } }],
  }), { status: 200 }));
  const res = await fetch(`${base}/api/probe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: 'sk-ok' }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.reply, '你好，戏造');
}));

test('/api/probe 思维链以孤立代理对结尾时不产生坏字符（码点安全截断）', withServer(async (base, mock) => {
  const long = '好'.repeat(130) + '😀'; // 截到 120 码元时恰好把 emoji 切成孤立代理对
  mock(() => new Response(JSON.stringify({
    choices: [{ message: { content: '', reasoning_content: long } }],
  }), { status: 200 }));
  const res = await fetch(`${base}/api/probe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey: 'sk-ok' }),
  });
  const data = await res.json();
  assert.equal(data.reply.length, 120);
  assert.ok(!/[\uD800-\uDBFF]$/.test(data.reply), '末尾不能是孤立高位代理对');
}));

// ---------- 产物删除（隔离的临时输出目录，不碰真实产物） ----------

test('DELETE /api/games：删除自家产物并从列表消失；非产物目录 / 穿越 / 未知名被拒', async () => {
  const { mkdtemp, mkdir, writeFile, rm, stat } = await import('node:fs/promises');
  const os = await import('node:os');
  const gamesTmp = await mkdtemp(path.join(os.tmpdir(), 's2g-games-'));
  const stateTmp = await mkdtemp(path.join(os.tmpdir(), 's2g-state-'));
  // 一个像样的产物：入口页 + 构建报告（含 projectId，供产物页「重新开发」回链）
  const g1 = path.join(gamesTmp, '游戏甲-20260101');
  await mkdir(g1, { recursive: true });
  await writeFile(path.join(g1, 'index.html'), '<html></html>', 'utf8');
  await writeFile(path.join(g1, 'build-report.json'), JSON.stringify({
    generator: 'story2game', generatedAt: '2026-01-01T00:00:00.000Z', projectId: 'p1', projectTitle: '工案一',
    plan: { title: '游戏甲' }, test: { pass: true },
  }), 'utf8');
  // 一个不像产物的目录：没有入口页也没有报告
  const stranger = path.join(gamesTmp, 'not-a-game');
  await mkdir(stranger, { recursive: true });
  await writeFile(path.join(stranger, 'readme.txt'), 'x', 'utf8');
  // 只有 index.html、没有游戏程序文件的手写网页目录：不算戏造产物，拒绝删除
  const webOnly = path.join(gamesTmp, 'plain-web');
  await mkdir(webOnly, { recursive: true });
  await writeFile(path.join(webOnly, 'index.html'), '<html></html>', 'utf8');
  // 名字含 % 的产物（QA-01）：列出/删除/试玩都要能用
  const pct = path.join(gamesTmp, '甲100%命中-20260101');
  await mkdir(pct, { recursive: true });
  await writeFile(path.join(pct, 'index.html'), '<html></html>', 'utf8');
  await writeFile(path.join(pct, 'game.js'), '// x', 'utf8');

  const server = createApp({ gamesDir: gamesTmp, stateDir: stateTmp });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    // 列表只认产物（stranger/plain-web 不出现），并带回 projectId
    const list = await (await fetch(`${base}/api/games`)).json();
    assert.equal(list.games.filter((g) => g.name !== '甲100%命中-20260101').length, 1);
    assert.equal(list.games.find((g) => g.name === '游戏甲-20260101').projectId, 'p1');
    assert.equal(list.games.find((g) => g.name === '游戏甲-20260101').projectTitle, '工案一');

    // 非产物目录 → 400 且原样保留（无入口页的；只有 index.html 无游戏程序的）
    assert.equal((await fetch(`${base}/api/games/not-a-game`, { method: 'DELETE' })).status, 400);
    assert.ok(await stat(stranger).then(() => true).catch(() => false), '非产物目录不能被删');
    assert.equal((await fetch(`${base}/api/games/plain-web`, { method: 'DELETE' })).status, 400);
    assert.ok(await stat(webOnly).then(() => true).catch(() => false), '纯网页目录不能被删');

    // 路径穿越 / 非法名 → 400（点开头、反斜杠、斜杠编码都按名称规则拒绝；safeJoin 兜底）
    assert.equal((await fetch(`${base}/api/games/${encodeURIComponent('.hidden')}`, { method: 'DELETE' })).status, 400);
    assert.equal((await fetch(`${base}/api/games/${encodeURIComponent('a\\b')}`, { method: 'DELETE' })).status, 400);
    assert.equal((await fetch(`${base}/api/games/${encodeURIComponent('../server.mjs')}`, { method: 'DELETE' })).status, 400);

    // 未知名 → 404
    assert.equal((await fetch(`${base}/api/games/nope`, { method: 'DELETE' })).status, 404);

    // 含 % 的产物名（QA-01/QA-05）：整链只解码一次——非法十六进制与合法 %XX 序列都要能删、能玩
    const playPct = await fetch(`${base}/play/game/${encodeURIComponent('甲100%命中-20260101')}/index.html`);
    assert.equal(playPct.status, 200, '含 % 的产物要能试玩');
    const delPct = await fetch(`${base}/api/games/${encodeURIComponent('甲100%命中-20260101')}`, { method: 'DELETE' });
    assert.equal(delPct.status, 200, '含 % 的产物要能删除');
    assert.ok(!(await stat(pct).then(() => true).catch(() => false)), '含 % 产物目录应被删除');

    // 字面 %25/%20 名 + 解码兄弟目录并存：必须删中字面名，绝不错靶（QA-05 的错靶删除回归）
    const lit = path.join(gamesTmp, 'lit%25name');
    const enc = path.join(gamesTmp, 'pair%20x');
    const dec = path.join(gamesTmp, 'pair x');
    for (const d of [lit, enc, dec]) {
      await mkdir(d, { recursive: true });
      await writeFile(path.join(d, 'index.html'), '<html></html>', 'utf8');
      await writeFile(path.join(d, 'game.js'), '// x', 'utf8');
    }
    const delLit = await fetch(`${base}/api/games/${encodeURIComponent('lit%25name')}`, { method: 'DELETE' });
    assert.equal(delLit.status, 200, '字面 %25 名要能删除');
    assert.ok(!(await stat(lit).then(() => true).catch(() => false)), '字面 %25 目录应被删除');
    const delEnc = await fetch(`${base}/api/games/${encodeURIComponent('pair%20x')}`, { method: 'DELETE' });
    assert.equal(delEnc.status, 200, '字面 %20 名要能删除');
    assert.ok(!(await stat(enc).then(() => true).catch(() => false)), '删的必须是字面 %20 目录');
    assert.ok(await stat(dec).then(() => true).catch(() => false), '解码同名兄弟目录（pair x）绝不能被错删');
    await rm(dec, { recursive: true, force: true });

    // 正常删除 → 200，目录消失，列表清空
    const del = await fetch(`${base}/api/games/${encodeURIComponent('游戏甲-20260101')}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    assert.equal((await del.json()).name, '游戏甲-20260101');
    assert.ok(!(await stat(g1).then(() => true).catch(() => false)), '产物目录应被删除');
    const list2 = await (await fetch(`${base}/api/games`)).json();
    assert.equal(list2.games.length, 0);
  } finally {
    server.close();
    await rm(gamesTmp, { recursive: true, force: true });
    await rm(stateTmp, { recursive: true, force: true });
  }
});
