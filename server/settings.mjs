// 服务端设置持久化：输出目录（默认 <项目>/games）与 Cocos Creator 路径。
// 存放在 <项目>/.story2game/config.json；API Key 永远不写进来。
import { readFile, writeFile, mkdir, unlink, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_STATE_DIR = path.join(ROOT, '.story2game');
export const DEFAULT_GAMES_DIR = path.join(ROOT, 'games');

const DEFAULTS = { gamesDir: DEFAULT_GAMES_DIR, cocosPath: '' };

/** 输出目录校验：必须是绝对路径、可写，且不在系统目录 / 项目源码目录里。返回错误文案，合法时返回 null */
export async function validateOutputDir(dir, stateDir = DEFAULT_STATE_DIR) {
  if (typeof dir !== 'string' || !dir.trim()) return '输出目录不能为空';
  const abs = path.resolve(dir.trim());
  if (!path.isAbsolute(dir.trim())) return '输出目录必须是绝对路径（例如 D:\\Games）';
  if (path.parse(abs).root === abs) return '不能直接用磁盘根目录，请指定一个子目录';
  const inside = (parent) => {
    const p = path.resolve(parent);
    return abs === p || abs.startsWith(p + path.sep);
  };
  if (inside(path.join(ROOT, 'public')) || inside(path.join(ROOT, 'server')) || inside(path.join(ROOT, 'tests')) || inside(path.resolve(stateDir))) {
    return '输出目录不能放在 story2game 的源码目录里（public / server / tests / .story2game）';
  }
  if (process.env.WINDIR && inside(process.env.WINDIR)) return '不能使用 Windows 系统目录';
  if (process.env.ProgramFiles && inside(process.env.ProgramFiles)) return '不能使用 Program Files';
  if (process.env.USERPROFILE && abs === path.resolve(process.env.USERPROFILE)) return '不能直接用用户主目录，请指定一个子目录';
  try {
    await mkdir(abs, { recursive: true });
    const probe = path.join(abs, `.s2g-write-test-${Date.now()}`);
    await writeFile(probe, 'ok');
    await unlink(probe);
  } catch (err) {
    return `目录不可写：${err.message}`;
  }
  return null;
}

export function createSettings({ stateDir = DEFAULT_STATE_DIR } = {}) {
  const file = path.join(stateDir, 'config.json');
  let cache = null;

  async function read() {
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  return {
    stateDir,
    file,
    async get() {
      if (!cache) cache = { ...DEFAULTS, ...(await read()) };
      return { ...cache };
    },
    async update(patch = {}) {
      const current = await this.get();
      const next = { ...current };
      if (patch.gamesDir !== undefined) {
        const err = await validateOutputDir(patch.gamesDir, stateDir);
        if (err) throw Object.assign(new Error(err), { status: 400 });
        next.gamesDir = path.resolve(String(patch.gamesDir).trim());
      }
      if (patch.cocosPath !== undefined) {
        next.cocosPath = patch.cocosPath ? String(patch.cocosPath).trim() : '';
      }
      await mkdir(stateDir, { recursive: true });
      await writeFile(file, JSON.stringify(next, null, 2), 'utf8');
      cache = next;
      return { ...next };
    },
  };
}

export async function pathExists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}
