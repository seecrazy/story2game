// 链接抓取：把小说/短剧/视频站的页面拉成纯文本，供 LLM 解析改编。
// 边界：仅 http/https、禁止本机与内网地址（SSRF）、20 秒超时、5MB 上限、正文最多 1.2 万字。
// 说明：只能拿到「页面文本」。视频类链接（电影/动漫/短剧正片）通常只取到标题与简介。
import dns from 'node:dns/promises';
import net from 'node:net';

const MAX_BYTES = 5 * 1024 * 1024;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export class FetchError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'FetchError';
    this.code = code; // empty | invalid | private | network | timeout | http | type | blocked
  }
}

export function normalizeUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new FetchError('链接为空', 'empty');
  // 像协议的东西（ftp:、javascript:、file:…）且不是 http(s)：直接拒绝，不能悄悄改写成 https
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw)?.[1];
  const hasScheme = Boolean(scheme) && !scheme.includes('.'); // example.com:8080 是主机加端口，不是协议
  let url;
  try {
    url = new URL(hasScheme ? raw : 'https://' + raw);
  } catch {
    throw new FetchError('链接格式不正确', 'invalid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchError('只支持 http / https 链接', 'invalid');
  if (url.username || url.password) throw new FetchError('链接里不允许带账号密码', 'invalid');
  return url;
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase().replace(/^\[|\]$/g, '');
    if (v === '::' || v === '::1') return true;
    if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7)); // IPv4 映射地址
    return v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb');
  }
  return true; // 未知格式一律视为不安全
}

async function isPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa')) return true;
  if (net.isIP(host)) return isPrivateIp(host);
  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    // 解析出的任一地址落在内网即拒绝（防 DNS 重绑定）
    return records.some((r) => isPrivateIp(r.address));
  } catch {
    return false; // 解析失败交给后面的网络请求去报错
  }
}

/** 从响应头与 HTML 头部判断字符集；都没有则按 UTF-8 严格解码试探 */
function detectCharset(contentType, headBytes) {
  const fromHeader = /charset=([\w-]+)/i.exec(contentType || '');
  if (fromHeader) return fromHeader[1].toLowerCase();
  const head = headBytes.toString('latin1').slice(0, 4096);
  const meta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head) || /<meta[^>]+content=["'][^"']*charset=([\w-]+)/i.exec(head);
  if (meta) return meta[1].toLowerCase();
  return null;
}

