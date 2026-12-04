// 真·3D 可玩游戏原型模板：参数化生成完整单文件游戏（three.js r128 UMD，file:// 双击可玩）
// config 由 gamegen.js 从工案维度合成：相机模式 / 体素化 / 题材色板 / HUD 属性 / 名称 / 数值
// 引擎代码刻意避开模板字符串与 import，产物为普通 <script>，兼容 file:// 直开。

function jsonEmbed(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/-->/g, '--\\u003e');
}

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const ENGINE = `
(function () {
  var CFG = window.__GAME_CONFIG__;
  var MODE = CFG.camera;
  var KEY = {};
  var state = null;
  var audioCtx = null;

  function beep(freq, dur, type, gain) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      var o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = type || 'square'; o.frequency.value = freq;
      g.gain.value = gain || 0.04;
      o.connect(g); g.connect(audioCtx.destination);
      o.start();
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + (dur || 0.1));
      o.stop(audioCtx.currentTime + (dur || 0.1));
    } catch (e) {}
  }

  // ---------- 场景 ----------
  var P = CFG.palette;
  var scene = new THREE.Scene();
  scene.background = new THREE.Color(P.sky);
  if (MODE !== 'side') scene.fog = new THREE.Fog(P.fog, 18, 55);

  var renderer = new THREE.WebGLRenderer({ antialias: CFG.stylized !== 'voxel' });
  if (CFG.stylized === 'voxel') renderer.setPixelRatio(0.55); // 低分辨率 = 体素像素感
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.getElementById('view').appendChild(renderer.domElement);

  var hemi = new THREE.HemisphereLight(0xffffff, P.ground, 0.9);
  scene.add(hemi);
  var sun = new THREE.DirectionalLight(0xffffff, 0.7);
  sun.position.set(8, 14, 6);
  scene.add(sun);

  var BOUND = 26;
  var ground = new THREE.Mesh(
    new THREE.BoxGeometry(60, 1, 60),
    new THREE.MeshLambertMaterial({ color: P.ground })
  );
  ground.position.y = -0.5;
  scene.add(ground);

  // 网格地标（像素/低多边形氛围）
  var grid = new THREE.GridHelper(60, 30, P.groundAlt, P.groundAlt);
  grid.position.y = 0.01;
  scene.add(grid);

  // 障碍体素
  var obstacles = [];
  var obMat = new THREE.MeshLambertMaterial({ color: P.obstacle });
  for (var i = 0; i < 14; i++) {
    var w = 1 + Math.random() * 2.4, h = 1 + Math.random() * 2.6;
    var ob = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), obMat);
    var ox = (Math.random() - 0.5) * 40, oz = (Math.random() - 0.5) * 40;
    if (MODE === 'side') { ob.position.set(ox, h / 2, 0); }
    else { ob.position.set(ox, h / 2, oz); }
    scene.add(ob);
    obstacles.push({ mesh: ob, hw: w / 2, h: h });
  }

  // ---------- 玩家 ----------
  var playerMat = new THREE.MeshLambertMaterial({ color: P.player });
  var player = new THREE.Group();
  var body = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.5), playerMat);
  body.position.y = 0.75;
  var head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), playerMat);
  head.position.y = 1.45;
  player.add(body); player.add(head);
  scene.add(player);
  window.__player = { get pos() { return { x: pos.x, y: pos.y, z: pos.z }; }, get yaw() { return yaw; } }; // 供测试/调试读取

  var pos = { x: 0, y: 0, z: 0 };
  if (MODE === 'side') pos.z = 0;
  var vel = { x: 0, y: 0, z: 0 };
  var yaw = 0, onGround = true, hurtCd = 0, elapsed = 0;

  // ---------- 相机 ----------
  var camera;
  if (MODE === 'top-down' || MODE === 'side' || MODE === 'iso') {
    camera = new THREE.OrthographicCamera(-14, 14, 8.5, -8.5, 0.1, 200);
  } else {
    camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 200);
  }
  function placeCamera() {
    if (MODE === 'top-down') {
      camera.position.set(pos.x, 24, pos.z + 0.01); camera.up.set(0, 0, -1); camera.lookAt(pos.x, 0, pos.z);
    } else if (MODE === 'iso') {
      camera.position.set(pos.x + 12, 16, pos.z + 12); camera.lookAt(pos.x, 0, pos.z);
    } else if (MODE === 'side') {
      camera.position.set(pos.x, 4.5, 16); camera.up.set(0, 1, 0); camera.lookAt(pos.x, 3, 0);
    } else if (MODE === 'fp') {
      camera.position.set(pos.x, pos.y + 1.6, pos.z);
      camera.lookAt(pos.x + Math.sin(yaw) * 4, pos.y + 1.5, pos.z + Math.cos(yaw) * 4);
    } else { // tp
      camera.position.set(pos.x - Math.sin(yaw) * 6, pos.y + 4.2, pos.z - Math.cos(yaw) * 6);
      camera.lookAt(pos.x, pos.y + 1.4, pos.z);
    }
  }

  // ---------- 收集品 / 敌人 ----------
  var collectMat = new THREE.MeshLambertMaterial({ color: P.collect, emissive: P.collect, emissiveIntensity: 0.35 });
  var collectibles = [];
  for (var c = 0; c < CFG.goalCount; c++) {
    var cm = new THREE.Mesh(new THREE.OctahedronGeometry(0.42), collectMat);
    var cx = (Math.random() - 0.5) * 44, cz = (Math.random() - 0.5) * 44;
    if (MODE === 'side') { cm.position.set(cx, 1.2 + Math.random() * 2, 0); }
    else { cm.position.set(cx, 1.0, cz); }
    scene.add(cm);
    collectibles.push(cm);
  }

  var enemyMat = new THREE.MeshLambertMaterial({ color: P.enemy });
  var enemies = [];
  for (var e = 0; e < CFG.enemyCount; e++) {
    var em = new THREE.Group();
    var eb = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 0.9), enemyMat);
    eb.position.y = 0.55;
    var eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.1), new THREE.MeshBasicMaterial({ color: P.sky }));
    eyeL.position.set(-0.18, 0.75, 0.46);
    var eyeR = eyeL.clone(); eyeR.position.x = 0.18;
    em.add(eb); em.add(eyeL); em.add(eyeR);
    var ex = (Math.random() - 0.5) * 36, ez = (Math.random() - 0.5) * 36;
    em.position.set(MODE === 'side' ? ex : ex, 0, MODE === 'side' ? 0 : ez);
    em.userData = { ax: ex, az: ez, dx: (Math.random() - 0.5) * 8, dz: (Math.random() - 0.5) * 8, phase: Math.random() * 6.28 };
    scene.add(em);
    enemies.push(em);
  }

  // ---------- 弹 ----------
  var shots = [];
  function shoot() {
    var s = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 6), new THREE.MeshBasicMaterial({ color: P.accent }));
    s.position.set(pos.x, pos.y + 1.2, pos.z);
    s.userData = { vx: Math.sin(yaw) * 16, vz: Math.cos(yaw) * 16, life: 1.6 };
    if (MODE === 'side') { s.userData.vx = (player.scale.x >= 0 ? 1 : -1) * 16; s.userData.vz = 0; }
    scene.add(s); shots.push(s);
    beep(660, 0.06, 'square', 0.03);
  }

  // ---------- 输入 ----------
  window.addEventListener('keydown', function (e) {
    KEY[e.code] = true;
    if (e.code === 'Space') e.preventDefault();
    if (e.code === 'KeyF') shoot();
  });
  window.addEventListener('keyup', function (e) { KEY[e.code] = false; });

  // ---------- HUD ----------
  var elGoal = document.getElementById('hud-goal');
  var elTime = document.getElementById('hud-time');
  var elStats = document.getElementById('hud-stats');
  var elBar = document.getElementById('hp-bar');
  function renderHud() {
    var got = CFG.goalCount - collectibles.length;
    elGoal.textContent = CFG.names.collect + ' ' + got + ' / ' + CFG.goalCount;
    elTime.textContent = elapsed.toFixed(1) + 's';
    var hpPct = Math.max(0, state.hp) / state.maxHp * 100;
    elBar.style.width = hpPct + '%';
  }
  (function renderStats() {
    elStats.innerHTML = (CFG.stats || []).map(function (s) {
      return '<div class="stat"><span class="nm">' + s.name + '</span><span class="bar"><i style="width:' + Math.max(4, Math.min(100, s.value)) + '%"></i></span></div>';
    }).join('');
  })();

  // ---------- 流程 ----------
  var overlay = document.getElementById('overlay');
  function showOverlay(kind, html) {
    overlay.hidden = false;
    overlay.className = 'overlay ' + kind;
    overlay.innerHTML = html;
  }
  function start() {
    state = { hp: 100, maxHp: 100, won: false, dead: false, started: true };
    elapsed = 0;
    overlay.hidden = true;
    beep(440, 0.08); setTimeout(function () { beep(660, 0.1); }, 90);
  }
  function restart() { location.reload(); }
  window.__restart = restart;

  function win() {
    if (state.won) return;
    state.won = true;
    beep(523, 0.12); setTimeout(function () { beep(659, 0.12); }, 120); setTimeout(function () { beep(784, 0.2); }, 240);
    showOverlay('win', '<h1>通关</h1><p>' + CFG.names.collect + '已集齐 · 用时 ' + elapsed.toFixed(1) + ' 秒</p><button onclick="__restart()">再来一局</button>');
  }
  function lose() {
    if (state.dead) return;
    state.dead = true;
    beep(196, 0.3, 'sawtooth');
    showOverlay('lose', '<h1>倒下了</h1><p>' + CFG.names.enemy + '把你击倒了 · 已收集 ' + (CFG.goalCount - collectibles.length) + ' / ' + CFG.goalCount + '</p><button onclick="__restart()">再试一次</button>');
  }

  document.getElementById('btn-start').addEventListener('click', start);

  // ---------- 主循环 ----------
  var clock = new THREE.Clock();
  function damage(dirX, dirZ) {
    if (hurtCd > 0) return;
    state.hp -= 25; hurtCd = 1;
    vel.x += dirX * 7; vel.z += dirZ * 7;
    beep(150, 0.15, 'sawtooth');
    if (state.hp <= 0) lose();
  }

  function step() {
    requestAnimationFrame(step);
    var dt = Math.min(0.05, clock.getDelta());
    if (!state || !state.started || state.won || state.dead) { renderer.render(scene, camera); return; }
    elapsed += dt;
    hurtCd = Math.max(0, hurtCd - dt);

    // 移动（按相机模式区分运动学）
    var SP = CFG.moveSpeed;
    if (MODE === 'side') {
      var mv = (KEY['KeyD'] ? 1 : 0) - (KEY['KeyA'] ? 1 : 0);
      vel.x = mv * SP;
      if (KEY['Space'] && onGround) { vel.y = 8.5; onGround = false; beep(330, 0.05); }
      if (mv) player.scale.x = mv;
    } else if (MODE === 'top-down' || MODE === 'iso') {
      var mx = (KEY['KeyD'] ? 1 : 0) - (KEY['KeyA'] ? 1 : 0);
      var mz = (KEY['KeyS'] ? 1 : 0) - (KEY['KeyW'] ? 1 : 0);
      var len = Math.hypot(mx, mz) || 1;
      vel.x = mx / len * SP; vel.z = mz / len * SP;
      if (mx || mz) yaw = Math.atan2(mx, mz);
      if (KEY['Space'] && onGround) { vel.y = 8; onGround = false; }
    } else { // fp / tp：坦克式
      var fwd = (KEY['KeyW'] ? 1 : 0) - (KEY['KeyS'] ? 1 : 0);
      var turn = (KEY['KeyD'] ? 1 : 0) - (KEY['KeyA'] ? 1 : 0);
      yaw -= turn * 2.4 * dt;
      vel.x = Math.sin(yaw) * fwd * SP;
      vel.z = Math.cos(yaw) * fwd * SP;
      if (KEY['Space'] && onGround) { vel.y = 8; onGround = false; beep(330, 0.05); }
    }

    // 重力 + 地面
    vel.y -= 22 * dt;
    pos.x += vel.x * dt; pos.y += vel.y * dt; pos.z += vel.z * dt;
    var floor = 0;
    for (var oi = 0; oi < obstacles.length; oi++) {
      var ob = obstacles[oi];
      if (Math.abs(pos.x - ob.mesh.position.x) < ob.hw + 0.35 && Math.abs(pos.z - ob.mesh.position.z) < ob.hw + 0.35) {
        if (pos.y < ob.h && pos.y + 0.1 >= ob.h - vel.y * dt) { floor = ob.h; }
      }
    }
    if (pos.y <= floor) { pos.y = floor; vel.y = 0; onGround = true; }
    pos.x = Math.max(-BOUND, Math.min(BOUND, pos.x));
    pos.z = Math.max(-BOUND, Math.min(BOUND, pos.z));
    player.position.set(pos.x, pos.y, pos.z);
    player.rotation.y = yaw + Math.PI;
    player.visible = !(hurtCd > 0 && Math.floor(elapsed * 12) % 2 === 0);

    // 相机
    placeCamera();

    // 收集品旋转浮动 + 拾取
    for (var ci = collectibles.length - 1; ci >= 0; ci--) {
      var cm = collectibles[ci];
      cm.rotation.y += dt * 2.2;
      cm.position.y += Math.sin(elapsed * 3 + ci) * dt * 0.6;
      var dd = Math.hypot(pos.x - cm.position.x, pos.z - cm.position.z);
      var dy = Math.abs(pos.y + 1 - cm.position.y);
      if (dd < 1.15 && dy < 1.6) {
        scene.remove(cm); collectibles.splice(ci, 1);
        beep(880, 0.08, 'triangle', 0.05);
        if (!collectibles.length) win();
      }
    }

    // 敌人巡逻 + 接触
    for (var ei = 0; ei < enemies.length; ei++) {
      var en = enemies[ei]; if (!en.visible) continue;
      var ud = en.userData; ud.phase += dt;
      var nx = ud.ax + Math.sin(ud.phase * 0.6) * Math.abs(ud.dx);
      var nz = ud.az + Math.cos(ud.phase * 0.5) * Math.abs(ud.dz);
      en.rotation.y = Math.atan2(nx - en.position.x, nz - en.position.z || 0.001);
      en.position.x = MODE === 'side' ? nx : nx;
      en.position.z = MODE === 'side' ? 0 : nz;
      var de = Math.hypot(pos.x - en.position.x, pos.z - en.position.z);
      if (de < 1.1) {
        if (vel.y < -2 && pos.y > 0.8) { // 踩踏
          scene.remove(en); en.visible = false; vel.y = 7;
          beep(520, 0.08, 'square', 0.05);
        } else {
          damage((pos.x - en.position.x) / (de || 1), (pos.z - en.position.z) / (de || 1));
        }
      }
    }

    // 弹
    for (var si = shots.length - 1; si >= 0; si--) {
      var sh = shots[si];
      sh.position.x += sh.userData.vx * dt;
      sh.position.z += sh.userData.vz * dt;
      sh.userData.life -= dt;
      var hit = false;
      for (var ej = 0; ej < enemies.length; ej++) {
        var en2 = enemies[ej]; if (!en2.visible) continue;
        if (Math.hypot(sh.position.x - en2.position.x, sh.position.z - en2.position.z) < 0.9) {
          scene.remove(en2); en2.visible = false; hit = true;
          beep(300, 0.1, 'square', 0.05);
          break;
        }
      }
      if (hit || sh.userData.life <= 0 || Math.abs(sh.position.x) > BOUND + 4 || Math.abs(sh.position.z) > BOUND + 4) {
        scene.remove(sh); shots.splice(si, 1);
      }
    }

    renderHud();
    renderer.render(scene, camera);
  }
  step();

  window.addEventListener('resize', function () {
    if (camera.isPerspectiveCamera) { camera.aspect = window.innerWidth / window.innerHeight; }
    else { camera.left = -14; camera.right = 14; camera.top = 8.5; camera.bottom = -8.5; }
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
})();
`;

