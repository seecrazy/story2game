// 同构提示词与校验器：浏览器交互流程与服务端后台作业共用同一套口径。
// 结构：buildXxxPrompt(project) → { system, user, validate }
import { profileToPromptText, normalizeProfile } from './genres.js';

const JSON_ONLY = '你只输出一个合法 JSON 对象，不要任何解释、不要 Markdown 围栏。';
const SOURCE_LABEL = { novel: '小说', drama: '短剧', movie: '电影', anime: '动画', other: '原著' };

function isStr(v) { return typeof v === 'string' && v.trim(); }
function strArray(v, min = 0) { return Array.isArray(v) && v.length >= min && v.every(isStr); }
function sliceSource(source) {
  const t = String(source || '').trim();
  return t.length > 6000 ? t.slice(0, 6000) + '\n…（原稿过长，已截断）' : t;
}

// ---------- 公共片段 ----------

/** 参考游戏：借鉴玩法与美术，不照搬角色/IP */
export function refsBlock(project) {
  const refs = (Array.isArray(project.references) ? project.references : []).filter((r) => r && (r.name || r.url));
  if (!refs.length) return '';
  const lines = refs.map((r) => {
    const name = r.name || r.url;
    const text = typeof r.text === 'string' && r.text.trim() ? r.text.trim().replace(/\s+/g, ' ').slice(0, 1200) : '';
    return `- 《${name}》${r.url ? `（${r.url}）` : ''}${text ? `：${text}` : '（仅名称，凭你的了解）'}`;
  });
  return `\n\n参考游戏（借鉴其玩法手感与美术风格，不要照搬其角色与 IP；改编对象仍是上面的原作）：\n${lines.join('\n')}`;
}

export function profileBlock(project) {
  const t = profileToPromptText(project.genreProfile || {});
  return t ? `\n游戏类型配置（多维度，结果须与之对齐）：\n${t}` : '';
}

// ---------- 解析原稿 ----------

export function buildAnalyzePrompt(project) {
  const system = '你是一位资深游戏制作人兼剧本医生，擅长把小说、短剧、电影、动画拆解成可改编游戏的素材库。' + JSON_ONLY;
  const user = `请解析下面这部${SOURCE_LABEL[project.sourceType] || '原著'}《${project.title}》的原稿，提取改编游戏所需的要素。

要求：
- worldview：80~160 字的世界观与题材概述；
- tone：3~5 个风格基调关键词；
- characters：3~6 个主要角色，每个含 name、role（定位）、line（一句人物小传）、traits（2~4 个特质关键词）；
- conflicts：2~4 条核心冲突，每条一句话；
- hooks：2~4 个最适合做成玩法系统的「改编抓手」（例如可循环的仪式、可成长的身份、可对抗的规则）。

输出 JSON 结构：
{"worldview":"…","tone":["…"],"characters":[{"name":"…","role":"…","line":"…","traits":["…"]}],"conflicts":["…"],"hooks":["…"]}
${refsBlock(project)}

原稿如下：
${sliceSource(project.source)}`;
  return { system, user, validate: validateAnalysis };
}

export function validateAnalysis(d) {
  const errors = [];
  if (!isStr(d.worldview)) errors.push('worldview 缺失');
  if (!strArray(d.tone, 2)) errors.push('tone 需 ≥2 个关键词');
  if (!Array.isArray(d.characters) || d.characters.length < 2) errors.push('characters 需 ≥2 个角色');
  else d.characters.forEach((c, i) => {
    if (!isStr(c.name) || !isStr(c.role) || !isStr(c.line)) errors.push(`characters[${i}] 字段不全`);
    if (!strArray(c.traits, 1)) errors.push(`characters[${i}].traits 缺失`);
  });
  if (!strArray(d.conflicts, 1)) errors.push('conflicts 缺失');
  if (!strArray(d.hooks, 1)) errors.push('hooks 缺失');
  return errors.length ? { ok: false, errors } : { ok: true };
}

// ---------- 类型推荐 ----------

export function buildRecommendPrompt(project) {
  const system = '你是游戏类型顾问，熟悉视觉小说、文字冒险、卡牌构筑、模拟经营、Roguelike、解谜、养成、策略等品类的适配边界。' + JSON_ONLY;
  const user = `基于以下解析结果，为《${project.title}》（${SOURCE_LABEL[project.sourceType] || '原著'}）推荐 3~4 个最合适的游戏改编类型。

要求：
- 每个候选含 type（类型名，可带副题，如「文字冒险 · 检定制」）、tagline（一句话概念）、fit（0~100 整数适配度，彼此拉开差距）、loop（一句话核心循环）、why（60 字内适配理由，要引用原作具体要素）；
- 候选之间玩法气质要真正不同，不要换皮；
- 排序按 fit 从高到低。${refsBlock(project).replace('原作）：', '原作）；参考游戏的方向可作为候选之一：')}

解析结果：
${JSON.stringify(project.analysis, null, 0)}

输出 JSON 结构：
{"candidates":[{"type":"…","tagline":"…","fit":85,"loop":"…","why":"…"}]}`;
  return { system, user, validate: validateRecommend };
}

