import test from 'node:test';
import assert from 'node:assert/strict';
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

test('/api/game/write 写入游戏目录并返回 URL 与绝对路径', withServer(async (base) => {
  const { dirname } = await import('node:path');
  const html = '<!DOCTYPE html><html><body>game</body></html>';
  const res = await fetch(`${base}/api/game/write`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: 'qa-write-test', html }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.url, '/games/qa-write-test/index.html');
  // 产物可被静态服务取回
  const served = await fetch(`${base}/games/qa-write-test/index.html`);
  assert.equal(served.status, 200);
  assert.match(await served.text(), /game/);
  assert.ok(data.dir.endsWith('qa-write-test'));
  // 清理
  const { rm } = await import('node:fs/promises');
  await rm(data.dir, { recursive: true, force: true });
  assert.ok(!dirname(data.dir).includes('..'));
}));

test('/api/game/write 拒绝路径注入与非法内容', withServer(async (base) => {
  const bad1 = await fetch(`${base}/api/game/write`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: '../evil', html: '<!DOCTYPE html><html></html>' }),
  });
  assert.equal(bad1.status, 400);
  const bad2 = await fetch(`${base}/api/game/write`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: 'ok-id', html: '<html>没有 DOCTYPE</html>' }),
  });
  assert.equal(bad2.status, 400);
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
