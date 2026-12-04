// 戏造 story2game — 本地网关与静态服务器
// 职责：静态文件服务 + 把浏览器对 LLM 的请求代理到用户配置的 OpenAI 兼容端点。
// 零依赖，Node >= 18（使用内置 fetch / http）。
import http from 'node:http';
import { readFile, stat, writeFile, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

// ---------- LLM 网关 ----------

/** 规整上游地址：容忍带/不带尾斜杠、带或不带 /chat/completions 的粘贴习惯 */
function endpointOf(baseUrl) {
  let url = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  if (!/\/chat\/completions$/.test(url)) url += '/chat/completions';
  return url;
}

/**
 * 调用上游 chat completions。无论成败都读取并返回响应体，
 * 让前端能展示上游的真实错误信息（探活/排错必需，不允许只看状态码）。
 */
async function callUpstream({ baseUrl, apiKey, model, messages, temperature, maxTokens, thinking }) {
  const url = endpointOf(baseUrl);
  const payload = {
    model,
    messages,
    temperature: typeof temperature === 'number' ? temperature : 0.7,
  };
  if (Number.isFinite(maxTokens)) payload.max_tokens = maxTokens;
  // 思考开关透传（智谱系原生支持 disabled；不支持的 OpenAI 兼容端点会忽略未知字段）
  if (thinking) payload.thinking = thinking;

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    // 网络层失败：DNS / TLS / 拒绝连接等，归一化为统一结构
    return { status: 0, body: { error: { message: `无法连接上游：${err.message}` } } };
  }

  const text = await res.text(); // 永远读响应体
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { error: { message: text.slice(0, 800) || `上游返回非 JSON（HTTP ${res.status}）` } };
  }
  return { status: res.status, body };
}

function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        // 超限：停止缓存并静默排空剩余数据，让 413 响应能完整送达
        // （直接 destroy 会重置共享 socket，客户端只会看到连接中断）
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

function sendJson(res, status, obj) {
  const buf = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
  });
  res.end(buf);
}

/** /api/chat：浏览器 → 本地网关 → 上游。密钥只经内存转发，不落盘。 */
async function handleChat(req, res) {
  let input;
  const raw = await readBody(req);
  if (raw.tooLarge) {
    return sendJson(res, 413, { error: { message: '请求体超过 8MB 上限；请缩短原稿后重试。' } });
  }
  try {
    input = JSON.parse(raw.text);
  } catch {
    return sendJson(res, 400, { error: { message: '请求体不是合法 JSON' } });
  }
  const baseUrl = input.baseUrl || process.env.S2G_BASE_URL || 'https://open.bigmodel.cn/api/paas/v4';
  const apiKey = input.apiKey || process.env.S2G_API_KEY || '';
  const model = input.model || process.env.S2G_MODEL || 'glm-4.6';
  if (!apiKey) {
    return sendJson(res, 401, {
      error: { message: '缺少 API Key：请在「设置」中填写，或以 S2G_API_KEY 环境变量启动服务。' },
    });
  }
  if (!Array.isArray(input.messages) || !input.messages.length) {
    return sendJson(res, 400, { error: { message: 'messages 不能为空' } });
  }
  const out = await callUpstream({ baseUrl, apiKey, model, messages: input.messages, temperature: input.temperature, maxTokens: input.maxTokens, thinking: input.thinking });
  return sendJson(res, out.status === 0 ? 502 : out.status, { status: out.status, model, body: out.body });
}

