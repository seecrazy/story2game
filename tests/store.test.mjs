// 工案步骤状态：可达 ≠ 已完成（有原稿就能去第五步发起后台开发，但没做的步骤不能显示成已完成）
import test from 'node:test';
import assert from 'node:assert/strict';
import { doneSteps, reachableSteps, doneCountOf, canDevelop, STEP_NAMES } from '../public/app/store.js';

test('只有原稿：第一步完成，第五步可达（直接发起后台开发），中间三步既没完成也要能走到', () => {
  const p = { source: '一段原稿' };
  assert.deepEqual(doneSteps(p), [true, false, false, false, false]);
  assert.deepEqual(reachableSteps(p), [true, true, false, false, true]);
  assert.equal(doneCountOf(p), 1);
  assert.equal(canDevelop(p), true);
  assert.equal(STEP_NAMES.length, 5, '五步流水线');
  // 第二步可达（去解析），第三步不可达（没有解析就选不了型）
  assert.equal(reachableSteps(p)[1], true);
  assert.equal(reachableSteps(p)[2], false);
});

test('只有链接也算有原稿；空字符串不算', () => {
  assert.equal(doneSteps({ sourceUrl: 'https://example.com/a' })[0], true);
  assert.equal(doneSteps({ source: '   ', sourceUrl: '' })[0], false);
  assert.equal(canDevelop({}), false);
});

test('已有解析与设计案、没有原稿（旧工案 / 作业回写后）：仍可直接开发', () => {
  const p = { analysis: { worldview: 'x' }, gdd: { title: 'y' } };
  assert.deepEqual(reachableSteps(p), [true, false, false, false, true], '前三步因为没有原稿而不可达，但第五步可达');
  assert.equal(canDevelop(p), true);
  assert.equal(doneCountOf(p), 0);
});

test('走完前四步：第五步可达且不算完成，直到有了文字原型或后台作业', () => {
  const p = { source: 's', analysis: {}, chosenType: '类型', gdd: {} };
  assert.deepEqual(reachableSteps(p), [true, true, true, true, true]);
  assert.deepEqual(doneSteps(p), [true, true, true, true, false]);
  assert.equal(doneCountOf(p), 4);
  assert.equal(doneSteps({ ...p, lastJob: { id: 'j1', status: 'done' } })[4], true);
  assert.equal(doneSteps({ ...p, script: { scenes: [] } })[4], true);
  assert.equal(doneCountOf({ ...p, script: {} }), 5);
  assert.equal(STEP_NAMES[4], '开发');
});

test('首页进度取「从头连续完成」的步数：中间缺一步就停在那一步', () => {
  assert.equal(doneCountOf({ source: 's', gdd: {} }), 1);
  assert.equal(doneCountOf({ source: 's', analysis: {}, chosenType: 't' }), 3);
  assert.equal(doneCountOf({}), 0);
});
