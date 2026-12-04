import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DIMENSIONS, normalizeProfile, composeTypeString, profileToPromptText,
  GAMEPLAY_CLASSIC, GAMEPLAY_HYBRID,
} from '../public/app/genres.js';
import { DEMOS } from '../public/app/demo/demos.js';

test('维度定义完整：11 个维度、经典 9 类、复合 13 类、id 唯一', () => {
  assert.equal(DIMENSIONS.length, 11);
  assert.equal(GAMEPLAY_CLASSIC.length, 9);
  assert.equal(GAMEPLAY_HYBRID.length, 13);
  const ids = new Set();
  for (const dim of DIMENSIONS) {
    const pool = dim.groups ? dim.groups.flatMap((g) => g.options) : dim.options;
    for (const o of pool) {
      assert.ok(!ids.has(o.id), `重复 id：${o.id}`);
      assert.ok(o.name, `缺 name：${o.id}`);
      ids.add(o.id);
    }
  }
  // 经典玩法均带子类谱系；高频复合类型（roguelike/card/interactive-narrative）带子类
  assert.ok(GAMEPLAY_CLASSIC.every((o) => o.subtypes?.length >= 2), '经典玩法应带子类');
  assert.ok(GAMEPLAY_HYBRID.find((o) => o.id === 'roguelike')?.subtypes?.length >= 2);
});

test('composeTypeString：空玩法返回空串', () => {
  assert.equal(composeTypeString({}), '');
  assert.equal(composeTypeString({ visual: ['3d'] }), '');
});

test('composeTypeString：全维度合成含所有标签与分隔符', () => {
  const s = composeTypeString({
    gameplay: ['act', 'roguelike'],
    visual: ['pixel'],
    players: ['single', 'async'],
    social: ['pve'],
    monetization: ['premium'],
    pace: ['mid-core'],
    narrative: ['branching'],
    platforms: ['pc', 'console'],
  });
  assert.ok(s.startsWith('动作 + Roguelike / Roguelite'));
  assert.ok(s.includes('像素风'));
  assert.ok(s.includes('单人、异步联机'));
  assert.ok(s.includes('PVE'));
  assert.ok(s.includes('买断制'));
  assert.ok(s.includes('中度'));
  assert.ok(s.includes('非线性 / 分支叙事'));
  assert.ok(s.includes('PC、主机'));
  assert.ok(!s.includes('补充'));
});

test('composeTypeString：非法 id 被忽略、补充说明拼入末尾', () => {
  const s = composeTypeString({
    gameplay: ['rpg', 'bogus'],
    note: '检定制',
  });
  assert.ok(s.startsWith('角色扮演'));
  assert.ok(!s.includes('bogus'));
  assert.ok(s.endsWith('补充：检定制'));
});

test('normalizeProfile：字符串值统一为数组、未知键丢弃', () => {
  const p = normalizeProfile({ gameplay: 'rpg', visual: '2d', junk: 'x', note: 123 });
  assert.deepEqual(p.gameplay, ['rpg']);
  assert.deepEqual(p.visual, ['2d']);
  assert.equal(p.note, '');
  assert.ok(!('junk' in p));
});

test('profileToPromptText：含维度标签行，供管线提示词使用', () => {
  const t = profileToPromptText({
    gameplay: ['adventure', 'interactive-narrative'],
    visual: ['2d'],
    narrative: ['branching'],
    note: '检定制',
  });
  assert.ok(t.includes('- 核心玩法：冒险、互动叙事'));
  assert.ok(t.includes('- 画面：2D'));
  assert.ok(t.includes('- 叙事结构：非线性 / 分支叙事'));
  assert.ok(t.includes('- 补充说明：检定制'));
  assert.ok(!t.includes('联机方式'), '未选的维度不出现');
});

test('两部示例的 genreProfile 可合成出类型描述', () => {
  for (const d of DEMOS) {
    assert.ok(d.genreProfile, `${d.title} 缺 genreProfile`);
    const s = composeTypeString(d.genreProfile);
    assert.ok(s.length > 10, `${d.title} 合成串过短：${s}`);
    assert.ok(d.chosenType, `${d.title} 应保留原 chosenType 字符串`);
  }
});

test('子类谱系：选中玩法后子类可合成进玩法串与提示词', () => {
  const s = composeTypeString({
    gameplay: ['rpg', 'roguelike'],
    subtypes: { rpg: ['rpg-arpg', 'rpg-jrpg'] },
  });
  assert.ok(s.includes('角色扮演（动作 RPG·ARPG、日式 RPG·JRPG）'), s);
  assert.ok(s.includes('+ Roguelike / Roguelite'), '未选子类的玩法不带括号');
  const t = profileToPromptText({ gameplay: ['rpg'], subtypes: { rpg: ['rpg-crpg'] } });
  assert.ok(t.includes('核心玩法：角色扮演（子类：西式 CRPG）'), t);
});

test('子类校验：未选玩法的子类、非法子类 id 被剔除', () => {
  const p = normalizeProfile({
    gameplay: ['rpg'],
    subtypes: {
      rpg: ['rpg-arpg', 'bogus'],
      act: ['act-side'], // act 未选，整组剔除
    },
  });
  assert.deepEqual(p.subtypes.rpg, ['rpg-arpg']);
  assert.ok(!p.subtypes.act);
});

test('新增三大类：视角 / 美术风格 / 题材世界观 可合成', () => {
  const s = composeTypeString({
    gameplay: ['adventure'],
    perspective: ['isometric'],
    artStyle: ['ink'],
    theme: ['myth-cn', 'mystery'],
  });
  assert.ok(s.includes('等距视角（斜 45°）'), s);
  assert.ok(s.includes('国风 / 水墨'), s);
  assert.ok(s.includes('国风神话、悬疑推理'), s);
  assert.equal(DIMENSIONS.length, 11);
});
