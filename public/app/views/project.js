// 工案工作区：五步流水线（原稿 → 解析 → 选型 → 设计案 → 原型）
import { el, esc, toast, Spinner, downloadBlob, safeFilename, confirmBox } from '../ui.js';
import { icon } from '../icons.js';
import {
  getProject, upsertProject, maxStepOf, STEP_NAMES, SOURCE_TYPES, sourceTypeLabel, hasKey,
} from '../store.js';
import { analyzeSource, recommendTypes, generateGdd, generateScript } from '../pipeline.js';
import { LLMError } from '../llm.js';
import { gddToMarkdown } from '../engine/gdd-export.js';
import { buildStandaloneHtml } from '../engine/standalone-export.js';
import { allEndings } from '../engine/player-core.js';
import { buildGameConfig } from '../gamegen.js';
import { buildGameHtml } from '../game-template.js';
import { openPlayer, saveKeyOf, loadSave } from './player.js';

const CN_NUM = ['壹', '贰', '叁', '肆', '伍'];
const busy = {}; // projectId -> { key, controller } 防重复提交 + 支持取消

export function renderProject(id, step, { open, rerender }) {
  const view = document.getElementById('view');
  const p = getProject(id);
  if (!p) {
    view.innerHTML = `<div class="empty">${icon('alert', 24)}<p>工案不存在或已被删除。</p>
      <button class="btn ghost" onclick="location.hash='#/'">返回工案列表</button></div>`;
    return;
  }
  step = Math.min(Math.max(1, step | 0), 5);
  const maxed = maxStepOf(p);

  view.innerHTML = `
    <div class="proj-head">
      <a class="back" href="#/">${icon('arrowRight', 14)}<span>工案</span></a>
      <div class="proj-title">
        <span class="stype">${icon(p.sourceType, 15)}${sourceTypeLabel(p.sourceType)}</span>
        <h1>${esc(p.title)}</h1>
        ${p.chosenType ? `<span class="genre">${esc(p.chosenType)}</span>` : ''}
      </div>
    </div>
    <nav class="stepper" role="tablist">
      ${STEP_NAMES.map(
        (n, i) => `
        <a class="step ${i + 1 === step ? 'current' : ''} ${i + 1 <= maxed ? 'reached' : ''}" href="#/p/${esc(id)}/${i + 1}" role="tab" aria-selected="${i + 1 === step}">
          <span class="num">${CN_NUM[i]}</span><span class="name">${n}</span>
          ${i + 1 <= maxed && i + 1 > 1 ? `<span class="done">${icon('check', 11)}</span>` : ''}
        </a>`,
      ).join('')}
    </nav>
    <div class="step-body" id="step-body"></div>`;

  const body = view.querySelector('#step-body');
  const stage = busy[p.id]?.key;
  if (stage) {
    body.innerHTML = `
      ${Spinner(STAGE_LABEL[stage])}
      <div class="spinner-sub">视原稿长度与网络情况，通常需要 10~40 秒；此期间请保持页面打开。</div>
      <div class="spinner-cancel"><button class="btn ghost sm" id="stage-cancel">${icon('x', 13)} 取消本次生成</button></div>`;
    body.querySelector('#stage-cancel').onclick = () => busy[p.id]?.controller?.abort();
    return;
  }
  const renderers = [renderSourceStep, renderAnalysisStep, renderGenreStep, renderGddStep, renderProtoStep];
  renderers[step - 1](body, p, { open, rerender });
}

const STAGE_LABEL = {
  analyze: '正在解析原稿：世界观 · 角色 · 冲突……',
  recommend: '正在推演适配的游戏类型……',
  gdd: '正在撰写游戏设计案：核心循环 · 章节 · 数值……',
  script: '正在生成可玩剧本：分支 · 检定 · 结局……',
};

