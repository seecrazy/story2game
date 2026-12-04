// 工案 → 可玩 3D 游戏参数（确定性映射，零外部依赖；LLM 润色后续可选）
// 维度真实生效：视角→相机系统、画面→体素化风格、题材→世界色板与命名、GDD 属性→HUD。
import { normalizeProfile } from './genres.js';

// 题材 → 世界色板与命名（未命中题材用 default）
const THEME_WORLD = {
  fantasy: { palette: { sky: '#8fb0d0', fog: '#a8bcd0', ground: '#6f9457', groundAlt: '#5d7f4a', obstacle: '#7d6b56', collect: '#e8b34a', enemy: '#5a3f8f' }, names: { enemy: '暗影兽', collect: '魔力晶石' } },
  scifi: { palette: { sky: '#0e1a2e', fog: '#14263e', ground: '#2a3a4e', groundAlt: '#22303f', obstacle: '#3d5568', collect: '#5fe3d0', enemy: '#e05a5a' }, names: { enemy: '失控机甲', collect: '能量核心' } },
  wuxia: { palette: { sky: '#c9d8d2', fog: '#b6c9c1', ground: '#6f8f5a', groundAlt: '#5e7c4c', obstacle: '#8a7a62', collect: '#d8b04a', enemy: '#4a3a2a' }, names: { enemy: '黑衣刺客', collect: '秘籍残页' } },
  xianxia: { palette: { sky: '#d8c8e8', fog: '#c0b0d8', ground: '#7a6f9b', groundAlt: '#685e88', obstacle: '#9a8ab2', collect: '#f0d048', enemy: '#3a2a5a' }, names: { enemy: '妖魔', collect: '仙灵丹' } },
  history: { palette: { sky: '#d0bfa0', fog: '#bfae8e', ground: '#9b8a63', groundAlt: '#877648', obstacle: '#6e5a3e', collect: '#d8c04a', enemy: '#5a3a2a' }, names: { enemy: '敌军斥候', collect: '兵符' } },
  urban: { palette: { sky: '#9aa8b2', fog: '#8a98a2', ground: '#5a5f66', groundAlt: '#4c5158', obstacle: '#7d838c', collect: '#e8c04a', enemy: '#8a3a3a' }, names: { enemy: '暴徒', collect: '线索袋' } },
  apocalypse: { palette: { sky: '#b09a7a', fog: '#988460', ground: '#7a6a4e', groundAlt: '#6a5c42', obstacle: '#5a4e3a', collect: '#d8a03a', enemy: '#6a3a2a' }, names: { enemy: '感染者', collect: '补给罐头' } },
  horror: { palette: { sky: '#1a1a24', fog: '#10101a', ground: '#2e2e3a', groundAlt: '#262630', obstacle: '#3e3e4e', collect: '#e8d048', enemy: '#8a1a1a' }, names: { enemy: '怨影', collect: '烛火残芯' } },
  military: { palette: { sky: '#8a9a7a', fog: '#7a8a6a', ground: '#5e6e4e', groundAlt: '#506042', obstacle: '#4a523e', collect: '#d8b04a', enemy: '#5a2a2a' }, names: { enemy: '敌军小队', collect: '情报箱' } },
  cyberpunk: { palette: { sky: '#141024', fog: '#1e1838', ground: '#26203e', groundAlt: '#1e1a30', obstacle: '#3a2e5a', collect: '#40e8e0', enemy: '#e83a7a' }, names: { enemy: '赛博暴走体', collect: '数据芯片' } },
  cthulhu: { palette: { sky: '#1a2828', fog: '#122020', ground: '#243a38', groundAlt: '#1e302e', obstacle: '#324a46', collect: '#48d8b8', enemy: '#7a2ab8' }, names: { enemy: '深潜者', collect: '古老符文' } },
  'myth-cn': { palette: { sky: '#e8d8c0', fog: '#d8c8b0', ground: '#8a9b5e', groundAlt: '#78884e', obstacle: '#9a8a6a', collect: '#f0c838', enemy: '#2a3a5a' }, names: { enemy: '妖影', collect: '灵珠' } },
  campus: { palette: { sky: '#a8c8e8', fog: '#98b8d8', ground: '#6a9b6a', groundAlt: '#5a8a5a', obstacle: '#8a8a9b', collect: '#e878a0', enemy: '#4a4a6a' }, names: { enemy: '教导主任', collect: '笔记残页' } },
  mystery: { palette: { sky: '#3a3444', fog: '#2e2a38', ground: '#443e50', groundAlt: '#3a3488', obstacle: '#5a5266', collect: '#e8b34a', enemy: '#7a2a3a' }, names: { enemy: '真凶的影子', collect: '关键证物' } },
};
const DEFAULT_WORLD = {
  palette: { sky: '#87a6c4', fog: '#a8bcd0', ground: '#7a9b5e', groundAlt: '#6b8a52', obstacle: '#8c8373', collect: '#e8b34a', enemy: '#b3402a' },
  names: { enemy: '怨影', collect: '记忆碎片' },
};

const PERSPECTIVE_MAP = { fp: 'fp', tp: 'tp', 'top-down': 'top-down', 'side-scroll': 'side', isometric: 'iso' };

/** 从工案合成游戏参数（确定性；维度缺失时给安全默认值） */
export function buildGameConfig(project) {
  const prof = normalizeProfile(project.genreProfile || {});
  const themeId = (prof.theme && prof.theme[0]) || '';
  const world = THEME_WORLD[themeId] || DEFAULT_WORLD;
  const visual = (prof.visual && prof.visual[0]) || '';
  const perspective = (prof.perspective && prof.perspective[0]) || '';

  // 主角名：剧本主角 > 解析角色第一位 > 默认
  const playerName = project.script?.protagonist?.name
    || project.analysis?.characters?.[0]?.name
    || '旅者';

  // HUD 属性：优先可玩剧本的属性（归一 0~100），其次设计案主角属性（1~10 → ×10）
  let stats = [];
  if (project.script?.stats?.length) {
    stats = project.script.stats.map((s) => ({
      name: s.name,
      value: Math.round(((s.init - s.min) / (s.max - s.min)) * 100),
    }));
  } else if (project.gdd?.characters?.[0]?.stats) {
    stats = Object.entries(project.gdd.characters[0].stats).slice(0, 4).map(([name, v]) => ({
      name, value: Number(v) * 10,
    }));
  } else {
    stats = [{ name: '体力', value: 80 }, { name: '意志', value: 60 }];
  }

  const pace = (prof.pace && prof.pace[0]) || 'mid-core';
  const scale = pace === 'casual' || pace === 'hyper-casual'
    ? { goalCount: 5, enemyCount: 3 }
    : pace === 'core'
      ? { goalCount: 8, enemyCount: 5 }
      : { goalCount: 6, enemyCount: 4 };

  return {
    title: project.gdd?.title || project.title,
    intro: project.gdd?.logline || `改编自《${project.title}》的可玩原型：${project.chosenType || ''}`,
    camera: PERSPECTIVE_MAP[perspective] || 'tp',
    stylized: visual === 'pixel' || visual === '2d' ? 'voxel' : 'plain',
    palette: { ...DEFAULT_WORLD.palette, ...world.palette },
    stats,
    names: {
      player: playerName,
      enemy: world.names.enemy,
      collect: world.names.collect,
    },
    controlsText: 'W / S 前进后退 · A / D 转向（或移动） · Space 跳跃 · F 发射',
    ...scale,
  };
}
