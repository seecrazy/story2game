// 戏造 story2game — 本地网关、静态服务与后台作业
// 职责：静态文件服务 + LLM 代理（浏览器 → 本地 → 上游）+ 后台开发作业（智能体自己设计/开发/测试游戏）
//       + 环境检测（技术栈可用性，含 Cocos Creator）+ 链接抓取 + 生成产物的试玩。
// 零依赖，Node >= 18（内置 fetch / http / vm）。
import http from 'node:http';
import { readFile, stat, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { callUpstream, resolveLlm, probeLlm, redact } from './server/llm.mjs';
import { fetchPage, FetchError } from './server/fetcher.mjs';
import { createSettings, DEFAULT_STATE_DIR, DEFAULT_GAMES_DIR, validateOutputDir } from './server/settings.mjs';
import { detectEnv, invalidateEnvCache } from './server/env.mjs';
import { JobManager, JobError } from './server/jobs.mjs';
import { runAgent, AgentError } from './server/agent.mjs';
import { stackOf } from './public/app/prompts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 4173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.bat': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.xml': 'application/xml; charset=utf-8',
};

// ---------- 基础工具 ----------

function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        // 超限：停止缓存并静默排空剩余数据，让 413 响应能完整送达
        chunks.length = 0;
        req.removeAllListeners('data');
        req.on('data', () => {});
        resolve({ tooLarge: true });
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve({ text: Buffer.concat(chunks).toString('utf8') }));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (raw.tooLarge) throw Object.assign(new Error('请求体超过 8MB 上限；请缩短原稿后重试。'), { status: 413 });
  try {
    return JSON.parse(raw.text);
  } catch {
    throw Object.assign(new Error('请求体不是合法 JSON'), { status: 400 });
  }
}

function sendJson(res, status, obj) {
  const buf = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
  });
  res.end(buf);
}

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

/** 路径必须落在 root 之内（拼接后再比对，杜绝 ../ 与前缀混淆） */
function safeJoin(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  const target = path.normalize(path.join(root, decoded));
  return target === root || target.startsWith(root + path.sep) ? target : null;
}

async function sendFile(res, file, extraHeaders = {}) {
  try {
    const st = await stat(file);
    if (!st.isFile()) throw new Error('not a file');
    const buf = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': buf.length,
      // 开发期禁缓存，避免改了 JS 浏览器仍用旧版
      'Cache-Control': 'no-store',
      ...extraHeaders,
    });
    res.end(buf);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
}

const serveStatic = (res, pathname) => sendFile(res, safeJoin(PUBLIC_DIR, pathname) || path.join(PUBLIC_DIR, '__none__'));

