/*! story2game 3D 视图适配器（three.js r128）：读取 sim.state 渲染世界。
 * 场景美术由 world.palette + world.mood 驱动：全景背景板（天空渐变 / 天体 / 分层远山剪影，
 * 山色按雾色做大气透视）、参数化浓雾与光色温、径向渐隐地面、氛围粒子——设计案的美术方向
 * 在这里落地，而不是靠 LLM 画贴图。
 * 依赖：先加载 three.min.js 与 kernel.js。S2G.createView3D({ state, world, container }) → { render(state, fx), resize(), dispose() } */
(function () {
  'use strict';
  var S2G = globalThis.S2G;

  // ---------- 颜色小工具（hex ↔ rgb ↔ 混合） ----------
  function rgbOf(hex) {
    var m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(String(hex || ''));   // 8 位忽略 alpha
    if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
    var s = /^#([0-9a-f]{3})$/i.exec(String(hex || ''));                   // 3 位展开
    if (s) return [parseInt(s[1][0] + s[1][0], 16), parseInt(s[1][1] + s[1][1], 16), parseInt(s[1][2] + s[1][2], 16)];
    var r = /^rgb\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\)$/.exec(String(hex || ''));   // rgb() 串（shade/mix 的返回值）
    if (r) return [+r[1], +r[2], +r[3]];
    return [136, 136, 136];
  }
  function css(r, g, b) { return 'rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ')'; }
  function mix(a, b, t) {
    var A = rgbOf(a), B = rgbOf(b);
    return css(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
  }
  function shade(hex, k) { var c = rgbOf(hex); return css(c[0] * k, c[1] * k, c[2] * k); }

  /** 周期性山脊线（u∈[0,1) 首尾相接，可无缝环绕）：三角波 + 正弦叠出峰棱 */
  function ridgePath(rand, samples) {
    var harm = [];
    for (var k = 0; k < 3; k++) harm.push({ f: 1 + Math.floor(rand() * 5), a: 0.45 + rand() * 0.55, p: rand() });
    var out = new Float32Array(samples);
    for (var i = 0; i < samples; i++) {
      var u = i / samples, v = 0, sum = 0;
      for (var j = 0; j < harm.length; j++) {
        var h = harm[j], ph = (u * h.f + h.p) % 1;
        v += h.a * (1 - Math.abs(ph * 2 - 1));   // 三角波：山脊棱线
        sum += h.a;
      }
      out[i] = v / sum;                            // 归一化到 0~1
    }
    return out;
  }
  var RIDGE_SAMPLES = 512;

  // 粒子气质表：颜色 / 尺寸 / 数量 / 运动模式 / 混合
  var PARTICLES = {
    motes:  { color: '#f2ecd8', size: 0.34, count: 64, rise: 0.25, sway: 0.9, additive: true },
    petals: { color: '#f2b8c6', size: 0.68, count: 44, rise: -0.55, sway: 1.6, additive: false },
    embers: { color: '#ffb35c', size: 0.44, count: 60, rise: 0.75, sway: 0.7, additive: true },
    snow:   { color: '#ffffff', size: 0.40, count: 70, rise: -0.7, sway: 0.5, additive: false },
  };

  S2G.createView3D = function (opts) {
    var world = opts.world, container = opts.container;
    var P = opts.state.palette;
    var M = S2G.normalizeMood(world.mood);
    var persp = world.perspective;
    var voxel = world.stylized === 'voxel';

    var scene = new THREE.Scene();
    scene.background = new THREE.Color(P.sky);
    var camera = new THREE.PerspectiveCamera(60, 1, 0.1, 400);
    var renderer = new THREE.WebGLRenderer({ antialias: !voxel });
    renderer.setPixelRatio(voxel ? 0.5 : Math.min(window.devicePixelRatio || 1, 2));
    container.appendChild(renderer.domElement);

    // ---------- 光照：色温（冷峻↔暖柔）与强度由 mood 决定 ----------
    var hemi = new THREE.HemisphereLight(0xffffff, 0x808080, 1);
    var sun = new THREE.DirectionalLight(0xffffff, 0.6);
    function applyLights() {
      hemi.color.setStyle(mix('#b8cce0', '#ffe6c2', M.warm));
      hemi.groundColor.setStyle(shade(P.ground, 0.5));
      hemi.intensity = 0.5 + M.light * 0.45;
      sun.color.setStyle(mix('#cfe0f0', '#ffd9a8', M.warm));
      sun.intensity = 0.25 + M.light * 0.75;
    }
    applyLights();
    sun.position.set(10, 18, 8);
    scene.add(hemi);
    scene.add(sun);

    // ---------- 全景背景板：天空渐变 + 天体 + 分层远山（墨色由雾色晕开） ----------
    var BW = 2048, BH = 1024;
    var board = document.createElement('canvas');
    board.width = BW; board.height = BH;
    var boardTex = new THREE.CanvasTexture(board);
    boardTex.wrapS = THREE.RepeatWrapping;
    var CY_R = 180, CY_H = 120;
    var boardMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(CY_R, CY_R, CY_H, 48, 1, true),
      new THREE.MeshBasicMaterial({ map: boardTex, side: THREE.BackSide, fog: false, depthWrite: false })
    );
    // 板面下移让地平线落在低仰角：tp 相机俯视，取景上缘只到地平线上 ~12°，
    // 天空元素必须画在贴图低空带（f≈0.63~0.78）才进画面（见 drawBoard 注释）
    boardMesh.position.y = 34;
    boardMesh.renderOrder = -1;
    scene.add(boardMesh);

    function drawBoard() {
      var g = board.getContext('2d');
      // 地平线色吃 warm：治愈相位（warm 高）向天色提亮，恐怖相位压沉——低空带是俯视相机
      // 唯一可见的天空，相位差异主要在这条带上读出来
      var horizon = mix(P.fog, P.sky, 0.3 + 0.25 * M.warm);
      // 天空：顶部 sky → 地平线 horizon。地平线放 f=0.72（世界 y≈7，tp 取景内）：
      // 相机俯视时可见的天空带只有地平线上 ~20 板高，天体与山都要挤进这条低空带。
      // 天空亮度吃 mood.light：恐怖相位（light 低）整条天空带压沉，治愈相位明亮
      var skyTop = shade(P.sky, 0.5 + 0.5 * M.light);
      var grad = g.createLinearGradient(0, 0, 0, BH * 0.72);
      grad.addColorStop(0, skyTop);
      grad.addColorStop(0.6, mix(skyTop, horizon, 0.35));  // 亮段拉长：可见低空带不至于一整条都沉
      grad.addColorStop(1, horizon);
      g.fillStyle = grad;
      g.fillRect(0, 0, BW, BH * 0.72);
      // 地平线以下：雾色铺满（与场景雾、地面边缘融合）
      g.fillStyle = P.fog;
      g.fillRect(0, BH * 0.72, BW, BH * 0.28);
      // 天体（画在山后）：月为清冷盘，日为暖晕。cy 放 f≈0.63（tp 取景中部偏上）；
      // cx 按视角取相机实际朝向的方位（圆柱 u=0 对应 +z，tp 相机永远朝 +z——
      // 固定画在 u=0.63 的话天体在相机背后，永远进不了画面）
      if (M.celestial === 'moon' || M.celestial === 'sun') {
        var AZIMUTH_U = { fp: 0.07, tp: 0.07, iso: 0.66, side: 0.44, 'top-down': 0.07 };
        var cx = BW * (AZIMUTH_U[persp] != null ? AZIMUTH_U[persp] : 0.07), cy = BH * 0.63, r = M.celestial === 'sun' ? 74 : 46;
        var halo = g.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 5);
        halo.addColorStop(0, M.celestial === 'sun' ? 'rgba(255, 224, 150, 0.9)' : 'rgba(240, 238, 225, 0.55)');
        halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
        g.fillStyle = halo;
        g.fillRect(cx - r * 5, cy - r * 5, r * 10, r * 10);
        // 日盘提饱和、月盘勾雾色边：宣纸亮天上淡色盘几乎不可读（走查实测）
        g.fillStyle = M.celestial === 'sun' ? '#ffd97e' : '#f6f3e6';
        g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
        if (M.celestial === 'moon') {
          g.strokeStyle = mix(P.fog, '#10131a', 0.45);
          g.globalAlpha = 0.55; g.lineWidth = 5;
          g.beginPath(); g.arc(cx, cy, r + 2.5, 0, Math.PI * 2); g.stroke();
          g.globalAlpha = 1;
        }
      }
      // 远山：由远及近，颜色从地平线色渐次加深（大气透视）；墨色吃 warm——暖场景淡而轻，冷场景重而沉
      var n = M.mountains | 0;
      if (n > 0) {
        var ink = mix(shade(P.fog, 0.85), P.sky, 0.12 * M.warm);   // 雾色加深打底：山体永远深于天带，剪影可读
        var seedBase2 = 0;
        for (var c = 0; c < 6; c++) seedBase2 += rgbOf(P.sky)[c % 3] * (c + 1) + rgbOf(P.fog)[(c + 1) % 3];
        for (var i = 0; i < n; i++) {
          var far = i / Math.max(1, n - 1);               // 0=最近 1=最远
          var rand = S2G.mulberry32((seedBase2 + i * 7919) | 0);
          var ridge = ridgePath(rand, RIDGE_SAMPLES);
          var baseY = BH * (0.78 - 0.02 * (1 - far));     // 近层山脚略低（更近），山根沉进雾里
          var amp = BH * (0.12 - 0.05 * far);             // 近层更高，峰顶压在 f≈0.66 低空带内
          g.fillStyle = mix(ink, horizon, 0.1 + 0.85 * far * far);   // 远层按平方收敛：浓雾小视口下层差仍可读
          g.globalAlpha = 0.82 + 0.18 * far;
          g.beginPath();
          g.moveTo(0, BH);
          for (var s = 0; s <= RIDGE_SAMPLES; s++) {
            var u = s / RIDGE_SAMPLES;
            g.lineTo(u * BW, baseY - ridge[s % RIDGE_SAMPLES] * amp);
          }
          g.lineTo(BW, BH);
          g.closePath();
          g.fill();
        }
        g.globalAlpha = 1;
        // 山脚雾带：把山根晕回雾色，避免硬边（拉宽渐变，过渡更柔）
        var mist = g.createLinearGradient(0, BH * 0.66, 0, BH * 0.82);
        mist.addColorStop(0, 'rgba(0,0,0,0)');
        mist.addColorStop(1, P.fog);
        g.fillStyle = mist;
        g.fillRect(0, BH * 0.66, BW, BH * 0.16);
      }
      boardTex.needsUpdate = true;
    }
    drawBoard();

    // ---------- 雾：浓度由 mood.fog 决定（水墨云雾调高，近景清晰） ----------
    // 近/远锚点以「相机到玩家的基距 D」为基准：俯视/等距/横版的相机离玩家 20~28 单位，
    // 若沿用第三人称的锚点，高雾值会把整个可玩区域蒙灰（玩家自己都泡在雾里）。
    var CAM_DIST = { fp: 0, tp: 9, 'top-down': 28, iso: 26, side: 19.5 };
    var camBase = CAM_DIST[persp] != null ? CAM_DIST[persp] : CAM_DIST.tp;
    scene.fog = new THREE.Fog(P.fog, 1, 2);
    function applyFog() {
      scene.fog.near = camBase + 12 - 9 * M.fog;
      scene.fog.far = camBase + 110 - 80 * M.fog;
    }
    applyFog();

    // ---------- 地面：径向渐隐（中心 ground → 边缘雾色）；像素风保留网格 ----------
    var b = world.bounds;
    var groundCanvas = document.createElement('canvas');
    groundCanvas.width = groundCanvas.height = 512;
    var groundTex = new THREE.CanvasTexture(groundCanvas);
    function drawGround() {
      var g = groundCanvas.getContext('2d');
      // 地面亮度吃 mood.light：恐怖相位压沉，治愈相位明亮（背景板同口径）
      var gd = shade(P.ground, 0.5 + 0.5 * M.light);
      if (voxel) {
        g.fillStyle = gd;
        g.fillRect(0, 0, 512, 512);
      } else {
        var rad = g.createRadialGradient(256, 256, 40, 256, 256, 362);
        rad.addColorStop(0, gd);
        rad.addColorStop(0.62, mix(gd, P.fog, 0.35));
        rad.addColorStop(1, P.fog);
        g.fillStyle = rad;
        g.fillRect(0, 0, 512, 512);
      }
      groundTex.needsUpdate = true;
    }
    drawGround();
    // plain 地面用无光照材质：径向纹理的边缘就是纯雾色，与背景板 / 场景雾逐像素一致，
    // 不会因 Lambert 光照染色在地平线拉出色带；像素风保持 Lambert + 网格的直观调试感
    var groundMat = voxel ? new THREE.MeshLambertMaterial({ color: P.ground }) : new THREE.MeshBasicMaterial({ map: groundTex });
    var ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), groundMat);
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);
    var grid = null;
    if (voxel) {
      grid = new THREE.GridHelper(b * 2, Math.min(120, b * 2), P.grid, P.grid);
      grid.position.y = 0.01;
      scene.add(grid);
    }
    // 边界：雾墙（低透明度，提示不可通行而不抢戏）
    var wallMat = new THREE.MeshLambertMaterial({ color: 0x888888, transparent: true, opacity: 0.3 });
    function applyWalls() { wallMat.color.setStyle(mix(P.wall, P.fog, 0.55)); }
    applyWalls();
    var wallMeshes = [];
    [[0, -b, b * 2 + 0.4, 0.3], [0, b, b * 2 + 0.4, 0.3], [-b, 0, 0.3, b * 2 + 0.4], [b, 0, 0.3, b * 2 + 0.4]].forEach(function (w) {
      var m = new THREE.Mesh(new THREE.BoxGeometry(w[2], 0.6, w[3]), wallMat);
      m.position.set(w[0], 0.3, w[1]);
      scene.add(m);
      wallMeshes.push(m);
    });

    // ---------- 氛围粒子：跟随玩家的活动云（萤尘 / 花瓣 / 余烬 / 落雪） ----------
    var particlePts = null, particleData = null, particleConf = null;
    var PR = 34;   // 粒子活动半径（世界单位）
    function buildParticles() {
      if (particlePts) { scene.remove(particlePts); particlePts.geometry.dispose(); particlePts.material.dispose(); }
      var kind = PARTICLES[M.particles];
      if (!kind) return;
      particleConf = kind;
      var N = kind.count;
      var geo = new THREE.BufferGeometry();
      var pos = new Float32Array(N * 3);
      particleData = [];
      var rand = S2G.mulberry32(0x5EED);
      for (var i = 0; i < N; i++) {
        particleData.push({
          bx: (rand() * 2 - 1) * PR, by: 0.3 + rand() * 13, bz: (rand() * 2 - 1) * PR,
          ph: rand() * Math.PI * 2, sp: 0.6 + rand() * 0.8,
        });
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      var dot = document.createElement('canvas');
      dot.width = dot.height = 32;
      var dg = dot.getContext('2d');
      var dr = dg.createRadialGradient(16, 16, 1, 16, 16, 15);
      dr.addColorStop(0, 'rgba(255,255,255,1)');
      dr.addColorStop(0.5, 'rgba(255,255,255,0.55)');
      dr.addColorStop(1, 'rgba(255,255,255,0)');
      dg.fillStyle = dr;
      dg.fillRect(0, 0, 32, 32);
      var mat = new THREE.PointsMaterial({
        map: new THREE.CanvasTexture(dot), color: kind.color, size: kind.size,
        transparent: true, opacity: 0.6, depthWrite: false,
        blending: kind.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      particlePts = new THREE.Points(geo, mat);
      particlePts.frustumCulled = false;
      scene.add(particlePts);
    }
    buildParticles();
    function wrapAround(v, center) {
      var range = PR * 2;
      var rel = ((v - center) % range + range) % range;   // 折到 [0, range)
      return center + rel - range / 2;                     // 再居中到 ±range/2
    }
    function updateParticles(s) {
      if (!particlePts) return;
      var t = s.t, p = s.player;
      var cx = p ? p.x : 0, cz = p ? p.z : 0;
      var attr = particlePts.geometry.attributes.position;
      for (var i = 0; i < particleData.length; i++) {
        var d = particleData[i];
        var y = d.by + t * particleConf.rise * d.sp;
        y = 0.3 + ((y - 0.3) % 13 + 13) % 13;   // 垂直循环
        var x = wrapAround(d.bx + Math.sin(t * 0.4 * d.sp + d.ph) * particleConf.sway * 2, cx);
        var z = wrapAround(d.bz + Math.cos(t * 0.3 * d.sp + d.ph) * particleConf.sway, cz);
        attr.setXYZ(i, x, y, z);
      }
      attr.needsUpdate = true;
    }

    // ---------- 实体网格 ----------
    var records = {}, geoCache = {}, matCache = {};
    var visorMat = new THREE.MeshBasicMaterial({ color: 0x1b1b22 });
    // 接地暗斑（接触阴影）：贴在实体脚下的柔边圆片，给无光照阴影的实体以落地感
    var shadowTex = null, shadowMat = null, shadowGeo = new THREE.PlaneGeometry(1, 1);
    function ensureShadowRes() {
      if (shadowTex) return;
      var c = document.createElement('canvas');
      c.width = c.height = 64;
      var sg = c.getContext('2d');
      var rg = sg.createRadialGradient(32, 32, 4, 32, 32, 30);
      rg.addColorStop(0, 'rgba(10, 12, 10, 0.55)');
      rg.addColorStop(1, 'rgba(10, 12, 10, 0)');
      sg.fillStyle = rg;
      sg.fillRect(0, 0, 64, 64);
      shadowTex = new THREE.CanvasTexture(c);
      shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false });
    }

    function geometryFor(e) {
      var key = e.shape + '|' + e.w.toFixed(2) + '|' + e.h.toFixed(2) + '|' + e.d.toFixed(2) + '|' + e.r.toFixed(2);
      if (!geoCache[key]) {
        var g;
        if (e.shape === 'sphere') g = new THREE.SphereGeometry(e.r, 14, 10);
        else if (e.shape === 'octa') g = new THREE.OctahedronGeometry(e.r);
        else if (e.shape === 'cone') g = new THREE.ConeGeometry(e.r, e.h, 14);
        else if (e.shape === 'cyl') g = new THREE.CylinderGeometry(e.r, e.r, e.h, 14);
        else g = new THREE.BoxGeometry(e.w, e.h, e.d);
        geoCache[key] = g;
      }
      return geoCache[key];
    }
    function materialFor(e) {
      // 材质吃一点雾色（发光体也收敛两成饱和）：实体与场景同一大气里，不再「默认材质」直出。
      // 缓存键带上 P.fog——运行时改雾色会换一套材质，旧材质在 themeKey 变化时统一释放。
      var key = e.color + (e.emissive ? '|e' : '') + '|' + P.fog;
      if (!matCache[key]) {
        var tinted = mix(e.color, P.fog, e.emissive ? 0.12 : 0.1);
        matCache[key] = new THREE.MeshLambertMaterial({ color: tinted, emissive: e.emissive ? tinted : 0x000000, emissiveIntensity: 0.5 });
      }
      return matCache[key];
    }
    function disposeMatCache() {
      for (var k in matCache) matCache[k].dispose();
      matCache = {};
    }
    function keyOf(e) { return e.shape + '|' + e.w.toFixed(2) + '|' + e.h.toFixed(2) + '|' + e.d.toFixed(2) + '|' + e.r.toFixed(2) + '|' + e.color + '|' + e.emissive + '|' + P.fog; }
    function yOffset(e) {
      if (e.shape === 'sphere' || e.shape === 'octa') return e.r;
      if (e.shape === 'cone' || e.shape === 'cyl') return e.h / 2;
      return e.h / 2;
    }
    // 面朝标记与特效共用一只单位盒（按需缩放）——重建/高频生成不再各自 new 几何
    var unitBox = new THREE.BoxGeometry(1, 1, 1);
    function build(e) {
      var group = new THREE.Group();
      var mesh = new THREE.Mesh(geometryFor(e), materialFor(e));
      group.add(mesh);
      // 接地暗斑：非发光体贴一片柔边阴影（发光的收集物悬空发光，不需要）
      if (!e.emissive) {
        ensureShadowRes();
        var sh = new THREE.Mesh(shadowGeo, shadowMat);
        var rad = e.shape === 'box' || e.shape === 'cyl' || e.shape === 'cone' ? Math.max(e.w, e.d, e.r * 2) : e.r * 2;
        sh.scale.set(Math.max(rad * 1.7, 0.6), Math.max(rad * 1.7, 0.6), 1);
        sh.rotation.x = -Math.PI / 2;
        sh.position.y = -yOffset(e) + 0.02;
        group.add(sh);
      }
      // 面朝标记：让玩家能看出角色朝向（实心障碍物不加）
      if (e.shape === 'box' && !e.solid && e.h >= 0.6) {
        var visor = new THREE.Mesh(unitBox, visorMat);
        visor.scale.set(Math.min(e.w * 0.6, 0.5), Math.min(e.h * 0.18, 0.18), 0.06);
        visor.position.set(0, e.h * 0.22, e.d / 2 + 0.03);
        group.add(visor);
      }
      scene.add(group);
      return group;
    }

    // ---------- 特效粒子 ----------
    var particles = [];

    function spawnFx(f) {
      var n = f.type === 'ring' ? 12 : 8;
      for (var i = 0; i < n; i++) {
        var mat = new THREE.MeshBasicMaterial({ color: f.color, transparent: true });
        var p = new THREE.Mesh(unitBox, mat);
        p.scale.set(0.14, 0.14, 0.14);
        var a = (i / n) * Math.PI * 2;
        var sp = f.type === 'spark' ? 5 : 3;
        p.position.set(f.x, f.y, f.z);
        p.userData = { vx: Math.cos(a) * sp, vy: 2 + Math.random() * 3, vz: Math.sin(a) * sp, life: 0.55 };
        scene.add(p);
        particles.push(p);
      }
    }

    // ---------- 相机 ----------
    function placeCamera(s) {
      var p = s.player, px = 0, py = 0, pz = 0, f = 0, pitch = 0;
      if (p) { px = p.x; py = p.y; pz = p.z; f = p.face || 0; pitch = p.pitch || 0; }
      var sh = s.shake;
      var jx = sh ? (Math.random() - 0.5) * sh : 0, jy = sh ? (Math.random() - 0.5) * sh : 0;
      if (persp === 'fp') {
        camera.fov = 72;
        camera.position.set(px, py + 1.55 + jy, pz);
        camera.lookAt(px + Math.sin(f) * 6, py + 1.5 + Math.sin(pitch) * 6, pz + Math.cos(f) * 6);
      } else if (persp === 'top-down') {
        camera.fov = 45;
        camera.position.set(px + jx, 24 + jy, pz + 13);
        camera.lookAt(px, 0, pz);
      } else if (persp === 'iso') {
        camera.fov = 36;
        camera.position.set(px + 15 + jx, 16 + jy, pz + 15);
        camera.lookAt(px, 0, pz);
      } else if (persp === 'side') {
        camera.fov = 50;
        camera.position.set(px + jx, py + 2.6 + jy, 19);
        camera.lookAt(px, py + 2.2, 0);
      } else {
        camera.fov = 60;
        camera.position.set(px + jx, py + 4.6 + jy, pz - 7.2);
        camera.lookAt(px, py + 2.2, pz + 1.5);   // 俯角收敛 ~5°：地平线上留出天体与远山的取景带
      }
      camera.updateProjectionMatrix();
    }

    var themeKey = '';
    // ---------- 运行时氛围切换：恐怖与治愈交替的承载 ----------
    // 游戏代码改 ctx.world.mood（改字段或整体替换都行），视图每帧对比（0.01 量化防抖），
    // 变了就重应用：雾距 / 粒子即时换，背景板（天体 / 远山 / 墨色）与光色并入 themeKey 统一重画。
    function moodKeyOf(m) {
      return Math.round(m.fog * 100) + '|' + Math.round(m.light * 100) + '|' + Math.round(m.warm * 100)
        + '|' + m.celestial + '|' + m.mountains + '|' + m.particles;
    }
    var moodKey = moodKeyOf(M);
    function syncMood() {
      var src = S2G.normalizeMood(world.mood);   // 运行时写入也钳制：坏值不炸渲染
      var key = moodKeyOf(src);
      if (key === moodKey) return;
      moodKey = key;
      M = src;
      applyFog();
      buildParticles();
    }
    function syncPalette() {
      if (scene.background.getHexString() !== P.sky.slice(1)) scene.background.set(P.sky);
      if (scene.fog.color.getHexString() !== P.fog.slice(1)) scene.fog.color.set(P.fog);
      // plain 地面用烘焙纹理（themeKey 变化时重画）；只有 voxel 纯色地面才直接改材质色
      if (voxel && groundMat.color.getHexString() !== P.ground.slice(1)) groundMat.color.set(P.ground);
      // 背景板 / 雾墙 / 光色烘焙了调色与氛围：色板或 mood 变化时重画（ctx.palette 与 ctx.world.mood 均可运行时改）
      var key = P.sky + P.fog + P.ground + P.wall + '|' + moodKey;
      if (key !== themeKey) {
        themeKey = key;
        drawBoard();
        drawGround();
        applyWalls();
        applyLights();
        disposeMatCache();   // 雾色变了，实体材质的调和底色也要换一套（旧材质在此统一释放）
      }
    }

    function render(s, fxList) {
      syncMood();
      syncPalette();
      var seen = {};
      var list = s.entities;
      for (var i = 0; i < list.length; i++) {
        var e = list[i];
        seen[e.id] = 1;
        var rec = records[e.id];
        if (!rec) rec = records[e.id] = { obj: build(e), key: keyOf(e) };
        else if (rec.key !== keyOf(e)) {
          scene.remove(rec.obj);
          rec.obj = build(e);
          rec.key = keyOf(e);
        }
        rec.obj.visible = !(persp === 'fp' && e === s.player);
        rec.obj.position.set(e.x, e.y + yOffset(e), e.z);
        if (e.rot) rec.obj.rotation.set(e.rot.x || 0, e.rot.y || 0, e.rot.z || 0);
        else rec.obj.rotation.set(0, e.face || 0, 0);
      }
      for (var id in records) {
        if (!seen[id]) { scene.remove(records[id].obj); delete records[id]; }
      }
      if (fxList) for (var k = 0; k < fxList.length; k++) spawnFx(fxList[k]);
      for (var p = particles.length - 1; p >= 0; p--) {
        var pt = particles[p], u = pt.userData;
        u.life -= s.dt;
        if (u.life <= 0) { scene.remove(pt); pt.material.dispose(); particles.splice(p, 1); continue; }
        u.vy -= 9 * s.dt;
        pt.position.x += u.vx * s.dt; pt.position.y += u.vy * s.dt; pt.position.z += u.vz * s.dt;
        pt.material.opacity = Math.min(1, u.life * 2.5);
      }
      updateParticles(s);
      placeCamera(s);
      renderer.render(scene, camera);
    }
    function resize() {
      var w = container.clientWidth || window.innerWidth, h = container.clientHeight || window.innerHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    function dispose() {
      renderer.dispose();
      boardTex.dispose();
      boardMesh.geometry.dispose();
      groundTex.dispose();
      ground.geometry.dispose();
      for (var w = 0; w < wallMeshes.length; w++) wallMeshes[w].geometry.dispose();
      if (grid) grid.geometry.dispose();
      wallMat.dispose();
      for (var p = particles.length - 1; p >= 0; p--) particles[p].material.dispose();
      unitBox.dispose();
      visorMat.dispose();
      disposeMatCache();
      for (var gk in geoCache) geoCache[gk].dispose();
      geoCache = {};
      if (shadowTex) { shadowTex.dispose(); shadowMat.dispose(); shadowGeo.dispose(); }
      if (particlePts) { particlePts.geometry.dispose(); particlePts.material.dispose(); }
      if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
    }

    resize();
    return { render: render, resize: resize, dispose: dispose };
  };
})();
