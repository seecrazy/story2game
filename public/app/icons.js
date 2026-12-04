// 统一线性图标集：24×24 stroke 风格，全站唯一图标来源（拒绝 Emoji 充当 UI 图标）
const wrap = (inner) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

export const icons = {
  // 来源类型
  novel: wrap('<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 18.5V20.5A2.5 2.5 0 0 1 6.5 23H20" transform="translate(0,-3)"/><path d="M9 8h7M9 11.5h5"/>'),
  drama: wrap('<rect x="3" y="9.5" width="18" height="10.5" rx="1"/><path d="M3.6 9.2L5.2 4.5l15.2 2-.5 3"/><path d="M8.1 5.2l1.2 2.9M12.1 5.7l1.2 2.9M16.1 6.2l1.2 2.9"/>'),
  movie: wrap('<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M3 9h18M3 15h18M8 5v14M16 5v14"/>'),
  anime: wrap('<circle cx="12" cy="12" r="8.5"/><path d="M9 10.5h.01M15 10.5h.01"/><path d="M8.8 14.5c1 1.2 2 1.8 3.2 1.8s2.2-.6 3.2-1.8"/><path d="M12 3.5c3.5 2.5 5 5.5 5 8.5s-1.5 6-5 8.5c-3.5-2.5-5-5.5-5-8.5s1.5-6 5-8.5z" opacity=".55"/>'),
  other: wrap('<circle cx="12" cy="12" r="8.5"/><path d="M12 8v4l2.5 2.5"/>'),
  // 通用动作
  plus: wrap('<path d="M12 5v14M5 12h14"/>'),
  play: wrap('<path d="M7 5.5v13l11-6.5z"/>'),
  settings: wrap('<path d="M4 7h3.4M11.6 7H20M4 12h7.4M15.6 12H20M4 17h1.4M9.6 17H20"/><circle cx="9.5" cy="7" r="2"/><circle cx="13.5" cy="12" r="2"/><circle cx="7.5" cy="17" r="2"/>'),
  trash: wrap('<path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 7l1 13h9l1-13"/><path d="M10 11v5M14 11v5"/>'),
  refresh: wrap('<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 3.5V8h-4.5"/>'),
  download: wrap('<path d="M12 4v11M7.5 11L12 15.5 16.5 11"/><path d="M4.5 19.5h15"/>'),
  arrowRight: wrap('<path d="M4 12h16M13.5 5.5L20 12l-6.5 6.5"/>'),
  check: wrap('<path d="M4.5 12.5l5 5 10-11"/>'),
  x: wrap('<path d="M5.5 5.5l13 13M18.5 5.5l-13 13"/>'),
  link: wrap('<path d="M9.5 14.5l5-5"/><path d="M8 11l-2.8 2.8a3.8 3.8 0 0 0 5.4 5.4L13.4 16.4"/><path d="M16 13l2.8-2.8a3.8 3.8 0 0 0-5.4-5.4L10.6 7.6"/>'),
  alert: wrap('<path d="M12 3.5l9.5 16.5H2.5z"/><path d="M12 10v4.5M12 17.5h.01"/>'),
  sparkle: wrap('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 16.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>'),
  feather: wrap('<path d="M20 4c-6 0-11 4-12.5 9.5L4 20"/><path d="M20 4c1 5-1.5 10-7 11.5L7 17"/><path d="M11 13l6-6"/>'),
  compass: wrap('<circle cx="12" cy="12" r="8.5"/><path d="M14.8 9.2l-1.9 5-5 1.9 1.9-5z"/>'),
  copy: wrap('<rect x="8.5" y="8.5" width="12" height="12" rx="1.5"/><path d="M5.5 15.5h-1a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'),
  lock: wrap('<rect x="5.5" y="10.5" width="13" height="9.5" rx="1.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>'),
};

/** icon(name, size?) → svg 字符串 */
export function icon(name, size) {
  const raw = icons[name] || icons.other;
  if (!size) return raw;
  return raw.replace(/width="18" height="18"/, `width="${size}" height="${size}"`);
}
