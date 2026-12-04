import test from 'node:test';
import assert from 'node:assert/strict';
import { validateScript } from '../public/app/engine/schema.js';
import { DEMOS } from '../public/app/demo/demos.js';
import { gddToMarkdown } from '../public/app/engine/gdd-export.js';
import { buildStandaloneHtml } from '../public/app/engine/standalone-export.js';

for (const demo of DEMOS) {
  test(`示例《${demo.title}》剧本通过 schema 校验`, () => {
    const r = validateScript(demo.script);
    assert.ok(r.ok, `校验失败：${r.errors?.join('；')}`);
    const endings = demo.script.scenes.filter((s) => s.ending);
    assert.ok(endings.length >= 3, '至少 3 个结局');
    assert.ok(demo.script.scenes.length >= 10, '至少 10 个场景');
    // 至少有一个 require 检定
    const hasRequire = demo.script.scenes.some((s) => s.choices?.some((c) => c.require));
    assert.ok(hasRequire, '应存在属性检定');
  });

  test(`示例《${demo.title}》五步数据齐全且 GDD/HTML 可导出`, () => {
    assert.ok(demo.source.length > 200, '原稿足够长');
    assert.ok(demo.analysis.characters.length >= 3);
    assert.ok(demo.recommendations.candidates.length >= 3);
    assert.ok(demo.chosenType);
    assert.ok(demo.gdd.coreLoop.length >= 3);
    const md = gddToMarkdown({ ...demo, genre: demo.chosenType });
    assert.ok(md.includes('## 一、核心循环'));
    const html = buildStandaloneHtml(demo.script, { sourceTitle: demo.title, genre: demo.chosenType });
    assert.ok(html.startsWith('<!DOCTYPE html>'));
  });
}
