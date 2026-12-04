// 改编管线：解析原稿 → 类型推荐 → 设计案（GDD）→ 可玩剧本脚本
// 每一环都是「中文提示词 + JSON 校验 + 失败自动修复」；产物结构与内置示例完全一致。
import { chatJson } from './llm.js';
import { validateScript } from './engine/schema.js';
import { sourceTypeLabel } from './store.js';
import { profileToPromptText } from './genres.js';

const JSON_ONLY = '你只输出一个合法 JSON 对象，不要任何解释、不要 Markdown 围栏。';

function isStr(v) { return typeof v === 'string' && v.trim(); }
function strArray(v, min = 0) { return Array.isArray(v) && v.length >= min && v.every(isStr); }

/** 类型配置块：维度化 profile 优先，向后兼容仅有 chosenType 字符串的旧工案 */
function genreBlock({ chosenType, genreProfile }) {
  const profileText = genreProfile ? profileToPromptText(genreProfile) : '';
  const head = `改编方向：${chosenType || '待定'}。`;
  return profileText
    ? `${head}\n游戏类型配置（多维度，设计须与之严格对齐）：\n${profileText}`
    : head;
}

// ---------- 第一步：解析原稿 ----------

export async function analyzeSource({ title, sourceType, source, signal }) {
  const system =
    '你是一位资深游戏制作人兼剧本医生，擅长把小说、短剧、电影、动画拆解成可改编游戏的素材库。' + JSON_ONLY;
  const user = `请解析下面这部${sourceTypeLabel(sourceType)}《${title}》的原稿，提取改编游戏所需的要素。

要求：
- worldview：80~160 字的世界观与题材概述；
- tone：3~5 个风格基调关键词；
- characters：3~6 个主要角色，每个含 name、role（定位）、line（一句人物小传）、traits（2~4 个特质关键词）；
- conflicts：2~4 条核心冲突，每条一句话；
- hooks：2~4 个最适合做成玩法系统的「改编抓手」（例如可循环的仪式、可成长的身份、可对抗的规则）。

输出 JSON 结构：
{"worldview":"…","tone":["…"],"characters":[{"name":"…","role":"…","line":"…","traits":["…"]}],"conflicts":["…"],"hooks":["…"]}

原稿如下：
${sliceSource(source)}`;

  const validate = (d) => {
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
  };

  return chatJson({ system, user, validate, temperature: 0.4, maxTokens: 2000, signal });
}

// ---------- 第二步：类型推荐 ----------

export async function recommendTypes({ title, sourceType, source, analysis, signal }) {
  const system =
    '你是游戏类型顾问，熟悉视觉小说、文字冒险、卡牌构筑、模拟经营、Roguelike、解谜、养成、策略等品类的适配边界。' + JSON_ONLY;
  const user = `基于以下解析结果，为《${title}》（${sourceTypeLabel(sourceType)}）推荐 3~4 个最合适的游戏改编类型。

要求：
- 每个候选含 type（类型名，可带副题，如「文字冒险 · 检定制」）、tagline（一句话概念）、fit（0~100 整数适配度，彼此拉开差距）、loop（一句话核心循环）、why（60 字内适配理由，要引用原作具体要素）；
- 候选之间玩法气质要真正不同，不要换皮；
- 排序按 fit 从高到低。

解析结果：
${JSON.stringify(analysis, null, 0)}

输出 JSON 结构：
{"candidates":[{"type":"…","tagline":"…","fit":85,"loop":"…","why":"…"}]}`;

  const validate = (d) => {
    const errors = [];
    if (!Array.isArray(d.candidates) || d.candidates.length < 3) errors.push('candidates 需 ≥3 个');
    else d.candidates.forEach((c, i) => {
      if (!isStr(c.type) || !isStr(c.tagline) || !isStr(c.loop) || !isStr(c.why)) errors.push(`candidates[${i}] 字段不全`);
      if (!(Number.isInteger(c.fit) && c.fit >= 0 && c.fit <= 100)) errors.push(`candidates[${i}].fit 需 0~100 整数`);
    });
    return errors.length ? { ok: false, errors } : { ok: true };
  };

  const data = await chatJson({ system, user, validate, temperature: 0.7, maxTokens: 1500, signal });
  data.candidates.sort((a, b) => b.fit - a.fit);
  return data;
}

// ---------- 第三步：设计案（GDD） ----------

