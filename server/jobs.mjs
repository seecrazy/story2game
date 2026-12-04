// 作业系统：长耗时的「设计 → 开发 → 测试」在服务端后台跑，页面轮询进度。
// 职责：排队与并发、阶段与进度、日志环形缓冲、取消、重启后恢复为「已中断」。
// 密钥安全：spec.llm.apiKey 只留在内存；对外视图与落盘文件都不含它。
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { redact } from './llm.mjs';

export const STAGES = [
  { id: 'fetch', name: '获取原稿', from: 0, to: 5 },
  { id: 'analyze', name: '解析原稿', from: 5, to: 22 },
  { id: 'recommend', name: '推荐类型', from: 22, to: 29 },
  { id: 'design', name: '撰写设计案', from: 29, to: 43 },
  { id: 'plan', name: '规划玩法', from: 43, to: 55 },
  { id: 'code', name: '编写游戏程序', from: 55, to: 74 },
  { id: 'test', name: '无头测试与修复', from: 74, to: 90 },
  { id: 'package', name: '打包输出', from: 90, to: 100 },
];
export const STAGE_IDS = STAGES.map((s) => s.id);
const MAX_LOG = 600;      // 内存里保留的日志条数
const MAX_PERSISTED = 80; // 落盘保留的作业数
const ACTIVE = new Set(['queued', 'running']);

export class JobError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'JobError';
    this.status = status;
  }
}

export class JobManager {
  /**
   * @param {{ run: Function, stateDir: string, concurrency?: number }} opts
   *  run(job, io) 由智能体模块提供；io = { log, stage, isCancelled, signal }
   */
  constructor({ run, stateDir, concurrency = 2 }) {
    this.run = run;
    this.file = path.join(stateDir, 'jobs.json');
    this.concurrency = concurrency;
    this.jobs = new Map();
    this.queue = [];
    this.running = 0;
    this.saveTimer = null;
    this.writing = Promise.resolve();
    this.ready = this.restore();
  }

  async restore() {
    try {
      const list = JSON.parse(await readFile(this.file, 'utf8'));
      if (Array.isArray(list)) {
        for (const j of list.slice(-MAX_PERSISTED)) {
          if (!j || typeof j.id !== 'string') continue;
          // 上次进程退出时还在跑的作业无法续跑（密钥不在盘上）：标成已中断，供用户重新发起
          if (ACTIVE.has(j.status)) {
            j.status = 'interrupted';
            j.finishedAt = j.finishedAt || Date.now();
            j.error = '服务重启时作业被中断（后台作业无法跨进程续跑），可重新发起';
          }
          for (const id of STAGE_IDS) if (j.stages?.[id] === 'running') j.stages[id] = 'failed';
          j.cancelRequested = false;
          j.spec = j.spec ? { ...j.spec, llm: { ...(j.spec.llm || {}), apiKey: '' } } : j.spec;
          this.jobs.set(j.id, j);
        }
      }
    } catch {
      /* 没有历史记录 */
    }
  }

  // ---------- 对外 ----------
  list() {
    return [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt).map((j) => this.view(j, { log: false, brief: true }));
  }

  get(id) {
    return this.jobs.get(id) || null;
  }

  /**
   * 对外视图：绝不含 spec（里面有 API Key）；日志按游标增量返回。
   * brief（列表用）不带测试报告与设计案正文——列表会被轮询，只留摘要。
   */
  view(job, { log = true, logFrom = 0, brief = false } = {}) {
    const { spec, ctrl, log: logLines, result, artifacts, ...rest } = job;
    const out = {
      ...rest,
      stages: STAGES.map((s) => ({ ...s, state: job.stages[s.id] || (STAGE_IDS.indexOf(s.id) < job.stageIndex ? 'skipped' : 'pending') })),
      logTotal: logLines.length,
    };
    if (brief) {
      const r = job.result;
      out.result = r ? {
        plan: { title: r.plan?.title, goal: r.plan?.goal },
        stack: r.stack, stackName: r.stackName, stackReason: r.stackReason, stackOrigin: r.stackOrigin,
        testPassed: r.testPassed, attempts: r.attempts, entry: r.entry, playUrl: r.playUrl, outDir: r.outDir, finishedAt: r.finishedAt,
      } : null;
      out.artifacts = Object.keys(job.artifacts || {});
    } else {
      out.result = result;
      out.artifacts = artifacts;
    }
    if (log) {
      const from = Math.max(0, Math.min(logFrom, logLines.length));
      out.log = logLines.slice(from);
      out.logFrom = from;
    }
    return out;
  }

