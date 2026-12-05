// 打包、链接抓取、环境检测与设置：产物落到目录；链接只抓公网网页；输出目录有校验
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageWeb } from '../server/package.mjs';
import { fetchPage, htmlToText, normalizeUrl, FetchError } from '../server/fetcher.mjs';
import { detectEnv, invalidateEnvCache } from '../server/env.mjs';
import { createSettings, validateOutputDir, DEFAULT_GAMES_DIR } from '../server/settings.mjs';
import { STACKS } from '../public/app/prompts.js';
import { EXAMPLE_GAME_SRC } from '../public/app/prompts.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const exists = async (p) => { try { await stat(p); return true; } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 服务端关闭后可能还有一次异步落盘在途：删目录时重试几次
async function rmRetry(dir) {
  for (let i = 0; i < 8; i++) {
    try { await rm(dir, { recursive: true, force: true }); return; } catch { await sleep(150); }
  }
}
const tmp = async (prefix) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  return { dir, cleanup: () => rmRetry(dir) };
};
const project = { id: 'p-baigujing', title: '三打白骨精', sourceType: 'novel', chosenType: '动作 · 识破', references: [{ name: '哈迪斯' }] };
const plan = {
  title: '火眼·拾妖', goal: '收集灵珠', perspective: 'top-down', view: '2d', controls: ['WASD 移动'], mechanics: ['m'], win: 'w', lose: 'l',
};
const report = { pass: true, summary: '通过 8 项检查', checks: [{ id: 'lint', ok: true, note: '无' }], warnings: [] };

