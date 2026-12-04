// 选型配置器：多维度游戏类型配置（快速配置 = 仅核心玩法；高级配置 = 全维度）
// 维度是「切分角度」可叠加：草稿存模块级缓存，快速/高级两档共享，采用时写入工案。
import { esc, toast, confirmBox } from '../ui.js';
import { icon } from '../icons.js';
import {
  DIMENSIONS, normalizeProfile, composeTypeString,
  GAMEPLAY_CLASSIC, GAMEPLAY_HYBRID,
} from '../genres.js';
import { upsertProject } from '../store.js';

// 每个工案的配置草稿（切换快速/高级两档时共享；采用后即提交并清除）
const drafts = new Map();

function draftOf(p) {
  if (!drafts.has(p.id)) drafts.set(p.id, normalizeProfile(p.genreProfile));
  return drafts.get(p.id);
}

function toggleValue(draft, dim, id) {
  const cur = draft[dim.key] || [];
  if (dim.multi) {
    draft[dim.key] = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
  } else {
    // 单选：点击已选项视为取消
    draft[dim.key] = cur.includes(id) ? [] : [id];
  }
  // 取消玩法时连带清掉其子类选择
  if (dim.key === 'gameplay' && !draft.gameplay.includes(id)) {
    delete draft.subtypes?.[id];
  }
}

function subtypeChipsHtml(gid, draft) {
  const gp = GAMEPLAY_CLASSIC.concat(GAMEPLAY_HYBRID).find((o) => o.id === gid);
  if (!gp?.subtypes) return '';
  const chosen = draft.subtypes?.[gid] || [];
  return `
    <div class="gchip-subgroup subtype">
      <span class="gchip-sublabel">「${esc(gp.name)}」子类（可选）</span>
      <div class="gchips">${gp.subtypes.map((s) => `
        <button type="button" class="gchip sub ${chosen.includes(s.id) ? 'on' : ''}" data-dim="subtypes" data-gid="${esc(gid)}" data-id="${esc(s.id)}" title="${esc(s.examples || '')}">${esc(s.name)}</button>`).join('')}
      </div>
    </div>`;
}

function chipHtml(dim, option, selected) {
  const tip = [option.brief, option.examples].filter(Boolean).join('　·　');
  const abbr = option.abbr && option.abbr !== option.name
    ? `<span class="chip-abbr">${esc(option.abbr)}</span>`
    : '';
  return `<button type="button" class="gchip ${selected ? 'on' : ''}" data-dim="${dim.key}" data-id="${esc(option.id)}" title="${esc(tip)}">${esc(option.name)}${abbr}</button>`;
}

function dimensionGroupHtml(dim, draft) {
  const selected = draft[dim.key] || [];
  let body;
  if (dim.groups) {
    body = dim.groups.map((g) => `
      <div class="gchip-subgroup">
        <span class="gchip-sublabel">${esc(g.label)}</span>
        <div class="gchips">${g.options.map((o) => chipHtml(dim, o, selected.includes(o.id))).join('')}</div>
      </div>`).join('');
    // 已选玩法的子类谱系（二级可选）
    const subtypeBlocks = selected
      .map((gid) => subtypeChipsHtml(gid, draft))
      .join('');
    if (subtypeBlocks) body += `<div class="gsubtypes">${subtypeBlocks}</div>`;
  } else {
    body = `<div class="gchips">${dim.options.map((o) => chipHtml(dim, o, selected.includes(o.id))).join('')}</div>`;
  }
  const hint = dim.hint ? `<span class="gdim-hint">${esc(dim.hint)}</span>` : '';
  const requiredMark = dim.required ? '<i class="gdim-req">必选</i>' : '';
  return `
    <div class="gdim" data-dimension="${dim.key}">
      <div class="gdim-head"><span class="gdim-label">${esc(dim.label)}</span>${requiredMark}${hint}</div>
      ${body}
    </div>`;
}

function previewHtml(draft) {
  const composed = composeTypeString(draft);
  return `
    <div class="gcompose">
      <span class="gcompose-label">合成类型</span>
      <span class="gcompose-value ${composed ? '' : 'empty'}">${composed ? esc(composed) : '选择核心玩法后自动合成'}</span>
    </div>`;
}

