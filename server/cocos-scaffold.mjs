// Cocos Creator 3.x 工程生成器：把内核模拟 + LLM 游戏程序 + 运行时组件组装成可被 Creator 打开与构建的工程。
// 场景不手写：合并本机编辑器自带的官方模板（3D 默认场景的灯光/主相机/globals + 2D 默认场景的 Canvas 子树），
// 再追加挂了 GameMain 的根节点。运行时所用 API 均对照 3.8.8 引擎源码核实。
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wrapGame } from './codegen.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BUNDLED_TEMPLATES = path.join(HERE, 'cocos-templates');
export const DEFAULT_CREATOR_VERSION = '3.8.8';
/** 内置 effect 的资源 uuid：编辑器内置资源库里的固定值（3.8.8 实测），各工程通用；生成时优先读本机编辑器的 .meta */
const BUILTIN_EFFECTS_FALLBACK = { standard: 'c8f66d17-351a-48da-a12c-0212d28575c4', unlit: 'a3cd009f-0ab0-420d-9278-b9fdab939bbc' };

/** 读本机编辑器里内置 effect 的 uuid（不同版本可能不同） */
export async function resolveBuiltinEffects(creatorDir = '') {
  const out = { ...BUILTIN_EFFECTS_FALLBACK };
  if (!creatorDir) return out;
  const dir = path.join(creatorDir, 'resources', 'resources', '3d', 'engine', 'editor', 'assets', 'effects');
  for (const key of Object.keys(out)) {
    try {
      const j = JSON.parse(await readFile(path.join(dir, `builtin-${key}.effect.meta`), 'utf8'));
      if (j && typeof j.uuid === 'string') out[key] = j.uuid;
    } catch {
      /* 用内置值 */
    }
  }
  return out;
}

const BASE64_KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Cocos 资源库的 uuid 压缩：保留前 reserved 位，其余每 3 个 hex（12bit）转 2 个 base64 字符 */
function compressUuid(uuid, reserved) {
  const hex = String(uuid).replace(/-/g, '');
  let out = hex.slice(0, reserved);
  for (let i = reserved; i + 2 < hex.length; i += 3) {
    const a = parseInt(hex[i], 16), b = parseInt(hex[i + 1], 16), c = parseInt(hex[i + 2], 16);
    out += BASE64_KEYS[(a << 2) | (b >> 2)] + BASE64_KEYS[((b & 3) << 4) | c];
  }
  return out;
}
/** 脚本组件在场景里的 __type__（23 位） */
export const classIdOf = (scriptUuid) => compressUuid(scriptUuid, 5);
/** 节点 _id 的形态（22 位） */
const shortId = () => compressUuid(randomUUID(), 2);

const v3 = (x = 0, y = 0, z = 0) => ({ __type__: 'cc.Vec3', x, y, z });
const quat = () => ({ __type__: 'cc.Quat', x: 0, y: 0, z: 0, w: 1 });

/** 读取场景模板：优先用本机编辑器自带的（与版本严格一致），找不到再退回仓库里内置的 3.8.8 副本 */
export async function loadSceneTemplates(creatorDir = '') {
  const sources = [];
  if (creatorDir) sources.push({ dir: path.join(creatorDir, 'resources', 'resources', '3d', 'engine', 'editor', 'assets', 'default_file_content', 'scene'), from: '本机编辑器模板', ext: '.scene' });
  sources.push({ dir: BUNDLED_TEMPLATES, from: '内置模板（3.8.8）', ext: '.scene.json' });
  for (const s of sources) {
    try {
      const scene3d = JSON.parse(await readFile(path.join(s.dir, `default${s.ext}`), 'utf8'));
      const scene2d = JSON.parse(await readFile(path.join(s.dir, `scene-2d${s.ext}`), 'utf8'));
      if (Array.isArray(scene3d) && scene3d[1]?.__type__ === 'cc.Scene' && Array.isArray(scene2d) && scene2d[1]?.__type__ === 'cc.Scene') {
        return { scene3d, scene2d, from: s.from };
      }
    } catch {
      /* 换下一个来源 */
    }
  }
  throw new Error('找不到 Cocos 场景模板（既读不到本机编辑器的模板，也没有内置模板）');
}

/**
 * 场景结构自检：每个 __id__ 引用都必须指向类型正确的对象。
 * 合并模板时的下标换算一旦出错，在这里直接抛错，而不是等几分钟的构建后才失败。
 */