test('packageWeb：Web 3D 产物齐全，index.html 能自举，报告写明技术栈与选型理由', async () => {
  const { dir, cleanup } = await tmp('s2g-pkg-');
  try {
    const out = await packageWeb({
      outDir: dir, stack: 'web-3d', gameCode: EXAMPLE_GAME_SRC, project, plan: { ...plan, perspective: 'tp', view: '3d' },
      sourceMeta: { url: 'https://example.com/a', title: '第一章', chars: 100 }, testReport: report, references: project.references,
      attempts: 2, stackReason: '模型选择：立体场景表现力最好',
    });
    assert.deepEqual(out, { entry: 'index.html', launch: 'start.bat' });
    for (const f of ['index.html', 'kernel.js', 'view-3d.js', 'view-2d.js', 'three.min.js', 'game.js', 'start.bat', 'README.md', 'GAME-DESIGN.md', 'build-report.json']) {
      assert.ok(await exists(path.join(dir, f)), `缺 ${f}`);
    }
    const html = await readFile(path.join(dir, 'index.html'), 'utf8');
    assert.match(html, /<script src="three\.min\.js"><\/script>/);
    assert.match(html, /<script src="game\.js"><\/script>/);
    assert.match(html, /S2G\.boot\(/);
    // 页面引入的脚本必须恰好是随包产出的那些 JS：少引一个就是黑屏（内核曾因此没被加载）
    const shipped = (await readdir(dir)).filter((f) => f.endsWith('.js')).sort();
    const loadOrder = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
    assert.deepEqual([...loadOrder].sort(), shipped);
    assert.ok(loadOrder.indexOf('kernel.js') < loadOrder.indexOf('game.js'), '内核必须先于游戏程序加载');
    assert.ok(loadOrder.indexOf('three.min.js') < loadOrder.indexOf('view-3d.js'), 'three 必须先于 3D 视图加载');
    const gameJs = await readFile(path.join(dir, 'game.js'), 'utf8');
    assert.match(gameJs, /'use strict'/);
    assert.match(gameJs, /globalThis\.GAME = \{/);
    const info = JSON.parse(await readFile(path.join(dir, 'build-report.json'), 'utf8'));
    assert.equal(info.stack, 'Web 3D（Three.js）');
    assert.equal(info.stackReason, '模型选择：立体场景表现力最好');
    assert.equal(info.test.pass, true);
    assert.equal(info.attempts, 2);
    assert.equal(info.projectId, 'p-baigujing');   // 产物页「重新开发」靠它回链工案
    assert.equal(info.projectTitle, '三打白骨精');
    assert.match(await readFile(path.join(dir, 'README.md'), 'utf8'), /经过 2 轮「测试 → 修复」/);
    assert.match(await readFile(path.join(dir, 'GAME-DESIGN.md'), 'utf8'), /《哈迪斯》/);
  } finally {
    await cleanup();
  }
});

test('packageWeb：Web 2D 不带 three.js 与 3D 视图', async () => {
  const { dir, cleanup } = await tmp('s2g-pkg2d-');
  try {
    await packageWeb({ outDir: dir, stack: 'web-2d', gameCode: EXAMPLE_GAME_SRC, project, plan, testReport: report, attempts: 1 });
    assert.ok(await exists(path.join(dir, 'view-2d.js')));
    assert.equal(await exists(path.join(dir, 'three.min.js')), false);
    assert.equal(await exists(path.join(dir, 'view-3d.js')), false);
    const html = await readFile(path.join(dir, 'index.html'), 'utf8');
    assert.match(html, /S2G\.createView2D/);
    const shipped = (await readdir(dir)).filter((f) => f.endsWith('.js')).sort();
    const loadOrder = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
    assert.deepEqual([...loadOrder].sort(), shipped);
    assert.deepEqual(loadOrder[0], 'kernel.js');
  } finally {
    await cleanup();
  }
});

// ---------- 链接抓取 ----------

test('normalizeUrl：补协议、只收 http/https、拒绝带账号密码的链接', () => {
  assert.equal(normalizeUrl('example.com/a?b=1').href, 'https://example.com/a?b=1');
  assert.equal(normalizeUrl(' http://example.com ').href, 'http://example.com/');
  assert.equal(normalizeUrl('example.com:8080/x').href, 'https://example.com:8080/x', '主机加端口不是协议');
  for (const [input, code] of [['', 'empty'], ['ftp://example.com/x', 'invalid'], ['javascript:alert(1)', 'invalid'], ['not a url at all', 'invalid'], ['https://u:p@example.com', 'invalid']]) {
    assert.throws(() => normalizeUrl(input), (e) => e instanceof FetchError && e.code === code, input);
  }
});

test('htmlToText：去脚本样式、解实体、块级标签转换行、保留标题与简介', () => {
  const html = `<!doctype html><html><head><title>第一章 &middot; 山高 &amp; 路远</title>
    <meta name="description" content="取经路上的第一难&hellip;">
    <style>.a{color:red}</style><script>var x = "<p>不该出现</p>";</script></head>
    <body><nav>目录 登录</nav><h1>第一章</h1><p>山高路远，&lt;坑&gt;&nbsp;水深。</p><p>三藏勒马&nbsp;&nbsp;道。</p>
    <!-- 注释 --><script>track()</script><footer>版权</footer></body></html>`;
  const r = htmlToText(html);
  assert.equal(r.title, '第一章 · 山高 & 路远');
  assert.deepEqual(r.metaText, ['取经路上的第一难…']);
  // 页面标题留在正文第一行（给模型的上下文），导航 / 脚本 / 样式 / 注释 / 页脚都不进正文
  assert.equal(r.text, '第一章 · 山高 & 路远\n第一章\n山高路远，<坑> 水深。\n三藏勒马 道。');
});

test('fetchPage：本机 / 内网地址一律拒绝，不发请求', async () => {
  const real = globalThis.fetch;
  let called = 0;
  globalThis.fetch = async () => { called++; return new Response('x'); };
  try {
    for (const url of ['http://127.0.0.1:4173/x', 'http://localhost/x', 'http://192.168.1.8/', 'http://10.0.0.5/', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/']) {
      await assert.rejects(() => fetchPage(url), (e) => e instanceof FetchError && e.code === 'private', url);
    }
    assert.equal(called, 0, '被拒绝的链接不应发出任何请求');
  } finally {
    globalThis.fetch = real;
  }
});

test('fetchPage：网页正文被抽成文本；空页面与非网页类型给出可读错误', async () => {
  const real = globalThis.fetch;
  const reply = (body, headers = {}) => async () => new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
  try {
    globalThis.fetch = reply('<html><head><title>白虎岭</title></head><body><p>' + '山高路远，坑水深。'.repeat(10) + '</p></body></html>');
    const page = await fetchPage('https://example.com/ch1');
    assert.equal(page.title, '白虎岭');
    assert.match(page.text, /山高路远/);
    assert.equal(page.charset, 'utf-8');
    assert.equal(page.truncated, false);
    assert.equal(page.url, 'https://example.com/ch1');
    // 正文超长：截到上限并如实标记
    globalThis.fetch = reply('<p>' + '字'.repeat(13000) + '</p>');
    const long = await fetchPage('https://example.com/long', { maxChars: 1000 });
    assert.equal(long.truncated, true);
    assert.ok(long.text.length < 1100 && /已截断/.test(long.text));

    // GBK 老站：响应头带 charset 时按它解码（c9bd = 山，b8df = 高）。有的运行时不认 gbk 标签，
    // 解码器候选列表会自动换到它的超集 gb18030——正文一样正确
    const gbk = Buffer.from([0x3c, 0x70, 0x3e, ...Array.from({ length: 12 }, () => [0xc9, 0xbd, 0xb8, 0xdf]).flat(), 0x3c, 0x2f, 0x70, 0x3e]);
    globalThis.fetch = reply(gbk, { 'content-type': 'text/html; charset=gbk' });
    const old = await fetchPage('https://example.com/gbk');
    assert.ok(['gbk', 'gb18030'].includes(old.charset), `用了意料之外的解码器：${old.charset}`);
    assert.match(old.text, /山高/);

    globalThis.fetch = reply('<html><body><p>短</p></body></html>');
    await assert.rejects(() => fetchPage('https://example.com/empty'), (e) => e.code === 'empty' && /页面没有可读正文/.test(e.message));

    globalThis.fetch = reply('x', { 'content-type': 'video/mp4' });
    await assert.rejects(() => fetchPage('https://example.com/v.mp4'), (e) => e.code === 'type');

    globalThis.fetch = async () => new Response('nope', { status: 404 });
    await assert.rejects(() => fetchPage('https://example.com/404'), (e) => e.code === 'http' && /HTTP 404/.test(e.message));

    globalThis.fetch = async () => { throw Object.assign(new Error('getaddrinfo ENOTFOUND nope.invalid'), { cause: { code: 'ENOTFOUND' } }); };
    await assert.rejects(() => fetchPage('https://nope.invalid/'), (e) => e.code === 'network' && /ENOTFOUND/.test(e.message));

    // 超时：服务端一直不回，归一化为 timeout
    globalThis.fetch = async (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
    await assert.rejects(() => fetchPage('https://example.com/slow', { timeoutMs: 200 }), (e) => e.code === 'timeout');
  } finally {
    globalThis.fetch = real;
  }
});

test('fetchPage：跟随页面内的脚本跳转（站点换域名），跳到内网则拒绝；识别反爬 / 人机验证页', async () => {
  const real = globalThis.fetch;
  const page = (body) => async () => new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
  const article = '<p>' + '山高路远，坑水深。'.repeat(10) + '</p>';
  try {
    // 古诗文网式：200 + 一句 location.href 跳到新域名
    const seen = [];
    globalThis.fetch = async (url) => { seen.push(String(url)); return page(seen.length === 1 ? "<script>window.location.href='https://new.example.com/a.aspx';</script>" : article)(); };
    const followed = await fetchPage('https://old.example.com/a.aspx');
    assert.equal(followed.url, 'https://new.example.com/a.aspx');
    assert.match(followed.text, /山高路远/);
    assert.deepEqual(seen, ['https://old.example.com/a.aspx', 'https://new.example.com/a.aspx']);

    // 相对地址的跳转也能解析；跳转目标落在内网 → 拒绝，且不再发第二个请求
    seen.length = 0;
    globalThis.fetch = async (url) => { seen.push(String(url)); return page(seen.length === 1 ? "<script>location.replace('/zh/ch1');</script>" : article)(); };
    assert.equal((await fetchPage('https://old.example.com/zh/')).url, 'https://old.example.com/zh/ch1');
    let calls = 0;
    globalThis.fetch = async () => { calls++; return page("<script>location.href='http://127.0.0.1:8080/admin';</script>")(); };
    await assert.rejects(() => fetchPage('https://evil.example.com/'), (e) => e.code === 'private' && /跳转到了本机或内网/.test(e.message));
    assert.equal(calls, 1);
    // 互相跳来跳去：最多两跳就收手
    globalThis.fetch = async () => page("<script>location.href='https://a.example.com/next';</script>")();
    await assert.rejects(() => fetchPage('https://a.example.com/'), (e) => e.code === 'http' && /跳转次数过多/.test(e.message));

    // 人机验证页：说出真实原因，而不是把验证页当正文
    globalThis.fetch = page('<title>Chinese Text Project</title><p>Checking the security of your connection... Attention researchers: ' + 'x'.repeat(900) + '</p>');
    await assert.rejects(() => fetchPage('https://ctext.example.org/1'), (e) => e.code === 'blocked' && /人机验证/.test(e.message));
    // 正文里恰好出现「安全验证」不算：整页是长篇正文、且不是开门见山，就当正常页面
    globalThis.fetch = page('<p>' + '话说唐僧师徒四人西行，一路平安无事。'.repeat(60) + '行至山前，忽见一块石碑，上书安全验证四字。' + '又走了许多路。'.repeat(60) + '</p>');
    const novel = await fetchPage('https://novel.example.com/1');
    assert.match(novel.text, /安全验证/);
  } finally {
    globalThis.fetch = real;
  }
});

// ---------- 环境与设置 ----------

test('detectEnv：注册表里的技术栈都在快照里；纯 Web 栈恒为可用；Cocos 如实报告', async () => {
  invalidateEnvCache();
  const env = await detectEnv({});
  assert.deepEqual(env.stacks.map((s) => s.id), STACKS.map((s) => s.id));
  for (const s of env.stacks) {
    assert.ok(s.fit && s.brief && s.detail && s.tech, `${s.id} 快照缺说明字段`);
    assert.ok(Array.isArray(s.perspectives));
  }
  assert.equal(env.stacks.find((s) => s.id === 'web-3d').available, true);
  assert.equal(env.stacks.find((s) => s.id === 'web-2d').available, true);
  const cocos = env.stacks.find((s) => s.id === 'cocos-creator');
  assert.equal(cocos.available, Boolean(env.cocos.available));
  assert.equal(typeof env.cocos.available, 'boolean');
  // 指向一个不存在的路径：只是「没检测到」，不能因此报错或误报版本
  invalidateEnvCache();
  const none = await detectEnv({ cocosPath: path.join(ROOT, '__no_such_dir__', 'CocosCreator.exe') });
  const cocosNone = none.stacks.find((s) => s.id === 'cocos-creator');
  assert.equal(typeof cocosNone.available, 'boolean');
  assert.equal(none.cocos.version === '' || /^\d+\.\d+\.\d+$/.test(none.cocos.version), true, '版本号要么为空要么是语义化版本');
});

test('validateOutputDir：相对路径 / 磁盘根 / 源码目录被拒绝，可写的绝对目录通过', async () => {
  assert.match(await validateOutputDir('games/out'), /绝对路径/);
  assert.match(await validateOutputDir(path.parse(ROOT).root), /磁盘根目录/);
  assert.match(await validateOutputDir(path.join(ROOT, 'public', 'x')), /源码目录/);
  assert.match(await validateOutputDir(path.join(ROOT, 'server')), /源码目录/);
  assert.match(await validateOutputDir('   '), /不能为空/);
  const { dir, cleanup } = await tmp('s2g-dir-');
  try {
    const sub = path.join(dir, '新游戏');
    assert.equal(await validateOutputDir(sub), null, '不存在的子目录会被创建');
    assert.ok(await exists(sub));
  } finally {
    await cleanup();
  }
});

test('设置：输出目录落盘到状态目录，密钥永远不写进去', async () => {
  const { dir, cleanup } = await tmp('s2g-cfg-');
  try {
    const settings = createSettings({ stateDir: path.join(dir, 'state') });
    assert.equal((await settings.get()).gamesDir, DEFAULT_GAMES_DIR, '没配置过就是默认目录');
    const next = await settings.update({ gamesDir: path.join(dir, 'out'), cocosPath: ' D:/cocos/CocosCreator.exe ' });
    assert.equal(next.gamesDir, path.join(dir, 'out'));
    assert.equal(next.cocosPath, 'D:/cocos/CocosCreator.exe');
    await assert.rejects(() => settings.update({ gamesDir: 'relative/x' }), /绝对路径/);
    // 新实例从盘上读回
    assert.equal((await createSettings({ stateDir: path.join(dir, 'state') }).get()).gamesDir, path.join(dir, 'out'));
    const raw = await readFile(path.join(dir, 'state', 'config.json'), 'utf8');
    assert.ok(!/api?key/i.test(raw), '设置文件里不能出现 API Key');
    await settings.update({ cocosPath: '' });
    assert.equal((await settings.get()).cocosPath, '', '允许清空');
  } finally {
    await cleanup();
  }
});