async function runStage(p, stageKey, fn, { rerender, onDone }) {
  if (busy[p.id]) return;
  const controller = new AbortController();
  busy[p.id] = { key: stageKey, controller };
  rerender();
  try {
    await fn(controller.signal);
    delete busy[p.id];
    onDone?.();
  } catch (err) {
    delete busy[p.id];
    rerender();
    if (err && err.name === 'AbortError') {
      toast('已取消本次生成');
      return; // 用户主动取消：不弹错误框
    }
    showError(err, () => rerender());
  }
}

function showError(err, retry) {
  const msg = err instanceof LLMError ? err.message : err?.message || String(err);
  toast(msg.slice(0, 80), 'error');
  const body = document.getElementById('step-body');
  const box = el(`<div class="error-box">
    ${icon('alert', 16)}
    <div><strong>生成失败</strong><p>${esc(msg)}</p></div>
    <button class="btn ghost">${icon('refresh', 14)} 重试</button>
  </div>`);
  box.querySelector('button').onclick = retry;
  body.prepend(box);
}

// ---------- 第一步：原稿 ----------

function renderSourceStep(body, p, { open, rerender }) {
  body.innerHTML = `
    <div class="form wide">
      <div class="form-row">
        <label class="field"><span>标题</span><input id="src-title" value="${esc(p.title)}" maxlength="40"></label>
        <label class="field"><span>来源类型</span>
          <select id="src-type">${SOURCE_TYPES.map(
            (t) => `<option value="${t.value}" ${t.value === p.sourceType ? 'selected' : ''}>${t.label}</option>`,
          ).join('')}</select>
        </label>
      </div>
      <label class="field"><span>原稿 <em id="src-count" class="count-hint"></em></span>
        <textarea id="src-text" rows="14" placeholder="贴入小说原文、短剧剧本、电影梗概或动画分集内容……">${esc(p.source || '')}</textarea>
      </label>
    </div>
    ${hasKey() ? '' : `<div class="notice">${icon('lock', 15)}<div>尚未配置 API Key：可先从首页导入示例工案体验完整流程；配置后即可解析任意原稿。</div>
      <button class="btn ghost sm" id="go-settings">打开设置</button></div>`}
    <div class="step-actions">
      <span class="hint" id="src-saved"></span>
      <button class="btn primary" id="btn-analyze" ${(!p.source || p.source.trim().length < 50) ? 'disabled' : ''}>
        ${icon('sparkle', 15)} 解析原稿
      </button>
    </div>`;

  const title = body.querySelector('#src-title');
  const type = body.querySelector('#src-type');
  const text = body.querySelector('#src-text');
  const count = body.querySelector('#src-count');
  const btn = body.querySelector('#btn-analyze');
  const savedHint = body.querySelector('#src-saved');
  let timer = null;

  const refreshCount = () => {
    const len = text.value.trim().length;
    count.textContent = len ? `${len} 字` : '';
    btn.disabled = len < 50;
  };
  refreshCount();
  const autoSave = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      p.title = title.value.trim() || p.title;
      p.sourceType = type.value;
      p.source = text.value;
      upsertProject(p);
      savedHint.textContent = '已自动保存';
      setTimeout(() => (savedHint.textContent = ''), 1500);
    }, 500);
  };
  [title, type, text].forEach((input) => input.addEventListener('input', () => { refreshCount(); autoSave(); }));

  body.querySelector('#go-settings')?.addEventListener('click', () => {
    import('./settings.js').then(({ settingsModal }) => settingsModal(rerender));
  });

  btn.onclick = () => {
    p.title = title.value.trim() || p.title;
    p.sourceType = type.value;
    p.source = text.value;
    upsertProject(p);
    runStage(
      p,
      'analyze',
      async (signal) => {
        p.analysis = await analyzeSource({ ...p, signal });
        upsertProject(p);
      },
      { rerender, onDone: () => { toast('解析完成'); open(`#/p/${p.id}/2`); } },
    );
  };
}

// ---------- 第二步：解析 ----------