export function checkSceneRefs(arr) {
  const at = (id, what) => {
    if (!Number.isInteger(id) || id < 0 || id >= arr.length) throw new Error(`场景引用越界：${what} → ${id}`);
    return arr[id];
  };
  const isNode = (o) => o.__type__ === 'cc.Node' || o.__type__ === 'cc.Scene';
  arr.forEach((o, i) => {
    if (!o || typeof o !== 'object' || typeof o.__type__ !== 'string') throw new Error(`场景对象 ${i} 缺少 __type__`);
    if (isNode(o)) {
      for (const c of o._children || []) {
        if (at(c.__id__, `对象 ${i}(_name=${o._name}) 的 _children`).__type__ !== 'cc.Node') throw new Error(`对象 ${i}(_name=${o._name}) 的子节点引用没有指向 cc.Node`);
      }
      if (o._parent && !isNode(at(o._parent.__id__, `对象 ${i} 的 _parent`))) throw new Error(`对象 ${i}(_name=${o._name}) 的 _parent 没有指向节点`);
      for (const c of o._components || []) {
        const target = at(c.__id__, `对象 ${i}(_name=${o._name}) 的 _components`);
        if (isNode(target) || target.node?.__id__ !== i) throw new Error(`对象 ${i}(_name=${o._name}) 的组件引用没有指回自己`);
      }
    }
    if (o._cameraComponent && at(o._cameraComponent.__id__, `对象 ${i} 的 _cameraComponent`).__type__ !== 'cc.Camera') {
      throw new Error(`对象 ${i}(_name=${o._name}) 的 _cameraComponent 没有指向 cc.Camera`);
    }
    for (const key of ['ambient', 'shadows', '_skybox', 'fog', 'octree', 'skin']) {
      if (o[key]) at(o[key].__id__, `SceneGlobals.${key}`);
    }
  });
  return arr;
}

/** 把 2D 模板里的 Canvas 子树接到 3D 场景上，并追加挂 GameMain 的根节点 */
export function buildScene({ scene3d, scene2d, scriptUuid, sceneUuid }) {
  const arr = scene3d.map((o) => ({ ...o }));
  const scene = arr[1];

  // ---- Canvas 子树（Canvas 节点 + 其下的 UI 相机 + UITransform / Canvas / Widget 组件）----
  const canvasIdx = scene2d[1]._children[0].__id__;
  const globalsIdx = scene2d.findIndex((o) => o.__type__ === 'cc.SceneGlobals');
  const sub = scene2d.slice(canvasIdx, globalsIdx);
  const offset = arr.length;
  // 子树内部的 __id__ 以 canvasIdx 为起点，接到新数组时要先归零再平移
  const shift = offset - canvasIdx;
  const remap = (v) => {
    if (!v || typeof v !== 'object') return v;
    if (!Array.isArray(v) && Object.keys(v).length === 1 && Number.isInteger(v.__id__)) return { __id__: v.__id__ + shift };
    if (Array.isArray(v)) return v.map(remap);
    const out = {};
    for (const k of Object.keys(v)) out[k] = remap(v[k]);
    return out;
  };
  const canvasNodes = sub.map((obj) => remap(obj));
  canvasNodes[0]._parent = { __id__: 1 };
  arr.push(...canvasNodes);
  scene._children.push({ __id__: offset });
  // ---- GameRoot + GameMain。组件以属性引用两个材质资源（见 cocosFiles：材质引用内置 effect，
  //      而编辑器只会把「被工程资源引用」的 effect 打进包；纯代码里 initialize({ effectName }) 会得到空材质）----
  const rootId = arr.length;
  const stdMatUuid = randomUUID();
  const unlitMatUuid = randomUUID();
  arr.push({
    __type__: 'cc.Node', _name: 'GameRoot', _objFlags: 0, _parent: { __id__: 1 }, _children: [], _active: true,
    _components: [{ __id__: rootId + 1 }], _prefab: null,
    _lpos: v3(), _lrot: quat(), _lscale: v3(1, 1, 1), _layer: 1073741824, _euler: v3(), _id: shortId(),
  });
  arr.push({
    __type__: classIdOf(scriptUuid), _name: '', _objFlags: 0, node: { __id__: rootId }, _enabled: true, __prefab: null,
    __scriptAsset: { __uuid__: scriptUuid, __expectedType__: 'cc.ScriptAsset' },
    stdMaterial: { __uuid__: stdMatUuid, __expectedType__: 'cc.Material' },
    unlitMaterial: { __uuid__: unlitMatUuid, __expectedType__: 'cc.Material' },
    _id: shortId(),
  });
  scene._children.push({ __id__: rootId });

  // ---- 场景级调整：改名、换 uuid；关掉天空盒（背景用相机纯色，才能随色板变化）----
  arr[0]._name = 'main';
  scene._name = 'main';
  scene._id = sceneUuid;
  for (const o of arr) {
    if (o.__type__ === 'cc.SkyboxInfo') {
      o._enabled = false;
      o._envmapHDR = null;
      o._envmap = null;
      o._envmapLDR = null;
    }
  }
  checkSceneRefs(arr);
  return { json: JSON.stringify(arr, null, 2), stdMatUuid, unlitMatUuid };
}

const TSCONFIG = `{
  /* Base configuration. Do not edit this field. */
  "extends": "./temp/tsconfig.cocos.json",

  /* Add your custom configuration here. */
  "compilerOptions": {
    "strict": false
  }
}`;

const GITIGNORE = `#///////////////////////////
# Cocos Creator 3D Project
#///////////////////////////
library/
temp/
local/
build/
profiles/

#//////////////////////////
# NPM
#//////////////////////////
node_modules/

#//////////////////////////
# VSCode
#//////////////////////////
.vscode/

#//////////////////////////
# WebStorm
#//////////////////////////
.idea/
`;

