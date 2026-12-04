// 入口：路由 + 首次运行播种示例
import { renderHome } from './views/home.js';
import { renderProject } from './views/project.js';
import { settingsModal } from './views/settings.js';
import { icon } from './icons.js';
import { loadProjects, saveProjects } from './store.js';
import { DEMOS, importDemo } from './demo/demos.js';

const SEED_FLAG = 'xizao.seeded.v1';

async function boot() {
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

  const btnSettings = document.getElementById('btn-settings');
  btnSettings.innerHTML = icon('settings', 18);
  btnSettings.addEventListener('click', () => settingsModal(rerender));
  window.addEventListener('hashchange', rerender);
  rerender();
}

function parseHash() {
  const m = location.hash.match(/^#\/p\/([^/]+)(?:\/(\d))?/);
  if (m) return { name: 'project', id: m[1], step: Number(m[2] || 1) };
  return { name: 'home' };
}

function rerender() {
  const route = parseHash();
  const open = (hash) => {
    location.hash = hash;
  };
  if (route.name === 'project') renderProject(route.id, route.step, { open, rerender });
  else renderHome({ open });
}

boot();