export async function generateGdd({ title, sourceType, analysis, chosenType, genreProfile, signal }) {
  const system =
    '你是主策划，写一份能直接指导原型开发的游戏设计案。中文，术语准确，不说空话。' + JSON_ONLY;
  const user = `为《${title}》（${sourceTypeLabel(sourceType)}）撰写游戏设计案。${genreBlock({ chosenType, genreProfile })}

要求：
- title：改编游戏名（可不同于原著名）；logline：35 字内一句话概念；
- coreLoop：4~6 步核心循环，每步一句话；
- characters：3~5 个可玩/关键角色，含 name、role、stats（2~4 项 1~10 的关键属性，对象）、skills（1~3 个技能名+一句话说明）；
- chapters：3~5 章，每章含 title、objective（章节目标）、beats（3~5 个节拍）；
- economy：resources（2~4 项资源，含 name、source 获取、sink 消耗）+ progression（成长线一句话）；
- artDirection：concept（60 字内美术概念）、keywords（4~6 个）、palette（4~5 色，含 hex 与 usage）、references（1~3 个现实参照）；
- differentiators：3 条差异化卖点，必须建立在原作特有要素上。

解析结果：
${JSON.stringify(analysis)}

输出 JSON 结构：
{"title":"…","logline":"…","coreLoop":["…"],"characters":[{"name":"…","role":"…","stats":{"属性名":8},"skills":["…"]}],"chapters":[{"title":"…","objective":"…","beats":["…"]}],"economy":{"resources":[{"name":"…","source":"…","sink":"…"}],"progression":"…"},"artDirection":{"concept":"…","keywords":["…"],"palette":[{"hex":"#RRGGBB","usage":"…"}],"references":["…"]},"differentiators":["…"]}`;

  const validate = (d) => {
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
  };

  return chatJson({ system, user, validate, temperature: 0.7, maxTokens: 3500, signal });
}

// ---------- 第四步：可玩剧本脚本 ----------

export async function generateScript({ title, sourceType, analysis, chosenType, genreProfile, gdd, signal }) {
  const system =
    '你是叙事系统设计师，写可以直接跑在文字冒险引擎上的分支剧本。文笔要好，选择要有真实代价。' + JSON_ONLY;
  const user = `为《${title}》生成可玩原型剧本，一局 8~15 个场景、3~5 个结局。${genreBlock({ chosenType, genreProfile })}

硬性格式（引擎会校验，不合规会被打回）：
{
  "title": "游戏名",
  "protagonist": {"name": "主角名"},
  "stats": [{"id":"英文id","name":"中文属性名","init":5,"min":0,"max":10}],  // 2~3 项，init 需在 min~max 之间
  "start": "起始场景id",
  "scenes": [
    {"id":"s1","speaker":"说话人（可省略）","text":["一段","两段"],"choices":[
      {"text":"选项文案","effects":[{"stat":"属性id","delta":2}],"require":{"stat":"属性id","gte":7},"next":"s2"}
    ]},
    {"id":"e1","text":["结局叙述"],"ending":{"title":"结局名","kind":"good|neutral|bad"}}
  ]
}

规则：
- 场景 id 唯一；所有 next 必须指向存在的场景；结局场景（带 ending）不能再有 choices/next；
- 至少 2 个可达结局；结局 kind ∈ good/neutral/bad；
- choices 里 effects 可选（1~2 条，delta ±1~4）、require 可选（少量关键抉择用，配合属性做检定）；
- 从 start 出发每个场景都要可达，不能有环出不来；
- 剧本要承接设计案的角色与冲突，选择之间要有真实取舍；每段 text 1~3 句、共 2 段左右；
- 总场景数 10~16，其中结局 3~4 个。

设计案：
${JSON.stringify({ logline: gdd?.logline, characters: gdd?.characters, chapters: gdd?.chapters, economy: gdd?.economy })}

解析结果（世界观与冲突参考）：
${JSON.stringify({ worldview: analysis?.worldview, conflicts: analysis?.conflicts })}`;

  const validate = (d) => validateScript(d);

  return chatJson({ system, user, validate, retries: 3, temperature: 0.8, maxTokens: 4500, signal });
}

function sliceSource(source) {
  const t = String(source || '').trim();
  return t.length > 6000 ? t.slice(0, 6000) + '\n…（原稿过长，已截断）' : t;
}
