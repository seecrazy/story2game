// 首页：工案列表 + 新建改编 + 示例导入
import { el, esc, confirmBox, toast, fmtTime } from '../ui.js';
import { icon } from '../icons.js';
import {
  loadProjects, deleteProject, upsertProject, newId, doneSteps, doneCountOf,
  STEP_NAMES, SOURCE_TYPES, sourceTypeLabel,
} from '../store.js';
import { DEMOS, importDemo } from '../demo/demos.js';

export function renderHome({ open }) {
  const view = document.getElementById('view');
  const projects = loadProjects();

  view.innerHTML = `
    <section class="home-hero">
      <div class="hero-mark">${icon('feather', 22)}</div>
      <div>
        <h1 class="hero-title">把一个好故事，改成一款好游戏</h1>
        <p class="hero-sub">贴入文本或给出链接，戏造负责解析题材、推荐改编类型、产出设计案，并在后台把游戏开发出来：技术栈由它自主选择，也可以由你指定；产物输出到本机目录。</p>
        <div class="hero-actions">
          <button class="btn primary" id="btn-new">${icon('plus', 16)} 新建改编</button>
          <button class="btn ghost" id="btn-demo">${icon('sparkle', 16)} 导入示例工案</button>
        </div>
      </div>
    </section>
    <section class="home-list">
      <div class="list-head">
        <h2 class="list-title">工案 <span class="count">${projects.length}</span></h2>
      </div>
      ${projects.length ? renderRows(projects) : renderEmpty()}
    </section>`;

  view.querySelector('#btn-new').onclick = () => newProjectDialog(({ id }) => open(`#/p/${id}/1`));
  view.querySelector('#btn-demo').onclick = () => demoDialog(({ id }) => open(`#/p/${id}/5`));

  view.querySelectorAll('[data-open]').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('[data-delete]')) return;
      open(`#/p/${row.dataset.open}/1`);
    });
  });
  view.querySelectorAll('[data-delete]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.delete;
      const p = loadProjects().find((x) => x.id === id);
      if (await confirmBox(`删除工案《${p?.title || id}》？此操作不可恢复。`, { danger: true, confirmText: '删除' })) {
        deleteProject(id);
        toast('工案已删除');
        renderHome({ open });
      }
    });
  });
}

function renderRows(projects) {
  return `<div class="rows">${projects
    .map((p, i) => {
      // 进度条只给真正有产物的步骤点亮；文案取「从头连续完成」的步数
      const done = doneSteps(p);
      const n = doneCountOf(p);
      return `
      <div class="row" data-open="${esc(p.id)}" role="link" tabindex="0">
        <div class="row-index">${String(i + 1).padStart(2, '0')}</div>
        <div class="row-main">
          <div class="row-title">
            <span class="stype">${icon(p.sourceType, 14)}${sourceTypeLabel(p.sourceType)}</span>
            <span class="t">${esc(p.title)}</span>
            ${p.chosenType ? `<span class="genre">${esc(p.chosenType)}</span>` : ''}
          </div>
          <div class="row-meta">
            <span class="steps" title="五步流水线：原稿 → 解析 → 选型 → 设计案 → 开发">${STEP_NAMES.map(
              (name, si) => `<i class="${done[si] ? 'on' : ''}" title="${name}"></i>`,
            ).join('')}<em>${n}/5 · ${STEP_NAMES[n - 1]}${n === 5 ? ' · 已就绪' : ''}</em></span>
            <span>更新于 ${fmtTime(p.updatedAt)}</span>
          </div>
        </div>
        <div class="row-actions">
          <span class="open-hint">打开 ${icon('arrowRight', 14)}</span>
          <button class="icon-btn" data-delete="${esc(p.id)}" title="删除工案" aria-label="删除工案">${icon('trash', 15)}</button>
        </div>
      </div>`;
    })
    .join('')}</div>`;
}

function renderEmpty() {
  return `<div class="empty">
    ${icon('feather', 26)}
    <p>还没有工案。贴入一段故事文本，或先导入一部示例看看完整流程。</p>
  </div>`;
}

// ---------- 新建对话框 ----------

function newProjectDialog(onCreate) {
  const m = el(`<div class="modal-mask"><div class="modal" style="max-width:640px">
    <div class="modal-title">新建改编</div>
    <div class="modal-sub">先贴入原稿。建议至少几百字，解析效果更好。</div>
    <div class="form">
      <label class="field"><span>标题</span><input id="np-title" placeholder="例如：三打白骨精" maxlength="40"></label>
      <label class="field"><span>来源类型</span>
        <select id="np-type">${SOURCE_TYPES.map((t) => `<option value="${t.value}">${t.label}</option>`).join('')}</select>
      </label>
      <label class="field"><span>原稿</span>
        <textarea id="np-source" rows="9" placeholder="贴入小说 / 短剧剧本 / 电影梗概 / 动画分集内容……"></textarea>
      </label>
    </div>
    <div class="modal-actions">
      <span class="hint" id="np-hint"></span>
      <button class="btn ghost" data-close>取消</button>
      <button class="btn primary" id="np-create" disabled>创建并进入</button>
    </div>
  </div></div>`);
  document.body.appendChild(m);
  const title = m.querySelector('#np-title');
  const source = m.querySelector('#np-source');
  const type = m.querySelector('#np-type');
  const create = m.querySelector('#np-create');
  const hint = m.querySelector('#np-hint');
  const close = () => m.remove();

  const check = () => {
    const len = source.value.trim().length;
    const ok = title.value.trim() && len >= 50;
    create.disabled = !ok;
    if (len > 0 && len < 50) hint.textContent = `原稿太短（${len} 字），至少 50 字`;
    else hint.textContent = len ? `已输入 ${len} 字` : '';
  };
  title.addEventListener('input', check);
  source.addEventListener('input', check);
  m.addEventListener('mousedown', (e) => { if (e.target === m) close(); });
  m.querySelector('[data-close]').onclick = close;

  create.onclick = () => {
    const p = {
      id: newId(),
      title: title.value.trim(),
      sourceType: type.value,
      source: source.value.trim(),
      createdAt: Date.now(),
    };
    upsertProject(p);
    close();
    onCreate(p);
  };
  title.focus();
}

// ---------- 示例导入对话框 ----------

function demoDialog(onImport) {
  const m = el(`<div class="modal-mask"><div class="modal" style="max-width:560px">
    <div class="modal-title">导入示例工案</div>
    <div class="modal-sub">示例含完整五步产物，导入后可直接试玩，也可作为新工案的参照。</div>
    <div class="demo-list">${DEMOS.map(
      (d) => `
      <button class="demo-row" data-demo="${d.key}">
        <span class="stype">${icon(d.sourceType, 14)}${sourceTypeLabel(d.sourceType)}</span>
        <span class="t">${esc(d.title)}</span>
        <span class="genre">${esc(d.chosenType)}</span>
        <span class="go">${icon('arrowRight', 14)}</span>
      </button>`,
    ).join('')}</div>
    <div class="modal-actions"><button class="btn ghost" data-close>取消</button></div>
  </div></div>`);
  document.body.appendChild(m);
  const close = () => m.remove();
  m.addEventListener('mousedown', (e) => { if (e.target === m) close(); });
  m.querySelector('[data-close]').onclick = close;
  m.querySelectorAll('[data-demo]').forEach((b) => {
    b.onclick = () => {
      const p = importDemo(b.dataset.demo);
      close();
      toast(`已导入示例《${p.title}》`);
      onImport(p);
    };
  });
}
