// 作业系统：排队与并发、阶段与进度、日志游标、取消、重启后恢复为「已中断」、密钥不出内存
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { JobManager, JobError, STAGE_IDS } from '../server/jobs.mjs';

const SECRET = 'sk-test-secret-0123456789';
const tmp = async () => mkdtemp(path.join(os.tmpdir(), 's2g-jobs-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 作业管理器有 800ms 的延迟落盘在途：删临时目录时重试几次，别和它抢跑
async function rmRetry(dir) {
  for (let i = 0; i < 8; i++) {
    try { await rm(dir, { recursive: true, force: true }); return; } catch { await sleep(150); }
  }
}
async function waitFor(fn, { timeout = 8000, step = 15 } = {}) {
  const until = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('waitFor 超时');
    await sleep(step);
  }
}
const specOf = (over = {}) => ({ projectId: 'p1', title: '三打白骨精', stack: 'auto', llm: { apiKey: SECRET, model: 'glm-test' }, project: { title: '三打白骨精' }, ...over });

test('作业跑完 → done；对外视图绝不含 spec（密钥只在内存）；日志按游标增量返回', async () => {
  const dir = await tmp();
  try {
    const jm = new JobManager({
      stateDir: dir,
      run: async (job, io) => {
        io.stage('analyze', 0);
        io.log('解析开始');
        io.stage('analyze', 1);
        io.log('解析结束');
        job.result = { ok: true };
      },
    });
    await jm.ready;
    const created = jm.create(specOf());
    assert.equal(created.status, 'queued');
    assert.equal(created.progress, 0);
    await waitFor(() => jm.get(created.id).status === 'done');

    const job = jm.get(created.id);
    assert.equal(job.status, 'done');
    assert.equal(job.progress, 100);
    assert.equal(job.model, 'glm-test');
    const full = jm.view(job);
    assert.equal(full.spec, undefined, '视图不能带 spec');
    assert.ok(!JSON.stringify(full).includes(SECRET), '视图里不能出现密钥');
    assert.deepEqual(full.stages.slice(0, 3).map((s) => [s.id, s.state]), [['fetch', 'skipped'], ['analyze', 'done'], ['recommend', 'pending']]);
    assert.deepEqual(full.log.map((l) => l.m), ['已加入队列', '解析开始', '解析结束', '完成']);
    const tail = jm.view(job, { logFrom: 2 });
    assert.equal(tail.logFrom, 2);
    assert.deepEqual(tail.log.map((l) => l.m), ['解析结束', '完成']);
    // 列表用的精简视图：不带日志，result 只留摘要
    const listed = jm.list()[0];
    assert.equal(listed.log, undefined);
    assert.equal(listed.result.ok, undefined, '列表里的 result 只留摘要，不带正文');
    assert.deepEqual(listed.artifacts, []);

    // 落盘文件同样不含密钥，apiKey 位被清空
    await jm.saveNow();
    const raw = await readFile(path.join(dir, 'jobs.json'), 'utf8');
    assert.ok(!raw.includes(SECRET), 'jobs.json 里不能出现密钥');
    assert.equal(JSON.parse(raw)[0].spec.llm.apiKey, '');
    // 日志里的密钥也会被抹掉
    assert.equal(jm.view(job, { logFrom: 0 }).log.length, 4);
    assert.throws(() => jm.cancel('nope'), (e) => e instanceof JobError && e.status === 404);
  } finally {
    await rmRetry(dir);
  }
});

test('日志里的密钥会被抹掉（上游报错原样回显时也不泄漏）', async () => {
  const dir = await tmp();
  try {
    const jm = new JobManager({ stateDir: dir, run: async (job, io) => { io.log(`上游拒绝：Bearer ${SECRET} 无效`); throw new Error(`key ${SECRET} rejected`); } });
    await jm.ready;
    const { id } = jm.create(specOf());
    await waitFor(() => jm.get(id).status === 'failed');
    const job = jm.get(id);
    assert.ok(!JSON.stringify(jm.view(job)).includes(SECRET));
    assert.match(job.error, /key \*\*\* rejected/);
    assert.equal(job.stages[job.stage], undefined, '没进任何阶段就失败，不乱标');
  } finally {
    await rmRetry(dir);
  }
});

test('取消：运行中的作业收到 abort 后记为已取消；排队中的立即取消', async () => {
  const dir = await tmp();
  try {
    let aborted = false;
    const jm = new JobManager({
      stateDir: dir,
      concurrency: 1,
      run: (job, io) => new Promise((_, reject) => {
        io.stage('code', 0.5);
        io.signal.addEventListener('abort', () => { aborted = true; reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
      }),
    });
    await jm.ready;
    const first = jm.create(specOf({ title: 'A' }));
    const second = jm.create(specOf({ title: 'B' }));
    await waitFor(() => jm.get(first.id).status === 'running');
    assert.equal(jm.get(second.id).status, 'queued');
    assert.equal(jm.list().length, 2);

    jm.cancel(second.id);
    assert.equal(jm.get(second.id).status, 'cancelled', '排队中的作业立即取消');
    assert.equal(jm.running, 1);
    await sleep(60);
    assert.equal(jm.running, 1, '被取消的排队作业不应再被执行体启动');

    const view = jm.cancel(first.id);
    assert.equal(view.cancelRequested, true);
    await waitFor(() => jm.get(first.id).status === 'cancelled');
    assert.equal(aborted, true, '执行体应收到 abort 信号');
    assert.equal(jm.get(first.id).error, '已取消');
    await waitFor(() => jm.running === 0);
  } finally {
    await rmRetry(dir);
  }
});

test('重启恢复：上次还在跑的作业标为「已中断」（密钥不在盘上，无法续跑），历史记录原样读回', async () => {
  const dir = await tmp();
  try {
    await writeFile(path.join(dir, 'jobs.json'), JSON.stringify([
      { id: 'j_old', title: '旧的', status: 'running', stage: 'code', stageIndex: 6, stages: { analyze: 'done', code: 'running' }, log: [{ t: 1, stage: 'code', m: '写码中' }], spec: { llm: { apiKey: '' } }, createdAt: 1 },
      { id: 'j_done', title: '完成的', status: 'done', stage: 'package', stageIndex: 8, stages: {}, log: [], result: { plan: { title: '火眼' } }, spec: null, createdAt: 2 },
    ]), 'utf8');
    let ran = 0;
    const jm = new JobManager({ stateDir: dir, run: async () => { ran++; } });
    await jm.ready;
    const old = jm.get('j_old');
    assert.equal(old.status, 'interrupted');
    assert.match(old.error, /服务重启时作业被中断/);
    assert.equal(old.stages.code, 'failed', '正在跑的阶段标成失败');
    assert.equal(old.stages.analyze, 'done');
    assert.equal(old.cancelRequested, false);
    assert.equal(jm.get('j_done').status, 'done');
    await sleep(50);
    assert.equal(ran, 0, '已中断的作业不会自动重跑');
    // 列表按发起时间倒序
    assert.deepEqual(jm.list().map((j) => j.id), ['j_done', 'j_old']);
  } finally {
    await rmRetry(dir);
  }
});

test('并发上限：同时只跑 concurrency 个；阶段进度单调不回退', async () => {
  const dir = await tmp();
  try {
    let live = 0, peak = 0;
    const jm = new JobManager({
      stateDir: dir,
      concurrency: 2,
      run: async (job, io) => {
        live++;
        peak = Math.max(peak, live);
        io.stage('fetch', 0);
        const seen = [];
        for (const id of STAGE_IDS) { io.stage(id, 0.5); seen.push(jm.get(job.id).progress); await sleep(8); }
        io.stage('analyze', 0.1); // 回头再报一个更早的阶段：进度不能倒退
        assert.ok(jm.get(job.id).progress >= seen[1], `进度回退：${seen.join(',')} → ${jm.get(job.id).progress}`);
        live--;
      },
    });
    await jm.ready;
    const ids = ['a', 'b', 'c', 'd', 'e'].map((t) => jm.create(specOf({ title: t })).id);
    await waitFor(() => ids.every((id) => jm.get(id).status === 'done'));
    assert.equal(peak, 2, `同时运行的作业数应为 2，实际峰值 ${peak}`);
    for (const id of ids) assert.equal(jm.get(id).progress, 100);
  } finally {
    await rmRetry(dir);
  }
});