const meta = (ver, importer, uuid, files, userData = {}) => JSON.stringify({ ver, importer, imported: true, uuid, files, subMetas: {}, userData }, null, 2);

/**
 * 运行时组件（TypeScript）。职责与浏览器启动器一致：
 * 按 state 渲染实体、摆放相机、更新 HUD、接收键盘输入、驱动固定步长循环。
 * 复用场景里现成的主相机 / Canvas / 灯光；若场景被改得缺了相机或 Canvas，则在 onLoad 里补建。
 */
const RUNTIME_TS = String.raw`
const S2G_RAD2DEG = 57.29577951308232;

function s2gColor(hex) {
  var n = parseInt(String(hex || '#cccccc').replace('#', ''), 16);
  return new Color((n >> 16) & 255, (n >> 8) & 255, n & 255, 255);
}

// 八面体没有内置图元：手写几何体（每个面独立顶点，保证平面法线）
function s2gOctahedron(r) {
  var v = [[0, r, 0], [r, 0, 0], [0, 0, r], [-r, 0, 0], [0, 0, -r], [0, -r, 0]];
  var faces = [[0, 2, 1], [0, 3, 2], [0, 4, 3], [0, 1, 4], [5, 1, 2], [5, 2, 3], [5, 3, 4], [5, 4, 1]];
  var pos = [], nor = [], uv = [], idx = [];
  for (var f = 0; f < faces.length; f++) {
    var a = v[faces[f][0]], b = v[faces[f][1]], c = v[faces[f][2]];
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    var wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    var nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    var len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= len; ny /= len; nz /= len;
    var base = pos.length / 3;
    var tri = [a, b, c];
    for (var k = 0; k < 3; k++) { pos.push(tri[k][0], tri[k][1], tri[k][2]); nor.push(nx, ny, nz); uv.push(0, 0); }
    idx.push(base, base + 1, base + 2);
  }
  return { positions: pos, normals: nor, uvs: uv, indices: idx, minPos: { x: -r, y: -r, z: -r }, maxPos: { x: r, y: r, z: r } };
}

function s2gCocos(component) {
  var Game = S2G_GAME;
  if (!Game || typeof Game !== 'object' || typeof Game.update !== 'function') {
    console.error('[戏造] 缺少游戏程序：GameMain.ts 里的「游戏程序」段没有导出 globalThis.GAME');
    return null;
  }
  var scene = component.node.scene;
  // 组件以属性引用了两个材质资源；用它们的 effect 新建材质（见工程里的 assets/materials/）
  var stdEffect = component.stdMaterial && component.stdMaterial.effectAsset ? component.stdMaterial.effectAsset : null;
  var unlitEffect = component.unlitMaterial && component.unlitMaterial.effectAsset ? component.unlitMaterial.effectAsset : null;
  var DT = 1 / 60;
  var uid = 0, running = false, acc = 0;
  var geoCache = {}, matCache = {}, meshes = {}, created = [];
  var camNode = null, cam = null, canvasNode = null, canvas = null, ui = {}, overlay = [];
  var lastSky = '', lastGround = '', lastWall = '';
  var overlayW = 0, overlayH = 0;

  function name(prefix) { return prefix + '-' + (uid++); }
  function own(node) { created.push(node); return node; }
  function seed() { return (Date.now() % 2147483646) | 0; }

  var sim = S2G.createSim(Game, { seed: seed() });
  var state = sim.state, world = state.world, persp = world.perspective;

  // ---------- 材质 / 网格 ----------
  function material(hex, emissive) {
    var key = hex + (emissive ? '|e' : '');
    if (!matCache[key]) {
      var m = new Material();
      m.initialize(stdEffect ? { effectAsset: stdEffect } : { effectName: 'builtin-standard' });
      m.setProperty('mainColor', s2gColor(hex));
      if (emissive) {
        m.setProperty('emissive', s2gColor(hex));
        m.setProperty('emissiveScale', new Vec3(0.55, 0.55, 0.55));
      }
      matCache[key] = m;
    }
    return matCache[key];
  }
  function geometryOf(e) {
    if (e.shape === 'sphere') return primitives.sphere(e.r, { segments: 14 });
    if (e.shape === 'octa') return s2gOctahedron(e.r);
    if (e.shape === 'cone') return primitives.cone(e.r, e.h);
    if (e.shape === 'cyl') return primitives.cylinder(e.r, e.r, e.h);
    return primitives.box({ width: e.w, height: e.h, length: e.d });
  }
  function meshOf(e) {
    var key = e.shape + '|' + e.w.toFixed(2) + '|' + e.h.toFixed(2) + '|' + e.d.toFixed(2) + '|' + e.r.toFixed(2);
    if (!geoCache[key]) geoCache[key] = utils.createMesh(geometryOf(e));
    return geoCache[key];
  }
  function yOffset(e) {
    if (e.shape === 'sphere' || e.shape === 'octa') return e.r;
    return e.h / 2;
  }
  function meshNode(parent, mesh, mat) {
    var n = own(new Node(name('m')));
    var mr = n.addComponent(MeshRenderer);
    mr.mesh = mesh;
    mr.material = mat;
    if (parent) parent.addChild(n); else scene.addChild(n);
    return n;
  }
  var visorMesh = null, visorMat = null;
  function box(w, h, d, hex, x, y, z) {
    var n = meshNode(null, utils.createMesh(primitives.box({ width: w, height: h, length: d })), material(hex));
    n.setPosition(x, y, z);
    return n;
  }

  // ---------- 场景里现成的对象：相机 / Canvas；缺了就补建 ----------
  function ensureCameraAndCanvas() {
    var cameras = scene.getComponentsInChildren(Camera);
    // 注意 getComponentInChildren 返回的是组件；HUD 节点要挂在它的 node 下
    canvas = scene.getComponentInChildren(Canvas);
    canvasNode = canvas ? canvas.node : null;
    for (var i = 0; i < cameras.length; i++) {
      if (!canvas || cameras[i] !== canvas.cameraComponent) { cam = cameras[i]; break; }
    }
    if (!cam) {
      camNode = own(new Node(name('camera')));
      scene.addChild(camNode);
      cam = camNode.addComponent(Camera);
    } else {
      camNode = cam.node;
    }
    cam.near = 0.1;
    cam.far = 600;
    cam.clearFlags = Camera.ClearFlag.SOLID_COLOR;
    cam.visibility = Layers.makeMaskInclude([Layers.Enum.DEFAULT]);
    if (!canvas) {
      canvasNode = own(new Node(name('canvas')));
      canvasNode.layer = Layers.Enum.UI_2D;
      scene.addChild(canvasNode);
      canvasNode.addComponent(UITransform);
      canvas = canvasNode.addComponent(Canvas);
      var uiCamNode = own(new Node(name('ui-camera')));
      canvasNode.addChild(uiCamNode);
      var uiCam = uiCamNode.addComponent(Camera);
      uiCam.projection = Camera.ProjectionType.ORTHO;
      uiCam.near = 0;
      uiCam.far = 2000;
      uiCam.clearFlags = Camera.ClearFlag.DEPTH_ONLY;
      uiCam.visibility = Layers.makeMaskInclude([Layers.Enum.UI_2D]);
      canvas.cameraComponent = uiCam;
      var w = canvasNode.addComponent(Widget);
      w.alignMode = Widget.AlignMode.ALWAYS;
      w.isAlignTop = w.isAlignBottom = w.isAlignLeft = w.isAlignRight = true;
      w.top = w.bottom = w.left = w.right = 0;
    }
    if (canvas.cameraComponent) {
      // UI 相机只清深度、最后绘制（官方模板里相机优先级是 0，靠编辑器保存场景时才提升），3D 画面才不会被冲掉
      canvas.cameraComponent.clearFlags = Camera.ClearFlag.DEPTH_ONLY;
      canvas.cameraComponent.priority = 1073741824;
    }
    // 关掉天空盒：背景用相机纯色，才能跟着游戏色板变
    try { scene.globals.skybox.enabled = false; } catch (e) { /* 旧版本字段不同时忽略 */ }
  }

  // ---------- 地面 / 边界墙 ----------
  var ground = null, walls = [];
  function buildGround() {
    var b = world.bounds, t = 0.3, hh = 0.6, len = b * 2 + t * 2;
    ground = box(600, 0.2, 600, state.palette.ground, 0, -0.1, 0);
    walls.push(box(len, hh, t, state.palette.wall, 0, hh / 2, -b));
    walls.push(box(len, hh, t, state.palette.wall, 0, hh / 2, b));
    walls.push(box(t, hh, len, state.palette.wall, -b, hh / 2, 0));
    walls.push(box(t, hh, len, state.palette.wall, b, hh / 2, 0));
    visorMat = new Material();
    visorMat.initialize(unlitEffect ? { effectAsset: unlitEffect } : { effectName: 'builtin-unlit' });
    visorMat.setProperty('mainColor', new Color(27, 27, 34, 255));
    visorMesh = utils.createMesh(primitives.box({ width: 1, height: 1, length: 1 }));
  }
  function syncPalette() {
    var P = state.palette;
    if (lastSky !== P.sky) { cam.clearColor = s2gColor(P.sky); lastSky = P.sky; }
    if (lastGround !== P.ground) {
      ground.getComponent(MeshRenderer).material = material(P.ground);
      lastGround = P.ground;
    }
    if (lastWall !== P.wall) {
      for (var i = 0; i < 4; i++) walls[i].getComponent(MeshRenderer).material = material(P.wall);
      lastWall = P.wall;
    }
  }

  // ---------- 相机：位姿与浏览器版一致 ----------
  function placeCamera() {
    var p = state.player, px = p ? p.x : 0, py = p ? p.y : 0, pz = p ? p.z : 0, f = p ? (p.face || 0) : 0;
    var target = new Vec3();
    if (persp === 'fp') {
      cam.fov = 72;
      camNode.setWorldPosition(px, py + 1.55, pz);
      target.set(px + Math.sin(f) * 6, py + 1.5, pz + Math.cos(f) * 6);
    } else if (persp === 'top-down') {
      cam.fov = 45;
      camNode.setWorldPosition(px, 24, pz + 13);
      target.set(px, 0, pz);
    } else if (persp === 'iso') {
      cam.fov = 36;
      camNode.setWorldPosition(px + 15, 16, pz + 15);
      target.set(px, 0, pz);
    } else if (persp === 'side') {
      cam.fov = 50;
      camNode.setWorldPosition(px, py + 2.6, 19);
      target.set(px, py + 2.2, 0);
    } else {
      cam.fov = 60;
      camNode.setWorldPosition(px, py + 4.6, pz - 7.2);
      target.set(px, py + 1.3, pz + 1.5);
    }
    camNode.lookAt(target);
  }

  // ---------- 实体同步 ----------
  function syncEntities() {
    var seen = {};
    var list = state.entities;
    var hidden = persp === 'fp' ? state.player : null;
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      seen[e.id] = 1;
      var key = e.shape + '|' + e.w.toFixed(2) + '|' + e.h.toFixed(2) + '|' + e.d.toFixed(2) + '|' + e.r.toFixed(2) + '|' + e.color + '|' + (e.emissive ? 1 : 0);
      var rec = meshes[e.id];
      if (rec && rec.key !== key) { rec.node.destroy(); rec = null; }
      if (!rec) {
        var n = meshNode(null, meshOf(e), material(e.color, e.emissive));
        // 朝向标记：让玩家看得出角色面朝哪里（实心障碍物不加）
        if (e.shape === 'box' && !e.solid && e.h >= 0.6) {
          var visor = meshNode(n, visorMesh, visorMat);
          visor.setScale(Math.min(e.w * 0.6, 0.5), Math.min(e.h * 0.18, 0.18), 0.06);
          visor.setPosition(0, -e.h / 2 + e.h * 0.72, e.d / 2 + 0.03);
        }
        rec = meshes[e.id] = { node: n, key: key };
      }
      rec.node.active = e !== hidden;
      rec.node.setPosition(e.x, e.y + yOffset(e), e.z);
      if (e.rot) rec.node.setRotationFromEuler(e.rot.x * S2G_RAD2DEG, e.rot.y * S2G_RAD2DEG, e.rot.z * S2G_RAD2DEG);
      else rec.node.setRotationFromEuler(0, (e.face || 0) * S2G_RAD2DEG, 0);
    }
    for (var id in meshes) {
      if (!seen[id]) { meshes[id].node.destroy(); delete meshes[id]; }
    }
  }

  // ---------- HUD（Canvas 下的 UI_2D 节点 + Widget 贴边）----------
  function makeLabel(size, halign, valign, width, bold) {
    var n = own(new Node(name('label')));
    n.layer = Layers.Enum.UI_2D;
    canvasNode.addChild(n);
    var ut = n.addComponent(UITransform);
    var l = n.addComponent(Label);
    l.string = '';
    l.fontSize = size;
    l.lineHeight = Math.round(size * 1.6);
    l.isBold = !!bold;
    l.color = new Color(245, 239, 226, 255);
    l.horizontalAlign = halign === 'left' ? Label.HorizontalAlign.LEFT : halign === 'right' ? Label.HorizontalAlign.RIGHT : Label.HorizontalAlign.CENTER;
    l.verticalAlign = valign === 'top' ? Label.VerticalAlign.TOP : valign === 'bottom' ? Label.VerticalAlign.BOTTOM : Label.VerticalAlign.CENTER;
    l.enableWrapText = true;
    if (width) { ut.setContentSize(width, size * 1.6); l.overflow = Label.Overflow.RESIZE_HEIGHT; } else { l.overflow = Label.Overflow.NONE; }
    var w = n.addComponent(Widget);
    w.alignMode = Widget.AlignMode.ALWAYS;
    if (halign === 'left') { w.isAlignLeft = true; w.left = 22; }
    else if (halign === 'right') { w.isAlignRight = true; w.right = 22; }
    else { w.isAlignHorizontalCenter = true; }
    if (valign === 'top') { w.isAlignTop = true; w.top = 18; }
    else if (valign === 'bottom') { w.isAlignBottom = true; w.bottom = 24; }
    else { w.isAlignVerticalCenter = true; }
    return { node: n, label: l };
  }
  function centerOffset(label, offset) { label.node.getComponent(Widget).verticalCenter = offset; }
  function buildUi() {
    ui.stats = makeLabel(13, 'left', 'top', 220);
    ui.goal = makeLabel(15, 'right', 'top', 360, true);
    ui.tip = makeLabel(12, 'left', 'bottom', 460);
    ui.msg = makeLabel(21, 'center', 'center', 0, true);
    centerOffset(ui.msg, 120);

    var bar = own(new Node(name('hp')));
    bar.layer = Layers.Enum.UI_2D;
    canvasNode.addChild(bar);
    var barT = bar.addComponent(UITransform);
    barT.setContentSize(220, 8);
    var barG = bar.addComponent(Graphics);
    var barW = bar.addComponent(Widget);
    barW.alignMode = Widget.AlignMode.ALWAYS;
    barW.isAlignHorizontalCenter = true;
    barW.isAlignBottom = true;
    barW.bottom = 26;
    ui.hp = { node: bar, g: barG };

    // 开始 / 结算覆盖层：全屏半透明底 + 标题 + 文案 + 提示（后加的兄弟节点画在上层）
    var bg = own(new Node(name('overlay')));
    bg.layer = Layers.Enum.UI_2D;
    canvasNode.addChild(bg);
    var bgT = bg.addComponent(UITransform);
    var bgG = bg.addComponent(Graphics);
    var bgW = bg.addComponent(Widget);
    bgW.alignMode = Widget.AlignMode.ALWAYS;
    bgW.isAlignTop = bgW.isAlignBottom = bgW.isAlignLeft = bgW.isAlignRight = true;
    bgW.top = bgW.bottom = bgW.left = bgW.right = 0;
    ui.overlayBg = { g: bgG, ut: bgT };
    ui.overlayTitle = makeLabel(36, 'center', 'center', 620, true);
    centerOffset(ui.overlayTitle, 90);
    ui.overlayBody = makeLabel(15, 'center', 'center', 560);
    centerOffset(ui.overlayBody, 10);
    ui.overlayHint = makeLabel(12, 'center', 'center', 620);
    centerOffset(ui.overlayHint, -90);
    overlay = [bg, ui.overlayTitle.node, ui.overlayBody.node, ui.overlayHint.node];
  }
  function drawBar(pct) {
    var g = ui.hp.g;
    g.clear();
    g.fillColor = new Color(20, 18, 14, 150);
    g.rect(-111, -5, 222, 10);
    g.fill();
    g.fillColor = s2gColor('#d8583f');
    g.rect(-110, -4, 220 * Math.max(0, Math.min(1, pct)), 8);
    g.fill();
  }
  function drawOverlayBg() {
    var o = ui.overlayBg, size = o.ut.contentSize;
    if (size.width !== overlayW || size.height !== overlayH) {
      overlayW = size.width; overlayH = size.height;
      o.g.clear();
      o.g.fillColor = new Color(15, 13, 10, 165);
      o.g.rect(-size.width / 2, -size.height / 2, size.width, size.height);
      o.g.fill();
    }
  }
  function statLines() {
    var lines = [];
    for (var i = 0; i < state.statOrder.length; i++) {
      var st = state.stats[state.statOrder[i]];
      lines.push(st.name + '  ' + st.value + ' / ' + st.max);
    }
    return lines.join('\n');
  }
  function updateHud() {
    var s = state, p = s.player;
    ui.stats.label.string = statLines();
    ui.goal.label.string = (s.goal || '') + '\n' + s.t.toFixed(1) + ' s';
    ui.tip.label.string = s.meta.controls.join('  ·  ');
    ui.msg.label.string = running && s.message ? s.message : '';
    var showHp = running && !!p && world.showHp && p.maxHp > 0;
    ui.hp.node.active = showHp;
    if (showHp) drawBar(p.hp / p.maxHp);
    for (var i = 0; i < overlay.length; i++) overlay[i].active = !running;
    if (!running) {
      var ov = s.overlay;
      if (ov) {
        ui.overlayTitle.label.string = ov.kind === 'win' ? '通关' : '失败';
        ui.overlayBody.label.string = (ov.text || '') + '\n用时 ' + s.t.toFixed(1) + ' 秒' + (statLines() ? ' · ' + statLines().replace('\n', ' · ') : '');
        ui.overlayHint.label.string = '按 R 重开';
      } else {
        ui.overlayTitle.label.string = s.meta.title;
        ui.overlayBody.label.string = (s.goal ? s.goal + '\n\n' : '') + s.meta.controls.join('  ·  ');
        ui.overlayHint.label.string = '按 Enter 或点击屏幕开始';
      }
      drawOverlayBg();
    }
  }

  // ---------- 输入与流程 ----------
  var KEYMAP = {}, DIGITS = {};
  function buildKeymap() {
    KEYMAP[KeyCode.KEY_W] = 'up'; KEYMAP[KeyCode.ARROW_UP] = 'up';
    KEYMAP[KeyCode.KEY_S] = 'down'; KEYMAP[KeyCode.ARROW_DOWN] = 'down';
    KEYMAP[KeyCode.KEY_A] = 'left'; KEYMAP[KeyCode.ARROW_LEFT] = 'left';
    KEYMAP[KeyCode.KEY_D] = 'right'; KEYMAP[KeyCode.ARROW_RIGHT] = 'right';
    KEYMAP[KeyCode.SPACE] = 'jump'; KEYMAP[KeyCode.KEY_F] = 'fire'; KEYMAP[KeyCode.KEY_J] = 'fire';
    KEYMAP[KeyCode.KEY_E] = 'action';
    for (var d = 1; d <= 9; d++) { DIGITS[KeyCode['DIGIT_' + d]] = d; DIGITS[KeyCode['NUMPAD_' + d]] = d; }
  }
  function onKeyDown(ev) {
    var code = ev.keyCode;
    if ((code === KeyCode.ENTER || code === KeyCode.NUMPAD_ENTER) && !running) { start(); return; }
    if (code === KeyCode.KEY_R && state.ended) { restart(); return; }
    var k = KEYMAP[code];
    if (k && running) state.input[k] = true;
    if (DIGITS[code] && running) state.input.digit = DIGITS[code];
  }
  function onKeyUp(ev) {
    var k = KEYMAP[ev.keyCode];
    if (k) state.input[k] = false;
    if (DIGITS[ev.keyCode]) state.input.digit = 0;
  }
  function start() { running = true; acc = 0; }
  function restart() {
    sim = S2G.createSim(Game, { seed: seed() });
    state = sim.state;
    world = state.world;
    persp = world.perspective;
    running = true;
    acc = 0;
  }
  function onTouchEnd() { if (!running) start(); }

  function tick(dt) {
    if (running && !state.ended) {
      acc += Math.min(0.1, dt);
      var n = 0;
      while (acc >= DT && n < 5) { sim.step(DT); acc -= DT; n++; }
      if (state.ended) running = false;
    }
    syncPalette();
    syncEntities();
    placeCamera();
    updateHud();
  }

  // ---------- 装配 ----------
  ensureCameraAndCanvas();
  buildGround();
  buildUi();
  buildKeymap();
  syncEntities();
  placeCamera();
  updateHud();
  input.on(Input.EventType.KEY_DOWN, onKeyDown);
  input.on(Input.EventType.KEY_UP, onKeyUp);
  input.on(Input.EventType.TOUCH_END, onTouchEnd);

  return {
    tick: tick,
    dispose: function () {
      input.off(Input.EventType.KEY_DOWN, onKeyDown);
      input.off(Input.EventType.KEY_UP, onKeyUp);
      input.off(Input.EventType.TOUCH_END, onTouchEnd);
      for (var i = 0; i < created.length; i++) { created[i].removeFromParent(); created[i].destroy(); }
      for (var k in geoCache) geoCache[k].destroy();
      for (var m in matCache) matCache[m].destroy();
    },
  };
}
`;