/** 应用自身的目录清单（不对外暴露任意路径浏览，只返回文件夹名） */
async function listGames(gamesDir) {
  let names;
  try {
    names = await readdir(gamesDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const d of names) {
    if (!d.isDirectory() || d.name.startsWith('_') || d.name.startsWith('.')) continue;
    const dir = path.join(gamesDir, d.name);
    // 列表与删除同一套「像戏造产物」的判定：列出来的就必须是管得到的
    if (!(await looksLikeGame(dir))) continue;
    const entry = (await exists(path.join(dir, 'index.html'))) ? 'index.html'
      : (await exists(path.join(dir, 'build', 'web-mobile', 'index.html'))) ? 'build/web-mobile/index.html' : '';
    if (!entry) continue;
    let info = {};
    try { info = JSON.parse(await readFile(path.join(dir, 'build-report.json'), 'utf8')); } catch { /* 没有报告 */ }
    out.push({
      name: d.name, dir, entry, title: info.plan?.title || d.name, stack: info.stack || '', kind: info.kind || '',
      generatedAt: info.generatedAt || '', testPassed: Boolean(info.test?.pass),
      projectId: info.projectId || '', projectTitle: info.projectTitle || '',
    });
  }
  return out.sort((a, b) => (b.generatedAt || b.name).localeCompare(a.generatedAt || a.name)).slice(0, 100);
}

/** URL 段安全解码：解码失败返回原文（后续按不存在处理） */
function safeDecode(seg) {
  try { return decodeURIComponent(seg); } catch { return seg; }
}

/** 把产物名解析成 gamesDir 下的真实目录：与 readdir 实名逐字比对。
 *  入参必须是「已解码一次」的名字（URL 边界处解码，这里绝不再解码）——
 *  含 % 的字面名能对上，含 %XX 序列的名字不会二次展开去错靶兄弟目录，穿越片段永远对不上 dirent。 */
async function resolveGameDir(gamesDir, name) {
  let entries;
  try {
    entries = await readdir(gamesDir, { withFileTypes: true });
  } catch {
    return null;
  }
  const hit = entries.find((d) => d.isDirectory() && d.name === name);
  return hit ? path.join(gamesDir, hit.name) : null;
}

/** 该目录像不像戏造产物：构建报告带 generator 标记，或有入口页且带游戏程序文件 */
async function looksLikeGame(dir) {
  const report = path.join(dir, 'build-report.json');
  if (await exists(report)) {
    try {
      const info = JSON.parse(await readFile(report, 'utf8'));
      if (info.generator === 'story2game') return true;
    } catch { /* 报告坏了继续看标志文件 */ }
  }
  return (await exists(path.join(dir, 'index.html')) || await exists(path.join(dir, 'build', 'web-mobile', 'index.html')))
    && (await exists(path.join(dir, 'game.js')) || await exists(path.join(dir, 'kernel.js')));
}

/** 删除产物：只删 gamesDir 下实名存在、且看起来是戏造产物的目录。
 *  name 由路由层解码一次后传入——本函数与 resolveGameDir 都不再解码，杜绝多重展开错靶。 */
async function deleteGame(gamesDir, name) {
  // 明确非法的名字直接 400（点开头/分隔符/保留字符永远不可能是产物目录名）
  if (!name || name.startsWith('.') || name.startsWith('_') || /[\\/:*?"<>|]/.test(name)) {
    throw fail('非法的产物名', 400);
  }
  const dir = await resolveGameDir(gamesDir, name);
  if (!dir) throw fail('产物不存在', 404);
  if (!(await looksLikeGame(dir))) throw fail('该目录不像戏造产物，已拒绝删除', 400);
  await rm(dir, { recursive: true });
  return dir;
}

async function exists(p) {
  try { await stat(p); return true; } catch { return false; }
}

// ---------- 应用 ----------

/**
 * @param {{ stateDir?: string, gamesDir?: string, publicDir?: string, concurrency?: number, run?: Function, env?: Function }} opts
 *   测试时可注入临时目录与假的执行体
 */
export function createApp(opts = {}) {
  const stateDir = opts.stateDir || DEFAULT_STATE_DIR;
  const settings = createSettings({ stateDir });
  if (opts.gamesDir) {
    // 测试或命令行指定了输出目录：覆盖默认值
    const origGet = settings.get.bind(settings);
    settings.get = async () => ({ ...(await origGet()), gamesDir: opts.gamesDir });
  }
  const gamesDirOf = async () => (opts.gamesDir || (await settings.get()).gamesDir || DEFAULT_GAMES_DIR);
  const envOf = async (spec) => detectEnv({ ...(await settings.get()), cocosPath: spec?.cocosPath || (await settings.get()).cocosPath });
  const jobs = new JobManager({
    stateDir,
    concurrency: opts.concurrency ?? 2,
    run: opts.run || ((job, io) => runAgent(job, io, { env: opts.env || envOf, settings })),
  });

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const p = url.pathname;
      const method = req.method;

      // ---- LLM 网关 ----
      if (method === 'POST' && p === '/api/chat') return await handleChat(req, res);
      if (method === 'POST' && p === '/api/probe') return await handleProbe(req, res);

      // ---- 环境 / 设置 ----
      if (method === 'GET' && p === '/api/health') {
        return sendJson(res, 200, {
          ok: true, name: 'story2game', hasEnvKey: Boolean(process.env.S2G_API_KEY), envModel: process.env.S2G_MODEL || null, envBaseUrl: process.env.S2G_BASE_URL || null,
          jobs: { running: jobs.running, queued: jobs.queue.length },
        });
      }
      if (method === 'GET' && p === '/api/env') {
        return sendJson(res, 200, { env: await envOf({}), settings: await settings.get() });
      }
      if (method === 'POST' && p === '/api/env/settings') {
        const body = await readJson(req);
        const next = await settings.update({ gamesDir: body.gamesDir, cocosPath: body.cocosPath });
        invalidateEnvCache();
        return sendJson(res, 200, { ok: true, settings: next, env: await envOf({}) });
      }

      // ---- 链接抓取 ----
      if (method === 'POST' && p === '/api/fetch') {
        const body = await readJson(req);
        if (!body.url) throw fail('请提供链接');
        // 链接不合法 / 内网地址 / 站点 404 / 没有正文：都是用户侧问题，按 400 带回原因
        const page = await fetchPage(String(body.url)).catch((err) => {
          throw err instanceof FetchError ? fail(err.message, 400) : err;
        });
        return sendJson(res, 200, { ok: true, url: page.url, title: page.title, text: page.text, metaText: page.metaText, chars: page.text.length, truncated: page.truncated, charset: page.charset });
      }

      // ---- 后台开发作业 ----
      if (p === '/api/jobs' && method === 'GET') return sendJson(res, 200, { jobs: jobs.list() });
      if (p === '/api/jobs' && method === 'POST') {
        await jobs.ready;
        const body = await readJson(req);
        const project = body.project;
        if (!project || typeof project !== 'object' || typeof project.title !== 'string' || !project.title.trim()) throw fail('工案缺少标题');
        const hasSource = Boolean(String(project.source || '').trim() || project.sourceUrl);
        if (!hasSource && !(project.analysis && project.gdd)) throw fail('没有原稿：请先粘贴正文或提供链接');
        if (body.stack && body.stack !== 'auto') {
          const st = stackOf(body.stack);
          if (!st) throw fail(`未知技术栈：${body.stack}`);
        }
        const llm = resolveLlm(body.llm || {});
        if (!llm.apiKey) throw fail('缺少 API Key：请在「设置」里填写后再发起开发', 401);
        let gamesDir;
        if (body.gamesDir) {
          const err = await validateOutputDir(body.gamesDir, stateDir);
          if (err) throw fail(err);
          gamesDir = path.resolve(String(body.gamesDir).trim());
        }
        const job = jobs.create({
          projectId: String(body.projectId || project.id || ''),
          title: project.title.trim(),
          stack: body.stack || 'auto',
          cocosPath: body.cocosPath || '',
          gamesDir,
          llm,
          project: { ...project, source: String(project.source || '').slice(0, 400000) },
        });
        return sendJson(res, 200, { job });
      }
      const jobMatch = /^\/api\/jobs\/([\w-]+)(\/cancel)?$/.exec(p);
      if (jobMatch && method === 'GET') {
        await jobs.ready;
        const job = jobs.get(jobMatch[1]);
        if (!job) throw fail('作业不存在', 404);
        const from = Number(url.searchParams.get('log') || 0);
        return sendJson(res, 200, { job: jobs.view(job, { logFrom: Number.isInteger(from) ? from : 0 }), now: Date.now() });
      }
      if (jobMatch && jobMatch[2] && method === 'POST') {
        await jobs.ready;
        return sendJson(res, 200, { job: jobs.cancel(jobMatch[1]) });
      }

      // ---- 产物目录 ----
      if (method === 'GET' && p === '/api/games') return sendJson(res, 200, { gamesDir: await gamesDirOf(), games: await listGames(await gamesDirOf()) });
      const delGame = /^\/api\/games\/([^/]+)$/.exec(p);
      if (delGame && method === 'DELETE') {
        const name = safeDecode(delGame[1]);
        const dir = await deleteGame(await gamesDirOf(), name);
        return sendJson(res, 200, { ok: true, name, dir });
      }

      // ---- 试玩：作业产物 / 目录里的历史产物 ----
      const playJob = /^\/play\/by-job\/([\w-]+)\/(.*)$/.exec(p);
      if (playJob && method === 'GET') {
        const job = jobs.get(playJob[1]);
        if (!job || !job.outDir) throw fail('该作业还没有产物', 404);
        return sendFile(res, safeJoin(job.outDir, playJob[2]) || path.join(job.outDir, '__none__'), playHeaders(req));
      }
      const playDir = /^\/play\/game\/([^/]+)\/(.*)$/.exec(p);
      if (playDir && method === 'GET') {
        const root = await gamesDirOf();
        // 产物目录用 readdir 实名比对（含 % 的名字不再被二次解码弄丢），其下文件仍走 safeJoin
        const gameDir = await resolveGameDir(root, safeDecode(playDir[1]));
        return sendFile(res, gameDir ? (safeJoin(gameDir, playDir[2]) || path.join(root, '__none__')) : path.join(root, '__none__'), playHeaders(req));
      }

      if (method === 'GET') return serveStatic(res, p === '/' ? '/index.html' : p);
      res.writeHead(405);
      res.end('Method Not Allowed');
    } catch (err) {
      sendJson(res, err.status || 500, { error: { message: err.status ? err.message : `网关内部错误：${err.message}` } });
    }
  });

  /**
   * 试玩页面的安全响应头。
   * 生成的游戏与主应用同源，而 API Key 存在该源的 localStorage 里；CSP 的 sandbox 让游戏页运行在不透明源下，
   * 读不到主应用的存储，也发不出表单。内核版游戏是纯静态的，连网络也一并禁掉；
   * Cocos 构建产物需要用 fetch 取自己的资源包，所以放行对本站源的请求。
   */
  function playHeaders(req) {
    const origin = `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
    const common = 'base-uri \'none\'; form-action \'none\'; frame-ancestors \'self\'';
    return {
      'Content-Security-Policy': `sandbox allow-scripts allow-pointer-lock; default-src 'none'; script-src ${origin} 'unsafe-inline' 'unsafe-eval' blob:; style-src ${origin} 'unsafe-inline'; img-src ${origin} data: blob:; font-src ${origin} data:; connect-src ${origin}; media-src ${origin}; worker-src blob:; ${common}`,
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
    };
  }
}

/** /api/chat：浏览器 → 本地网关 → 上游。密钥只经内存转发，不落盘。 */
async function handleChat(req, res) {
  const input = await readJson(req);
  const { baseUrl, apiKey, model } = resolveLlm(input);
  if (!apiKey) {
    return sendJson(res, 401, { error: { message: '缺少 API Key：请在「设置」中填写，或以 S2G_API_KEY 环境变量启动服务。' } });
  }
  if (!Array.isArray(input.messages) || !input.messages.length) throw fail('messages 不能为空');
  const out = await callUpstream({ baseUrl, apiKey, model, messages: input.messages, temperature: input.temperature, maxTokens: input.maxTokens, thinking: input.thinking });
  return sendJson(res, out.status === 0 ? 502 : out.status, { status: out.status, model, body: out.body });
}

/** /api/probe：连接测试。必须读取响应体并带回模型的实际回复片段。 */
async function handleProbe(req, res) {
  let input = {};
  try { input = await readJson(req); } catch { /* 允许空体，走环境变量 */ }
  const { baseUrl, apiKey, model } = resolveLlm(input);
  if (!apiKey) throw fail('缺少 API Key，无法探活。', 401);
  const out = await probeLlm({ baseUrl, apiKey, model });
  return sendJson(res, out.status === 0 ? 502 : out.status, out);
}

// 直接运行时才监听；被测试 import 时不占端口
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createApp().listen(PORT, '127.0.0.1', () => {
    console.log(`[戏造] 已就绪 → http://127.0.0.1:${PORT}`);
  });
}

export { redact, FetchError, JobError, AgentError, MIME };
