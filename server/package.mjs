// 打包器：把测试通过的游戏程序落成可运行的产物。
// - Web（Three.js / Canvas 2D）：零依赖静态文件，file:// 双击即玩
// - Cocos Creator：官方模板合并出的工程；本机有编辑器时再做一次无头构建验证
import { readFile, writeFile, mkdir, copyFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  wrapGame, kernelSimSource, escapeHtml, designDoc, startBat, webReadme, slugify,
  KERNEL_DIR, KERNEL_CSS_PATH, THREE_PATH,
} from './codegen.mjs';
import { cocosFiles, cocosReadme } from './cocos-scaffold.mjs';

const exists = async (p) => { try { await stat(p); return true; } catch { return false; } };

async function writeFiles(dir, files) {
  await mkdir(dir, { recursive: true });
  for (const [rel, content] of files) {
    const target = path.join(dir, rel);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
}

/** 设计文档 + README + 构建报告 */
async function writeDocs(dir, { kind, project, plan, stackName, stackReason, sourceMeta, testReport, references, attempts, build }) {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'GAME-DESIGN.md'), designDoc({ project, plan, stackName, stackReason, sourceMeta, testReport, references }), 'utf8');
  const readme = kind === 'cocos'
    ? cocosReadme({ title: plan.title, controls: plan.controls, verified: build?.verified, buildLog: build?.summary, templateFrom: build?.templateFrom })
    : webReadme({
      title: plan.title, controls: plan.controls, stackName,
      attemptInfo: attempts > 1 ? `生成过程中经过 ${attempts} 轮「测试 → 修复」才通过自动测试。` : '',
    });
  await writeFile(path.join(dir, 'README.md'), readme, 'utf8');
  await writeFile(path.join(dir, 'build-report.json'), JSON.stringify({
    generator: 'story2game', generatedAt: new Date().toISOString(), kind, stack: stackName, stackReason: stackReason || '',
    projectId: project?.id || '', projectTitle: project?.title || '',
    plan, attempts, test: testReport, build: build || null,
  }, null, 2), 'utf8');
}

// ================= Web =================

