// 代码包装与文档生成：Web 与 Cocos 打包共用。
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gddToMarkdown } from '../public/app/engine/gdd-export.js';
import { profileToPromptText } from '../public/app/genres.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KERNEL_DIR = path.join(ROOT, 'public', 'app', 'kernel');
export const KERNEL_PATH = path.join(KERNEL_DIR, 'kernel.js');
export const KERNEL_CSS_PATH = path.join(KERNEL_DIR, 'kernel.css');
export const THREE_PATH = path.join(ROOT, 'public', 'vendor', 'three.min.js');

/** 被遮蔽的全局名：游戏程序里访问它们只会得到 undefined，拿不到浏览器/网络/计时器 */
const SHADOWED = [
  'window', 'document', 'fetch', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'navigator',
  'parent', 'top', 'self', 'Worker', 'Function', 'setTimeout', 'setInterval', 'requestAnimationFrame',
  'alert', 'open', 'close', 'postMessage', 'indexedDB', 'caches',
];

/**
 * 把 LLM 写的游戏程序包进严格模式作用域。
 * 无头测试与最终产物用同一个包裹，保证「测的就是发的」。
 */
export function wrapGame(code) {
  const body = String(code).replace(/\r\n/g, '\n').split('\n').map((l) => '  ' + l).join('\n');
  return [
    '// 由戏造 story2game 生成 —— 游戏程序（LLM 编写）。',
    '// 外层函数用于隔离：游戏逻辑只能通过 ctx API 操纵世界，不能访问浏览器 / 网络 / 计时器。',
    '// 想改玩法：直接编辑中间「游戏程序」部分，然后刷新页面。',
    'var S2G_GAME = null;',
    '(function (globalThis, ' + SHADOWED.join(', ') + ') {',
    "  'use strict';",
    '  /* ==================== 游戏程序 ==================== */',
    body,
    '  /* ================================================= */',
    '  // 取出导出的游戏程序（容忍 globalThis.GAME = … 与 const GAME = … 两种写法）',
    "  if (typeof GAME !== 'undefined') S2G_GAME = GAME;",
    '  else if (globalThis && globalThis.GAME) S2G_GAME = globalThis.GAME;',
    '})({}, ' + SHADOWED.map(() => 'undefined').join(', ') + ');',
    '',
  ].join('\n');
}