  create(spec) {
    const now = Date.now();
    const job = {
      id: `j_${now.toString(36)}${randomUUID().slice(0, 4)}`,
      projectId: spec.projectId || '',
      title: spec.title || spec.project?.title || '未命名',
      sourceType: spec.project?.sourceType || '',
      stack: spec.stack, // 'auto' 或具体技术栈 id
      status: 'queued',
      stage: '',
      stageIndex: 0,
      progress: 0,
      log: [],
      stages: {},
      error: '',
      result: null,
      outDir: '',
      cancelRequested: false,
      createdAt: now,
      startedAt: 0,
      finishedAt: 0,
      model: spec.llm?.model || '',
      spec,
      ctrl: new AbortController(),
    };
    this.jobs.set(job.id, job);
    this.queue.push(job.id);
    this.log(job, '已加入队列');
    this.scheduleSave();
    this.pump();
    return this.view(job);
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job) throw new JobError('作业不存在', 404);
    if (ACTIVE.has(job.status)) {
      job.cancelRequested = true;
      try { job.ctrl.abort(); } catch { /* ignore */ }
      if (job.status === 'queued') {
        this.queue = this.queue.filter((q) => q !== id);
        job.status = 'cancelled';
        job.error = '已取消';
        job.finishedAt = Date.now();
        this.log(job, '已取消');
        this.saveNow();
      } else {
        this.log(job, '正在取消…');
      }
    }
    return this.view(job, { log: false });
  }

  // ---------- 内部 ----------
  pump() {
    while (this.running < this.concurrency && this.queue.length) {
      const id = this.queue.shift();
      const job = this.jobs.get(id);
      if (!job || job.status !== 'queued') continue;
      this.running++;
      this.start(job);
    }
  }

  async start(job) {
    await this.ready; // 历史作业恢复完再开跑，避免保存时把旧记录冲掉
    job.status = 'running';
    job.startedAt = Date.now();
    const secret = job.spec?.llm?.apiKey || '';
    const clean = (text) => redact(text, secret);
    const io = {
      log: (msg) => this.log(job, clean(msg)),
      stage: (id, pct = 0) => this.setStage(job, id, pct),
      isCancelled: () => job.cancelRequested,
      signal: job.ctrl.signal,
    };
    this.saveNow();
    try {
      await this.run(job, io);
      if (job.status === 'running') {
        job.status = job.cancelRequested ? 'cancelled' : 'done';
        if (job.cancelRequested) job.error = '已取消';
        else { job.progress = 100; this.log(job, '完成'); }
      }
    } catch (err) {
      if (job.cancelRequested || err?.name === 'AbortError') {
        job.status = 'cancelled';
        job.error = '已取消';
        this.log(job, '已取消');
      } else {
        job.status = 'failed';
        job.error = clean(err?.message || String(err));
        this.log(job, `失败：${job.error}`);
        if (job.stage && job.stages[job.stage] !== 'done') job.stages[job.stage] = 'failed';
      }
    } finally {
      job.finishedAt = Date.now();
      this.running--;
      this.saveNow();
      this.pump();
    }
  }

  setStage(job, id, pct = 0) {
    const index = STAGE_IDS.indexOf(id);
    if (index < 0) return;
    if (job.stage && job.stage !== id && job.stages[job.stage] === 'running') job.stages[job.stage] = 'done';
    const def = STAGES[index];
    job.stage = id;
    job.stageIndex = Math.max(job.stageIndex, index + 1);
    job.stages[id] = pct >= 1 ? 'done' : 'running';
    // 进度只进不退：修复循环会回到「编写游戏程序」阶段，进度条不能往回跳（回炉的细节看阶段灯与日志）
    job.progress = Math.max(job.progress, Math.round(def.from + (def.to - def.from) * Math.max(0, Math.min(1, pct))));
    this.scheduleSave();
  }

  log(job, msg) {
    job.log.push({ t: Date.now(), stage: job.stage, m: String(msg ?? '').slice(0, 1000) });
    if (job.log.length > MAX_LOG) job.log.splice(0, job.log.length - MAX_LOG);
    this.scheduleSave();
  }

  scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 800);
    this.saveTimer.unref?.();
  }

  /** 落盘（原子写：先写临时文件再改名）。队列化，避免并发写互相覆盖 */
  saveNow() {
    this.writing = this.writing.then(async () => {
      await this.ready;
      const list = [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_PERSISTED).map((j) => {
        const { ctrl, ...rest } = j;
        return { ...rest, spec: rest.spec ? { ...rest.spec, llm: { ...(rest.spec.llm || {}), apiKey: '' } } : rest.spec, log: j.log.slice(-60) };
      });
      await mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(list), 'utf8');
      await rename(tmp, this.file);
    }).catch(() => {
      /* 落盘失败不影响内存中的作业 */
    });
    return this.writing;
  }
}