export function validateRecommend(d) {
  const errors = [];
  if (!Array.isArray(d.candidates) || d.candidates.length < 3) errors.push('candidates 需 ≥3 个');
  else d.candidates.forEach((c, i) => {
    if (!isStr(c.type) || !isStr(c.tagline) || !isStr(c.loop) || !isStr(c.why)) errors.push(`candidates[${i}] 字段不全`);
    if (!(Number.isInteger(c.fit) && c.fit >= 0 && c.fit <= 100)) errors.push(`candidates[${i}].fit 需 0~100 整数`);
  });
  return errors.length ? { ok: false, errors } : { ok: true };
}

// ---------- 设计案（GDD） ----------

export function buildGddPrompt(project) {
  const system = '你是主策划，写一份能直接指导原型开发的游戏设计案。中文，术语准确，不说空话。' + JSON_ONLY;
  const user = `为《${project.title}》（${SOURCE_LABEL[project.sourceType] || '原著'}）撰写游戏设计案。改编方向：${project.chosenType || '待定'}。${profileBlock(project)}${refsBlock(project)}

要求：
- title：改编游戏名（可不同于原著名）；logline：35 字内一句话概念；
- coreLoop：4~6 步核心循环，每步一句话；
- characters：3~5 个可玩/关键角色，含 name、role、stats（2~4 项 1~10 的关键属性，对象）、skills（1~3 个技能名+一句话说明）；
- chapters：3~5 章，每章含 title、objective（章节目标）、beats（3~5 个节拍）；
- economy：resources（2~4 项资源，含 name、source 获取、sink 消耗）+ progression（成长线一句话）；
- artDirection：concept（60 字内美术概念）、keywords（4~6 个）、palette（4~5 色，含 hex 与 usage）、references（1~3 个现实参照；有参考游戏时须说明借鉴其美术的哪一点）；
- differentiators：3 条差异化卖点，必须建立在原作特有要素上。

解析结果：
${JSON.stringify(project.analysis)}

输出 JSON 结构：
{"title":"…","logline":"…","coreLoop":["…"],"characters":[{"name":"…","role":"…","stats":{"属性名":8},"skills":["…"]}],"chapters":[{"title":"…","objective":"…","beats":["…"]}],"economy":{"resources":[{"name":"…","source":"…","sink":"…"}],"progression":"…"},"artDirection":{"concept":"…","keywords":["…"],"palette":[{"hex":"#RRGGBB","usage":"…"}],"references":["…"]},"differentiators":["…"]}`;
  return { system, user, validate: validateGdd };
}

export function validateGdd(d) {
  const errors = [];
  if (!isStr(d.title) || !isStr(d.logline)) errors.push('title/logline 缺失');
  if (!strArray(d.coreLoop, 3)) errors.push('coreLoop 需 ≥3 步');
  if (!Array.isArray(d.characters) || d.characters.length < 2) errors.push('characters 需 ≥2 个');
  if (!Array.isArray(d.chapters) || d.chapters.length < 2) errors.push('chapters 需 ≥2 章');
  else d.chapters.forEach((c, i) => { if (!isStr(c.title) || !strArray(c.beats, 2)) errors.push(`chapters[${i}] 不完整`); });
  if (!d.economy || !Array.isArray(d.economy.resources) || d.economy.resources.length < 2) errors.push('economy.resources 需 ≥2 项');
  if (!d.artDirection || !strArray(d.artDirection.keywords, 2)) errors.push('artDirection 不完整');
  if (!strArray(d.differentiators, 2)) errors.push('differentiators 需 ≥2 条');
  return errors.length ? { ok: false, errors } : { ok: true };
}

// ---------- 叙事原型剧本（文字原型用） ----------