/**
 * 组装 Cocos 工程文件。
 * @returns {Promise<Map<string,string>>} 相对路径 → 文件内容
 */
export async function cocosFiles({ slug, title, gameCode, kernelSim, creatorDir = '', engineModules = null }) {
  const { scene3d, scene2d, from } = await loadSceneTemplates(creatorDir);
  const BUILTIN_EFFECTS = await resolveBuiltinEffects(creatorDir);
  const scriptUuid = randomUUID();
  const sceneUuid = randomUUID();
  const files = new Map();
  files.set('package.json', JSON.stringify({ name: slug, uuid: randomUUID(), version: '3.0.0' }, null, 2) + '\n');
  files.set('tsconfig.json', TSCONFIG);
  files.set('.gitignore', GITIGNORE);
  files.set('assets.meta', meta('1.2.0', 'directory', randomUUID(), []));
  files.set('assets/scenes.meta', meta('1.2.0', 'directory', randomUUID(), []));
  files.set('assets/scripts.meta', meta('1.2.0', 'directory', randomUUID(), []));
  files.set('assets/materials.meta', meta('1.2.0', 'directory', randomUUID(), []));
  const scene = buildScene({ scene3d, scene2d, scriptUuid, sceneUuid });
  files.set('assets/scenes/main.scene', scene.json);
  files.set('assets/scenes/main.scene.meta', meta('1.1.50', 'scene', sceneUuid, ['.json']));
  files.set('assets/scripts/GameMain.ts.meta', meta('4.0.24', 'typescript', scriptUuid, []));
  // 引用内置 effect 的材质资源（被 GameMain 组件引用，保证这两个 effect 被打进包）
  const materialFile = (effectUuid, name) => JSON.stringify({
    __type__: 'cc.Material', _name: name, _objFlags: 0, _native: '',
    _effectAsset: { __uuid__: effectUuid }, _techIdx: 0, _defines: [], _props: [],
  }, null, 2);
  files.set('assets/materials/s2g-standard.mtl', materialFile(BUILTIN_EFFECTS.standard, 's2g-standard'));
  files.set('assets/materials/s2g-standard.mtl.meta', meta('1.0.21', 'material', scene.stdMatUuid, ['.json']));
  files.set('assets/materials/s2g-unlit.mtl', materialFile(BUILTIN_EFFECTS.unlit, 's2g-unlit'));
  files.set('assets/materials/s2g-unlit.mtl.meta', meta('1.0.21', 'material', scene.unlitMatUuid, ['.json']));
  files.set('settings/v2/packages/scene.json', JSON.stringify({ __version__: '1.0.0', 'current-scene': sceneUuid }, null, 2));
  files.set('settings/1.2.0/packages/project.json', JSON.stringify({ __version__: '1.0.1', script: { useDefineForClassFields: false, allowDeclareFields: false } }, null, 2));
  if (engineModules) files.set('settings/1.2.0/packages/engine.json', JSON.stringify(engineModules, null, 2));

  const ts = [
    '// @ts-nocheck',
    `// 《${title}》—— 由戏造 story2game 生成的 Cocos Creator 运行时工程。`,
    '// 文件自上而下三段：① 模拟内核（与 Web 版同一份）② 游戏程序（LLM 编写，玩法在这里改）③ 运行时 + 入口组件 GameMain。',
    "import { _decorator, Component, Node, Camera, MeshRenderer, utils, primitives, Material, Color, Label, Canvas, UITransform, Widget, Vec3, input, Input, KeyCode, Layers, Graphics } from 'cc';",
    '// 编辑器进程里的 cc 模块不提供具名导出 property，必须按官方模板从 _decorator 解构',
    'const { ccclass, property } = _decorator;',
    '',
    '/* ==================== ① 模拟内核 ==================== */',
    `var S2G = ${kernelSim.trim()}`,
    '',
    '/* ==================== ② 游戏程序 ==================== */',
    wrapGame(gameCode).trim(),
    '',
    '/* ==================== ③ 运行时 ==================== */',
    RUNTIME_TS,
    '/* ==================== 入口组件（挂在场景的 GameRoot 节点上）==================== */',
    "@ccclass('GameMain')",
    'export class GameMain extends Component {',
    '  // 引用 assets/materials/ 下的两个材质：它们依赖内置 effect，编辑器据此把 effect 打进包',
    '  @property(Material) stdMaterial = null;',
    '  @property(Material) unlitMaterial = null;',
    '  rt = null;',
    '  onLoad() { this.rt = s2gCocos(this); }',
    '  update(dt) { if (this.rt) this.rt.tick(dt); }',
    '  onDestroy() { if (this.rt) this.rt.dispose(); }',
    '}',
    '',
  ].join('\n');
  files.set('assets/scripts/GameMain.ts', ts);
  return { files, templateFrom: from };
}