function renderAnalysisStep(body, p, { open, rerender }) {
  if (!p.analysis) {
    body.innerHTML = emptyStep('尚未解析原稿', '先解析出世界观、角色与冲突，才能推荐改编类型。',
      `<a class="btn primary" href="#/p/${esc(p.id)}/1">回到原稿</a>`);
    return;
  }
  const a = p.analysis;
  body.innerHTML = `
    <div class="analysis">
      <section class="block">
        <h3 class="block-title">世界观</h3>
        <p class="lead">${esc(a.worldview)}</p>
        <div class="tags">${(a.tone || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      </section>
      <section class="block">
        <h3 class="block-title">角色 <span class="count">${a.characters.length}</span></h3>
        <div class="cast">${a.characters.map(
          (c) => `
          <div class="cast-row">
            <div class="cast-name">${esc(c.name)}<span class="role">${esc(c.role)}</span></div>
            <p>${esc(c.line)}</p>
            <div class="tags thin">${(c.traits || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
          </div>`,
        ).join('')}</div>
      </section>
      <section class="block half">
        <h3 class="block-title">核心冲突</h3>
        <ol class="numbered">${(a.conflicts || []).map((c) => `<li>${esc(c)}</li>`).join('')}</ol>
      </section>
      <section class="block half">
        <h3 class="block-title">改编抓手</h3>
        <ol class="numbered accent">${(a.hooks || []).map((c) => `<li>${esc(c)}</li>`).join('')}</ol>
      </section>
    </div>
    <div class="step-actions">
      <button class="btn ghost" id="btn-reanalyze">${icon('refresh', 14)} 重新解析</button>
      <a class="btn primary" href="#/p/${esc(p.id)}/3">前往选型 ${icon('arrowRight', 14)}</a>
    </div>`;

  body.querySelector('#btn-reanalyze').onclick = () => {
    runStage(
      p,
      'analyze',
      async (signal) => {
        p.analysis = await analyzeSource({ ...p, signal });
        upsertProject(p);
      },
      { rerender, onDone: () => toast('已重新解析') },
    );
  };
}

// ---------- 第三步：选型 ----------

// 第叁步的段位记忆（智能推荐 recs / 快速配置 simple / 高级配置 advanced），会话内有效
const genreTabs = new Map();

function renderGenreStep(body, p, { open, rerender }) {
  if (!p.analysis) {
    body.innerHTML = emptyStep('缺少解析结果', '先完成第二步「解析」，再来挑选游戏类型。',
      `<a class="btn primary" href="#/p/${esc(p.id)}/2">去解析</a>`);
    return;
  }

  const tab = genreTabs.get(p.id) || 'recs';
  const genGdd = (overwriteConfirm) => {
    const run = () => runStage(
      p,
      'gdd',
      async (signal) => {
        p.gdd = await generateGdd({ ...p, signal });
        upsertProject(p);
      },
      { rerender, onDone: () => { toast('设计案已生成'); open(`#/p/${p.id}/4`); } },
    );
    if (overwriteConfirm && p.gdd) {
      confirmBox('重新生成会覆盖现有设计案，继续？', { confirmText: '重新生成' }).then((ok) => ok && run());
    } else run();
  };

  body.innerHTML = `
    <nav class="genre-tabs" role="tablist">
      ${[
        ['recs', '智能推荐'],
        ['simple', '快速配置'],
        ['advanced', '高级配置'],
      ].map(([id, label]) => `
        <button class="genre-tab ${tab === id ? 'on' : ''}" data-tab="${id}" role="tab" aria-selected="${tab === id}">${label}</button>`).join('')}
    </nav>
    <div id="genre-panel"></div>`;

  const panel = body.querySelector('#genre-panel');
  body.querySelectorAll('.genre-tab').forEach((b) => {
    b.onclick = () => {
      genreTabs.set(p.id, b.dataset.tab);
      renderGenreStep(body, p, { open, rerender });
    };
  });

  if (tab === 'simple' || tab === 'advanced') {
    import('./configurator.js').then(({ renderConfigPanel }) =>
      renderConfigPanel(panel, p, tab, { rerender, runGdd: () => genGdd(false) }));
    return;
  }
  renderRecsTab(panel, p, { rerender, genGdd, doRecommend: (regen) => doRecommend(regen) });

  function doRecommend(regenerate) {
    runStage(
      p,
      'recommend',
      async (signal) => {
        p.recommendations = await recommendTypes({ ...p, signal });
        if (!regenerate && !p.chosenType) p.chosenType = p.recommendations.candidates[0].type;
        upsertProject(p);
      },
      { rerender, onDone: () => toast('类型推荐已生成') },
    );
  }
}

function renderRecsTab(panel, p, { rerender, genGdd, doRecommend }) {
  const recs = p.recommendations?.candidates || [];
  if (!recs.length) {
    panel.innerHTML = emptyStep('尚未生成类型推荐', '根据解析结果，推演最适合这部作品的 3~4 个改编方向；也可以切到「快速配置」手动选型。',
      `<button class="btn primary" id="btn-rec">${icon('sparkle', 15)} 生成类型推荐</button>`);
    panel.querySelector('#btn-rec').onclick = () => doRecommend();
    return;
  }

  panel.innerHTML = `
    ${p.chosenType && !p.customType ? `<div class="chosen-hint">${icon('check', 14)} 当前已选：${esc(p.chosenType)}（点其他候选可改选）</div>` : ''}
    <div class="recs">${recs.map(
      (r) => `
      <button class="rec ${p.chosenType === r.type ? 'chosen' : ''}" data-type="${esc(r.type)}">
        <span class="rec-radio" aria-hidden="true"></span>
        <div class="rec-main">
          <div class="rec-head">
            <span class="rec-type">${esc(r.type)}</span>
            <span class="rec-fit"><i style="width:${Math.max(4, Math.min(100, r.fit))}%"></i><em>${r.fit}</em></span>
          </div>
          <p class="rec-tagline">${esc(r.tagline)}</p>
          <p class="rec-why">${esc(r.why)}</p>
          <p class="rec-loop">${icon('refresh', 12)} ${esc(r.loop)}</p>
        </div>
      </button>`,
    ).join('')}</div>
    <div class="custom-type">
      <span class="divider-label">都不合适？</span>
      <div class="custom-row">
        <input id="custom-input" placeholder="自定义类型，例如：节奏跑酷 · 关卡制" maxlength="30">
        <button class="btn ghost" id="btn-custom">采用此类型</button>
      </div>
    </div>
    <div class="step-actions">
      <button class="btn ghost" id="btn-rerec">${icon('refresh', 14)} 重新推荐</button>
      <button class="btn primary" id="btn-gdd" ${p.chosenType ? '' : 'disabled'}>生成本案 ${icon('arrowRight', 14)}</button>
    </div>`;

  panel.querySelectorAll('[data-type]').forEach((b) => {
    b.onclick = () => {
      p.chosenType = b.dataset.type;
      delete p.customType;
      upsertProject(p);
      rerender();
    };
  });
  panel.querySelector('#btn-custom').onclick = () => {
    const v = panel.querySelector('#custom-input').value.trim();
    if (!v) return toast('先填写自定义类型名称', 'error');
    p.chosenType = v;
    p.customType = true;
    upsertProject(p);
    toast(`已采用自定义类型：${v}`);
    rerender();
  };
  panel.querySelector('#btn-rerec').onclick = () => doRecommend(true);
  panel.querySelector('#btn-gdd').onclick = () => genGdd(p.gdd);
}

// ---------- 第四步：设计案 ----------

function renderGddStep(body, p, { open, rerender }) {
  if (!p.gdd) {
    body.innerHTML = emptyStep('尚未生成设计案', `按「${esc(p.chosenType || '已选类型')}」方向撰写核心循环、角色、章节与数值。`,
      `<button class="btn primary" id="btn-gen">${icon('feather', 15)} 生成设计案</button>`);
    body.querySelector('#btn-gen').onclick = () => gen();
    return;
  }
  const g = p.gdd;
  body.innerHTML = `
    <div class="gdd-layout">
      <nav class="gdd-toc" aria-label="设计案目录">
        <span class="toc-group">概念</span>
        <button class="toc-link" data-target="g-head">开篇</button>
        <span class="toc-group">设计</span>
        <button class="toc-link" data-target="g-loop">核心循环</button>
        <button class="toc-link" data-target="g-cast">角色</button>
        <button class="toc-link" data-target="g-chapters">章节</button>
        <span class="toc-group">系统</span>
        <button class="toc-link" data-target="g-economy">数值经济</button>
        <button class="toc-link" data-target="g-art">美术方向</button>
        <button class="toc-link" data-target="g-selling">差异化</button>
      </nav>
      <article class="gdd">
      <header class="gdd-head" id="g-head">
        <h2>${esc(g.title)}</h2>
        <p class="logline">${esc(g.logline)}</p>
        <div class="tags">${(g.artDirection?.keywords || []).slice(0, 4).map((k) => `<span class="tag">${esc(k)}</span>`).join('')}</div>
      </header>
      <section class="block" id="g-loop">
        <h3 class="block-title">核心循环</h3>
        <ol class="loop">${(g.coreLoop || []).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
      </section>
      <section class="block" id="g-cast">
        <h3 class="block-title">角色</h3>
        <table class="table"><thead><tr><th>角色</th><th>定位</th><th>关键属性</th><th>技能</th></tr></thead>
        <tbody>${(g.characters || []).map(
          (c) => `<tr><td class="strong">${esc(c.name)}</td><td>${esc(c.role)}</td>
          <td>${Object.entries(c.stats || {}).map(([k, v]) => `<span class="kv">${esc(k)} ${esc(v)}</span>`).join('')}</td>
          <td>${(c.skills || []).map((s) => esc(s)).join('；')}</td></tr>`,
        ).join('')}</tbody></table>
      </section>
      <section class="block" id="g-chapters">
        <h3 class="block-title">章节</h3>
        <div class="chapters">${(g.chapters || []).map(
          (c, i) => `<div class="chapter"><h4><span>${i + 1}</span>${esc(c.title)}</h4>
          ${c.objective ? `<p class="objective">${esc(c.objective)}</p>` : ''}
          <ul>${(c.beats || []).map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>`,
        ).join('')}</div>
      </section>
      <section class="block" id="g-economy">
        <h3 class="block-title">数值与经济</h3>
        <table class="table"><thead><tr><th>资源</th><th>获取</th><th>消耗</th></tr></thead>
        <tbody>${(g.economy?.resources || []).map(
          (r) => `<tr><td class="strong">${esc(r.name)}</td><td>${esc(r.source)}</td><td>${esc(r.sink)}</td></tr>`,
        ).join('')}</tbody></table>
        ${g.economy?.progression ? `<p class="objective">${esc(g.economy.progression)}</p>` : ''}
      </section>
      <section class="block" id="g-art">
        <h3 class="block-title">美术方向</h3>
        ${g.artDirection?.concept ? `<p class="lead">${esc(g.artDirection.concept)}</p>` : ''}
        <div class="palette">${(g.artDirection?.palette || []).map(
          (c) => `<div class="swatch"><i style="background:${esc(c.hex)}"></i><span>${esc(c.hex)}<em>${esc(c.usage)}</em></span></div>`,
        ).join('')}</div>
        ${g.artDirection?.references?.length ? `<p class="ref">参照：${g.artDirection.references.map(esc).join('；')}</p>` : ''}
      </section>
      <section class="block" id="g-selling">
        <h3 class="block-title">差异化卖点</h3>
        <ol class="numbered accent">${(g.differentiators || []).map((d) => `<li>${esc(d)}</li>`).join('')}</ol>
      </section>
      </article>
    </div>
    <div class="step-actions">
      <button class="btn ghost" id="btn-redo">${icon('refresh', 14)} 重新生成</button>
      <button class="btn ghost" id="btn-export">${icon('download', 14)} 导出设计案</button>
      <button class="btn primary" id="btn-script">${icon('play', 15)} 生成可玩原型</button>
    </div>`;

  body.querySelector('#btn-redo').onclick = () => gen();

  // 目录：平滑滚动 + 当前区块点亮（不用锚点 href，避免触发 hashchange 重渲染）
  const tocLinks = [...body.querySelectorAll('.toc-link')];
  tocLinks.forEach((link) => {
    link.onclick = () => {
      const target = body.querySelector('#' + link.dataset.target);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  });
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (en.isIntersecting) {
          tocLinks.forEach((l) => l.classList.toggle('on', l.dataset.target === en.target.id));
        }
      }
    },
    { rootMargin: '-20% 0px -65% 0px' },
  );
  tocLinks.forEach((l) => {
    const sec = body.querySelector('#' + l.dataset.target);
    if (sec) io.observe(sec);
  });

  body.querySelector('#btn-export').onclick = () => {
    downloadBlob(`${safeFilename(g.title || p.title)}-设计案.md`, gddToMarkdown(p), 'text/markdown');
    toast('设计案已导出');
  };
  body.querySelector('#btn-script').onclick = () => {
    runStage(
      p,
      'script',
      async (signal) => {
        p.script = await generateScript({ ...p, signal });
        upsertProject(p);
      },
      { rerender, onDone: () => { toast('可玩剧本已生成'); open(`#/p/${p.id}/5`); } },
    );
  };

  function gen() {
    runStage(
      p,
      'gdd',
      async (signal) => {
        p.gdd = await generateGdd({ ...p, signal });
        upsertProject(p);
      },
      { rerender, onDone: () => toast('设计案已生成') },
    );
  }
}

// ---------- 第五步：原型 ----------

function renderProtoStep(body, p, { open, rerender }) {
  if (!p.script) {
    body.innerHTML = emptyStep('尚未生成可玩剧本', p.gdd ? '把设计案编译成分支叙事剧本：属性、检定与多结局。'
      : '先完成第四步「设计案」，再生成可玩剧本。',
      p.gdd ? `<button class="btn primary" id="btn-gen">${icon('play', 15)} 生成可玩剧本</button>`
        : `<a class="btn primary" href="#/p/${esc(p.id)}/4">去设计案</a>`);
    body.querySelector('#btn-gen')?.addEventListener('click', () => gen());
    return;
  }
  const s = p.script;
  const endings = allEndings(s);
  const save = loadSave(p.id);
  const unlocked = new Set((save?.state?.unlockedEndings || []).map((e) => e.id));

  body.innerHTML = `
    <div class="proto">
      <div class="proto-main">
        <div class="proto-title">
          <h2>${esc(s.title)}</h2>
          <p>${esc(p.gdd?.logline || '')}</p>
        </div>
        <div class="proto-meta">
          <span>${icon('compass', 14)} ${s.scenes.length} 个场景</span>
          <span>${icon('sparkle', 14)} ${s.stats.map((x) => esc(x.name)).join(' / ')}</span>
          <span>${icon('play', 14)} ${endings.length} 个结局</span>
        </div>
        <div class="step-actions center">
          ${save ? `<button class="btn ghost lg" id="btn-resume">${icon('play', 14)} 继续上次（${esc(save.state.unlockedEndings.length)} 结局）</button>` : ''}
          <button class="btn primary lg" id="btn-play">${icon('play', 15)} ${save ? '从头开一局' : '开始试玩'}</button>
          <button class="btn primary lg" id="btn-game">${icon('compass', 15)} 生成 3D 游戏原型</button>
        </div>
        <p class="game-note">维度真实生效：${esc((p.genreProfile?.perspective || []).length ? '视角 → ' + ({ fp: '第一人称', tp: '第三人称', 'top-down': '俯视角', 'side-scroll': '横版卷轴', isometric: '等距视角' }[p.genreProfile.perspective[0]] || '第三人称') : '相机默认第三人称（可在选型里配视角）')}；${esc((p.genreProfile?.visual || []).length ? '画面 → ' + ({ pixel: '体素像素化', '2d': '正交扁平化', '2.5d': '2.5D 构图', '3d': '全 3D 透视' }[p.genreProfile.visual[0]] || '全 3D') : '默认全 3D')}；题材 → 世界色板与命名；剧本属性 → 游戏 HUD。机制为「移动/跳跃/射击/踩踏/收集」原型层，产出目录双击 index.html 即玩。</p>
        <div class="game-out" id="game-out" hidden>
          <span class="game-ok">${icon('check', 14)} 3D 原型已生成</span>
          <a class="btn primary" id="btn-open-game" href="#" target="_blank" rel="noopener">${icon('play', 14)} 打开游戏</a>
          <code class="game-dir" id="game-dir"></code>
        </div>
      </div>
      <aside class="proto-side">
        <h3 class="block-title">结局图鉴 <span class="count">${unlocked.size}/${endings.length}</span></h3>
        <div class="gallery">${endings.map(
          (e) => `<div class="stamp ${unlocked.has(e.id) ? 'on' : ''} ${e.kind}">
            <span class="seal-face">${unlocked.has(e.id) ? esc(e.title) : '未解锁'}</span>
            <span class="seal-kind">${kindLabel(e.kind)}</span>
          </div>`,
        ).join('')}</div>
        <div class="side-actions">
          <button class="btn ghost sm" id="btn-regen">${icon('refresh', 13)} 重新生成剧本</button>
          <button class="btn ghost sm" id="btn-export-html">${icon('download', 13)} 导出独立 HTML</button>
        </div>
      </aside>
    </div>`;

  const play = (resume) => openPlayer(p, { resume, onClose: () => renderProject(p.id, 5, { open, rerender }) });
  body.querySelector('#btn-play').onclick = () => play(false);
  body.querySelector('#btn-resume')?.addEventListener('click', () => play(true));

  // 生成 3D 可玩原型：工案维度 → 游戏参数 → 模板 HTML → 服务器写入 public/games/<id>/
  body.querySelector('#btn-game').onclick = async () => {
    const btn = body.querySelector('#btn-game');
    btn.disabled = true;
    btn.textContent = '正在生成 3D 原型…';
    try {
      const cfg = buildGameConfig(p);
      const html = buildGameHtml(cfg);
      const res = await fetch('/api/game/write', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: p.id, html }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || `写入失败（HTTP ${res.status}）`);
      const out = body.querySelector('#game-out');
      out.hidden = false;
      out.querySelector('#btn-open-game').href = data.url;
      out.querySelector('#game-dir').textContent = data.dir;
      window.open(data.url, '_blank');
    } catch (err) {
      toast(String(err.message || err).slice(0, 80), 'error');
      btn.disabled = false;
      btn.innerHTML = `${icon('compass', 15)} 生成 3D 游戏原型`;
      return;
    }
    btn.textContent = '重新生成 3D 原型';
    btn.disabled = false;
  };
  body.querySelector('#btn-regen').onclick = async () => {
    if (!(await confirmBox('重新生成会覆盖当前剧本与结局图鉴进度，确定？', { danger: true, confirmText: '重新生成' }))) return;
    gen();
  };
  body.querySelector('#btn-export-html').onclick = () => {
    downloadBlob(`${safeFilename(s.title)}.html`, buildStandaloneHtml(s, { sourceTitle: p.title, genre: p.chosenType }), 'text/html');
    toast('独立 HTML 已导出，双击即可离线游玩');
  };

  function gen() {
    runStage(
      p,
      'script',
      async (signal) => {
        p.script = await generateScript({ ...p, signal });
        upsertProject(p);
        localStorage.removeItem(saveKeyOf(p.id)); // 新剧本重置存档
      },
      { rerender, onDone: () => toast('可玩剧本已生成') },
    );
  }
}

function kindLabel(kind) {
  return { good: '善终', neutral: '中庸', bad: '警世' }[kind] || '结局';
}

function emptyStep(title, desc, actionHtml) {
  return `<div class="empty">${icon('feather', 24)}<h3>${esc(title)}</h3><p>${esc(desc)}</p>${actionHtml}</div>`;
}