export function buildScriptPrompt(project) {
  const system = '你是叙事系统设计师，写可以直接跑在文字冒险引擎上的分支剧本。文笔要好，选择要有真实代价。' + JSON_ONLY;
  const user = `为《${project.title}》生成「${project.chosenType}」方向的可玩原型剧本，一局 8~15 个场景、3~5 个结局。${profileBlock(project)}

硬性格式（引擎会校验，不合规会被打回）：
{
  "title": "游戏名",
  "protagonist": {"name": "主角名"},
  "stats": [{"id":"英文id","name":"中文属性名","init":5,"min":0,"max":10}],
  "start": "起始场景id",
  "scenes": [
    {"id":"s1","speaker":"说话人（可省略）","text":["一段","两段"],"choices":[
      {"text":"选项文案","effects":[{"stat":"属性id","delta":2}],"require":{"stat":"属性id","gte":7},"next":"s2"}
    ]},
    {"id":"e1","text":["结局叙述"],"ending":{"title":"结局名","kind":"good|neutral|bad"}}
  ]
}

规则：
- 场景 id 唯一；所有 next 必须指向存在的场景；结局场景不能再有 choices/next；
- 至少 2 个可达结局；结局 kind ∈ good/neutral/bad；
- 任何场景不能所有选项都带 require（会死锁）；至少保留一个无门槛选项；
- choices 里 effects 可选（1~2 条，delta ±1~4）、require 可选；
- 从 start 出发每个场景都要可达；总场景数 10~16，其中结局 3~4 个；
- 剧本承接设计案的角色与冲突，选择之间要有真实取舍。

设计案：
${JSON.stringify({ logline: project.gdd?.logline, characters: project.gdd?.characters, chapters: project.gdd?.chapters, economy: project.gdd?.economy })}

解析结果（世界观与冲突参考）：
${JSON.stringify({ worldview: project.analysis?.worldview, conflicts: project.analysis?.conflicts })}`;
  return { system, user, validate: null }; // validate 由调用方注入 validateScript
}

// ================= 可玩游戏开发（智能体） =================

/**
 * 技术栈注册表：只描述「能力」，模型据此自主选型（或接受用户指定）。
 * available / detail 由服务端本地检测补充（server/env.mjs）；落地方式见 server/stacks.mjs。
 * 新增一种技术栈：这里登记 → env.mjs 补本机检测 → stacks.mjs 补适配器 → package.mjs 实现打包。
 */
export const STACKS = [
  {
    id: 'web-3d', name: 'Web 3D', tech: 'Three.js + HTML5', always: true,
    brief: '浏览器即开即玩的立体场景；支持第一/第三人称、俯视、横版、等距五种视角',
    fit: '需要立体表现（第一/第三人称、等距场景）或立体感像素画面；加载最快，适合原型验证',
    views: ['3d'], perspectives: ['fp', 'tp', 'top-down', 'side', 'iso'],
  },
  {
    id: 'web-2d', name: 'Web 2D', tech: 'Canvas 2D + HTML5', always: true,
    brief: '俯视或横版的平面游戏，适合像素风与扁平风',
    fit: '像素风 / 扁平风的俯视或横版玩法（平台跳跃、俯视闯关、2D 射击）',
    views: ['2d'], perspectives: ['top-down', 'side'],
  },
  {
    id: 'cocos-creator', name: 'Cocos Creator', tech: 'Cocos Creator 3.x 工程', always: false,
    brief: '生成可在 Cocos Creator 中打开与构建的工程（需本机已安装 Creator，生成后自动做无头构建验证）',
    fit: '要在引擎里继续开发、发布多平台的正式项目；构建较慢，画面接近 Web 3D（远山/氛围粒子等 mood 渲染暂只在 Web 视图生效）',
    views: ['3d'], perspectives: ['fp', 'tp', 'top-down', 'side', 'iso'],
  },
];

export function stackOf(id) { return STACKS.find((s) => s.id === id) || null; }

/** 选型配置器里的视角 → 原型视角 */
const PERSP_OF = { fp: 'fp', tp: 'tp', 'top-down': 'top-down', 'side-scroll': 'side', isometric: 'iso' };
export const PERSPECTIVE_NAMES = { fp: '第一人称', tp: '第三人称', 'top-down': '俯视角', side: '横版', iso: '等距视角' };

/** 给模型看的技术栈能力表 */
function stackTable(stacks) {
  return stacks.filter((s) => s.available !== false).map((s) =>
    `- "${s.id}"：${s.name}（${s.tech}）— ${s.brief}；适合：${s.fit}；可用视角：${s.perspectives.map((p) => PERSPECTIVE_NAMES[p] || p).join(' / ')}`,
  ).join('\n');
}

/**
 * 规划玩法原型。技术栈有两种来路：
 *  - 用户指定（forced）：模型只在它的能力范围内规划；
 *  - 自动：把本机可用的技术栈能力表交给模型，由它自己选并说明理由（stack / stackReason）。
 * @param {{ project: object, stacks: object[], forced?: string }} args
 */