export function cocosReadme({ title, controls, verified, buildLog, templateFrom }) {
  const L = [];
  L.push(`# ${title} · Cocos Creator 工程`);
  L.push('');
  L.push('由「戏造 story2game」生成，场景由本机编辑器的官方模板合并而来' + (templateFrom ? `（${templateFrom}）` : '') + '。');
  L.push('');
  L.push('## 打开方式');
  L.push('');
  L.push('1. Cocos Dashboard → 导入项目 → 选择本目录，用 Cocos Creator 3.8.x 打开。');
  L.push('2. 首次打开会生成 `library/`、`temp/`、`local/` 等缓存目录，等导入完成。');
  L.push('3. 场景 `assets/scenes/main.scene` 会自动打开，点击预览按钮即可游玩。');
  L.push('');
  L.push('## 目录');
  L.push('');
  L.push('- `assets/scenes/main.scene` —— 场景：官方模板的灯光与主相机、Canvas，以及挂了 `GameMain` 的 `GameRoot` 节点。');
  L.push('- `assets/scripts/GameMain.ts` —— 全部代码，自上而下三段：模拟内核、游戏程序（玩法在这里改）、运行时与入口组件。');
  L.push('- `build/web-mobile/` —— 无头构建的网页版产物（构建成功时才有）。');
  L.push('- `GAME-DESIGN.md` —— 设计文档（原作解析、玩法计划、GDD、测试报告）。');
  L.push('- `build-report.json` —— 构建与测试报告。');
  L.push('');
  L.push('## 操作');
  L.push('');
  L.push('- ' + (controls || []).join('；'));
  L.push('- 结束后按 `R` 重开。');
  L.push('');
  L.push('## 构建为网页版');
  L.push('');
  L.push('菜单「项目 → 构建发布」→ 平台选 Web Mobile → 构建；或命令行：');
  L.push('');
  L.push('```');
  L.push('CocosCreator.exe --project <本目录> --build "platform=web-mobile;debug=true"');
  L.push('```');
  L.push('');
  L.push('## 验证状态');
  L.push('');
  if (verified) {
    L.push('已在本机的 Cocos Creator 上完成无头构建：`build/web-mobile/index.html` 可直接运行（需通过 HTTP 访问，不能双击 file:// 打开）。');
  } else {
    L.push('**未验证**：' + (buildLog || '生成时没有可用的 Cocos Creator，只生成了工程文件。'));
  }
  L.push('');
  L.push('## 已知限制');
  L.push('');
  L.push('- 没有音效：Web 版的音效由 WebAudio 现场合成，Cocos 需要音频资源，暂未生成。');
  L.push('- 像素风（voxel）在 Cocos 下按普通 3D 渲染，不做低分辨率放大。');
  L.push('- 镜头震动（`ctx.shake`）与粒子特效（`ctx.fx`）在 Cocos 下暂不表现。');
  L.push('');
  return L.join('\n');
}
