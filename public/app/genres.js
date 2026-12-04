// 游戏类型维度体系（选型配置器数据层）
// 维度是「切分角度」，可叠加不互斥：一款游戏可同时用多个维度描述。
// 例：《原神》= 3D + 开放世界 + 动作RPG + 免费+抽卡 + 单人为主带联机 + PC/移动/主机多平台。

// ---- 核心玩法（经典分类 + 可叠加的复合类型）----

export const GAMEPLAY_CLASSIC = [
  { id: 'rpg', name: '角色扮演', abbr: 'RPG', brief: '扮演角色、成长养成、剧情驱动', examples: '《巫师3》《最终幻想》《上古卷轴5》' },
  { id: 'act', name: '动作', abbr: 'ACT', brief: '强调操作、反应与打击感', examples: '《鬼泣》《战神》《忍者龙剑传》' },
  { id: 'shooter', name: '射击', abbr: 'FPS/TPS', brief: '第一/第三人称射击', examples: '《使命召唤》《CS2》《光环》' },
  { id: 'adventure', name: '冒险', abbr: 'AVG', brief: '探索、解谜、叙事为主', examples: '《塞尔达传说》《古墓丽影》' },
  { id: 'strategy', name: '策略', abbr: 'SLG/RTS', brief: '资源管理、战术部署', examples: '《文明6》《星际争霸》《三国志》' },
  { id: 'simulation', name: '模拟', abbr: 'SIM', brief: '模拟现实经营或生活', examples: '《模拟人生》《微软模拟飞行》' },
  { id: 'sports', name: '体育竞速', abbr: 'SPG/RAC', brief: '体育运动、赛车', examples: '《FIFA》《NBA 2K》《极限竞速》' },
  { id: 'fighting', name: '格斗', abbr: 'FTG', brief: '一对一近身对抗', examples: '《街霸》《铁拳》《拳皇》' },
  { id: 'rhythm', name: '音乐节奏', abbr: 'MUG', brief: '跟随节奏操作', examples: '《节奏大师》《太鼓达人》' },
];

export const GAMEPLAY_HYBRID = [
  { id: 'open-world', name: '开放世界', brief: '关卡结构：大地图自由探索', examples: '《荒野大镖客2》《原神》' },
  { id: 'battle-royale', name: '大逃杀', brief: '缩圈生存到最后', examples: '《绝地求生》《堡垒之夜》' },
  { id: 'moba', name: 'MOBA', abbr: '多人在线战术竞技', brief: '5v5 推塔对抗', examples: '《英雄联盟》《DOTA2》' },
  { id: 'roguelike', name: 'Roguelike / Roguelite', brief: '随机生成 + 永久死亡', examples: '《哈迪斯》《杀戮尖塔》' },
  { id: 'sandbox', name: '沙盒', brief: '高自由度创造', examples: '《我的世界》' },
  { id: 'survival', name: '生存', brief: '资源采集与活下去', examples: '《饥荒》《方舟：生存进化》' },
  { id: 'tower-defense', name: '塔防', abbr: 'TD', brief: '布防阻敌', examples: '《植物大战僵尸》' },
  { id: 'card', name: '卡牌', brief: '牌组构筑与对战', examples: '《炉石传说》《杀戮尖塔》' },
  { id: 'idle', name: '放置 / 挂机', brief: '低操作甚至自动进行', examples: '《放置奇兵》类' },
  { id: 'interactive-narrative', name: '互动叙事', brief: '以剧情选择为主', examples: '《底特律：变人》《隐形守护者》' },
  { id: 'soulslike', name: '魂系', abbr: 'Soulslike', brief: '高难度、惩罚性死亡机制', examples: '《黑暗之魂》《艾尔登法环》' },
  { id: 'party', name: '派对', brief: '多人同乐', examples: '《马力欧派对》《胡闹厨房》' },
  { id: 'mmorpg', name: 'MMORPG', brief: '大型多人在线角色扮演', examples: '《魔兽世界》《FF14》' },
];

// ---- 其余七个维度 ----