export function buildGameHtml(config) {
  const c = {
    title: '戏造原型',
    intro: '',
    camera: 'tp',
    stylized: 'plain',
    palette: { sky: '#87a6c4', fog: '#a8bcd0', ground: '#7a9b5e', groundAlt: '#6b8a52', player: '#e8dfc8', enemy: '#b3402a', collect: '#e8b34a', accent: '#b3402a', obstacle: '#8c8373' },
    stats: [],
    names: { player: '旅者', enemy: '怨影', collect: '记忆碎片' },
    goalCount: 6,
    enemyCount: 4,
    moveSpeed: 7,
    controlsText: 'W / S 前进后退 · A / D 转向（或移动） · Space 跳跃 · F 发射',
    ...config,
  };
  const t = escHtml(String(c.title).replace(/[<>&]/g, ''));
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%;overflow:hidden;background:#111}
#view{position:fixed;inset:0}
.hud{position:fixed;inset:0;pointer-events:none;font-family:system-ui,"PingFang SC","Microsoft YaHei",sans-serif;color:#fff}
.hud-stats{position:absolute;top:14px;left:16px;display:flex;flex-direction:column;gap:7px;min-width:170px}
.stat{background:rgba(0,0,0,.42);border:1px solid rgba(255,255,255,.16);border-radius:3px;padding:5px 9px}
.stat .nm{display:block;font-size:11px;letter-spacing:.12em;color:#e8dfc8;margin-bottom:3px}
.stat .bar{display:block;height:4px;background:rgba(255,255,255,.18)}
.stat .bar i{display:block;height:100%;background:#e8b34a}
.hud-right{position:absolute;top:14px;right:16px;text-align:right;font-size:14px}
.hud-right div{background:rgba(0,0,0,.42);border:1px solid rgba(255,255,255,.16);border-radius:3px;padding:5px 11px;margin-bottom:7px;letter-spacing:.06em}
#hud-hp{position:absolute;bottom:18px;left:50%;transform:translateX(-50%);width:min(340px,60vw);background:rgba(0,0,0,.42);border:1px solid rgba(255,255,255,.16);border-radius:3px;padding:6px 10px}
#hud-hp .lbl{font-size:11px;letter-spacing:.2em;color:#e8dfc8;margin-bottom:4px}
#hp-track{height:6px;background:rgba(255,255,255,.18)}
#hp-bar{height:100%;width:100%;background:#b3402a;transition:width .15s}
.hud-tip{position:absolute;bottom:18px;left:16px;font-size:12px;color:rgba(255,255,255,.72);letter-spacing:.06em}
.overlay{position:fixed;inset:0;background:rgba(8,8,10,.82);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;font-family:system-ui,"PingFang SC",sans-serif;color:#f5efe6;text-align:center;z-index:5}
.overlay[hidden]{display:none}
.overlay.win{background:rgba(20,40,24,.88)}
.overlay.lose{background:rgba(48,16,12,.88)}
.overlay h1{font-size:34px;letter-spacing:.3em;font-weight:700}
.overlay p{font-size:15px;color:rgba(245,239,230,.8);max-width:520px;line-height:1.9}
.overlay .intro{font-size:14px;color:rgba(245,239,230,.62);white-space:pre-wrap}
.overlay button{font:15px/1 system-ui,"PingFang SC",sans-serif;letter-spacing:.2em;background:#b3402a;color:#fff;border:none;border-radius:2px;padding:13px 34px;cursor:pointer}
.overlay button:hover{background:#93321f}
.overlay .keys{font-size:13px;color:rgba(245,239,230,.55);letter-spacing:.1em}
</style>
</head>
<body>
<div id="view"></div>
<div class="hud">
  <div class="hud-stats" id="hud-stats"></div>
  <div class="hud-right"><div id="hud-goal"></div><div id="hud-time">0.0s</div></div>
  <div id="hud-hp"><div class="lbl">HP</div><div id="hp-track"><div id="hp-bar"></div></div></div>
  <div class="hud-tip">${t} · ${escHtml(c.controlsText)}</div>
</div>
<div class="overlay" id="overlay">
  <h1>${t}</h1>
  <p class="intro">${escHtml(c.intro)}</p>
  <p>收集全部「${escHtml(c.names.collect)}」，躲开或消灭「${escHtml(c.names.enemy)}」。<br>踩到头顶可以击溃它们，按 F 发射能量弹。</p>
  <span class="keys">${escHtml(c.controlsText)}</span>
  <button id="btn-start">开始游戏</button>
</div>
<script src="./three.min.js"><\/script>
<script>
window.__GAME_CONFIG__ = ${jsonEmbed(c)};
${ENGINE}
<\/script>
</body>
</html>`;
}
