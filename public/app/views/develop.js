// 开发面板：选技术栈（自动 = 模型自主选型 / 指定 = 按指定）、指定输出目录（有默认值）、发起后台开发作业。
import { esc, toast, fmtTime } from '../ui.js';
import { icon } from '../icons.js';
import { hasKey, upsertProject } from '../store.js';
import { latestJobOf, mergeArtifacts } from './jobs.js';

const ACTIVE = new Set(['queued', 'running']);
/** 粘贴的原稿超过这个长度，作业就不再抓取链接（与服务端一致） */
const MIN_PASTED_SOURCE = 200;

async function api(url, opts) {
  const res = await fetch(url, { cache: 'no-store', ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `请求失败（HTTP ${res.status}）`);
  return data;
}

/**
 * @param box 面板容器（已插入文档）
 * @param p 工案
 * @param {{ open }} ctx
 */
export async function renderDevelopPanel(box, p, { open }) {
  let env = null;
  let loadErr = '';
  let jobs = [];
  const [envRes, jobsRes] = await Promise.all([
    api('/api/env').then((d) => ({ env: d.env }), (err) => ({ loadErr: err.message })),
    api('/api/jobs').then((d) => ({ jobs: d.jobs || [] }), () => ({ jobs: [] })),
  ]);
  env = envRes.env || null;
  loadErr = envRes.loadErr || '';
  jobs = jobsRes.jobs;
  if (!box.isConnected) return; // 用户已经切走

  // 「上次开发」以服务端记录为准：任务在后台跑，用户未必打开过任务页
  const last = latestJobOf(p.id, jobs);
  if (last && !ACTIVE.has(last.status)) {
    if (last.artifacts?.length || last.result) {
      api(`/api/jobs/${encodeURIComponent(last.id)}?log=1000000`).then((d) => mergeArtifacts(d.job)).catch(() => {});
    } else {
      mergeArtifacts(last);
    }
  }

  const src = String(p.source || '').trim();
  const ready = Boolean(src || p.sourceUrl) || Boolean(p.analysis && p.gdd);
  const stacks = env?.stacks || [];
  const picked = p.devStack && stacks.some((s) => s.id === p.devStack && s.available) ? p.devStack : 'auto';
  const autoNote = [
    p.genreProfile?.visual?.length ? `画面：${p.genreProfile.visual.join(' / ')}` : '',
    p.genreProfile?.perspective?.length ? `视角：${p.genreProfile.perspective.join(' / ')}` : '',
  ].filter(Boolean).join('，');
  // 没有密钥就没法发起：按钮直接置灰并说明原因，别让人点了才报错
  const noKey = !hasKey() && !window.__S2G_ENV_KEY__;

  box.innerHTML = `
    <section class="dev">
      <h3 class="block-title">可玩游戏开发</h3>
      <p class="dev-lead">戏造自己完成：选定技术栈 → 规划玩法 → 编写游戏程序 → 无头测试（不过关就带着报告修）→ 输出到目录。任务在服务端后台执行，可以离开页面，稍后在「开发任务」里看进度和结果。</p>
      ${loadErr ? `<div class="error-box">${icon('alert', 16)}<div><strong>读不到本机环境</strong><p>${esc(loadErr)}</p></div></div>` : ''}
      <div class="dev-grid">
        <div class="field">
          <span>技术栈</span>
          <div class="stack-list" role="radiogroup" aria-label="技术栈">
            <label class="stack-card ${picked === 'auto' ? 'on' : ''}">
              <input type="radio" name="dev-stack" value="auto" ${picked === 'auto' ? 'checked' : ''}>
              <span class="stack-main"><strong>自动选择</strong><small>由模型按玩法与画面，在本机可用的技术栈里选，并说明理由</small></span>
              ${autoNote ? `<em>${esc(autoNote)}</em>` : ''}
            </label>
            ${stacks.map((s) => `
            <label class="stack-card ${picked === s.id ? 'on' : ''} ${s.available ? '' : 'off'}">
              <input type="radio" name="dev-stack" value="${esc(s.id)}" ${picked === s.id ? 'checked' : ''} ${s.available ? '' : 'disabled'}>
              <span class="stack-main"><strong>${esc(s.name)}</strong><small>${esc(s.tech)}</small></span>
              <em class="${s.available ? '' : 'warn'}">${esc(s.available ? s.fit : s.detail)}</em>
            </label>`).join('')}
          </div>
          ${env && !env.cocos?.available ? `<details class="dev-more"><summary>已安装 Cocos Creator 却没检测到？指定路径</summary>
            <div class="dir-row" style="margin-top:8px"><input id="dev-cocos" placeholder="C:\\Program Files\\…\\CocosCreator.exe">
              <button class="btn ghost sm" id="dev-cocos-save">保存并重新检测</button></div></details>` : ''}
        </div>
        <div class="field">
          <span>输出目录 <em class="count-hint">每个游戏一个子文件夹</em></span>
          <div class="dir-row"><input id="dev-dir" placeholder="${esc(env?.gamesDir || '留空使用默认目录')}" spellcheck="false"></div>
          <small class="field-hint">留空用默认目录：<code>${esc(env?.gamesDir || '（读不到）')}</code> <button class="link-btn" id="dev-dir-save" title="把上面填的目录保存为默认">保存为默认</button></small>
        </div>
      </div>
      ${!ready ? `<div class="notice">${icon('alert', 15)}<div>还没有原稿：先在第一步粘贴正文或提供链接。</div>
        <a class="btn ghost sm" href="#/p/${esc(p.id)}/1">去原稿</a></div>` : ''}
      ${noKey ? `<div class="notice">${icon('lock', 15)}<div>还没有配置 API Key：开发需要模型来规划与写码。</div>
        <button class="btn ghost sm" id="dev-settings">打开设置</button></div>` : ''}
      <div class="dev-preview">
        <span class="divider-label">这次任务会做</span>
        <ul class="dev-steps">
          <li>${p.sourceUrl && src.length < MIN_PASTED_SOURCE ? '抓取链接里的原稿' : '读取原稿'}</li>
          <li class="${p.analysis ? 'done' : ''}">${p.analysis ? '已有解析' : '解析原稿'}</li>
          <li class="${p.chosenType ? 'done' : ''}">${p.chosenType ? '已选类型' : '推荐并自动采用类型'}</li>
          <li class="${p.gdd ? 'done' : ''}">${p.gdd ? '已有设计案' : '撰写设计案'}</li>
          <li>选定技术栈与规划玩法</li><li>编写游戏程序</li><li>无头测试</li><li>输出到目录</li>
        </ul>
      </div>
      <div class="step-actions">
        <span class="hint">通常 2~6 分钟；Cocos 首次构建会多 1~2 分钟。${p.references?.length ? `参考游戏：${p.references.map((r) => `《${esc(r.name || r.url)}》`).join('、')}` : ''}</span>
        <button class="btn primary lg" id="btn-dev" ${ready && env && !loadErr && !noKey ? '' : 'disabled'} title="${noKey ? '先在「设置」里配置 API Key' : ''}">${icon('sparkle', 15)} 开始后台开发</button>
      </div>
      ${lastJobHtml(last || p.lastJob)}
    </section>`;

  box.querySelectorAll('input[name="dev-stack"]').forEach((input) => {
    input.addEventListener('change', () => {
      p.devStack = input.value;
      upsertProject(p, { touch: false });
      box.querySelectorAll('.stack-card').forEach((c) => c.classList.toggle('on', c.contains(input) && input.checked));
    });
  });

  const dirInput = box.querySelector('#dev-dir');
  box.querySelector('#dev-dir-save').onclick = async () => {
    const v = dirInput.value.trim();
    if (!v) return toast('先在输入框里填一个目录', 'error');
    await saveSettings(box, p, { gamesDir: v }, open);
  };
  box.querySelector('#dev-cocos-save')?.addEventListener('click', async () => {
    const v = box.querySelector('#dev-cocos').value.trim();
    if (!v) return toast('先填 CocosCreator.exe 的路径', 'error');
    await saveSettings(box, p, { cocosPath: v }, open);
  });
  box.querySelector('#dev-settings')?.addEventListener('click', () => {
    import('./settings.js').then(({ settingsModal }) => settingsModal(() => renderDevelopPanel(box, p, { open })));
  });

  const btn = box.querySelector('#btn-dev');
  btn.onclick = async () => {
    btn.disabled = true;
    const label = btn.innerHTML;
    btn.textContent = '正在加入队列…';
    try {
      const s = hasKey() ? (await import('../store.js')).loadSettings() : {};
      const data = await api('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectId: p.id,
          project: p,
          stack: box.querySelector('input[name="dev-stack"]:checked')?.value || 'auto',
          gamesDir: dirInput.value.trim() || undefined,
          llm: { baseUrl: s.baseUrl, model: s.model, apiKey: s.apiKey || undefined },
        }),
      });
      toast('已加入后台开发队列');
      open(`#/job/${data.job.id}`);
    } catch (err) {
      toast(String(err.message).slice(0, 90), 'error');
      btn.disabled = false;
      btn.innerHTML = label;
    }
  };
}