export const VISUALS = [
  { id: '2d', name: '2D', brief: '平面画面', examples: '《空洞骑士》《星露谷物语》' },
  { id: '2.5d', name: '2.5D', brief: '3D 建模 + 固定视角，或 2D 玩法 + 3D 表现', examples: '《暗黑破坏神2》《八方旅人》' },
  { id: '3d', name: '3D', brief: '立体空间，可自由转视角', examples: '《原神》《赛博朋克2077》' },
  { id: 'pixel', name: '像素风', brief: '低分辨率美术风格（2D 细分）', examples: '《泰拉瑞亚》《蔚蓝》《吸血鬼幸存者》' },
];

export const PLAYERS = [
  { id: 'single', name: '单人', examples: '《塞尔达传说》《巫师3》' },
  { id: 'local-multi', name: '本地多人', examples: '《胡闹厨房》《马力欧赛车》' },
  { id: 'online-multi', name: '在线多人', examples: 'MOBA、FPS 竞技' },
  { id: 'mmo', name: 'MMO', brief: '大规模多人在线', examples: '《魔兽世界》《FF14》' },
  { id: 'async', name: '异步联机', brief: '不实时同场，痕迹互通', examples: '《死亡搁浅》共享建筑' },
];

export const MONETIZATION = [
  { id: 'premium', name: '买断制', brief: '一次付费永久游玩', examples: '《艾尔登法环》《黑神话：悟空》' },
  { id: 'f2p', name: '免费游玩', abbr: 'F2P', brief: '免费下载，内购/广告变现', examples: '《原神》《王者荣耀》' },
  { id: 'subscription', name: '订阅制', brief: '月费畅玩', examples: 'Xbox Game Pass、PS Plus' },
  { id: 'gacha', name: '抽卡 / 内购', abbr: 'Gacha/IAP', brief: '付费抽取角色或道具', examples: '多数手游' },
  { id: 'ads', name: '广告变现', brief: '看广告获得奖励', examples: '多数休闲小游戏' },
];

export const PACES = [
  { id: 'core', name: '重度', brief: '长时间投入、系统复杂', examples: 'MMORPG、策略大作' },
  { id: 'mid-core', name: '中度', brief: '有深度但可分段的投入', examples: 'SLG、卡牌（《三国志·战略版》）' },
  { id: 'casual', name: '休闲', brief: '碎片时间、上手快', examples: '《消消乐》《割绳子》' },
  { id: 'hyper-casual', name: '超休闲', brief: '玩法极简，广告驱动', examples: '《跳一跳》类' },
];

export const NARRATIVES = [
  { id: 'linear', name: '线性叙事', brief: '固定剧情推进', examples: '《神秘海域》《最后生还者》' },
  { id: 'branching', name: '非线性 / 分支叙事', brief: '选择改变走向', examples: '《底特律：变人》《极乐迪斯科》' },
  { id: 'emergent', name: '涌现式叙事', brief: '系统生成故事，玩家自己演绎', examples: '《荒野大镖客2》《矮人要塞》' },
  { id: 'none', name: '无叙事 / 纯玩法', brief: '机制即一切', examples: '《俄罗斯方块》' },
];

export const PLATFORMS = [
  { id: 'console', name: '主机', examples: 'PS、Xbox、Switch' },
  { id: 'pc', name: 'PC', brief: '键鼠或手柄', examples: 'Steam' },
  { id: 'mobile', name: '移动', brief: '手机、平板', examples: 'App Store / 应用商店' },
  { id: 'handheld', name: '掌机', examples: 'Switch 掌机模式、Steam Deck' },
  { id: 'vr-ar', name: 'VR / AR', examples: '《半衰期：爱莉克斯》' },
  { id: 'arcade', name: '街机', brief: '实体机台', examples: '游戏厅机台' },
];