export function buildPlanPrompt({ project, stacks, forced = '' }) {
  const system = '你是主策划兼主程，负责把 IP 改编成一款 1~3 分钟一局、键盘操作、能立刻玩到的游戏原型，并决定用什么技术实现。' + JSON_ONLY;
  const prof = normalizeProfile(project.genreProfile || {});
  const wantedPersp = PERSP_OF[(prof.perspective || [])[0]] || '';
  const wantedPixel = (prof.visual || [])[0] === 'pixel';
  const forcedSt = forced ? stackOf(forced) : null;
  const stackRule = forcedSt
    ? `技术栈已由用户指定为 "${forcedSt.id}"（${forcedSt.name}），不要改：view 必须为 "${forcedSt.views.join('" 或 "')}"；perspective 从 ${forcedSt.perspectives.map((p) => `"${p}"`).join(' / ')} 里选。`
    : '技术栈由你来选：从「可用技术栈」里挑一个最贴合玩法与画面的填进 stack，并用 stackReason 说明理由（一句话）。view 与 perspective 必须在你选定的技术栈的可用视角范围内。';
  const user = `为《${project.title}》（${SOURCE_LABEL[project.sourceType] || '原著'}）规划一款可玩游戏原型。

输入：
- 类型配置：${project.chosenType || '未指定'}${profileBlock(project)}
- 设计案要点：${JSON.stringify({ logline: project.gdd?.logline, coreLoop: project.gdd?.coreLoop, characters: (project.gdd?.characters || []).map((c) => c.name), artDirection: project.gdd?.artDirection })}
- 原作世界观：${String(project.analysis?.worldview || '').slice(0, 300)}${refsBlock(project)}

可用技术栈（本机已检测）：
${stackTable(stacks)}

技术约束：本原型以「实体 + 规则」的实时模拟实现（俯视/第三人称等单屏场地，键盘操作）。${stackRule}${wantedPersp ? `用户在类型配置里指定的视角是「${PERSPECTIVE_NAMES[wantedPersp]}」：所选技术栈支持它时必须采用。` : ''}stylized：画面为像素风时填 "voxel"，否则填 "plain"。

输出 JSON 结构：
{
  "stack": ${forcedSt ? `"${forcedSt.id}"` : '"可用技术栈里的一个 id"'},
  "stackReason": "一句话：为什么这个技术栈最适合这款游戏",
  "title": "游戏名（体现原作）",
  "goal": "HUD 显示的一句目标",
  "view": "与所选技术栈一致，如 "3d" 或 "2d"",
  "perspective": "与所选技术栈一致的视角 id",
  "stylized": "${wantedPixel ? 'voxel' : 'plain'}",
  "controls": ["WASD 移动", "Space 跳跃", "F 发射", "E 互动"],
  "coreLoop": "一句话核心循环",
  "mechanics": ["机制一：玩家做什么、系统如何反馈", "机制二：…"],
  "stats": [{"id":"power","name":"灵力","value":0,"max":6}],
  "entities": [{"kind":"orb","role":"收集品","behavior":"原地漂浮"}],
  "win": "胜利条件（可在 1~3 分钟内达成）",
  "lose": "失败条件（公平、可避免）",
  "art": {"sky":"#…","fog":"#…","ground":"#…","player":"#…","enemy":"#…","collect":"#…","accent":"#…","mood":{"fog":0.6,"light":0.6,"warm":0.4,"celestial":"moon","mountains":3,"particles":"motes"},"notes":"一句话美术意图"},
  "sessionSeconds": 150
}

要求：
- 技术栈选型要贴合画面与视角：像素/平面画面选 2D 技术，第一/第三人称选立体技术；需要在本机引擎里继续开发的选引擎工程；
- 玩法要把「类型配置」与「改编抓手」真正做成机制（如检定制→属性门槛选项；资源经营→三种资源互相牵制），不是换皮收集游戏；
- 机制 3~5 条，每条都要能在 update 函数里实现；每条注明玩家动作与系统反馈；
- stats 0~4 项，id 用英文；entities 列出主要实体种类（kind 用英文、role 用中文）；
- art 必须落实设计案的 artDirection：每个 hex 尽量直接取自 artDirection.palette（按 usage 语义对应：天空/远景→sky、雾与地平线→fog、地面植被→ground、主角→player、敌对与妖异→enemy、收集物/光效→collect、警示与强调→accent），缺的按同气质补齐；
- art.mood 用六个氛围参数表达美术方向：水墨云雾→fog 0.6~0.9；柔光治愈→warm 0.6~0.85 且 light 0.6~0.8；恐怖阴森→light 0.25~0.5、warm 0~0.3、celestial 用 "moon" 或 "none"；火场余烬→particles "embers"，落雪→"snow"，飞花→"petals"，尘光萤火→"motes"；远山层数 mountains 0~4 按场景定（山岭 3~4，室内/平原 0~1）；
- art.mood 定全篇基调；「恐怖与治愈交替」的氛围节奏在游戏代码里实现——改 ctx.world.mood（妖现/入夜→fog↑ light↓ warm↓，治愈/黎明→warm↑、celestial 换 "sun"、particles 换 "petals"），画面实时切换；
- 有参考游戏时，玩法手感与配色向它靠拢。`;
  return { system, user, validate: (plan) => validatePlan(plan, { stacks, forced }) };
}

