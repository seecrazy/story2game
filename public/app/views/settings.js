// 设置弹窗：接入点 / 模型 / API Key + 连接测试（读取上游真实响应体）
import { el, esc, toast } from '../ui.js';
import { icon } from '../icons.js';
import { loadSettings, saveSettings } from '../store.js';

export function settingsModal(onSaved) {
  const s = loadSettings();
  const m = el(`<div class="modal-mask"><div class="modal" style="max-width:560px">
    <div class="modal-title">${icon('settings', 16)} 接入设置</div>
    <div class="modal-sub">戏造通过本地网关把请求转发到 OpenAI 兼容端点。密钥只保存在本机浏览器，不落任何服务器。</div>
    <div class="form">
      <label class="field"><span>接入点 Base URL</span>
        <input id="st-base" value="${esc(s.baseUrl)}" placeholder="https://open.bigmodel.cn/api/paas/v4" spellcheck="false">
      </label>
      <label class="field"><span>模型</span>
        <input id="st-model" value="${esc(s.model)}" list="st-models" spellcheck="false">
        <datalist id="st-models">
          <option value="glm-4.6"></option>
          <option value="glm-4.5"></option>
          <option value="glm-4.5-air"></option>
          <option value="glm-4-flash"></option>
        </datalist>
      </label>
      <label class="field"><span>API Key</span>
        <div class="key-row">
          <input id="st-key" type="password" value="${esc(s.apiKey)}" placeholder="sk-…" spellcheck="false" autocomplete="off">
          <button class="btn ghost sm" id="st-peek" type="button">显示</button>
        </div>
      </label>
    </div>
    <div class="probe-result" id="st-probe" hidden></div>
    <div class="modal-actions">
      <button class="btn ghost" id="st-test">${icon('link', 14)} 连接测试</button>
      <span class="spacer"></span>
      <button class="btn ghost" data-close>取消</button>
      <button class="btn primary" id="st-save">保存</button>
    </div>
  </div></div>`);
  document.body.appendChild(m);
  const close = () => m.remove();
  m.addEventListener('mousedown', (e) => { if (e.target === m) close(); });
  m.querySelector('[data-close]').onclick = close;

  const val = () => ({
    baseUrl: m.querySelector('#st-base').value.trim() || s.baseUrl,
    model: m.querySelector('#st-model').value.trim() || s.model,
    apiKey: m.querySelector('#st-key').value.trim(),
  });

  m.querySelector('#st-peek').onclick = () => {
    const input = m.querySelector('#st-key');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    m.querySelector('#st-peek').textContent = show ? '隐藏' : '显示';
  };

  m.querySelector('#st-save').onclick = () => {
    saveSettings(val());
    toast('设置已保存');
    close();
    onSaved?.();
  };

  // 连接测试：必须把上游响应体里的真实内容展示出来（成功=模型回声，失败=上游错误原文）
  m.querySelector('#st-test').onclick = async () => {
    const box = m.querySelector('#st-probe');
    const btn = m.querySelector('#st-test');
    box.hidden = false;
    box.innerHTML = `<span class="spinner sm" aria-hidden="true"></span> 正在连接 ${esc(val().baseUrl)} …`;
    btn.disabled = true;
    try {
      const res = await fetch('/api/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(val()),
      });
      const data = await res.json().catch(() => ({}));
      // 成功判据：HTTP ok 且（拿到回复文本，或响应里确有 choices）。
      // 思考型模型可能只回思维链不回正文——那也是连通的证明，不许报「连接失败」。
      const upstreamWarn = res.ok ? data?.body?.error?.message : null; // 200+error 并存的网关告警（QA-R2）
      if (res.ok && (data.reply || data.body?.choices?.length)) {
        box.innerHTML = `<div class="probe ok">${icon('check', 14)}<div>
          <strong>连接成功</strong>
          ${data.reply
            ? `<p>模型 <code>${esc(data.model)}</code> 回复：「${esc(data.reply)}」</p>`
            : '<p>通道已连通（收到模型应答），但未返回正文——多为思考型模型输出被截断。</p><p class="dim">建议在「模型」中改用 glm-4.5-air / glm-4-flash 等非思考模型，或直接试跑一次解析。</p>'}
          ${upstreamWarn ? `<p class="dim">上游提示：${esc(upstreamWarn)}</p>` : ''}
          <p class="dim">${esc(data.endpoint)}</p>
        </div></div>`;
      } else {
        const msg = data?.error?.message || data?.body?.error?.message
          || (data?.body && Array.isArray(data.body.choices) && data.body.choices.length === 0
            ? '上游返回 200 但没有任何 choices——可能是网关转发异常，请检查接入点地址或换一个端点再试。'
            : `HTTP ${res.status}`);
        box.innerHTML = `<div class="probe fail">${icon('alert', 14)}<div>
          <strong>连接失败${data.status ? `（${data.status}）` : ''}</strong>
          <p>${esc(msg)}</p>
        </div></div>`;
      }
    } catch (err) {
      box.innerHTML = `<div class="probe fail">${icon('alert', 14)}<div>
        <strong>无法访问本地网关</strong><p>${esc(err.message)}——请确认服务正在运行（npm run dev）。</p>
      </div></div>`;
    }
    btn.disabled = false;
  };
}
