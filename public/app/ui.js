// UI 基础设施：转义、DOM、toast、确认框、下载
import { icon } from './icons.js';

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 由 HTML 字符串构造元素；<template> 解析，安全挂在插入前转义的数据上 */
export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

let toastTimer = null;
export function toast(message, kind = 'info') {
  let box = document.querySelector('.toast');
  if (!box) {
    box = el(`<div class="toast" role="status"></div>`);
    document.body.appendChild(box);
  }
  box.className = `toast show ${kind}`;
  box.innerHTML = (kind === 'error' ? icon('alert', 15) : icon('check', 15)) + `<span>${esc(message)}</span>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), 2600);
}

/** 模态框骨架：返回 {root, body, close}；Esc 关闭、点遮罩关闭 */
export function modal({ width = 520, onClose } = {}) {
  const root = el(`<div class="modal-mask" role="dialog" aria-modal="true"><div class="modal" style="max-width:${width}px"></div></div>`);
  const body = root.querySelector('.modal');
  const close = () => {
    root.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  root.addEventListener('mousedown', (e) => {
    if (e.target === root) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(root);
  return { root, body, close };
}

/** 确认框（替代原生 confirm） */
export function confirmBox(message, { danger = false, confirmText = '确认', cancelText = '取消' } = {}) {
  return new Promise((resolve) => {
    const m = modal({ width: 400, onClose: () => resolve(false) });
    m.body.innerHTML = `
      <div class="modal-title">${esc(message)}</div>
      <div class="modal-actions">
        <button class="btn ghost" data-no>${esc(cancelText)}</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(confirmText)}</button>
      </div>`;
    m.body.querySelector('[data-no]').onclick = () => { m.close(); resolve(false); };
    m.body.querySelector('[data-yes]').onclick = () => { resolve(true); m.close(); };
  });
}

export function downloadBlob(filename, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function safeFilename(name) {
  return String(name || 'export').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
}

export function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function Spinner(label) {
  return `<div class="spinner-wrap"><span class="spinner" aria-hidden="true"></span><span class="spinner-label">${esc(label)}</span></div>`;
}