/** 氛围参数规整（与内核 normalizeMood 同口径）：越界钳制、非法回落默认 */
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const CELESTIALS = ['sun', 'moon', 'none'];
const PARTICLE_KINDS = ['none', 'motes', 'petals', 'embers', 'snow'];
function coerceMood(m) {
  m = m && typeof m === 'object' ? m : {};
  const c01 = (v, d) => (v == null || v === '' ? d : Number.isFinite(Number(v)) ? Math.max(0, Math.min(1, Number(v))) : d);
  const cMtn = (v) => (v == null || v === '' ? 2 : Number.isFinite(Number(v)) ? Math.max(0, Math.min(4, Math.round(Number(v)))) : 2);
  return {
    fog: c01(m.fog, 0.45),
    light: c01(m.light, 0.7),
    warm: c01(m.warm, 0.5),
    celestial: CELESTIALS.includes(m.celestial) ? m.celestial : 'none',
    mountains: cMtn(m.mountains),
    particles: PARTICLE_KINDS.includes(m.particles) ? m.particles : 'motes',
  };
}
/** art 规整：色值须是 #RRGGBB（否则丢弃交由内核默认），mood 收敛，notes 限长 */
function coerceArt(art) {
  if (!art || typeof art !== 'object') return undefined;
  const out = {};
  for (const k of ['sky', 'fog', 'ground', 'player', 'enemy', 'collect', 'accent', 'npc', 'wall', 'obstacle']) {
    if (HEX_RE.test(String(art[k] || ''))) out[k] = String(art[k]);
  }
  out.mood = coerceMood(art.mood);
  out.notes = String(art.notes || '').slice(0, 80);
  return out;
}

/** 把模型给的计划规整到所选技术栈允许的范围（视角/画面不合规时直接纠正，而不是整轮重试） */
export function coercePlan(plan) {
  const out = { ...plan };
  const st = stackOf(out.stack) || STACKS[0];
  out.stack = st.id;
  out.stackReason = String(out.stackReason || '').slice(0, 120);
  if (!st.views.includes(out.view)) out.view = st.views[0];
  if (!st.perspectives.includes(out.perspective)) out.perspective = st.perspectives[0];
  out.stylized = out.stylized === 'voxel' ? 'voxel' : 'plain';
  out.title = String(out.title || '游戏').slice(0, 40);
  out.goal = String(out.goal || '').slice(0, 80);
  out.controls = (Array.isArray(out.controls) ? out.controls : []).map(String).slice(0, 8);
  out.mechanics = (Array.isArray(out.mechanics) ? out.mechanics : []).map(String);
  out.stats = (Array.isArray(out.stats) ? out.stats : []).slice(0, 6).filter((s) => s && s.id != null).map((s) => ({
    id: String(s.id), name: String(s.name || s.id).slice(0, 12),
    value: Number.isFinite(Number(s.value)) ? Number(s.value) : 0,
    max: Number.isFinite(Number(s.max)) ? Number(s.max) : (Number.isFinite(Number(s.value)) ? Number(s.value) : 10),
  })).map((s) => ({ ...s, min: 0, max: Math.max(s.max, s.value) }));
  out.entities = Array.isArray(out.entities) ? out.entities.filter((e) => e && e.kind).map((e) => ({ kind: String(e.kind), role: String(e.role || ''), behavior: String(e.behavior || '') })) : [];
  if (out.art) out.art = coerceArt(out.art);
  out.sessionSeconds = Number.isFinite(out.sessionSeconds) ? Math.max(30, Math.min(300, Number(out.sessionSeconds))) : 150;
  return out;
}

/**
 * 计划校验。stack 由模型自己选时，必须是本机可用技术栈之一；用户指定时必须与指定的一致。
 * view / perspective 必须在所选技术栈的能力范围内。
 */
