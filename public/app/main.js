// 入口：路由 + 首次运行播种示例
import { renderHome } from './views/home.js';
import { renderProject } from './views/project.js';
import { renderJobs, renderJobDetail } from './views/jobs.js';
import { renderGames } from './views/games.js';
import { settingsModal } from './views/settings.js';
import { icon } from './icons.js';
import { loadProjects, saveProjects } from './store.js';
import { DEMOS, importDemo } from './demo/demos.js';

const SEED_FLAG = 'xizao.seeded.v1';

async function boot() {
  try {
    // 探测网关是否提供了环境变量密钥（决定是否提示配置）
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      window.__S2G_ENV_KEY__ = Boolean(data.hasEnvKey);
    } catch { /* 网关未启动时忽略 */ }

    // 首次运行：播种两部示例工案，首访即有完整可玩内容
    if (loadProjects().length === 0 && !localStorage.getItem(SEED_FLAG)) {
      DEMOS.forEach((d) => importDemo(d.key));
      localStorage.setItem(SEED_FLAG, '1');
    }
  } catch (err) {
    // localStorage 完全不可用（隐私模式等）：给出降级提示而不是白屏
    document.getElementById('view').innerHTML =
      `<div style="padding:60px 20px;text-align:center;color:#8d8373">
        <div style="font-family:serif;font-size:20px;margin-bottom:10px">本地存储不可用</div>
        <div style="font-size:14px">戏造把工案保存在浏览器 localStorage 中，当前环境（可能是隐私模式）禁止写入。<br>请换用常规窗口打开。</div>
      </div>`;
    return;
  }

  const btnSettings = document.getElementById('btn-settings');
  btnSettings.innerHTML = icon('settings', 18);
  btnSettings.addEventListener('click', () => settingsModal(rerender));
  window.addEventListener('hashchange', rerender);
  // 其他标签页改动了工案/设置时刷新视图（缓解多标签并发编辑的覆盖感）
  window.addEventListener('storage', (e) => {
    if (e.key === 'xizao.projects.v1' || e.key === 'xizao.settings.v1') rerender();
  });
  rerender();
}

function parseHash() {
  const m = location.hash.match(/^#\/p\/([^/]+)(?:\/(\d))?/);
  if (m) return { name: 'project', id: m[1], step: Number(m[2] || 1) };
  const j = location.hash.match(/^#\/job\/([\w-]+)/);
  if (j) return { name: 'job', id: j[1] };
  if (/^#\/jobs/.test(location.hash)) return { name: 'jobs' };
  if (/^#\/games/.test(location.hash)) return { name: 'games' };
  return { name: 'home' };
}

function rerender() {
  const route = parseHash();
  const open = (hash) => {
    location.hash = hash;
  };
  if (route.name === 'project') renderProject(route.id, route.step, { open, rerender });
  else if (route.name === 'job') renderJobDetail(route.id, { open, rerender });
  else if (route.name === 'jobs') renderJobs({ open });
  else if (route.name === 'games') renderGames({ open });
  else renderHome({ open });
}

boot();