function decode(buf, charset) {
  const candidates = [charset, 'utf-8', 'gb18030', 'big5'].filter(Boolean);
  for (const cs of candidates) {
    try {
      // utf-8 用严格模式：解不出就换下一个；其余编码宽松解码
      return { text: new TextDecoder(cs, { fatal: cs === 'utf-8' }).decode(buf), charset: cs };
    } catch {
      /* 换下一个候选 */
    }
  }
  return { text: buf.toString('utf8'), charset: 'utf-8' };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', middot: '·' };
function decodeEntities(s) {
  return s
    .replace(/&#x([\da-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => (n in ENTITIES ? ENTITIES[n] : m));
}

/** HTML → 可读文本：去脚本样式、保留标题、块级标签转换行 */
export function htmlToText(html) {
  let h = String(html);
  const title = decodeEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(h)?.[1] || '').replace(/\s+/g, ' ').trim());
  const metaText = [];
  for (const m of h.matchAll(/<meta[^>]+(?:name|property)=["'](?:description|og:description|og:title)["'][^>]*>/gi)) {
    const c = /content=["']([^"']*)["']/i.exec(m[0]);
    if (c && c[1].trim()) metaText.push(decodeEntities(c[1].trim()));
  }
  h = h.replace(/<(script|style|noscript|template|iframe|svg|canvas|nav|footer|header)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  h = h.replace(/<!--[\s\S]*?-->/g, ' ');
  h = h.replace(/<br\s*\/?>/gi, '\n');
  // 块级标签转换行；标题类前加标记，让章节标题在纯文本里依然醒目
  h = h.replace(/<h([1-6])[^>]*>/gi, '\n\n').replace(/<\/h[1-6]>/gi, '\n');
  h = h.replace(/<\/?(p|div|section|article|main|li|tr|blockquote|pre|dd|dt|figure|figcaption|ul|ol|table|aside|address|details|summary)\b[^>]*>/gi, '\n');
  h = h.replace(/<[^>]+>/g, ' ');
  h = decodeEntities(h);
  const lines = h.split('\n').map((l) => l.replace(/[ \t\u00a0\u3000]+/g, ' ').trim()).filter(Boolean);
  return { title, metaText, text: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() };
}

/** 页面很小且只有一句脚本跳转（站点换域名时的常见写法）→ 取出目标地址；否则返回空串 */
function scriptRedirect(buf) {
  if (buf.length > 2048) return '';
  const m = /location(?:\.href)?\s*=\s*["']([^"']+)["']|location\.replace\(\s*["']([^"']+)["']/i.exec(buf.toString('latin1'));
  return m ? (m[1] || m[2]) : '';
}

/** 反爬 / 人机验证页的典型文案 */
const BLOCKED = /checking the security of your connection|verify (that )?you are (a )?human|are you a robot|just a moment\.\.\.|enable javascript and cookies to continue|人机验证|安全验证|访问过于频繁|滑块验证/i;
/** 人机验证 / 反爬页：要么整页很短，要么开门见山就是验证文案（免得误伤正文里恰好提到验证的小说） */
function looksBlocked(text) {
  const at = text.search(BLOCKED);
  return at >= 0 && (text.length < 800 || at < 200);
}

/** 发一次请求：限时长、限体积、拦非网页类型；网络层错误归一化 */
async function request(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs);
  let received = 0;
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.7', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6' },
    });
    if (!res.ok) throw new FetchError(`站点返回 HTTP ${res.status}`, 'http');
    const mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (/^(image|audio|video)\//.test(mime) || /zip|octet-stream|pdf|wasm/.test(mime)) {
      throw new FetchError(`不支持的内容类型：${mime || '未知'}（视频/图片链接只能取到页面的标题与简介，拿不到正片内容）`, 'type');
    }
    if (!res.body) throw new FetchError('站点没有返回正文', 'http');
    const reader = res.body.getReader();
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (received > MAX_BYTES) { await reader.cancel(); break; }
      chunks.push(value);
    }
    const buf = Buffer.concat(chunks);
    const looksHtml = /html/i.test(mime) || (!mime && /^\s*(<!doctype|<html|<script)/i.test(buf.toString('latin1').slice(0, 200)));
    return { res, buf, mime, received, looksHtml };
  } catch (err) {
    if (err instanceof FetchError) throw err;
    if (ctrl.signal.aborted || /abort|timed out/i.test(`${err.name} ${err.message}`)) throw new FetchError(`抓取超时（${Math.round(timeoutMs / 1000)} 秒内没有响应）`, 'timeout');
    const detail = err?.cause?.code || err?.code;
    throw new FetchError(`无法访问：${detail || err.message}`, 'network');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 抓取一个页面并抽取正文。
 * 两类跳转都会跟上：HTTP 3xx（fetch 自动跟随）与页面内的脚本跳转（最多 2 跳）；每一跳都重新做内网检查。
 * @returns {Promise<{ url:string, title:string, text:string, metaText:string[], charset:string, mime:string, bytes:number, truncated:boolean }>}
 */
export async function fetchPage(input, { timeoutMs = 20000, maxChars = 12000 } = {}) {
  let url = normalizeUrl(input);
  if (await isPrivateHost(url.hostname)) throw new FetchError('不允许抓取本机或内网地址', 'private');

  let got;
  for (let hop = 0; ; hop++) {
    got = await request(url, timeoutMs);
    const finalUrl = new URL(got.res.url || url.href);
    if (await isPrivateHost(finalUrl.hostname)) throw new FetchError('页面被重定向到了本机或内网地址，已拒绝', 'private');
    const next = got.looksHtml ? scriptRedirect(got.buf) : '';
    if (!next) break;
    if (hop >= 2) throw new FetchError('页面跳转次数过多，拿不到正文', 'http');
    url = normalizeUrl(new URL(next, finalUrl).href);
    if (await isPrivateHost(url.hostname)) throw new FetchError('页面跳转到了本机或内网地址，已拒绝', 'private');
  }

  const { res, buf, mime, received, looksHtml } = got;
  let text, title = '', metaText = [];
  let charset = 'utf-8';
  const truncated = received > MAX_BYTES;
  if (/json/i.test(mime)) {
    const raw = buf.toString('utf8');
    try {
      text = JSON.stringify(JSON.parse(raw), null, 1);
      title = 'JSON 数据';
    } catch {
      ({ text, charset } = decode(buf, null));
    }
  } else if (looksHtml) {
    ({ text, charset } = decode(buf, detectCharset(mime, buf)));
    ({ title, metaText, text } = htmlToText(text));
  } else if (/xml/i.test(mime)) {
    ({ text, charset } = decode(buf, detectCharset(mime, buf)));
    const t = htmlToText(text);
    title = t.title; text = t.text; metaText = t.metaText;
  } else {
    ({ text, charset } = decode(buf, detectCharset(mime, buf)));
  }

  // 反爬 / 人机验证页：如实说出原因，别把验证页当成正文交给模型
  if (looksBlocked(text)) throw new FetchError('站点有人机验证 / 反爬保护，拿不到正文：请把正文复制后粘贴进来', 'blocked');

  const cut = text.length > maxChars;
  if (cut) text = text.slice(0, maxChars) + `\n…（正文过长，已截断，原文共 ${text.length} 字）`;
  // 文本过短：多半是纯前端渲染页面，拿不到正文
  if (text.replace(/\s/g, '').length < 20) {
    throw new FetchError(`页面没有可读正文（仅 ${text.replace(/\s/g, '').length} 字）。该站点可能需要登录、是纯前端渲染，或是视频正片页——请改用「粘贴正文」`, 'empty');
  }
  return { url: res.url || url.href, title, metaText, text, charset, mime, bytes: buf.length, truncated: truncated || cut };
}