/** /api/probe：连接测试。必须读取响应体并带回模型的实际回复片段。 */
async function handleProbe(req, res) {
  let input = {};
  const raw = await readBody(req);
  if (raw.tooLarge) {
    return sendJson(res, 413, { error: { message: '请求体超过 8MB 上限。' } });
  }
  try {
    input = JSON.parse(raw.text);
  } catch {
    /* 允许空体，走环境变量 */
  }
  const baseUrl = input.baseUrl || process.env.S2G_BASE_URL || 'https://open.bigmodel.cn/api/paas/v4';
  const apiKey = input.apiKey || process.env.S2G_API_KEY || '';
  const model = input.model || process.env.S2G_MODEL || 'glm-4.6';
  if (!apiKey) {
    return sendJson(res, 401, { error: { message: '缺少 API Key，无法探活。' } });
  }
  const out = await callUpstream({
    baseUrl,
    apiKey,
    model,
    messages: [{ role: 'user', content: '连接测试。请只回复八个字：戏造网关连接成功' }],
    temperature: 0,
    maxTokens: 256, // 思考型模型的思维链会先消耗预算，32 太小导致正文恒为空
    thinking: { type: 'disabled' }, // 探活要快速回显正文，禁用思考（不支持的端点会忽略此字段）
  });
  // 思考型模型（如 glm-4.6 默认开思考）可能把预算全花在思维链上：
  // 正文为空但通道已连通，回退展示思维链片段作为「模型确实应答」的证据。
  const msg = out.body?.choices?.[0]?.message;
  // content 为空串时也要回退到 reasoning_content（?? 只认 null/undefined），故用「取首个非空值」语义
  const rawContent = [msg?.content, msg?.reasoning_content].find((v) => {
    if (Array.isArray(v)) return v.length > 0;
    return typeof v === 'string' && v.trim();
  }) ?? '';
  // 多模态分段 content：拼接各 text 段（QA-R1）
  const flat = Array.isArray(rawContent)
    ? rawContent.map((seg) => (typeof seg === 'string' ? seg : seg?.text ?? '')).join('')
    : rawContent;
  const reply = String(flat).trim().slice(0, 120).replace(/[\uD800-\uDBFF]$/, ''); // 先截断，再去掉可能被切成孤立高位的代理对（QA-R3/TASTE-03）
  return sendJson(res, out.status === 0 ? 502 : out.status, {
    status: out.status,
    model,
    reply,
    endpoint: endpointOf(baseUrl),
    body: out.body,
  });
}

/** /api/game/write：把生成的游戏 HTML 写入 public/games/<projectId>/，并复制 three.min.js 供 file:// 直开。
 *  projectId 严格限制为安全字符，杜绝路径注入。 */
async function handleGameWrite(req, res) {
  const raw = await readBody(req);
  if (raw.tooLarge) {
    return sendJson(res, 413, { error: { message: '请求体超过 8MB 上限。' } });
  }
  let input;
  try {
    input = JSON.parse(raw.text);
  } catch {
    return sendJson(res, 400, { error: { message: '请求体不是合法 JSON' } });
  }
  const projectId = String(input.projectId || '');
  const html = String(input.html || '');
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(projectId)) {
    return sendJson(res, 400, { error: { message: 'projectId 只允许字母数字下划线连字符' } });
  }
  if (!html.startsWith('<!DOCTYPE html>') || html.length > 2 * 1024 * 1024) {
    return sendJson(res, 400, { error: { message: '游戏内容不合法或超过 2MB' } });
  }
  const dir = path.join(PUBLIC_DIR, 'games', projectId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'index.html'), html, 'utf8');
  const vendor = path.join(PUBLIC_DIR, 'vendor', 'three.min.js');
  const vendorDst = path.join(dir, 'three.min.js');
  try {
    await stat(vendorDst);
  } catch {
    await copyFile(vendor, vendorDst);
  }
  return sendJson(res, 200, {
    ok: true,
    url: `/games/${projectId}/index.html`,
    dir,
  });
}

// ---------- 静态服务 ----------

function safeJoin(root, urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const target = path.normalize(path.join(root, decoded));
  if (!target.startsWith(root)) return null;
  return target;
}

async function serveStatic(req, res) {
  let pathname = req.url === '/' ? '/index.html' : req.url;
  const file = safeJoin(PUBLIC_DIR, pathname);
  if (!file) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  try {
    const st = await stat(file);
    const finalPath = st.isDirectory() ? path.join(file, 'index.html') : file;
    const buf = await readFile(finalPath);
    const ext = path.extname(finalPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': buf.length,
      // 开发期禁缓存，避免改了 JS 浏览器仍用旧版
      'Cache-Control': 'no-store',
    });
    res.end(buf);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
}

export function createApp() {
  return http.createServer(async (req, res) => {
    try {
      if (req.method === 'POST' && req.url === '/api/chat') return await handleChat(req, res);
      if (req.method === 'POST' && req.url === '/api/probe') return await handleProbe(req, res);
      if (req.method === 'POST' && req.url === '/api/game/write') return await handleGameWrite(req, res);
      if (req.method === 'GET' && req.url === '/api/health') return sendJson(res, 200, { ok: true, name: 'story2game', hasEnvKey: Boolean(process.env.S2G_API_KEY), envModel: process.env.S2G_MODEL || null, envBaseUrl: process.env.S2G_BASE_URL || null });
      if (req.method === 'GET') return await serveStatic(req, res);
      res.writeHead(405);
      res.end('Method Not Allowed');
    } catch (err) {
      sendJson(res, 500, { error: { message: `网关内部错误：${err.message}` } });
    }
  });
}

// 直接运行时才监听；被测试 import 时不占端口
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createApp().listen(PORT, () => {
    console.log(`[戏造] 已就绪 → http://127.0.0.1:${PORT}`);
  });
}
