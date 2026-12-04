import test from 'node:test';
import assert from 'node:assert/strict';
import { gddToMarkdown } from '../public/app/engine/gdd-export.js';
import { buildStandaloneHtml } from '../public/app/engine/standalone-export.js';

const project = {
  title: '三打白骨精',
  sourceType: 'novel',
  genre: '文字冒险 · 检定制',
  chosenType: '文字冒险 · 检定制',
  gdd: {
    title: '三打白骨精：火眼',
    logline: '在三次伪装与三次棒响之间，看清真相，还是守住师门。',
    coreLoop: ['探查场景', '识破伪装', '做出抉择', '属性变化'],
    characters: [
      { name: '孙悟空', role: '主角', stats: { 慧眼: 8, 慈悲: 4 }, skills: ['火眼金睛', '七十二变'] },
    ],
    chapters: [
      { title: '山道村姑', objective: '识破第一变', beats: ['提篮出现', '八戒动摇', '行者抉择'] },
    ],
    economy: {
      resources: [{ name: '信任', source: '护师斩妖', sink: '误伤平民' }],
      progression: '信任决定结局分支走向',
    },
    artDirection: {
      concept: '水墨山道，一抹朱砂。',
      keywords: ['水墨', '山道', '朱砂'],
      palette: [{ hex: '#2B2B2B', usage: '墨色主体' }, { hex: '#B3402A', usage: '朱砂强调' }],
      references: ['上海美术电影制片厂《大闹天宫》'],
    },
    differentiators: ['三次伪装的循环递进'],
  },
  script: {
    title: '三打白骨精 · 原型',
    protagonist: { name: '孙悟空' },
    stats: [{ id: 'eye', name: '慧眼', init: 5, min: 0, max: 10 }],
    start: 's1',
    scenes: [
      { id: 's1', text: ['开演'], next: 'e1' },
      { id: 'e1', text: ['终'], ending: { title: '火眼定乾坤', kind: 'good' } },
      { id: 'e2', text: ['终二'], ending: { title: '逐出师门', kind: 'bad' } },
    ],
  },
};

test('GDD Markdown 包含全部章节与表格', () => {
  const md = gddToMarkdown(project);
  for (const needle of [
    '# 三打白骨精：火眼 · 游戏设计案',
    '改编来源', '小说', '文字冒险 · 检定制',
    '## 一、核心循环', '## 二、角色', '| 孙悟空 | 主角 |',
    '## 三、章节与关卡', '### 第1章 · 山道村姑',
    '## 四、数值与经济', '| 信任 |',
    '## 五、美术方向', '`#B3402A`',
    '## 六、差异化卖点',
    '## 七、可玩原型', '结局 2 个',
  ]) {
    assert.ok(md.includes(needle), `缺少：${needle}`);
  }
});

test('GDD 表格内容转义竖线不破坏表格', () => {
  const p = structuredClone(project);
  p.gdd.characters[0].role = '主角|兼叙事者';
  const md = gddToMarkdown(p);
  assert.ok(md.includes('主角\\|兼叙事者'));
});

test('独立 HTML 是完整文档且内嵌剧本', () => {
  const html = buildStandaloneHtml(project.script, { sourceTitle: '三打白骨精', genre: '文字冒险' });
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('戏造 · 原型导出'));
  assert.ok(html.includes('改编自《三打白骨精》'));
  // 剧本 JSON 必须内嵌且闭合标签被转义
  assert.ok(html.includes('"title":"三打白骨精 · 原型"'));
  const embedded = html.match(/const SCRIPT = (.*?);\nconst META/s);
  assert.ok(embedded, '找不到内嵌 SCRIPT');
  const parsed = JSON.parse(embedded[1].replace(/\\u003c/g, '<').replace(/--\\u003e/g, '-->'));
  assert.equal(parsed.scenes.length, 3);
});

test('GDD Markdown 读取 chosenType 而非 genre（QA-3）', () => {
  const p = structuredClone(project);
  delete p.genre;
  p.chosenType = '文字冒险 · 检定制';
  const md = gddToMarkdown(p);
  assert.ok(md.includes('**游戏类型**：文字冒险 · 检定制'), md.match(/\*\*游戏类型\*\*.*$/m)?.[0]);
  assert.ok(!md.includes('待定'));
});

test('独立 HTML 对剧本文本与标题做 HTML 转义（QA-1 XSS）', () => {
  const evil = structuredClone(project.script);
  evil.title = 'x</title><img src=x onerror=alert(9)>';
  evil.scenes[0].text = ['注入<img src=x onerror=alert(1)>测试'];
  evil.scenes[1].ending = { title: '<script>alert(2)</script>', kind: 'bad' };
  const html = buildStandaloneHtml(evil, {});
  // title 标签不可被提前闭合
  assert.ok(!/<title>x<\/title>/i.test(html));
  // 运行时拼接层不允许出现裸的 onerror 载荷（JSON 内嵌里的 < 已被 \u003c 转义除外）
  const runtime = html.split('const SCRIPT')[1];
  assert.ok(!runtime.includes('<img src=x onerror=alert(1)>'), '场景文本未转义');
  assert.ok(!runtime.includes('<script>alert(2)</script>'), '结局标题未转义');
});