function noteHtml(draft) {
  return `
    <label class="gdim">
      <div class="gdim-head"><span class="gdim-label">补充说明</span><span class="gdim-hint">选不进维度的想法，如「检定制」「三段循环」（可选）</span></div>
      <textarea class="gnote" rows="2" placeholder="例如：以属性检定驱动分支，三段递进结构">${esc(draft.note || '')}</textarea>
    </label>`;
}

function applyButtonHtml(draft, p) {
  const hasGdd = Boolean(p.gdd);
  return `
    <div class="gapply">
      <button class="btn primary" id="btn-apply-config" ${composeTypeString(draft) ? '' : 'disabled'}>
        ${icon('check', 15)} 采用此配置，${hasGdd ? '重新生成' : '生成'}设计案
      </button>
      ${hasGdd ? '<span class="gapply-warn">将覆盖现有设计案</span>' : ''}
    </div>`;
}

function bindPanel(container, p, draft, { rerender, runGdd }) {
  container.querySelectorAll('.gchip').forEach((chip) => {
    chip.addEventListener('click', () => {
      if (chip.dataset.dim === 'subtypes') {
        // 子类多选：挂在对应玩法名下
        const gid = chip.dataset.gid;
        const cur = draft.subtypes?.[gid] || [];
        const next = cur.includes(chip.dataset.id) ? cur.filter((x) => x !== chip.dataset.id) : [...cur, chip.dataset.id];
        draft.subtypes = { ...(draft.subtypes || {}), [gid]: next };
        renderInto(container, p, draft, { rerender, runGdd });
        return;
      }
      const dim = DIMENSIONS.find((d) => d.key === chip.dataset.dim);
      toggleValue(draft, dim, chip.dataset.id);
      renderInto(container, p, draft, { rerender, runGdd });
    });
  });
  container.querySelector('.gnote')?.addEventListener('input', (e) => {
    draft.note = e.target.value;
    // 仅更新预览与按钮态，不整体重渲染（避免打断输入）
    const pv = container.querySelector('.gcompose-value');
    const composed = composeTypeString(draft);
    if (pv) {
      pv.textContent = composed || '选择核心玩法后自动合成';
      pv.classList.toggle('empty', !composed);
    }
    const btn = container.querySelector('#btn-apply-config');
    if (btn) btn.disabled = !composed;
  });

  container.querySelector('#btn-apply-config')?.addEventListener('click', async () => {
    const composed = composeTypeString(draft);
    if (!composed) return toast('请至少选择一个核心玩法', 'error');
    const proceed = !p.gdd || await confirmBox('采用新配置会重新生成设计案并覆盖现有内容，继续？', { confirmText: '采用并重新生成' });
    if (!proceed) return;
    p.chosenType = composed;
    p.genreProfile = structuredClone(draft);
    p.customType = false;
    upsertProject(p);
    drafts.delete(p.id);
    toast(`已采用类型配置：${composed.slice(0, 40)}${composed.length > 40 ? '…' : ''}`);
    runGdd();
  });
}

function renderInto(container, p, draft, { rerender, runGdd }) {
  const mode = container.dataset.mode;
  const dims = mode === 'advanced' ? DIMENSIONS : DIMENSIONS.slice(0, 1);
  container.innerHTML = `
    <div class="config-panel">
      ${dims.map((d) => dimensionGroupHtml(d, draft)).join('')}
      ${mode === 'advanced' ? '' : `
        <div class="gsimple-more">只选核心玩法即可合成；要画面、平台、叙事等更细的控制，切到「高级配置」。</div>`}
      ${previewHtml(draft)}
      ${noteHtml(draft)}
      ${applyButtonHtml(draft, p)}
    </div>`;
  bindPanel(container, p, draft, { rerender, runGdd });
}

/** 在 body 里渲染配置面板（mode: 'simple' | 'advanced'） */
export function renderConfigPanel(container, p, mode, { rerender, runGdd }) {
  container.dataset.mode = mode;
  renderInto(container, p, draftOf(p), { rerender, runGdd });
}