async function saveSettings(box, p, patch, open) {
  try {
    await api('/api/env/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
    toast('已保存');
    renderDevelopPanel(box, p, { open });
  } catch (err) {
    toast(String(err.message).slice(0, 90), 'error');
  }
}

/** 上次开发：既吃服务端的作业摘要，也吃同步回工案的 p.lastJob */
function lastJobHtml(j) {
  if (!j) return '';
  const r = j.result || {};
  const passed = Boolean(r.testPassed || j.testPassed);
  const [label, cls] = {
    queued: ['排队中', 'muted'], running: ['进行中', 'running'],
    done: [passed ? '已完成' : '已输出（测试未过）', passed ? 'done' : 'failed'],
    failed: ['失败', 'failed'], cancelled: ['已取消', 'muted'], interrupted: ['已中断', 'failed'],
  }[j.status] || [j.status, 'muted'];
  const name = r.stackName || j.stackName || j.stackResolvedLabel || '';
  const outDir = r.outDir || j.outDir || '';
  const title = r.plan?.title || j.title || '';
  return `
    <div class="dev-last">
      <span class="job-badge ${cls}">${label}</span>
      <div class="dev-last-main">
        <strong>${esc(title)}</strong>
        <span class="row-meta">${name ? `${esc(name)} · ` : ''}${fmtTime(j.finishedAt)}${outDir ? ` · <code>${esc(outDir)}</code>` : ''}${j.error ? ` · ${esc(String(j.error).slice(0, 60))}` : ''}</span>
      </div>
      <a class="btn ghost sm" href="#/job/${esc(j.id)}">查看进度</a>
    </div>`;
}