/** 取出内核里的纯模拟部分（浏览器 / Node / Cocos 共用），不含浏览器启动器 */
export async function kernelSimSource() {
  const src = await readFile(KERNEL_PATH, 'utf8');
  const head = "'use strict';";
  const start = src.indexOf(head);
  const end = src.indexOf('// [[SIM-END]]');
  if (start < 0 || end < 0) throw new Error('kernel.js 结构不符：找不到 \'use strict\' 或 [[SIM-END]] 标记');
  return "(function () {\n  'use strict';" + src.slice(start + head.length, end)
    + '\n  return { createSim: createSim, mulberry32: mulberry32, MAX_ENTITIES: MAX_ENTITIES, DEFAULT_PALETTE: DEFAULT_PALETTE };\n})();\n';
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function escapeMdCell(s) {
  return String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function slugify(title) {
  const ascii = String(title || '').normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase();
  return ascii.slice(0, 24) || 'game';
}

const SOURCE_LABEL = { novel: '小说', drama: '短剧', movie: '电影', anime: '动画', other: '原著' };

/** 设计文档：原作与改编方向 + 玩法计划 + GDD + 自动测试报告 */
export function designDoc({ project, plan, stackName, stackReason, sourceMeta, testReport, references }) {
  const L = [];
  L.push(`# 《${plan.title}》设计文档`);
  L.push('');
  L.push(`> 由「戏造 story2game」生成 · ${new Date().toLocaleString('zh-CN', { hour12: false })} · 技术栈：${stackName}${stackReason ? `（${stackReason}）` : ''}`);
  L.push('');
  L.push('## 一句话');
  L.push('');
  L.push(plan.coreLoop || '');
  L.push('');
  L.push('## 原作与改编方向');
  L.push('');
  L.push(`- 原作：《${project.title}》（${SOURCE_LABEL[project.sourceType] || '原著'}）`);
  if (sourceMeta && sourceMeta.url) L.push(`- 来源链接：${sourceMeta.url}${sourceMeta.title ? `（页面标题：${sourceMeta.title}）` : ''}`);
  if (sourceMeta && sourceMeta.chars) L.push(`- 取得正文：约 ${sourceMeta.chars} 字`);
  L.push(`- 改编方向：${project.chosenType || '自动推荐'}`);
  const profile = profileToPromptText(project.genreProfile || {});
  if (profile) L.push(`- 类型配置：${profile.replace(/\s+/g, ' ')}`);
  const refs = (references || project.references || []).filter(Boolean);
  if (refs.length) L.push(`- 参考游戏：${refs.map((r) => `《${r.name || r.url}》`).join('、')}（借鉴玩法手感与美术风格）`);
  L.push('');
  L.push('## 玩法设计');
  L.push('');
  L.push(`- **视角**：${plan.perspective} · **画面**：${plan.view}`);
  L.push(`- **目标**：${plan.goal}`);
  L.push(`- **胜利**：${plan.win}`);
  L.push(`- **失败**：${plan.lose}`);
  L.push(`- **单局时长**：约 ${plan.sessionSeconds || 120} 秒`);
  L.push('');
  L.push('### 操作');
  L.push('');
  (plan.controls || []).forEach((c) => L.push(`- ${c}`));
  L.push('');
  L.push('### 机制');
  L.push('');
  (plan.mechanics || []).map((m, i) => `${i + 1}. ${m}`).forEach((m) => L.push(m));
  L.push('');
  if (Array.isArray(plan.entities) && plan.entities.length) {
    L.push('### 实体');
    L.push('');
    L.push('| kind | 角色 | 行为 |');
    L.push('| --- | --- | --- |');
    plan.entities.forEach((e) => L.push(`| \`${escapeMdCell(e.kind)}\` | ${escapeMdCell(e.role)} | ${escapeMdCell(e.behavior)} |`));
    L.push('');
  }
  if (project.gdd) {
    L.push('## 设计案（GDD）');
    L.push('');
    L.push(gddToMarkdown(project));
    L.push('');
  }
  if (testReport) {
    L.push('## 自动测试报告');
    L.push('');
    L.push(`结论：**${testReport.pass ? '通过' : '未通过'}** —— ${testReport.summary || ''}`);
    L.push('');
    L.push('| 检查 | 结果 | 说明 |');
    L.push('| --- | --- | --- |');
    (testReport.checks || []).forEach((c) => L.push(`| ${c.id} | ${c.ok ? '✓' : '✗'} | ${escapeMdCell(c.note)} |`));
    L.push('');
    (testReport.warnings || []).forEach((w) => L.push(`- ⚠ ${w}`));
    L.push('');
  }
  return L.join('\n');
}

/** Windows 启动脚本：ASCII + CRLF（中文 bat 的编码坑太多，这里不需要中文） */
export function startBat(target = 'index.html') {
  return ['@echo off', 'rem story2game - open the game in your default browser', `start "" "%~dp0${target}"`, ''].join('\r\n');
}

export function webReadme({ title, controls, stackName, attemptInfo }) {
  const L = [];
  L.push(`# ${title}`);
  L.push('');
  L.push('由「戏造 story2game」生成的可玩游戏原型。');
  L.push('');
  L.push('## 运行');
  L.push('');
  L.push('- 双击 `start.bat`，或直接用浏览器打开 `index.html`（无需服务器、无需联网）。');
  L.push('- 键盘操作：' + (controls || []).join('；'));
  L.push('- 结束后按 `R` 重开。');
  L.push('');
  L.push('## 目录');
  L.push('');
  L.push('- `index.html` —— 入口页面（含 HUD 样式）');
  L.push('- `game.js` —— 游戏程序：玩法全在这里，改完刷新即可');
  L.push('- `kernel.js` —— 模拟内核：实体、物理、输入、音效');
  L.push('- `view-3d.js` / `three.min.js` —— 3D 渲染；`view-2d.js` —— 2D 渲染');
  L.push('- `GAME-DESIGN.md` —— 设计文档：原作解析、玩法计划、GDD、测试报告');
  L.push('- `build-report.json` —— 构建与测试报告');
  if (attemptInfo) L.push('', attemptInfo);
  L.push('');
  L.push(`技术栈：${stackName}`);
  L.push('');
  return L.join('\n');
}

export { gddToMarkdown };
