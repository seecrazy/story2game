// 本机环境检测：各技术栈是否可用（含 Cocos Creator 的发现），供「开发」面板展示与作业门禁使用。
import { access, readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { STACKS } from '../public/app/prompts.js';
import { DEFAULT_GAMES_DIR } from './settings.mjs';

const isFile = async (p) => { try { return (await stat(p)).isFile(); } catch { return false; } };
const isDir = async (p) => { try { return (await stat(p)).isDirectory(); } catch { return false; } };

function versionOf(text) {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(text || ''));
  return m ? `${m[1]}.${m[2]}.${m[3]}` : '';
}
function cmpVersion(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

/** 在某个根目录下按 Dashboard / 手动安装的常见布局找 CocosCreator.exe（层深受限，避免全盘扫描） */
async function findUnder(root, origin, add) {
  if (!(await isDir(root))) return;
  await add(path.join(root, 'CocosCreator.exe'), origin);
  const steps = [
    ['Creator', '*'],
    ['editors', 'Creator', '*'],
    ['resources', '.editors', 'Creator', '*'],
    ['resources', '.editors', '*', 'Creator', '*'],
    ['*'],
  ];
  for (const step of steps) {
    let dirs = [root];
    for (const part of step) {
      const next = [];
      for (const d of dirs) {
        if (part !== '*') { if (await isDir(path.join(d, part))) next.push(path.join(d, part)); continue; }
        let names;
        try { names = await readdir(d); } catch { continue; }
        for (const n of names) {
          const full = path.join(d, n);
          if ((await stat(full)).isDirectory()) next.push(full);
        }
      }
      dirs = next;
    }
    for (const d of dirs) await add(path.join(d, 'CocosCreator.exe'), origin);
  }
}

/**
 * 发现 Cocos Creator。顺序：手动指定 / 环境变量 → Cocos Dashboard 的配置（记录了每个已装编辑器的路径）→ 常见安装位置。
 * @returns {Promise<{ available: boolean, version: string, exe: string, dir: string, origin: string, editors: object[] }>}
 */
export async function detectCocos(explicitPath = '') {
  const found = new Map(); // exe → { exe, version, origin }
  const add = async (exe, origin) => {
    if (!exe || found.has(exe)) return;
    if (!(await isFile(exe))) return;
    found.set(exe, { exe, version: versionOf(path.basename(path.dirname(exe))) || versionOf(exe), origin });
  };

  // 1) 手动指定 / 环境变量
  for (const raw of [explicitPath, process.env.S2G_COCOS_PATH, process.env.COCOS_CREATOR_PATH]) {
    const p = String(raw || '').trim().replace(/^"+|"+$/g, '');
    if (!p) continue;
    await add(p, '手动指定');
    await add(path.join(p, 'CocosCreator.exe'), '手动指定');
    await findUnder(p, '手动指定', add);
  }
  // 2) Cocos Dashboard 的配置：download_url 是编辑器下载目录，editor.* 逐个记录了已装编辑器
  try {
    const profile = JSON.parse(await readFile(path.join(os.homedir(), '.cocos', 'profiles', 'editor.json'), 'utf8'));
    for (const list of Object.values(profile.editor || {})) {
      if (Array.isArray(list)) for (const e of list) if (e && e.file && e.state !== 'failed') await add(e.file, 'Cocos Dashboard');
    }
    if (profile.download_url) await findUnder(profile.download_url, 'Cocos Dashboard', add);
  } catch {
    /* 未安装 Dashboard */
  }
  // 3) 常见安装位置：各盘 ProgramData / Dashboard 默认目录 / 用户目录
  const roots = new Set();
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const drive = `${letter}:\\`;
    if (!(await isDir(drive))) continue;
    roots.add(path.join(drive, 'ProgramData', 'cocos'));
    roots.add(path.join(drive, 'cocos', 'editors'));
    roots.add(path.join(drive, 'CocosDashboard'));
    roots.add(path.join(drive, 'Program Files', 'CocosDashboard'));
    roots.add(path.join(drive, 'Program Files (x86)', 'CocosDashboard'));
  }
  for (const base of [process.env.LOCALAPPDATA, process.env.APPDATA]) {
    if (base) roots.add(path.join(base, 'Programs', 'CocosDashboard'));
    if (base) roots.add(path.join(base, 'CocosDashboard'));
  }
  for (const root of roots) await findUnder(root, '常见安装位置', add);

  const editors = [...found.values()].sort((a, b) => cmpVersion(b.version, a.version));
  const best = editors[0] || null;
  return {
    available: Boolean(best),
    version: best ? best.version : '',
    exe: best ? best.exe : '',
    dir: best ? path.dirname(best.exe) : '',
    origin: best ? best.origin : '',
    editors,
  };
}

let cache = null;
/**
 * 环境快照（带 30 秒缓存）。@param {{gamesDir?: string, cocosPath?: string}} settings
 */
export async function detectEnv(settings = {}) {
  if (cache && Date.now() - cache.at < 30000) return cache.env;
  const cocos = await detectCocos(settings.cocosPath);
  const detail = {
    'web-3d': 'Three.js r128 随应用打包，浏览器打开即玩',
    'web-2d': 'Canvas 2D 是浏览器原生能力，无需安装',
    'cocos-creator': cocos.available
      ? `已检测到 Cocos Creator ${cocos.version}（${cocos.origin}）：生成工程后自动做无头构建验证`
      : '未检测到 Cocos Creator：安装后在「设置」里指定 CocosCreator.exe 的路径',
  };
  const env = {
    node: process.versions.node,
    runtime: process.versions.electron ? `内置运行时（Node ${process.versions.node}）` : `Node.js ${process.version}`,
    platform: `${process.platform} ${process.arch}`,
    gamesDir: settings.gamesDir || DEFAULT_GAMES_DIR,
    defaultGamesDir: DEFAULT_GAMES_DIR,
    stacks: STACKS.map((s) => ({
      id: s.id, name: s.name, tech: s.tech, brief: s.brief, fit: s.fit || '', views: s.views, perspectives: s.perspectives,
      available: s.always || cocos.available,
      detail: detail[s.id] || '',
    })),
    cocos,
  };
  cache = { at: Date.now(), env };
  return env;
}

export function invalidateEnvCache() {
  cache = null;
}

export { DEFAULT_GAMES_DIR, access };