export function validatePlan(plan, { stacks = STACKS, forced = '' } = {}) {
  const errors = [];
  if (!plan || typeof plan !== 'object') return { ok: false, errors: ['计划不是对象'] };
  if (!isStr(plan.title)) errors.push('title 缺失');
  if (!isStr(plan.goal)) errors.push('goal 缺失');
  if (!strArray(plan.controls, 1)) errors.push('controls 至少 1 条');
  if (!strArray(plan.mechanics, 2)) errors.push('mechanics 至少 2 条');
  if (!isStr(plan.win)) errors.push('win 缺失');
  if (!isStr(plan.lose)) errors.push('lose 缺失');
  const available = stacks.filter((s) => s.available !== false);
  // 用户指定时 stack 字段填什么都不影响（调用方 coercePlan 纠正），只校验玩法有没有越出它的能力范围
  let st = forced ? stackOf(forced) : null;
  if (!forced) {
    st = available.find((s) => s.id === plan.stack) || null;
    if (!st) errors.push(`stack 必须从可用技术栈里选：${available.map((s) => `"${s.id}"`).join(' / ')}`);
  }
  if (st) {
    if (!st.views.includes(plan.view)) errors.push(`view 必须为 ${st.views.map((v) => `"${v}"`).join(' 或 ')}（技术栈 ${st.id}）`);
    if (!st.perspectives.includes(plan.perspective)) errors.push(`perspective 必须为 ${st.perspectives.map((p) => `"${p}"`).join(' / ')}（技术栈 ${st.id}）`);
  }
  if (plan.stats != null && !Array.isArray(plan.stats)) errors.push('stats 须为数组');
  return errors.length ? { ok: false, errors } : { ok: true };
}

export const KERNEL_API_DOC = `【ctx API】（只在 init(ctx) 与 update(ctx, dt) 里使用）
ctx.time / ctx.frame               已运行秒数 / 帧序号
ctx.player                         玩家实体（kind:'player'，默认 hp/maxHp=100，w0.7 h1.5 d0.5，y=底面高度）
ctx.input                          按键状态 {up,down,left,right,jump,fire,action,digit}（W/S/A/D 或方向键；Space=jump；F/J=fire；E 或 Enter=action；数字键 1-9=digit）
ctx.inputDir()                     相机相对的移动方向 {x,z}（世界坐标、已归一化；无输入为 0,0）
ctx.tankMove(dt, speed, turnSpeed) 仅第一人称(fp)：W/S 前后、A/D 转向，写入 player.face/vx/vz，之后仍需调用 ctx.stepBody(player, dt)
ctx.data                           游戏私有状态对象（计时器、波次等存这里，不要用全局变量）
ctx.world / ctx.stats              配置与 HUD 属性表（只读；例外见下行的 world.mood）；ctx.palette 色板（可改字段，画面实时生效：sky 天空、fog 雾与远山基色、ground 地面、player/enemy/collect/npc 实体色、accent UI 强调色）
ctx.world.mood                     氛围配置，在 world.mood 声明（视图自动渲染远山/雾/光/粒子）：{ fog 雾浓度0~1, light 光照0~1, warm 色温0冷~1暖, celestial 'sun'|'moon'|'none', mountains 远山层数0~4, particles 'motes'|'petals'|'embers'|'snow'|'none' }。**运行时可改**（ctx.world.mood.fog = 0.85，或整体替换 ctx.world.mood = {...}），画面实时切换——恐怖与治愈交替靠它：妖现/入夜 → fog↑、light↓、warm↓；治愈/黎明 → warm↑、celestial 换 'sun'、particles 换 'petals'
ctx.bounds                         世界半宽，坐标范围 ±bounds
ctx.spawn(props)                   生成实体并返回。props：{kind, tag, x,y,z, shape:'box'|'sphere'|'octa'|'cone'|'cyl', w,h,d(盒子尺寸) 或 r(半径), color:'#RRGGBB', emissive:是否发光, hp, maxHp, solid:是否实心(可站上/会挡路), face:朝向弧度, data:{}}
ctx.remove(e)                      移除实体
ctx.all(kind?) / ctx.first(kind) / ctx.count(kind) / ctx.byTag(tag)   查询存活实体（all 返回新数组，遍历中可安全 remove）
ctx.dist(a,b) / ctx.dist3(a,b)     平面距离 / 空间距离
ctx.near(a,b,r)                    平面距离 ≤ r（拾取、攻击判定用）
ctx.touches(a,b,pad?)              三维包围盒相交
ctx.stepBody(e, dt, {gravity}?)    重力 + 地面 + 实心体碰撞 + 边界，返回 e.onGround
ctx.moveToward(e, tx, tz, speed, dt)  朝目标走，返回剩余距离；ctx.flee(e, fx, fz, speed, dt) 背离；ctx.wander(e, speed, dt, 换向秒数?) 随机游走
ctx.setStat(id, v) / addStat(id, dv)   更新 HUD 属性（自动钳制到 min~max）
ctx.goal(text)                     HUD 目标文案；ctx.msg(text)  HUD 浮现提示（约 2.5 秒）
ctx.sfx(name)                      音效：pick / hit / shoot / jump / hurt / spawn / click
ctx.fx(type, x, y, z, color)       特效：burst / ring / spark
ctx.shake(n)                       镜头震动（0.2~1）
ctx.rng() / ctx.range(a,b) / ctx.pick(arr)   种子随机（必须用它，禁止 Math.random）
ctx.win(text) / ctx.lose(text)     结束游戏（通关 / 失败）
实体字段：e.x, y, z（y=底面高度）  e.vx, vy, vz  e.hp / e.maxHp  e.onGround  e.face（朝向弧度，0 表示 +z）  e.rot {x,y,z}（自转，可选）  e.data（私有数据）  e.alive`;

