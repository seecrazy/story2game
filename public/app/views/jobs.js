// 开发任务：后台作业的列表与进度页。
// 作业在服务端执行，页面只负责轮询展示；离开页面不会中断任务。
import { esc, toast, modal, fmtTime } from '../ui.js';
import { icon } from '../icons.js';
import { getProject, upsertProject } from '../store.js';

const STATUS = {
  queued: ['排队中', 'muted'],
  running: ['进行中', 'running'],
  done: ['已完成', 'done'],
  failed: ['失败', 'failed'],
  cancelled: ['已取消', 'muted'],
  interrupted: ['已中断', 'failed'],
};
const ACTIVE = new Set(['queued', 'running']);
const POLL_MS = 1200;
const CHECK_NAMES = { lint: '违禁 API 检查', load: '加载', shape: '结构', afk: '挂机', goal: '主动游玩', random: '随机操作', progress: '可观测进展', win: '通关可达性' };
const ORIGIN_LABEL = { user: '按指定', model: '模型选择', fallback: '兜底' };

let pollTimer = null;
let pollSeq = 0; // 每次 render 递增，旧轮询自行退出

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

async function getJson(url, opts) {
  const res = await fetch(url, { cache: 'no-store', ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `请求失败（HTTP ${res.status}）`);
  return data;
}

const badge = (status) => {
  const [label, cls] = STATUS[status] || [status, 'muted'];
  return `<span class="job-badge ${cls}">${esc(label)}</span>`;
};

const duration = (job, now = Date.now()) => {
  const from = job.startedAt || job.createdAt;
  const to = job.finishedAt || now;
  const s = Math.max(0, Math.round((to - from) / 1000));
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
};

const gameTitle = (job) => job.result?.plan?.title || job.plan?.title || '';
const stackLabel = (job) => job.result?.stackName || job.stackResolvedLabel || (job.stack && job.stack !== 'auto' ? job.stack : '');
/** 技术栈是怎么定下来的：按指定 / 模型选择（附理由）/ 兜底（说明为什么没用模型的） */
const stackNote = (job) => {
  const origin = job.result?.stackOrigin || (job.stackReason === '按指定' ? 'user' : 'model');
  const why = job.result?.stackReason || job.stackReason || '';
  return origin === 'user' ? '按指定' : `${ORIGIN_LABEL[origin] || '选择'}：${why}`;
};
/** 这些变了就该重画侧栏（技术栈在「规划玩法」阶段才定下来） */
const sideSig = (job) => `${job.status}|${job.stackResolvedLabel || ''}|${job.stackReason || ''}`;

function stageName(job) {
  const s = (job.stages || []).find((x) => x.state === 'running');
  return s ? s.name : '';
}

const playUrl = (job) => job.result?.playUrl || (job.result?.entry ? `/play/by-job/${job.id}/${job.result.entry}` : '');

// ---------- 列表 ----------

export function renderJobs({ open }) {
  stopPolling();
  const seq = ++pollSeq;
  const view = document.getElementById('view');
  view.innerHTML = `
    <div class="list-head">
      <div>
        <a class="back" href="#/">${icon('arrowRight', 14)}<span>工案列表</span></a>
        <h2 class="list-title">开发任务 <span class="count" id="jobs-count"></span></h2>
      </div>
    </div>
    <div id="jobs-body"><div class="spinner-wrap"><span class="spinner"></span><span class="spinner-label">读取任务列表…</span></div></div>`;
  const body = view.querySelector('#jobs-body');

  const draw = (jobs) => {
    view.querySelector('#jobs-count').textContent = jobs.length ? `${jobs.length}` : '';
    if (!jobs.length) {
      body.innerHTML = `<div class="empty">${icon('compass', 24)}<h3>还没有开发任务</h3><p>在工案第五步「开发」里点「开始后台开发」，戏造会自己选定或按你指定的技术栈，规划玩法、编写程序、跑测试，再输出到指定目录。</p></div>`;
      return;
    }
    body.innerHTML = `<div class="rows">${jobs.map((j) => `
      <a class="row job-row" href="#/job/${esc(j.id)}">
        <span class="row-index">${badge(j.status)}</span>
        <div class="row-main">
          <div class="row-title"><span class="t">${esc(j.title)}</span>${gameTitle(j) ? `<span class="genre">${esc(gameTitle(j))}</span>` : ''}</div>
          <div class="row-meta">
            ${stackLabel(j) ? `<span>${esc(stackLabel(j))}</span>` : ''}
            <span>${fmtTime(j.createdAt)} 发起</span>
            ${j.status === 'running' && j.stage ? `<span>${esc(stageName(j))}</span>` : ''}
            <span>${duration(j)}${ACTIVE.has(j.status) ? '（进行中）' : ' 用时'}</span>
            ${j.result?.testPassed ? `<span class="job-ok">${icon('check', 12)} 测试通过</span>` : ''}
            ${j.status === 'failed' && j.error ? `<span class="job-err">${esc(j.error.slice(0, 48))}</span>` : ''}
          </div>
          ${ACTIVE.has(j.status) ? `<div class="job-bar"><i style="width:${j.progress || 0}%"></i></div>` : ''}
        </div>
        <span class="open-hint">查看进度 ${icon('arrowRight', 14)}</span>
      </a>`).join('')}</div>`;
  };

  const tick = async () => {
    try {
      const data = await getJson('/api/jobs');
      if (seq !== pollSeq) return;
      draw(data.jobs || []);
    } catch (err) {
      if (seq !== pollSeq) return;
      body.innerHTML = `<div class="error-box">${icon('alert', 16)}<div><strong>读不到任务列表</strong><p>${esc(err.message)}</p></div></div>`;
    }
  };
  tick();
  pollTimer = setInterval(tick, POLL_MS * 2);
}

// ---------- 进度页 ----------

export function renderJobDetail(id, { open }) {
  stopPolling();
  const seq = ++pollSeq;
  const view = document.getElementById('view');
  view.innerHTML = `
    <a class="back" href="#/jobs">${icon('arrowRight', 14)}<span>开发任务</span></a>
    <div id="job-body"><div class="spinner-wrap"><span class="spinner"></span><span class="spinner-label">读取任务…</span></div></div>`;
  const body = view.querySelector('#job-body');

  let job = null;
  let logFrom = 0;
  let logBox = null;
  let lastStatus = '';
  let lastSig = '';

  const sideHtml = (j, project) => {
    const r = j.result;
    const parts = [];
    if (ACTIVE.has(j.status)) {
      parts.push(`<div class="job-side-block"><h4>正在进行</h4><p>${esc(stageName(j) || (j.status === 'queued' ? '等待前面的任务完成' : '…'))}</p>
        ${j.stackResolvedLabel ? `<p class="job-stack">${icon('compass', 13)} ${esc(j.stackResolvedLabel)} · ${esc(stackNote(j))}</p>` : ''}
        <p class="dim">任务在服务端后台执行，可以离开本页；稍后在「开发任务」里查看结果。</p>
        <button class="btn danger sm" id="btn-cancel">${icon('x', 13)} 取消任务</button></div>`);
    }
    if (r?.entry) {
      parts.push(`<div class="job-side-block">
          <h4>${r.testPassed ? '开发完成' : '产物已输出（未通过自动测试）'}</h4>
          ${!r.testPassed ? `<p class="warn">自动测试没有全部通过，游戏可能有错误；下面的按钮仍可试玩排查。</p>` : ''}
          <div class="job-actions">
            <button class="btn primary" id="btn-play">${icon('play', 15)} 试玩</button>
            <a class="btn ghost" href="${esc(playUrl(j))}" target="_blank" rel="noopener">新标签页打开 ${icon('arrowRight', 13)}</a>
            ${project ? `<a class="btn ghost" href="#/p/${esc(project.id)}/5" title="按当前工案与设计重新生成，输出到新版本目录，不影响这个产物">${icon('sparkle', 13)} 按工案重新开发</a>` : ''}
          </div>
          <dl class="job-kv">
            <dt>输出目录</dt><dd><code>${esc(r.outDir)}</code><button class="link-btn" id="btn-copy" title="复制路径">${icon('copy', 13)} 复制</button></dd>
            <dt>技术栈</dt><dd>${esc(r.stackName)} · ${esc(stackNote(j))}</dd>
            <dt>玩法</dt><dd>${esc(r.plan.goal)}</dd>
            <dt>操作</dt><dd>${(r.plan.controls || []).map(esc).join('；')}</dd>
            <dt>自动测试</dt><dd>${r.attempts > 1 ? `经 ${r.attempts} 轮修复后` : ''}${r.testPassed ? '通过' : '未通过'}<button class="link-btn" id="btn-report">查看报告</button></dd>
          </dl>
          ${project ? `<div class="job-sync">${icon('check', 13)} <span>解析与设计案${j.artifacts && Object.keys(j.artifacts).length ? '已同步回工案，' : ''}可在工案里查看或重新发起。</span></div>` : ''}
        </div>`);
    } else if (!ACTIVE.has(j.status)) {
      parts.push(`<div class="job-side-block"><h4>${r?.testReport ? '测试报告' : '没有产出'}</h4>
        <p class="warn">${r?.testReport ? '多轮修复后仍有问题，没有生成可玩的产物。' : '任务在产出游戏之前就结束了，具体原因见上方提示与执行日志。'}</p>
        ${r?.testReport ? '<button class="link-btn" id="btn-report">查看报告</button>' : ''}</div>`);
    }
    if (r?.build?.summary && r.stack === 'cocos-creator') {
      parts.push(`<div class="job-side-block"><h4>Cocos 构建</h4><p>${esc(r.build.summary)}</p></div>`);
    }
    return parts.join('') || `<div class="job-side-block"><p class="dim">${j.status === 'queued' ? '排队中' : '正在启动…'}</p></div>`;
  };

  const bindSide = (j) => {
    body.querySelector('#btn-cancel')?.addEventListener('click', async () => {
      const btn = body.querySelector('#btn-cancel');
      btn.disabled = true;
      try { await getJson(`/api/jobs/${j.id}/cancel`, { method: 'POST' }); } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
    });
    body.querySelector('#btn-play')?.addEventListener('click', () => openPlay(j));
    body.querySelector('#btn-copy')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(j.result.outDir); toast('路径已复制'); }
      catch { toast('复制失败，请手动选择路径', 'error'); }
    });
    body.querySelector('#btn-report')?.addEventListener('click', () => showReport(j));
  };

  const draw = () => {
    const active = ACTIVE.has(job.status);
    const project = job.projectId ? getProject(job.projectId) : null;
    const title = gameTitle(job);
    body.innerHTML = `
      <div class="proj-head">
        <div class="proj-title">
          ${badge(job.status)}
          <h1>${esc(job.title)}</h1>
          ${title ? `<span class="genre">${esc(title)}</span>` : ''}
        </div>
        <div class="row-meta job-meta">
          <span>${icon('compass', 13)} <span id="job-stack">${esc(stackLabel(job) || (job.stack === 'auto' ? '技术栈由模型选择' : ''))}</span></span>
          ${job.model ? `<span>模型 ${esc(job.model)}</span>` : ''}
          <span>${fmtTime(job.createdAt)} 发起</span>
          <span>${duration(job)}${active ? '（进行中）' : ' 用时'}</span>
          ${project ? `<a href="#/p/${esc(project.id)}/5">回到工案 ${icon('arrowRight', 13)}</a>` : ''}
        </div>
      </div>
      <ol class="job-steps">${(job.stages || []).map((s) => `
        <li class="job-step ${s.state}" title="${esc(s.name)}"><i></i><span>${esc(s.name)}</span></li>`).join('')}
      </ol>
      <div class="job-progress"><div class="job-track"><i style="width:${job.progress || 0}%"></i></div><em>${job.progress || 0}%</em></div>
      ${job.status === 'failed' || job.status === 'interrupted' ? `
        <div class="error-box">${icon('alert', 16)}<div><strong>${job.status === 'interrupted' ? '任务被中断' : '开发失败'}</strong><p>${esc(job.error || '')}</p></div>
          ${project ? `<a class="btn ghost sm" href="#/p/${esc(project.id)}/5">重新发起</a>` : ''}</div>` : ''}
      ${job.status === 'cancelled' && job.error ? `<div class="notice">${icon('x', 15)}<div>${esc(job.error)}</div></div>` : ''}
      <div class="job-layout">
        <section class="job-log-wrap">
          <div class="job-log-head"><span>执行日志</span><span class="count" id="job-log-n"></span></div>
          <pre class="job-log" id="job-log"></pre>
        </section>
        <aside class="job-side" id="job-side">${sideHtml(job, project)}</aside>
      </div>`;
    logBox = body.querySelector('#job-log');
    logBox.textContent = job.log.map((l) => l.m).join('\n');
    logFrom = job.logFrom + (job.log || []).length;
    body.querySelector('#job-log-n').textContent = `${job.logTotal} 行`;
    bindSide(job);
    logBox.scrollTop = logBox.scrollHeight;
    lastSig = sideSig(job);
  };

  const tick = async () => {
    try {
      const data = await getJson(`/api/jobs/${encodeURIComponent(id)}?log=${logFrom}`);
      if (seq !== pollSeq) return;
      const prev = job;
      job = data.job;
      mergeArtifacts(job);
      if (!prev || lastStatus !== job.status || !ACTIVE.has(job.status)) {
        // 整页重绘（首帧 / 状态变化 / 收尾）；进行中只增量更新
        draw();
        lastStatus = job.status;
      } else {
        if (job.log && job.log.length && logBox) {
          const stick = logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight < 40;
          logBox.textContent += (logBox.textContent ? '\n' : '') + job.log.map((l) => l.m).join('\n');
          logFrom = job.logFrom + job.log.length;
          body.querySelector('#job-log-n').textContent = `${job.logTotal} 行`;
          if (stick) logBox.scrollTop = logBox.scrollHeight;
        }
        const bar = body.querySelector('.job-track i');
        if (bar) bar.style.width = `${job.progress || 0}%`;
        const pct = body.querySelector('.job-progress em');
        if (pct) pct.textContent = `${job.progress || 0}%`;
        (job.stages || []).forEach((s, i) => {
          const li = body.querySelectorAll('.job-step')[i];
          if (li) li.className = `job-step ${s.state}`;
        });
        const cur = body.querySelector('#job-side h4 + p');
        if (cur) cur.textContent = stageName(job) || '…';
        if (sideSig(job) !== lastSig) {
          // 技术栈刚定下来：重画侧栏与标题行的技术栈
          lastSig = sideSig(job);
          const slot = body.querySelector('#job-side');
          if (slot) { slot.innerHTML = sideHtml(job, job.projectId ? getProject(job.projectId) : null); bindSide(job); }
          const label = body.querySelector('#job-stack');
          if (label) label.textContent = stackLabel(job);
        }
      }
      if (!ACTIVE.has(job.status)) stopPolling();
    } catch (err) {
      if (seq !== pollSeq) return;
      stopPolling();
      body.innerHTML = `<div class="error-box">${icon('alert', 16)}<div><strong>读不到这个任务</strong><p>${esc(err.message)}</p></div>
        <a class="btn ghost" href="#/jobs">返回任务列表</a></div>`;
    }
  };

  const openPlay = (j) => {
    const m = modal({ width: 1120, onClose: () => { document.body.classList.remove('no-scroll'); } });
    document.body.classList.add('no-scroll');
    m.body.classList.add('modal-game');
    m.body.innerHTML = `
      <div class="modal-title">${icon('play', 16)} 试玩《${esc(j.result.plan.title)}》</div>
      <div class="modal-sub">${esc((j.result.plan.controls || []).join('；'))} · 结束后按 R 重开 · <a href="${esc(playUrl(j))}" target="_blank" rel="noopener">新标签页打开</a></div>
      <iframe class="game-frame" sandbox="allow-scripts allow-pointer-lock" src="${esc(playUrl(j))}" title="游戏画面" allowfullscreen></iframe>`;
  };

  const showReport = (j) => {
    const rep = j.result?.testReport;
    const m = modal({ width: 720 });
    m.body.innerHTML = `
      <div class="modal-title">自动测试报告</div>
      <div class="modal-sub">${rep ? esc(rep.summary) : '还没有报告'}</div>
      ${rep ? `<table class="table"><thead><tr><th>检查</th><th>结果</th><th>说明</th></tr></thead><tbody>
        ${(rep.checks || []).map((c) => `<tr><td class="strong">${esc(CHECK_NAMES[c.id] || c.id)}</td><td>${c.ok ? '通过' : '未过'}</td><td>${esc(c.note)}</td></tr>`).join('')}
      </tbody></table>
      ${(rep.errors || []).length ? `<h4 class="report-h">失败项</h4><ol class="numbered">${rep.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ol>` : ''}
      ${(rep.warnings || []).length ? `<h4 class="report-h">警告</h4><ul class="numbered">${rep.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}` : ''}`;
  };

  tick();
  pollTimer = setInterval(tick, POLL_MS);
}

/** 某个工案最近的一次作业（列表按发起时间倒序） */
export const latestJobOf = (projectId, jobs = []) => jobs.find((j) => j.projectId === projectId) || null;

// 作业过程中产出的解析 / 推荐 / 设计案同步回工案（只补空，不覆盖已有的内容）。
// 任务中途失败时，已经算出来的部分也要带回来。
const merged = new Set();
export function mergeArtifacts(job) {
  if (!job || !job.projectId || ACTIVE.has(job.status) || merged.has(job.id)) return;
  const p = getProject(job.projectId);
  if (!p) return;
  const a = job.artifacts || {};
  if (a.analysis && !p.analysis) p.analysis = a.analysis;
  if (a.gdd && !p.gdd) p.gdd = a.gdd;
  if (Array.isArray(a.recommendations) && a.recommendations.length && !p.recommendations?.candidates?.length) p.recommendations = { candidates: a.recommendations };
  if (!p.chosenType && a.recommendations?.[0]) p.chosenType = a.recommendations[0].type;
  const r = job.result || {};
  p.lastJob = {
    id: job.id, status: job.status, stack: r.stack || (job.stack !== 'auto' ? job.stack : ''), stackName: r.stackName || job.stackResolvedLabel || '',
    stackReason: r.stackReason || job.stackReason || '', outDir: r.outDir || job.outDir || '',
    title: gameTitle(job), entry: r.entry || '', playUrl: playUrl(job), testPassed: Boolean(r.testPassed),
    finishedAt: job.finishedAt || Date.now(), error: job.error || '',
  };
  upsertProject(p, { touch: false });
  merged.add(job.id);
}
