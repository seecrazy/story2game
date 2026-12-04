import test from 'node:test';
import assert from 'node:assert/strict';
import { callChat, extractJson } from '../public/app/llm.js';

/** mock 本地网关：捕获转发 payload，按脚本应答 */
function withMock(handlers, fn) {
  const realFetch = globalThis.fetch;
  const captured = [];
  globalThis.fetch = async (url, init) => {
    const payload = JSON.parse(init.body);
    captured.push(payload);
    const h = handlers.shift();
    if (!h) throw new Error('no more mocks');
    return h(payload);
  };
  return Promise.resolve(fn(captured)).finally(() => (globalThis.fetch = realFetch));
}

test('callChat 默认禁用思考并透传模型/密钥（思考型模型修复层1）', async () => {
  await withMock([
    (payload) => {
      assert.equal(payload.thinking?.type, 'disabled');
      assert.equal(payload.model, 'glm-4.6');
      assert.equal(payload.apiKey, undefined, '密钥不应重复出现在报文里（网关负责鉴权头）');
      return new Response(JSON.stringify({ body: { choices: [{ message: { content: '正文' } }] } }), { status: 200 });
    },
  ], async (captured) => {
    const text = await callChat({ messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(text, '正文');
    assert.equal(captured.length, 1);
  });
});

test('正文为空时回退返回 reasoning_content（修复层2，交由 JSON 抽取兜底）', async () => {
  const reasoningJson = '让我想想……用户要 JSON，我应该输出：{"title":"火眼","logline":"三打"}。好，输出完成。';
  await withMock([
    () => new Response(JSON.stringify({
      body: { choices: [{ message: { content: '', reasoning_content: reasoningJson } }] },
    }), { status: 200 }),
  ], async () => {
    const text = await callChat({ messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(text, reasoningJson);
    // 关键断言：抽取器能从思维链里抠出合法 JSON——管线因此可用
    assert.deepEqual(extractJson(text), { title: '火眼', logline: '三打' });
  });
});

test('正文与思维链都为空才抛人话错误', async () => {
  await withMock([
    () => new Response(JSON.stringify({ body: { choices: [{ message: { content: '' } }] } }), { status: 200 }),
  ], async () => {
    await assert.rejects(
      () => callChat({ messages: [{ role: 'user', content: 'hi' }] }),
      /上游没有返回任何内容/,
    );
  });
});