export const EXAMPLE_GAME_SRC = `globalThis.GAME = {
  meta: {
    title: '示例·拾灵',
    goal: '收集 6 颗灵珠，别被影傀追上',
    controls: ['WASD / 方向键 移动', 'Space 跳跃'],
    perspective: 'tp',
    view: '3d',
  },
  world: {
    bounds: 18,
    palette: { collect: '#f0c838', enemy: '#2a3a5a' },
    mood: { fog: 0.55, light: 0.65, warm: 0.3, celestial: 'moon', mountains: 3, particles: 'motes' },
  },
  stats: [{ id: 'power', name: '灵力', value: 0, max: 6 }],
  init: function (ctx) {
    // 实心岩石：可以挡路，也能跳上去
    for (var i = 0; i < 5; i++) {
      ctx.spawn({ kind: 'rock', solid: true, shape: 'box', w: 2, h: 1, d: 2, x: ctx.range(-12, 12), z: ctx.range(-12, 12), color: ctx.palette.obstacle });
    }
    // 灵珠：出生点避开岩石，保证都够得着
    for (var j = 0; j < 6; j++) {
      var x, z, tries = 0;
      do { x = ctx.range(-15, 15); z = ctx.range(-15, 15); tries++; }
      while (tries < 20 && ctx.all('rock').some(function (r) { return Math.hypot(r.x - x, r.z - z) < 2.2; }));
      ctx.spawn({ kind: 'orb', shape: 'octa', r: 0.4, emissive: true, color: ctx.palette.collect, x: x, z: z, y: 0.8, data: { baseY: 0.8 } });
    }
    for (var k = 0; k < 3; k++) {
      // 影傀出生在场地边缘，并给玩家 2 秒苏醒时间（公平起手）
      var a = (k / 3) * Math.PI * 2;
      ctx.spawn({ kind: 'shade', shape: 'box', w: 0.8, h: 1.3, d: 0.8, color: ctx.palette.enemy, hp: 2, maxHp: 2, x: Math.sin(a) * 13, z: Math.cos(a) * 13, data: { cd: 0, wake: 2 } });
    }
  },
  update: function (ctx, dt) {
    var pl = ctx.player, dir = ctx.inputDir();
    pl.vx = dir.x * 6;
    pl.vz = dir.z * 6;
    if (ctx.input.jump && pl.onGround) { pl.vy = 8.5; ctx.sfx('jump'); }
    if (dir.x || dir.z) pl.face = Math.atan2(dir.x, dir.z);
    ctx.stepBody(pl, dt);

    ctx.all('orb').forEach(function (o) {
      o.rot = { x: ctx.time * 1.5, y: ctx.time * 2, z: 0 };
      o.y = o.data.baseY + Math.sin(ctx.time * 3 + o.id) * 0.2;
      if (ctx.near(pl, o, 1.1)) {
        ctx.remove(o);
        ctx.addStat('power', 1);
        ctx.sfx('pick');
        ctx.fx('burst', o.x, o.y, o.z, o.color);
        ctx.msg('拾得灵珠 ' + ctx.stats.power.value + ' / 6');
        if (!ctx.count('orb')) ctx.win('六颗灵珠已集齐');
      }
    });

    ctx.all('shade').forEach(function (s) {
      s.data.wake = Math.max(0, (s.data.wake || 0) - dt);
      s.data.cd = Math.max(0, (s.data.cd || 0) - dt);
      if (s.data.wake > 0) return; // 苏醒前不动，给玩家反应时间
      if (ctx.dist(s, pl) < 9) ctx.moveToward(s, pl.x, pl.z, 2.4, dt); // 仇恨范围内追击（比玩家慢）
      else ctx.wander(s, 1.2, dt, 2);                                  // 范围外游走
      if (s.data.cd <= 0 && ctx.near(pl, s, 1)) {
        s.data.cd = 1.1; // 伤害有间隔
        pl.hp -= 12;
        hurt(ctx, pl, s);
      }
    });
  },
};

function hurt(ctx, pl, s) {
  ctx.sfx('hurt');
  ctx.shake(0.6);
  ctx.fx('spark', pl.x, 1, pl.z, '#ff6a4a');
  ctx.flee(pl, s.x, s.z, 9, 0.12);
  if (pl.hp <= 0) ctx.lose('灵力耗尽，影傀得手');
}`;