export const SOCIALS = [
  { id: 'pve', name: 'PVE', brief: '玩家对抗环境（合作或单打）', examples: '《怪物猎人》系列' },
  { id: 'pvp', name: 'PVP', brief: '玩家对玩家', examples: '《CS2》《王者荣耀》' },
  { id: 'pvpve', name: 'PVPVE', brief: '两者混合', examples: '《逃离塔科夫》《暗区突围》' },
  { id: 'coop', name: '合作', abbr: 'Co-op', brief: '组队共闯', examples: '《双人成行》《深岩银河》' },
];

// ---- 配置器 schema ----

// 多选维度：值存数组；单选维度：值存单元素数组（统一处理）
export const DIMENSIONS = [
  { key: 'gameplay', label: '核心玩法', multi: true, required: true, groups: [
    { label: '经典类型', options: GAMEPLAY_CLASSIC },
    { label: '复合类型（可叠加）', options: GAMEPLAY_HYBRID },
  ], hint: '可叠加，如「冒险 + 互动叙事」' },
  { key: 'visual', label: '画面', multi: false, options: VISUALS, hint: '建议单选' },
  { key: 'players', label: '联机方式', multi: true, options: PLAYERS, hint: '可多选，如「单人 + 异步联机」' },
  { key: 'social', label: '社交对抗', multi: false, options: SOCIALS },
  { key: 'monetization', label: '商业模式', multi: true, options: MONETIZATION, hint: '可多选，如「免费游玩 + 抽卡」' },
  { key: 'pace', label: '游玩节奏', multi: false, options: PACES },
  { key: 'narrative', label: '叙事结构', multi: false, options: NARRATIVES },
  { key: 'platforms', label: '平台', multi: true, options: PLATFORMS },
];

function lookup(dimension, id) {
  const pool = dimension.groups ? dimension.groups.flatMap((g) => g.options) : dimension.options;
  return pool.find((o) => o.id === id) || null;
}

/** 规范化工案上的 genreProfile：只留合法 id、统一为数组。旧工案无此字段时返回空骨架。 */
export function normalizeProfile(profile = {}) {
  const out = {};
  for (const dim of DIMENSIONS) {
    const v = profile[dim.key];
    const arr = Array.isArray(v) ? v : v ? [v] : [];
    out[dim.key] = arr.filter((id) => lookup(dim, id));
  }
  out.note = typeof profile.note === 'string' ? profile.note : '';
  return out;
}

/**
 * 合成类型描述串（写入工案 chosenType，用于展示与管线）。
 * 例：`角色扮演 + Roguelike / Roguelite · 2D 像素 · 单人 + 异步联机 · PVE · 买断制 · 中度 · 非线性 / 分支叙事 · PC、主机`
 */
export function composeTypeString(profileInput) {
  const p = normalizeProfile(profileInput);
  if (!p.gameplay.length) return '';
  const nameOf = (dim, id) => lookup(dim, id)?.name || '';

  const gameplayDim = DIMENSIONS[0];
  const head = p.gameplay.map((id) => nameOf(gameplayDim, id)).join(' + ');

  const rest = [];
  for (const dim of DIMENSIONS.slice(1)) {
    const ids = p[dim.key];
    if (!ids.length) continue;
    rest.push(ids.map((id) => nameOf(dim, id)).join('、'));
  }
  const note = p.note.trim();
  if (note) rest.push(`补充：${note}`);
  return rest.length ? `${head} · ${rest.join(' · ')}` : head;
}

/**
 * 生成给 LLM 的维度化类型说明（generateGdd / generateScript 的提示词片段）。
 * 同时携带合成串，保证模型拿到一致口径。
 */
export function profileToPromptText(profileInput) {
  const p = normalizeProfile(profileInput);
  const nameOf = (dim, id) => lookup(dim, id)?.name || '';
  const lines = [];
  for (const dim of DIMENSIONS) {
    const ids = p[dim.key];
    if (!ids.length) continue;
    const dimName = dim.key === 'gameplay' ? '核心玩法' : dim.label;
    lines.push(`- ${dimName}：${ids.map((id) => nameOf(dim, id)).join('、')}`);
  }
  if (p.note.trim()) lines.push(`- 补充说明：${p.note.trim()}`);
  return lines.join('\n');
}
