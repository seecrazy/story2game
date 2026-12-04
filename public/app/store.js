// 本地存储：设置 + 工案（项目）CRUD
const SETTINGS_KEY = 'xizao.settings.v1';
const PROJECTS_KEY = 'xizao.projects.v1';

const DEFAULT_SETTINGS = {
  baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
  model: 'glm-4.6',
  apiKey: '',
};

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    // 隐私模式/配额满：写入失败不阻断使用，提示到控制台即可
    console.warn('[戏造] 本地存储写入失败：', err?.message || err);
  }
}

export function loadSettings() {
  return { ...DEFAULT_SETTINGS, ...readJson(SETTINGS_KEY, {}) };
}

export function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  writeJson(SETTINGS_KEY, next);
  return next;
}

export function hasKey() {
  return Boolean(loadSettings().apiKey) || Boolean(window.__S2G_ENV_KEY__);
}

export function loadProjects() {
  const list = readJson(PROJECTS_KEY, []);
  return Array.isArray(list) ? list : [];
}

export function saveProjects(list) {
  writeJson(PROJECTS_KEY, list);
}

export function getProject(id) {
  return loadProjects().find((p) => p.id === id) || null;
}

export function upsertProject(project, { touch = true } = {}) {
  const list = loadProjects();
  const i = list.findIndex((p) => p.id === project.id);
  if (touch) project.updatedAt = Date.now();
  else project.updatedAt = project.updatedAt || project.createdAt || Date.now();
  if (i >= 0) list[i] = project;
  else list.unshift(project);
  saveProjects(list);
  return project;
}

export function deleteProject(id) {
  saveProjects(loadProjects().filter((p) => p.id !== id));
}

export function newId() {
  return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/** 五步各自是否已有产物：原稿 / 解析 / 选型 / 设计案 / 开发（文字原型或后台作业产出） */
export function doneSteps(p) {
  return [
    Boolean(String(p.source || '').trim() || p.sourceUrl),
    Boolean(p.analysis),
    Boolean(p.chosenType),
    Boolean(p.gdd),
    Boolean(p.script || p.lastJob),
  ];
}

/** 第五步「开发」只要有原稿（或已有解析与设计案）就能直接去发起后台作业，不必先走完前四步 */
export function canDevelop(p) {
  return doneSteps(p)[0] || (Boolean(p.analysis) && Boolean(p.gdd));
}

/** 步骤导航的可达性：前面各步都有产物就能走到下一步；第五步另见 canDevelop。
 *  注意「可达」不等于「已完成」——有原稿就能去开发，但解析、选型、设计案还没做 */
export function reachableSteps(p) {
  const d = doneSteps(p);
  const out = d.map((_, i) => d.slice(0, i).every(Boolean));
  out[4] = out[4] || canDevelop(p);
  return out;
}

/** 从头连续完成的步数（首页进度用）：1~5 */
export function doneCountOf(p) {
  const d = doneSteps(p);
  let n = 0;
  while (n < 5 && d[n]) n++;
  return n;
}

export const STEP_NAMES = ['原稿', '解析', '选型', '设计案', '开发'];

export const SOURCE_TYPES = [
  { value: 'novel', label: '小说' },
  { value: 'drama', label: '短剧' },
  { value: 'movie', label: '电影' },
  { value: 'anime', label: '动画' },
  { value: 'other', label: '其他' },
];

export function sourceTypeLabel(v) {
  return SOURCE_TYPES.find((t) => t.value === v)?.label || '原著';
}