const CODE_RULES = `【硬性规则】
1. 只输出一个完整的 JS 程序：以 globalThis.GAME = { meta, world, stats, init, update } 的形式导出。不要 Markdown、不要解释、不要代码围栏。
2. 禁止 window / document / require / import / fetch / setTimeout / setInterval / Math.random / while(true)。只能用 ctx API 与纯 JS（数组、对象、数学运算）。
3. meta.perspective 与 view 必须等于「技术约束」里的值；world.stylized 也按技术约束设置（"voxel" 为像素风）；meta.controls 逐条写清按键与作用。
4. 数值：玩家速度 4~7 单位/秒；跳跃初速 7~9（默认重力下峰值约 1.1~1.4，可站上去的平台高度 ≤ 1.0）；实体总数 < 300；不要每帧 spawn。
5. 移动写法：perspective 为 'fp' 用 ctx.tankMove + ctx.stepBody(player, dt)；其余用 ctx.inputDir() 设置 player.vx/vz 再 ctx.stepBody(player, dt)。敌人用 ctx.moveToward / ctx.flee / ctx.wander。
6. 单局 1~3 分钟可通关；失败条件要公平（敌人比玩家慢、伤害有间隔）。
7. 完整实现计划里的每一条机制，不留 TODO / 占位 / 被注释掉的功能。HUD 文案与提示使用原作的角色名与术语。
8. 出生点要可达：收集品/敌人不要生成在实心体里面。
9. 美术必须落实计划的 art：world.palette 各色照抄 art 的 hex（缺的用内核默认，不要自造违和色）；world.mood 六字段照 art.mood 填（远山、浓雾、柔光、氛围粒子由视图自动渲染，不要自己画）。氛围要随剧情切换：在 update 里改 ctx.world.mood（妖现/入夜 → fog↑ light↓ warm↓；治愈/黎明 → warm↑、celestial 换 'sun'、particles 换 'petals'），画面实时跟随——恐怖与治愈的节奏对比是体验的核心，不要整局一个氛围。`;

const CODE_SYSTEM = '你是资深游戏程序员，擅长用最少的代码写出手感扎实、规则完整的可玩原型。你只输出代码，不输出任何解释。';

/** 写码与修复共用的上下文：原作、类型配置、技术约束、玩法计划、API 文档 */
function codeHeader(project, plan) {
  return `【原作】《${project.title}》（${SOURCE_LABEL[project.sourceType] || '原著'}）：${String(project.gdd?.logline || project.analysis?.worldview || '').slice(0, 200)}
角色：${(project.analysis?.characters || []).map((c) => c.name).join('、')}
类型配置：${project.chosenType || ''}${profileBlock(project)}

【技术约束】view = "${plan.view}"，perspective = "${plan.perspective}"，stylized = "${plan.stylized || 'plain'}"。

【玩法计划】
${JSON.stringify(plan, null, 2)}

${KERNEL_API_DOC}`;
}

export function buildCodePrompt({ project, plan }) {
  const user = `请按下面的「玩法计划」编写完整游戏程序。

${codeHeader(project, plan)}

【示例程序】（仅供 API 用法参考，玩法必须按上面的计划重新设计，不要照搬）
${EXAMPLE_GAME_SRC}

${CODE_RULES}`;
  return { system: CODE_SYSTEM, user };
}

/** 修复提示词是独立完整的：模型看不到上一轮，所以计划、API 文档、失败报告与当前代码都要带上 */
export function buildFixPrompt({ project, plan, errors = [], warnings = [], metrics, code }) {
  const lines = [
    '你之前按下面的「玩法计划」写了游戏程序，但没有通过自动测试。',
    `请逐条修复失败项（共 ${errors.length} 项），警告项能修就修，然后输出修复后的完整游戏程序（整个文件，不要只给片段，不要解释）。`,
    '',
    codeHeader(project, plan),
    '',
    '【自动测试报告】',
    ...errors.map((e, i) => `失败 ${i + 1}：${e}`),
    ...(warnings.length ? ['', ...warnings.map((w, i) => `警告 ${i + 1}：${w}`)] : []),
    ...(metrics ? ['', `运行指标：${JSON.stringify(metrics)}`] : []),
    '',
    '【当前的游戏程序（需要修复的版本）】',
    '```js',
    code,
    '```',
    '',
    CODE_RULES,
  ];
  return { system: CODE_SYSTEM, user: lines.join('\n') };
}
