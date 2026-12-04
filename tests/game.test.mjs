import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGameHtml } from '../public/app/game-template.js';
import { buildGameConfig } from '../public/app/gamegen.js';

const BASE_PROJECT = {
  id: 'test1',
  title: '三打白骨精',
  chosenType: '文字冒险 · 检定制',
  gdd: { title: '三打白骨精：火眼', logline: '在三次伪装与三次棒响之间。', characters: [{ name: '孙悟空', stats: { 慧眼: 9 } }] },
  script: {
    protagonist: { name: '孙悟空' },
    stats: [{ id: 'eye', name: '慧眼', init: 4, min: 0, max: 10 }],
  },
  genreProfile: {
    gameplay: ['adventure', 'interactive-narrative'],
    visual: ['3d'],
    perspective: ['tp'],
    theme: ['myth-cn'],
    pace: ['mid-core'],
  },
};

test('buildGameConfig：视角→相机、画面→体素化、题材→色板与命名、主角与属性进 HUD', () => {
  const cfg = buildGameConfig(BASE_PROJECT);
  assert.equal(cfg.camera, 'tp');
  assert.equal(cfg.stylized, 'plain');
  assert.equal(cfg.title, '三打白骨精：火眼');
  assert.equal(cfg.names.player, '孙悟空');
  assert.ok(cfg.palette.collect, '题材色板存在');
  assert.deepEqual(cfg.stats, [{ name: '慧眼', value: 40 }]);
  assert.ok(cfg.goalCount >= 5);
});

test('buildGameConfig：像素/横版/第一人称/节奏 各维度真实生效', () => {
  const pixelSide = buildGameConfig({
    ...BASE_PROJECT,
    genreProfile: { visual: ['pixel'], perspective: ['side-scroll'], pace: ['casual'], theme: ['horror'] },
  });
  assert.equal(pixelSide.camera, 'side');
  assert.equal(pixelSide.stylized, 'voxel');
  assert.equal(pixelSide.goalCount, 5);
  assert.equal(pixelSide.names.enemy, '怨影'); // horror 题材命名

  const fpCore = buildGameConfig({
    ...BASE_PROJECT,
    genreProfile: { visual: ['3d'], perspective: ['fp'], pace: ['core'] },
  });
  assert.equal(fpCore.camera, 'fp');
  assert.equal(fpCore.enemyCount, 5);

  // 全空 profile 安全默认
  const bare = buildGameConfig({ id: 'x', title: '无配置' });
  assert.equal(bare.camera, 'tp');
  assert.equal(bare.stylized, 'plain');
  assert.ok(bare.stats.length >= 1);
});

test('buildGameHtml：产物为 file:// 可用的完整游戏', () => {
  const cfg = buildGameConfig(BASE_PROJECT);
  const html = buildGameHtml(cfg);
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  // 本地 three.js（同目录），非 module、非 CDN——file:// 双击可玩
  assert.ok(html.includes('<script src="./three.min.js"></script>'));
  assert.ok(!html.includes('import '), '引擎代码不得用 ES module');
  // 配置注入且可解析
  const m = html.match(/window\.__GAME_CONFIG__ = (.*?);\n/s);
  assert.ok(m, 'CONFIG 注入点存在');
  const parsed = JSON.parse(m[1]);
  assert.equal(parsed.camera, cfg.camera);
  assert.equal(parsed.palette.collect, cfg.palette.collect);
  assert.equal(parsed.names.player, '孙悟空');
  // 引擎关键行为齐全
  for (const needle of ['THREE.Scene', 'requestAnimationFrame', 'OrthographicCamera', 'PerspectiveCamera', 'collectibles.length) win()', '__restart']) {
    assert.ok(html.includes(needle), `缺少引擎要素：${needle}`);
  }
  // </script> 注入防护：配置里带 </script> 时应被转义
  const evil = buildGameHtml({ ...cfg, intro: '</script><img src=x onerror=alert(1)>' });
  assert.ok(!evil.includes('</script><img'), '配置注入未转义');
});

test('不同视角产出不同相机系统代码路径', () => {
  const tp = buildGameHtml(buildGameConfig(BASE_PROJECT));
  const side = buildGameHtml(buildGameConfig({
    ...BASE_PROJECT,
    genreProfile: { perspective: ['side-scroll'], visual: ['pixel'], theme: ['horror'], pace: ['casual'] },
  }));
  assert.notEqual(tp, side);
  assert.ok(side.includes("MODE === 'side'"));
});