function indexHtml({ title, css, views }) {
  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="generator" content="story2game">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${css}</style>`,
    '</head>',
    '<body>',
    ...views.map((v) => `<script src="${v}"></script>`),
    '<script src="game.js"></script>',
    '<script>',
    '(function () {',
    '  var Game = globalThis.S2G_GAME;',
    "  var view = Game && ((Game.world && Game.world.view) || (Game.meta && Game.meta.view));",
    '  S2G.boot({',
    '    Game: Game,',
    '    root: document.body,',
    "    createView: function (o) { return view === '2d' ? S2G.createView2D(o) : S2G.createView3D(o); },",
    '  });',
    '})();',
    '</script>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** @returns {Promise<{ entry: string, launch: string }>} */
export async function packageWeb(args) {
  const { outDir, stack, gameCode, project, plan, stackReason, sourceMeta, testReport, references, attempts } = args;
  const is3d = stack !== 'web-2d';
  const css = await readFile(KERNEL_CSS_PATH, 'utf8');
  // 加载顺序：模拟内核 → 渲染依赖（three）→ 视图适配器 → 游戏程序 → 内联启动
  const views = ['kernel.js', ...(is3d ? ['three.min.js', 'view-3d.js'] : []), 'view-2d.js'];
  const files = [
    ['index.html', indexHtml({ title: plan.title, css, views })],
    ['kernel.js', await readFile(path.join(KERNEL_DIR, 'kernel.js'), 'utf8')],
  ];
  if (is3d) files.push(['view-3d.js', await readFile(path.join(KERNEL_DIR, 'view-3d.js'), 'utf8')]);
  files.push(
    ['view-2d.js', await readFile(path.join(KERNEL_DIR, 'view-2d.js'), 'utf8')],
    ['game.js', wrapGame(gameCode)],
    ['start.bat', startBat('index.html')],
  );
  await writeFiles(outDir, files);
  if (is3d) await copyFile(THREE_PATH, path.join(outDir, 'three.min.js'));
  await writeDocs(outDir, {
    kind: 'web', project, plan, stackName: is3d ? 'Web 3D（Three.js）' : 'Web 2D（Canvas）', stackReason,
    sourceMeta, testReport, references, attempts, build: { verified: true, summary: '静态文件，无需构建' },
  });
  return { entry: 'index.html', launch: 'start.bat' };
}

// ================= Cocos =================

let buildChain = Promise.resolve();
const BUILD_TIMEOUT_MS = 10 * 60 * 1000;
const KEY_LINE = /error|fail|warn|succeed|success|构建|成功|失败|Start enter command|command build/i;
const tailOf = (t) => String(t || '').split(/\r?\n/).filter(Boolean).slice(-40).join('\n');

/**
 * 无头构建（串行：同一时间只跑一个 Creator 实例）。
 * @returns {Promise<{ok:boolean, verified?:boolean, error?:string, summary?:string, log?:string}>}
 */
export function buildCocosProject({ creator, projectDir, log, signal }) {
  const run = buildChain.then(() => new Promise((resolve) => {
    const args = ['--project', projectDir, '--build', 'platform=web-mobile'];
    let child;
    try {
      child = spawn(creator.exe, args, { windowsHide: true, cwd: creator.dir, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      return resolve({ ok: false, error: `无法启动 Cocos Creator：${err.message}` });
    }
    let output = '', pending = '', finished = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve({ ...result, log: tailOf(output) });
    };
    const onData = (buf) => {
      const text = buf.toString();
      output = (output + text).slice(-80000);
      if (!log) return;
      pending += text;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop();
      // 只把关键行透出到作业日志（错误 / 警告 / 里程碑），避免刷屏
      for (const l of lines) if (KEY_LINE.test(l)) log(l.trim().slice(0, 400));
    };
    const onAbort = () => { try { child.kill(); } catch { /* 已退出 */ } };
    const timer = setTimeout(() => { onAbort(); finish({ ok: false, error: `构建超时（超过 ${Math.round(BUILD_TIMEOUT_MS / 60000)} 分钟）` }); }, BUILD_TIMEOUT_MS);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => finish({ ok: false, error: `无法启动 Cocos Creator：${err.message}` }));
    child.on('close', async (code) => {
      // buildPath 未被识别时产物会落在 <工程>/web-mobile，两处都认
      let entry = '';
      for (const candidate of ['build/web-mobile/index.html', 'web-mobile/index.html']) {
        if (await exists(path.join(projectDir, candidate))) { entry = candidate; break; }
      }
      // Cocos 命令行构建的约定：36 成功、34 失败
      const ok = Boolean(entry) && (code === 36 || code === 0);
      finish({
        ok, verified: ok, exitCode: code, entry,
        summary: ok ? '无头构建成功' : `无头构建失败（退出码 ${code ?? '?'}${entry ? '' : '，未生成 web-mobile/index.html'}）`,
      });
    });
  }));
  buildChain = run.then(() => {}, () => {});
  return run;
}

/** @returns {Promise<{ entry: string, launch: string, build: object }>} */
export async function packageCocos(args) {
  const { outDir, gameCode, project, plan, stackReason, sourceMeta, testReport, references, attempts, creator, log, signal } = args;
  const kernelSim = await kernelSimSource();
  const { files, templateFrom } = await cocosFiles({
    slug: slugify(plan.title), title: plan.title, gameCode, kernelSim,
    creatorDir: creator && creator.available ? creator.dir : '',
  });
  await writeFiles(outDir, files);
  let build = { verified: false, summary: '本机没有可用的 Cocos Creator，未做构建验证' };
  if (creator && creator.available) {
    if (log) log(`用本机的 Cocos Creator ${creator.version} 做无头构建验证（首次约需 1~3 分钟）…`);
    build = await buildCocosProject({ creator, projectDir: outDir, log, signal });
  }
  await writeDocs(outDir, {
    kind: 'cocos', project, plan, stackName: `Cocos Creator ${creator && creator.version ? creator.version : '3.x'}`, stackReason,
    sourceMeta, testReport, references, attempts, build: { ...build, templateFrom },
  });
  return {
    entry: build.verified ? build.entry : '',
    launch: 'assets/scenes/main.scene',
    build: { verified: Boolean(build.verified), summary: build.summary || '', error: build.error || '', log: build.log || '' },
  };
}

export { slugify };
