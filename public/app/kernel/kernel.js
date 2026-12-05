/*! story2game 游戏内核（S2G）——纯 JS、无 DOM 依赖，浏览器与 Node 共用。
 * LLM 编写的是 GAME 程序（meta / world / stats / init / update），通过 ctx API 操纵世界；
 * 渲染由视图适配器（view-3d / view-2d）读取 state 完成；测试由无头 harness 驱动同一套模拟。
 * 加载方式：浏览器作为普通 <script>（挂 globalThis.S2G）；Node 下 import 后同样取 globalThis.S2G。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  root.S2G = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DEFAULT_PALETTE = {
    sky: '#87a6c4', fog: '#a8bcd0', ground: '#7a9b5e', grid: '#6b8a52',
    wall: '#8c8373', obstacle: '#8c8373', player: '#e8dfc8',
    enemy: '#b3402a', collect: '#e8b34a', npc: '#4a6741', accent: '#b3402a',
  };
  var CELESTIALS = { sun: 1, moon: 1, none: 1 };
  var PARTICLE_KINDS = { none: 1, motes: 1, petals: 1, embers: 1, snow: 1 };
  var SHAPES = { box: 1, sphere: 1, octa: 1, cone: 1, cyl: 1 };
  var PERSPECTIVES = { fp: 1, tp: 1, 'top-down': 1, side: 1, iso: 1 };
  var MAX_ENTITIES = 600;

  /** 氛围配置：视图层据此渲染远山 / 雾 / 光色 / 天体 / 粒子。缺省值让旧游戏也自带基础氛围 */
  function normalizeMood(m) {
    m = m && typeof m === 'object' ? m : {};
    return {
      fog: coerce(m.fog, 0, 1, 0.45),                               // 雾浓度（水墨云雾调高）
      light: coerce(m.light, 0, 1, 0.7),                            // 光照强度（柔光治愈中高，恐怖压低）
      warm: coerce(m.warm, 0, 1, 0.5),                              // 色温：0 冷峻 → 1 暖柔
      celestial: CELESTIALS[m.celestial] ? m.celestial : 'none',    // 'sun' | 'moon' | 'none'
      mountains: Math.round(coerce(m.mountains, 0, 4, 2)),          // 远山剪影层数
      particles: PARTICLE_KINDS[m.particles] ? m.particles : 'motes',
    };
  }

  /** 与 prompts.js coerceMood 同口径：数字字符串（'0.8'）也接受；null/空串等「显式空」
   *  回落默认而不是被 Number() 折成区间最小值（fog:null 不该等于无雾）。 */
  function coerce(v, min, max, dflt) {
    if (v == null || v === '') return dflt;
    var n = Number(v);
    return isFinite(n) ? Math.max(min, Math.min(max, n)) : dflt;
  }

  /** 色板校验：只收 #RRGGBB，非法回落默认——视图层到处 .slice(1)，坏值会炸渲染 */
  var HEX_RE = /^#[0-9a-fA-F]{6}$/;
  function normalizePalette(raw) {
    var out = {};
    var src = raw && typeof raw === 'object' ? raw : {};
    for (var k in src) {
      if (HEX_RE.test(String(src[k]))) out[k] = String(src[k]);
    }
    for (var d in DEFAULT_PALETTE) {
      if (!(d in out)) out[d] = DEFAULT_PALETTE[d];
    }
    return out;
  }

  function num(v, min, max, dflt) {
    return typeof v === 'number' && isFinite(v) ? Math.max(min, Math.min(max, v)) : dflt;
  }
  function isEnt(e) { return !!(e && typeof e === 'object' && e.alive); }
  function blankInput() { return { up: false, down: false, left: false, right: false, jump: false, fire: false, action: false, digit: 0 }; }

  /** 种子随机（mulberry32）：同一 seed 可复现，测试依赖它 */
  function mulberry32(a) {
    a = a | 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * 创建一局模拟。opts: { seed, invoke(fn, a, b) }
   * invoke 用于在沙箱里调用 LLM 代码（测试时可加超时），默认直接调用。
   */
  function createSim(Game, opts) {
    opts = opts || {};
    var invoke = opts.invoke || function (fn, a, b) { return fn(a, b); };
    Game = Game || {};
    var gm = Game.meta || {};
    var gw = Game.world || {};
    var perspective = PERSPECTIVES[gw.perspective] ? gw.perspective : (PERSPECTIVES[gm.perspective] ? gm.perspective : 'tp');
    var world = {
      bounds: num(gw.bounds, 4, 200, 24),
      gravity: num(gw.gravity, 0, 200, 26),
      stylized: gw.stylized === 'voxel' ? 'voxel' : 'plain',
      perspective: perspective,
      view: (gw.view === '2d' || gm.view === '2d') ? '2d' : '3d',
      showHp: gw.showHp !== false,
      palette: normalizePalette(gw.palette),
      mood: normalizeMood(gw.mood),
    };
    var meta = {
      title: String(gm.title || 'Game'),
      goal: String(gm.goal || ''),
      controls: Array.isArray(gm.controls) ? gm.controls.slice(0, 8).map(String) : [],
    };
    var stats = {}, statOrder = [];
    (Array.isArray(Game.stats) ? Game.stats : []).slice(0, 6).forEach(function (s) {
      if (!s || s.id == null) return;
      var id = String(s.id);
      var max = typeof s.max === 'number' ? s.max : 100;
      var min = typeof s.min === 'number' ? s.min : 0;
      stats[id] = { id: id, name: String(s.name || id), value: num(s.value, min, max, min), min: min, max: max };
      statOrder.push(id);
    });

    var state = {
      t: 0, frame: 0, dt: 1 / 60,
      entities: [], nextId: 1, player: null,
      input: blankInput(),
      goal: meta.goal, message: '', messageT: 0,
      stats: stats, statOrder: statOrder,
      overlay: null, ended: false,
      sfx: [], fx: [], shake: 0, overflow: false,
      world: world, meta: meta, palette: world.palette, data: {},
      metrics: { spawned: 0, removed: 0, statChanges: 0, sfx: {} },
    };
    var rng = mulberry32(opts.seed != null ? opts.seed : 20241204);

    // ---------- 实体 ----------
    function spawn(props) {
      props = props || {};
      if (state.entities.length >= MAX_ENTITIES) { state.overflow = true; return null; }
      var shape = SHAPES[props.shape] ? props.shape : 'box';
      var hasR = typeof props.r === 'number';
      var w = hasR && props.w == null ? 0 : num(props.w, 0.05, 60, 0.8);
      var d = hasR && props.d == null ? 0 : num(props.d, 0.05, 60, 0.8);
      var r = hasR ? num(props.r, 0.05, 30, 0.4) : Math.max(w, d) / 2;
      if (hasR && props.w == null) w = r * 2;
      if (hasR && props.d == null) d = r * 2;
      var hDflt = (shape === 'sphere' || shape === 'octa' || shape === 'cone' || shape === 'cyl') ? r * 2 : 0.8;
      var hp = typeof props.hp === 'number' && isFinite(props.hp) ? props.hp : 1;
      var e = {
        id: state.nextId++, kind: String(props.kind || 'thing'), tag: props.tag ? String(props.tag) : '',
        x: num(props.x, -1e4, 1e4, 0), y: num(props.y, -1e4, 1e4, 0), z: num(props.z, -1e4, 1e4, 0),
        vx: 0, vy: 0, vz: 0,
        shape: shape, w: w, h: num(props.h, 0.05, 60, hDflt), d: d, r: r,
        color: /^#[0-9a-fA-F]{3,8}$/.test(String(props.color)) ? String(props.color) : '#cccccc',
        emissive: !!props.emissive,
        hp: hp, maxHp: typeof props.maxHp === 'number' ? props.maxHp : hp,
        solid: !!props.solid, face: num(props.face, -1e6, 1e6, 0), pitch: 0,
        rot: props.rot && typeof props.rot === 'object' ? props.rot : null,
        onGround: false, alive: true,
        data: props.data && typeof props.data === 'object' && !Array.isArray(props.data) ? props.data : {},
      };
      state.entities.push(e);
      state.metrics.spawned++;
      return e;
    }
    function remove(e) { if (isEnt(e)) e.alive = false; }
    function all(kind) {
      var out = [];
      for (var i = 0; i < state.entities.length; i++) {
        var e = state.entities[i];
        if (e.alive && (kind == null || e.kind === kind)) out.push(e);
      }
      return out;
    }
    function first(kind) { for (var i = 0; i < state.entities.length; i++) { var e = state.entities[i]; if (e.alive && e.kind === kind) return e; } return null; }
    function count(kind) { return all(kind).length; }
    function byTag(tag) { var out = []; for (var i = 0; i < state.entities.length; i++) { var e = state.entities[i]; if (e.alive && e.tag === tag) out.push(e); } return out; }

    // ---------- 空间 ----------
    function dist(a, b) { return isEnt(a) && isEnt(b) ? Math.hypot(a.x - b.x, a.z - b.z) : Infinity; }
    function dist3(a, b) { return isEnt(a) && isEnt(b) ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : Infinity; }
    function touches(a, b, pad) {
      if (!isEnt(a) || !isEnt(b)) return false;
      pad = pad || 0;
      return Math.abs(a.x - b.x) <= (a.w + b.w) / 2 + pad
        && Math.abs(a.z - b.z) <= (a.d + b.d) / 2 + pad
        && Math.abs((a.y + a.h / 2) - (b.y + b.h / 2)) <= (a.h + b.h) / 2 + pad;
    }
    function near(a, b, r) { return dist(a, b) <= (r == null ? 1 : r); }
    function overlapXZ(a, b) { return Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.z - b.z) < (a.d + b.d) / 2; }
    function overlap3(a, b) { return overlapXZ(a, b) && Math.abs((a.y + a.h / 2) - (b.y + b.h / 2)) < (a.h + b.h) / 2; }

    /** 重力 + 地面 + 实心体（solid）碰撞 + 边界。返回 e.onGround */
    function stepBody(e, dt, o) {
      if (!isEnt(e)) return false;
      o = o || {};
      var g = o.gravity == null ? world.gravity : o.gravity;
      var prevY = e.y;
      e.vy -= g * dt;
      e.x += e.vx * dt; e.y += e.vy * dt; e.z += e.vz * dt;
      e.onGround = false;
      var list = state.entities, i, s, st;
      var top = -Infinity;
      for (i = 0; i < list.length; i++) {
        s = list[i];
        if (s === e || !s.alive || !s.solid) continue;
        st = s.y + s.h;
        if (e.vy <= 0 && prevY >= st - 0.02 && e.y <= st && overlapXZ(e, s)) top = Math.max(top, st);
      }
      if (e.y <= top) { e.y = top; e.vy = 0; e.onGround = true; }
      for (i = 0; i < list.length; i++) {
        s = list[i];
        if (s === e || !s.alive || !s.solid) continue;
        if (e.onGround && e.y >= s.y + s.h - 0.02) continue;
        if (!overlap3(e, s)) continue;
        var ox = (e.w + s.w) / 2 - Math.abs(e.x - s.x);
        var oz = (e.d + s.d) / 2 - Math.abs(e.z - s.z);
        var under = (e.y + e.h) - s.y;
        if (e.vy > 0 && under <= ox && under <= oz) { e.y = s.y - e.h; e.vy = 0; }
        else if (ox < oz) { e.x += e.x < s.x ? -ox : ox; e.vx = 0; }
        else { e.z += e.z < s.z ? -oz : oz; e.vz = 0; }
      }
      if (e.y <= 0) { e.y = 0; if (e.vy < 0) e.vy = 0; e.onGround = true; }
      clampToBounds(e);
      return e.onGround;
    }
    function clampToBounds(e) {
      var b = world.bounds - Math.max(e.w, e.d) / 2;
      if (e.x < -b) { e.x = -b; if (e.vx < 0) e.vx = 0; }
      if (e.x > b) { e.x = b; if (e.vx > 0) e.vx = 0; }
      if (e.z < -b) { e.z = -b; if (e.vz < 0) e.vz = 0; }
      if (e.z > b) { e.z = b; if (e.vz > 0) e.vz = 0; }
      if (world.perspective === 'side') e.z = 0;
    }

    // ---------- 移动 ----------
    /** 相机相对的输入方向（世界坐标，已归一化；无输入为 0,0）。
     *  映射由各视角的相机位姿决定（右手系：屏幕右方 = 视线 × 上方向）：
     *  tp 相机在玩家身后 −z 朝 +z 看 → 右 = −x、上 = +z；top-down 相机在 +z 上方俯视 → 右 = +x、上 = −z；
     *  iso 相机在 (+x,+z) 方向斜视 → 右 = (x−z)、上 = (−x−z)；
     *  fp 镜头沿玩家朝向看 → 前后沿朝向、左右垂直于朝向（转向请用 tankMove）；side 横版只有左右。 */
    function inputDir() {
      var x = (state.input.right ? 1 : 0) - (state.input.left ? 1 : 0);
      var z = (state.input.up ? 1 : 0) - (state.input.down ? 1 : 0);
      var p = world.perspective;
      if (p === 'side') return { x: x, z: 0 };
      if (p === 'top-down') return norm(x, -z);
      if (p === 'iso') return norm((x - z) * Math.SQRT1_2, (-x - z) * Math.SQRT1_2);
      if (p === 'tp') return norm(-x, z);
      if (p === 'fp') {
        // 朝向 face 以 atan2(x, z) 计：前 = (sin face, cos face)，右 = (−cos face, sin face)
        var f = isEnt(state.player) ? (state.player.face || 0) : 0;
        var s = Math.sin(f), c = Math.cos(f);
        return norm(s * z - c * x, c * z + s * x);
      }
      return norm(x, z);
    }
    function norm(x, z) { var l = Math.hypot(x, z); return l > 1e-6 ? { x: x / l, z: z / l } : { x: 0, z: 0 }; }
    /** 第一人称：W/S 前后、A/D 转向，写入 player 的 face/vx/vz（之后请调用 stepBody） */
    function tankMove(dt, speed, turnSpeed) {
      var p = state.player;
      if (!isEnt(p)) return 0;
      var turn = (state.input.right ? 1 : 0) - (state.input.left ? 1 : 0);
      var fwd = (state.input.up ? 1 : 0) - (state.input.down ? 1 : 0);
      // face 以 atan2(x, z) 计：面朝 +z 时屏幕右方是 −x，故右转（turn>0）应让 face 减小
      p.face -= turn * (turnSpeed || 2.4) * dt;
      p.vx = Math.sin(p.face) * fwd * speed;
      p.vz = Math.cos(p.face) * fwd * speed;
      return fwd;
    }
    /** 朝目标直线移动，返回剩余平面距离（会更新 e.face） */
    function moveToward(e, tx, tz, speed, dt) {
      if (!isEnt(e)) return Infinity;
      var dx = tx - e.x, dz = tz - e.z, d = Math.hypot(dx, dz);
      if (d > 1e-4) {
        var k = Math.min(1, speed * dt / d);
        e.x += dx * k; e.z += dz * k;
        e.face = Math.atan2(dx, dz);
        clampToBounds(e);
      }
      return d;
    }
    function flee(e, fx, fz, speed, dt) {
      if (!isEnt(e)) return;
      var dx = e.x - fx, dz = e.z - fz, d = Math.hypot(dx, dz);
      if (d < 1e-4) { dx = 1; dz = 0; d = 1; }
      e.x += dx / d * speed * dt; e.z += dz / d * speed * dt;
      e.face = Math.atan2(dx, dz);
      clampToBounds(e);
    }
    /** 随机游走：每 change 秒左右换一次方向 */
    function wander(e, speed, dt, change) {
      if (!isEnt(e)) return;
      e.data._wt = (e.data._wt || 0) - dt;
      if (e.data._wt <= 0) { e.data._wt = (change || 2) * (0.5 + rng()); e.data._wa = rng() * Math.PI * 2; }
      e.x += Math.sin(e.data._wa) * speed * dt; e.z += Math.cos(e.data._wa) * speed * dt;
      e.face = e.data._wa;
      clampToBounds(e);
    }

    // ---------- 表现与流程 ----------
    function setStat(id, v) {
      var s = state.stats[id];
      if (!s || typeof v !== 'number' || !isFinite(v)) return;
      v = Math.max(s.min, Math.min(s.max, v));
      if (v !== s.value) { s.value = v; state.metrics.statChanges++; }
    }
    function addStat(id, dv) { var s = state.stats[id]; if (s && typeof dv === 'number' && isFinite(dv)) setStat(id, s.value + dv); }
    function sfx(name) {
      name = String(name || 'click');
      state.sfx.push(name);
      if (state.sfx.length > 32) state.sfx.shift();
      state.metrics.sfx[name] = (state.metrics.sfx[name] || 0) + 1;
    }
    function fx(type, x, y, z, color) {
      state.fx.push({ type: String(type || 'burst'), x: num(x, -1e4, 1e4, 0), y: num(y, -1e4, 1e4, 0), z: num(z, -1e4, 1e4, 0), color: color || '#ffffff' });
      if (state.fx.length > 64) state.fx.shift();
    }
    function end(kind, text) {
      if (state.ended) return;
      state.ended = true;
      state.overlay = { kind: kind, text: String(text || '') };
      sfx(kind === 'win' ? 'win' : 'lose');
    }

    var ctx = {
      get time() { return state.t; },
      get frame() { return state.frame; },
      get player() { return state.player; },
      get input() { return state.input; },
      get data() { return state.data; },
      world: world, palette: world.palette, stats: state.stats,
      bounds: world.bounds,
      inputDir: inputDir, tankMove: tankMove,
      spawn: spawn, remove: remove, all: all, first: first, count: count, byTag: byTag,
      dist: dist, dist3: dist3, touches: touches, near: near, stepBody: stepBody,
      moveToward: moveToward, flee: flee, wander: wander,
      setStat: setStat, addStat: addStat,
      goal: function (text) { state.goal = String(text || ''); },
      msg: function (text) { state.message = String(text || ''); state.messageT = 2.5; },
      sfx: sfx, fx: fx, shake: function (n) { state.shake = Math.max(state.shake, num(n, 0, 3, 0.5)); },
      rng: rng, range: function (a, b) { return a + rng() * (b - a); }, pick: function (arr) { return Array.isArray(arr) && arr.length ? arr[Math.floor(rng() * arr.length)] : undefined; },
      win: function (text) { end('win', text); },
      lose: function (text) { end('lose', text); },
    };

    function step(dt) {
      if (state.ended) return false;
      dt = num(dt, 0, 0.1, 1 / 60);
      state.dt = dt;
      state.t += dt; state.frame++;
      state.shake = Math.max(0, state.shake - dt * 2.5);
      if (state.messageT > 0) { state.messageT -= dt; if (state.messageT <= 0) state.message = ''; }
      if (typeof Game.update === 'function') invoke(Game.update, ctx, dt);
      if (state.entities.length) {
        var alive = [];
        for (var i = 0; i < state.entities.length; i++) {
          var e = state.entities[i];
          if (e.alive) alive.push(e); else state.metrics.removed++;
        }
        state.entities = alive;
      }
      return true;
    }

    state.player = spawn({ kind: 'player', w: 0.7, h: 1.5, d: 0.5, color: world.palette.player, hp: 100, maxHp: 100 });
    if (typeof Game.init === 'function') invoke(Game.init, ctx);

    return {
      state: state, ctx: ctx, step: step,
      setInput: function (patch) { if (patch) Object.keys(blankInput()).forEach(function (k) { if (k in patch) state.input[k] = patch[k]; }); },
      resetInput: function () { state.input = blankInput(); },
    };
  }

  // [[SIM-END]] —— 以上为纯模拟内核（Node / 浏览器 / Cocos 共用，打包器按此标记切片）；以下为浏览器启动器
  // ================= 浏览器启动器（仅浏览器环境） =================

  var HUD_HTML = ''
    + '<div class="s2g-hud">'
    + '<div class="s2g-stats"></div>'
    + '<div class="s2g-right"><div class="s2g-goal"></div><div class="s2g-time">0.0s</div></div>'
    + '<div class="s2g-hp"><div class="s2g-hp-l">HP</div><div class="s2g-hp-t"><div class="s2g-hp-b"></div></div></div>'
    + '<div class="s2g-msg"></div>'
    + '<div class="s2g-tip"></div>'
    + '</div>'
    + '<div class="s2g-overlay" hidden></div>';

  var KEYMAP = {
    KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
    KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
    Space: 'jump', KeyF: 'fire', KeyJ: 'fire', KeyE: 'action', Enter: 'action',
  };
  var SFX = {
    pick: [[880, 0.07, 'triangle', 0.05]], hit: [[220, 0.09, 'square', 0.05]],
    shoot: [[660, 0.05, 'square', 0.03]], jump: [[330, 0.06, 'sine', 0.04]],
    hurt: [[150, 0.18, 'sawtooth', 0.05]], spawn: [[440, 0.06, 'triangle', 0.04]],
    click: [[520, 0.04, 'square', 0.03]],
    win: [[523, 0.12], [659, 0.12], [784, 0.22]], lose: [[196, 0.3, 'sawtooth', 0.05]],
  };

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /**
   * opts: { Game, createView({state, world, container}), root }
   * createView 返回 { render(state, fxList), resize(), dispose() }。
   */
  function boot(opts) {
    opts = opts || {};
    var Game = opts.Game;
    var root = opts.root || document.body;
    root.classList.add('s2g-root');
    if (!Game) { root.innerHTML = '<div class="s2g-overlay fail"><h1>缺少游戏程序</h1></div>'; return null; }
    root.innerHTML = '<div class="s2g-view"></div>' + HUD_HTML;
    var viewHost = root.querySelector('.s2g-view');
    var el = {
      stats: root.querySelector('.s2g-stats'), goal: root.querySelector('.s2g-goal'),
      time: root.querySelector('.s2g-time'), hp: root.querySelector('.s2g-hp'), hpBar: root.querySelector('.s2g-hp-b'),
      msg: root.querySelector('.s2g-msg'), tip: root.querySelector('.s2g-tip'), overlay: root.querySelector('.s2g-overlay'),
    };
    var DT = 1 / 60;
    var sim = null, view = null, running = false, raf = 0, last = 0, acc = 0, runs = 0, audioCtx = null;
    var seedBase = (Date.now() % 2147483646) | 0;

    // HUD 主题：覆盖层的强调色 / 标题色从游戏色板派生，画面与 UI 一体
    function relLum(hex) {
      var m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
      if (!m) return 0;
      return (0.2126 * parseInt(m[1].slice(0, 2), 16) + 0.7152 * parseInt(m[1].slice(2, 4), 16) + 0.0722 * parseInt(m[1].slice(4, 6), 16)) / 255;
    }
    function mixCss(a, b, t) {
      var ma = /^#([0-9a-f]{6})$/i.exec(String(a || '')), mb = /^#([0-9a-f]{6})$/i.exec(String(b || ''));
      if (!ma || !mb) return a;
      function ch(i) { return Math.round(parseInt(ma[1].slice(i, i + 2), 16) + (parseInt(mb[1].slice(i, i + 2), 16) - parseInt(ma[1].slice(i, i + 2), 16)) * t); }
      return '#'
        + ((1 << 24) + (ch(0) << 16) + (ch(2) << 8) + ch(4)).toString(16).slice(1);
    }
    var themeKey = '';
    function applyTheme(P) {
      themeKey = String(P.accent) + '|' + String(P.collect) + '|' + String(P.fog);
      root.style.setProperty('--s2g-accent', P.accent || DEFAULT_PALETTE.accent);
      // 属性条/血条用的强调色向雾色混两成：保住身份色，去掉「默认红进度条」的生硬
      root.style.setProperty('--s2g-bar', mixCss(P.accent, P.fog, 0.2) || P.accent);
      root.style.setProperty('--s2g-title', relLum(P.collect) > 0.52 ? P.collect : '#f5efe2');
    }

    function beep(freq, dur, type, gain, delay) {
      try {
        audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
        var t0 = audioCtx.currentTime + (delay || 0);
        var o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = type || 'square'; o.frequency.value = freq;
        g.gain.setValueAtTime(gain || 0.04, t0);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + (dur || 0.1));
        o.connect(g); g.connect(audioCtx.destination);
        o.start(t0); o.stop(t0 + (dur || 0.1) + 0.02);
      } catch (e) { /* 音频不可用不影响游玩 */ }
    }
    function playSfx(name) {
      var seq = SFX[name];
      if (!seq) { beep(520, 0.05); return; }
      var delay = 0;
      for (var i = 0; i < seq.length; i++) { beep(seq[i][0], seq[i][1], seq[i][2], seq[i][3], delay); delay += seq[i][1] * 0.9; }
    }

    function newSim() {
      if (view) { try { view.dispose(); } catch (e) { /* ignore */ } view = null; }
      sim = createSim(Game, { seed: seedBase + runs });
      runs++;
      applyTheme(sim.state.palette);
      view = opts.createView({ state: sim.state, world: sim.state.world, container: viewHost });
      el.tip.textContent = sim.state.meta.controls.join(' · ');
    }
    function hideOverlay() { el.overlay.hidden = true; root.classList.remove('s2g-overlay-on'); }
    function showOverlay(kind, html) {
      el.overlay.className = 's2g-overlay ' + kind;
      el.overlay.innerHTML = html;
      el.overlay.hidden = false;
      root.classList.add('s2g-overlay-on');   // 开始/结算画面在前时，HUD 退到背景
    }
    function startScreen() {
      var s = sim.state;
      showOverlay('start', ''
        + '<h1>' + esc(s.meta.title) + '</h1>'
        + (s.goal ? '<p class="s2g-goalline">' + esc(s.goal) + '</p>' : '')
        + '<ul class="s2g-controls">' + s.meta.controls.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ul>'
        + '<button class="s2g-btn" data-start>开始游戏</button>'
        + '<span class="s2g-hint">Enter 或点击开始 · 结束后按 R 重开</span>');
      el.overlay.querySelector('[data-start]').onclick = start;
    }
    function start() {
      hideOverlay();
      running = true;
      last = performance.now();
      acc = 0;
      beep(440, 0.07);
    }
    function restart() { newSim(); hideOverlay(); running = true; last = performance.now(); acc = 0; }
    function onEnd() {
      running = false;
      var s = sim.state, ov = s.overlay || { kind: 'win', text: '' };
      showOverlay(ov.kind, ''
        + '<h1>' + (ov.kind === 'win' ? '通关' : '失败') + '</h1>'
        + (ov.text ? '<p>' + esc(ov.text) + '</p>' : '')
        + '<p class="s2g-meta">用时 ' + s.t.toFixed(1) + ' 秒' + statSummary(s) + '</p>'
        + '<button class="s2g-btn" data-restart>再来一局</button>'
        + '<span class="s2g-hint">按 R 也可以重开</span>');
      el.overlay.querySelector('[data-restart]').onclick = restart;
    }
    function fail(err) {
      running = false;
      var msg = err && err.message ? err.message : String(err);
      showOverlay('fail', ''
        + '<h1>游戏出错了</h1><p class="s2g-meta">' + esc(msg) + '</p>'
        + '<button class="s2g-btn" data-restart>重新开始</button>');
      try { console.error('[story2game] 运行时错误：', err); } catch (e) { /* ignore */ }
      var btn = el.overlay.querySelector('[data-restart]');
      if (btn) btn.onclick = restart;
    }
    function statSummary(s) {
      var out = [];
      for (var i = 0; i < s.statOrder.length; i++) {
        var st = s.stats[s.statOrder[i]];
        out.push(st.name + ' ' + st.value + '/' + st.max);
      }
      return out.length ? ' · ' + out.join(' · ') : '';
    }

    var hudKey = '';
    function drawHud(s) {
      // 运行时改 ctx.palette 的 accent/collect/fog：主题色实时跟进（API 文档承诺「实时生效」）
      var tk = String(s.palette.accent) + '|' + String(s.palette.collect) + '|' + String(s.palette.fog);
      if (tk !== themeKey) applyTheme(s.palette);
      var key = s.frame + '|' + s.goal + '|' + s.message + '|' + (s.overlay ? 1 : 0);
      if (key === hudKey) return;
      hudKey = key;
      el.goal.textContent = s.goal || '';
      el.time.textContent = s.t.toFixed(1) + 's';
      var html = '';
      for (var i = 0; i < s.statOrder.length; i++) {
        var st = s.stats[s.statOrder[i]];
        var pct = st.max > st.min ? (st.value - st.min) / (st.max - st.min) * 100 : 100;
        html += '<div class="s2g-stat"><span class="s2g-stat-n">' + esc(st.name) + '</span><span class="s2g-stat-v">' + st.value + '/' + st.max + '</span><span class="s2g-stat-bar"><i style="width:' + Math.max(2, Math.min(100, pct)) + '%"></i></span></div>';
      }
      el.stats.innerHTML = html;
      var p = s.player;
      if (p && s.world.showHp && p.maxHp > 0) {
        el.hp.hidden = false;
        el.hpBar.style.width = Math.max(0, Math.min(100, p.hp / p.maxHp * 100)) + '%';
      } else el.hp.hidden = true;
      el.msg.textContent = s.message || '';
      el.msg.classList.toggle('show', !!s.message);
    }

    function frame(now) {
      raf = requestAnimationFrame(frame);
      var d = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!sim) return;
      var s = sim.state;
      if (running && !s.ended) {
        acc += d;
        var n = 0;
        while (acc >= DT && n < 5) {
          try { sim.step(DT); } catch (err) { fail(err); return; }
          acc -= DT; n++;
        }
        var sounds = s.sfx; s.sfx = [];
        for (var i = 0; i < sounds.length; i++) playSfx(sounds[i]);
        if (s.ended) onEnd();
      }
      drawHud(s);
      if (view) {
        var fxl = s.fx; s.fx = [];
        try { view.render(s, fxl); } catch (err) { fail(err); }
      }
    }

    function onKeyDown(ev) {
      if (ev.target && /INPUT|TEXTAREA/.test(ev.target.tagName)) return;
      var code = ev.code;
      if (code === 'Space' || /^Arrow/.test(code) || code === 'Enter') ev.preventDefault();
      if (!sim) return;
      if ((code === 'Enter' || code === 'NumpadEnter') && !running) { start(); return; }
      if (code === 'KeyR' && sim.state.ended) { restart(); return; }
      var k = KEYMAP[code];
      if (k) sim.state.input[k] = true;
      if (/^(Digit|Numpad)[1-9]$/.test(code)) sim.state.input.digit = Number(code.slice(-1));
    }
    function onKeyUp(ev) {
      if (!sim) return;
      var k = KEYMAP[ev.code];
      if (k) sim.state.input[k] = false;
      if (/^(Digit|Numpad)[1-9]$/.test(ev.code)) sim.state.input.digit = 0;
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', function () { if (view && view.resize) view.resize(); });

    try { newSim(); } catch (err) { fail(err); return null; }
    if (view && view.resize) view.resize();
    startScreen();
    raf = requestAnimationFrame(frame);
    window.__S2G_GAME__ = {
      get state() { return sim ? sim.state : null; },
      restart: restart,
    };
    return { get sim() { return sim; }, get view() { return view; } };
  }

  return { createSim: createSim, boot: boot, mulberry32: mulberry32, normalizeMood: normalizeMood, MAX_ENTITIES: MAX_ENTITIES, DEFAULT_PALETTE: DEFAULT_PALETTE };
});
