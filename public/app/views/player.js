// 试玩器：全屏覆盖层。状态机走 player-core，UI 只做渲染与打字机。
import { el, esc } from '../ui.js';
import { icon } from '../icons.js';
import {
  createState, sceneOf, availableChoices, choose, advance,
  currentEnding, allEndings, progressOf,
} from '../engine/player-core.js';

// 打字机句柄：模块级，typeParagraphs 写、舞台点击读（openPlayer 局部变量在模块级函数里不可见，
// 严格模式下赋值会直接 ReferenceError 打断渲染）
let typing = null;

import { sourceTypeLabel } from '../store.js';

export function saveKeyOf(projectId) {
  return `xizao.save.${projectId}`;
}

export function loadSave(projectId) {
  try {
    const raw = localStorage.getItem(saveKeyOf(projectId));
    if (!raw) return null;
    const s = JSON.parse(raw);
    return s && s.state ? s : null;
  } catch {
    return null;
  }
}

export function openPlayer(project, { resume = false, onClose }) {
  const script = project.script;
  let state = resume ? loadSave(project.id)?.state : null;
  if (!state || !sceneOf(script, state.sceneId)) state = createState(script);
  const root = el(`<div class="player" role="dialog" aria-label="试玩">
    <div class="player-top">
      <button class="icon-btn light" id="pl-exit" title="退出试玩（Esc）">${icon('x', 16)}</button>
      <div class="player-title"><strong>${esc(script.title)}</strong><span>${sourceTypeLabel(project.sourceType)}改编</span></div>
      <div class="player-progress" id="pl-progress"></div>
    </div>
    <div class="player-stats" id="pl-stats"></div>
    <div class="player-stage"><div class="scene" id="pl-scene"></div></div>
  </div>`);
  document.body.appendChild(root);
  document.body.classList.add('no-scroll');

  const persist = () => {
    try {
      localStorage.setItem(saveKeyOf(project.id), JSON.stringify({ v: 1, savedAt: Date.now(), state }));
    } catch { /* 存档失败不阻断游玩 */ }
  };
  const close = () => {
    persist();
    root.remove();
    document.body.classList.remove('no-scroll');
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  root.querySelector('#pl-exit').onclick = close;

  function render() {
    renderStats();
    const prog = progressOf(script, state);
    root.querySelector('#pl-progress').textContent = `已探 ${prog.visited}/${prog.total} 幕`;
    const box = root.querySelector('#pl-scene');
    const sc = sceneOf(script, state.sceneId);
    const ending = currentEnding(script, state);

    if (ending) {
      box.classList.add('scene--ending');
      box.innerHTML = `
        <div class="ending">
          <div class="ending-kind">${kindLabel(ending.kind)}</div>
          <div class="seal"><span>${esc(ending.title)}</span></div>
          <div class="ending-text">${sc.text.map((t) => `<p>${esc(t)}</p>`).join('')}</div>
          <div class="ending-note">已解锁结局 ${state.unlockedEndings.length} / ${allEndings(script).length}</div>
          <div class="ending-actions">
            <button class="btn primary" id="pl-again">${icon('refresh', 14)} 再来一局</button>
            <button class="btn ghost light" id="pl-back">返回工坊</button>
          </div>
        </div>`;
      box.querySelector('#pl-again').onclick = () => {
        // 重开保留结局图鉴（QA-2：跨局累计不丢进度）
        state = createState(script, { keepUnlocked: state.unlockedEndings });
        persist();
        render();
      };
      box.querySelector('#pl-back').onclick = close;
      return;
    }

    box.classList.remove('scene--ending');
    box.innerHTML = `
      ${sc.speaker ? `<div class="speaker">${esc(sc.speaker)}</div>` : ''}
      <div class="scene-text"></div>
      <div class="scene-choices" hidden></div>`;
    const textBox = box.querySelector('.scene-text');
    const choicesBox = box.querySelector('.scene-choices');

    // 逐段打字机；点击舞台 = 立即放完
    typeParagraphs(textBox, sc.text, () => showChoices());
    root.querySelector('.player-stage').onclick = (e) => {
      if (e.target.closest('.choice')) return;
      if (typing) typing.finish();
    };

    function showChoices() {
      const opts = availableChoices(script, state);
      if (opts.length) {
        choicesBox.hidden = false;
        // 全锁死局防护（QA-4）：所有选项的检定都不达标时给出出口，而不是无声卡死
        if (!opts.some((o) => o.met)) {
          choicesBox.innerHTML = `
            <div class="deadlock">
              <p>此处的抉择都需要更高的属性才可解锁——这一局的路线走进了死局。</p>
              <button class="btn ghost" id="pl-dead-restart">${icon('refresh', 14)} 重新开始</button>
            </div>`;
          choicesBox.querySelector('#pl-dead-restart').onclick = () => {
            state = createState(script, { keepUnlocked: state.unlockedEndings });
            persist();
            render();
          };
          return;
        }
        choicesBox.innerHTML = opts.map(
          ({ choice, met, hint }, i) => `
          <button class="choice ${met ? '' : 'locked'}" data-i="${i}" ${met ? '' : 'disabled'}>
            <span class="choice-key">${i + 1}</span>
            <span class="choice-body">${esc(choice.text)}${
              met && choice.effects?.length
                ? `<em class="fx">${choice.effects
                    .map((ef) => `${ef.delta > 0 ? '+' : ''}${ef.delta} ${statName(ef.stat)}`)
                    .join('　')}</em>`
                : ''
            }${!met && hint ? `<em class="fx">${esc(hint)}</em>` : ''}</span>
          </button>`,
        ).join('');
        choicesBox.querySelectorAll('.choice').forEach((b) => {
          b.onclick = () => {
            state = choose(script, state, Number(b.dataset.i));
            persist();
            render();
          };
        });
        choicesBox.querySelector('.choice:not(.locked)')?.focus();
      } else if (sc.next) {
        choicesBox.hidden = false;
        choicesBox.innerHTML = `<button class="btn primary" id="pl-next">继续</button>`;
        choicesBox.querySelector('#pl-next').onclick = () => {
          state = advance(script, state);
          persist();
          render();
        };
      }
    }
  }

  function renderStats() {
    const box = root.querySelector('#pl-stats');
    box.innerHTML = script.stats
      .map((d) => {
        const v = state.stats[d.id] ?? d.init;
        const w = ((v - d.min) / (d.max - d.min)) * 100;
        return `<div class="pstat"><span class="nm">${esc(d.name)}</span>
          <span class="bar"><i style="width:${w}%"></i></span><span class="val">${v}</span></div>`;
      })
      .join('');
  }

  function statName(id) {
    return script.stats.find((s) => s.id === id)?.name || id;
  }

  // 数字键选择
  document.addEventListener('keydown', numberKeyHandler);
  function numberKeyHandler(e) {
    if (!root.isConnected) {
      document.removeEventListener('keydown', numberKeyHandler);
      return;
    }
    const n = Number(e.key);
    if (Number.isInteger(n) && n >= 1 && n <= 9) {
      const btn = root.querySelector(`.choice[data-i="${n - 1}"]:not(.locked)`);
      if (btn) btn.click();
    }
  }

  render();
}

function kindLabel(kind) {
  return { good: '善终', neutral: '中庸', bad: '警世' }[kind] || '结局';
}

/** 逐段打字机：按时间戳推进（2 字/18ms）。后台标签页定时器被节流也没关系——
 *  每次醒来都按流逝时间补齐进度；点击舞台可立即放完。 */
function typeParagraphs(container, paragraphs, onDone) {
  container.innerHTML = paragraphs.map(() => `<p></p>`).join('');
  const ps = [...container.children];
  const CHARS_PER_TICK = 2;
  const TICK_MS = 18;
  let pi = 0;
  let startedAt = 0; // 当前段落开始时间
  let timer = null;
  let finished = false;

  const api = {
    finish() {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      ps.forEach((p, i) => (p.textContent = paragraphs[i]));
      ps.forEach((p) => p.classList.remove('typing'));
      ps.forEach((p) => p.classList.add('shown'));
      pi = paragraphs.length;
      onDone?.();
    },
  };
  typing = api;

  function nextPara() {
    if (finished) return;
    if (pi >= paragraphs.length) {
      finished = true;
      typing = null;
      onDone?.();
      return;
    }
    const p = ps[pi];
    const text = paragraphs[pi];
    startedAt = Date.now();
    p.classList.add('typing');
    timer = setInterval(() => {
      const ci = Math.min(text.length, Math.floor((Date.now() - startedAt) / TICK_MS) * CHARS_PER_TICK);
      p.textContent = text.slice(0, ci);
      if (ci >= text.length) {
        clearInterval(timer);
        timer = null;
        p.classList.remove('typing');
        p.classList.add('shown');
        pi++;
        setTimeout(nextPara, 120);
      }
    }, TICK_MS);
  }
  nextPara();
  return api;
}
