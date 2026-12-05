// 产物：输出目录里已开发游戏的管理页——试玩 / 按工案重新开发 / 删除。
// 重新开发的版本语义：按工案当前内容生成新版本目录，不会覆盖或修改已生成的产物。
import { esc, toast, modal, confirmBox, fmtTime } from '../ui.js';
import { icon } from '../icons.js';
import { getProject } from '../store.js';

async function getJson(url, opts) {
  const res = await fetch(url, { cache: 'no-store', ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `请求失败（HTTP ${res.status}）`);
  return data;
}

const playUrl = (g) => `/play/game/${encodeURIComponent(g.name)}/${g.entry}`;

export async function renderGames({ open }) {
  const view = document.getElementById('view');
  view.innerHTML = `
    <div class="list-head">
      <div>
        <a class="back" href="#/">${icon('arrowRight', 14)}<span>工案列表</span></a>
        <h2 class="list-title">产物 <span class="count" id="games-count"></span></h2>
      </div>
    </div>
    <div id="games-body"><div class="spinner-wrap"><span class="spinner"></span><span class="spinner-label">读取输出目录…</span></div></div>`;

  // 读取期间用户可能已切去别的页面：回来写 DOM 前先确认本页还在
  const stillHere = () => Boolean(document.getElementById('games-body'));

  let data;
  try {
    data = await getJson('/api/games');
  } catch (err) {
    if (stillHere()) {
      document.getElementById('games-body').innerHTML =
        `<div class="error-box">${icon('alert', 16)}<div><strong>读不到产物目录</strong><p>${esc(err.message)}</p></div></div>`;
    }
    return;
  }
  if (!stillHere()) return;
  const { gamesDir, games } = data;
  const body = view.querySelector('#games-body');
  view.querySelector('#games-count').textContent = games.length ? `${games.length}` : '';
  const rerender = () => renderGames({ open });

  if (!games.length) {
    body.innerHTML = `<div class="empty">${icon('compass', 24)}<h3>还没有产物</h3>
      <p>在工案第五步「开发」里点「开始后台开发」，完成后游戏会输出到下面的目录。</p>
      <p>输出目录：${esc(gamesDir)}</p></div>`;
    return;
  }

  body.innerHTML = `
    <p class="count-hint" style="float:none;margin:0 0 10px">输出目录 ${esc(gamesDir)}。想改某一版的玩法，可直接编辑该目录下的 game.js（产物内 README 有说明）；「重新开发」按工案当前内容生成新版本目录，不影响已有产物。</p>
    <div class="rows">${games.map((g, i) => row(g, i)).join('')}</div>`;

  view.querySelectorAll('[data-play]').forEach((btn) => btn.addEventListener('click', () => openPlay(games.find((x) => x.name === btn.dataset.play))));
  view.querySelectorAll('[data-delete]').forEach((btn) => btn.addEventListener('click', () => removeGame(games.find((x) => x.name === btn.dataset.delete), rerender)));
  view.querySelectorAll('[data-redev]').forEach((btn) => btn.addEventListener('click', () => open(`#/p/${btn.dataset.redev}/5`)));
}

function row(g, i) {
  const proj = g.projectId ? getProject(g.projectId) : null;
  return `
  <div class="row">
    <div class="row-index">${String(i + 1).padStart(2, '0')}</div>
    <div class="row-main">
      <div class="row-title">
        <span class="stype">${esc(g.stack || 'Web')}</span>
        <span class="t">${esc(g.title)}</span>
        ${g.testPassed ? '' : '<span class="genre">测试未过</span>'}
      </div>
      <div class="row-meta">
        <span>${g.generatedAt ? fmtTime(g.generatedAt) : esc(g.name)}</span>
        ${proj ? `<span>源工案《${esc(proj.title)}》</span>` : ''}
      </div>
    </div>
    <div class="row-actions">
      <button class="btn ghost sm" data-play="${esc(g.name)}">${icon('play', 13)} 试玩</button>
      ${proj ? `<button class="btn ghost sm" data-redev="${esc(g.projectId)}" title="按当前工案与设计重新生成，输出到新版本目录，不影响这个产物">${icon('sparkle', 13)} 重新开发</button>` : ''}
      <button class="icon-btn" data-delete="${esc(g.name)}" title="删除产物" aria-label="删除产物">${icon('trash', 15)}</button>
    </div>
  </div>`;
}

function openPlay(g) {
  const m = modal({ width: 1120, onClose: () => { document.body.classList.remove('no-scroll'); } });
  document.body.classList.add('no-scroll');
  m.body.classList.add('modal-game');
  m.body.innerHTML = `
    <div class="modal-title">${icon('play', 16)} 试玩《${esc(g.title)}》</div>
    <div class="modal-sub">结束后按 R 重开 · <a href="${esc(playUrl(g))}" target="_blank" rel="noopener">新标签页打开</a></div>
    <iframe class="game-frame" sandbox="allow-scripts allow-pointer-lock" src="${esc(playUrl(g))}" title="游戏画面" allowfullscreen></iframe>`;
}

async function removeGame(g, rerender) {
  if (!g) return;
  if (!(await confirmBox(`删除产物《${g.title}》？目录与文件会被移除，此操作不可恢复。`, { danger: true, confirmText: '删除' }))) return;
  try {
    await getJson(`/api/games/${encodeURIComponent(g.name)}`, { method: 'DELETE' });
    toast('产物已删除');
    // 大目录（如 Cocos 产物）删除耗时数秒，期间用户可能已切走：别把人拉回来
    if (document.getElementById('games-body')) rerender();
  } catch (err) {
    toast(`删除失败：${err.message}`);
  }
}
