/*! story2game 2D 视图适配器（Canvas 2D）：俯视 / 横版。依赖先加载 kernel.js。
 * 横版背景由 world.palette + world.mood 驱动：天空渐变、天体、视差远山剪影（雾色大气透视）、
 * 氛围粒子与色温罩光；俯视角柔化场地并以飘尘点活。S2G.createView2D({ state, world, container })
 * → { render(state, fx), resize(), dispose() } */
(function () {
  'use strict';
  var S2G = globalThis.S2G;

  function rgbOf(hex) {
    var m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return [136, 136, 136];
    return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
  }
  function css(r, g, b) { return 'rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ')'; }
  function mix(a, b, t) {
    var A = rgbOf(a), B = rgbOf(b);
    return css(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
  }
  function shade(hex, k) { var c = rgbOf(hex); return css(c[0] * k, c[1] * k, c[2] * k); }

  /** 周期山脊（与 view-3d 同口径：三角波叠峰棱，u 首尾相接） */
  function ridgePath(rand, samples) {
    var harm = [];
    for (var k = 0; k < 3; k++) harm.push({ f: 1 + Math.floor(rand() * 5), a: 0.45 + rand() * 0.55, p: rand() });
    var out = new Float32Array(samples);
    for (var i = 0; i < samples; i++) {
      var u = i / samples, v = 0, sum = 0;
      for (var j = 0; j < harm.length; j++) {
        var h = harm[j], ph = (u * h.f + h.p) % 1;
        v += h.a * (1 - Math.abs(ph * 2 - 1));
        sum += h.a;
      }
      out[i] = v / sum;
    }
    return out;
  }

  // 粒子气质表（屏幕空间）：颜色 / 半径 / 数量 / 运动
  var PARTICLES = {
    motes:  { color: 'rgba(242, 236, 216, 0.66)', r: 1.6, count: 26, rise: -6, sway: 10 },
    petals: { color: 'rgba(242, 184, 198, 0.8)', r: 2.6, count: 18, rise: 16, sway: 26 },
    embers: { color: 'rgba(255, 179, 92, 0.75)', r: 1.4, count: 22, rise: -14, sway: 8 },
    snow:   { color: 'rgba(255, 255, 255, 0.78)', r: 1.9, count: 30, rise: 18, sway: 6 },
  };

  S2G.createView2D = function (opts) {
    var world = opts.world, container = opts.container;
    var P = opts.state.palette;
    var M = world.mood || { fog: 0.45, light: 0.7, warm: 0.5, celestial: 'none', mountains: 2, particles: 'motes' };
    var side = world.perspective === 'side';
    var pixel = world.stylized === 'voxel';
    var SCALE = pixel ? 3 : 1;          // 像素风：低分辨率内部分辨率 + 放大
    var U = 26;                        // 每世界单位对应像素

    var canvas = document.createElement('canvas');
    container.appendChild(canvas);
    var g = canvas.getContext('2d');
    var W = 0, H = 0, dpr = 1;

    function resize() {
      W = container.clientWidth || window.innerWidth;
      H = container.clientHeight || window.innerHeight;
      dpr = pixel ? 1 : Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(W * dpr / SCALE));
      canvas.height = Math.max(1, Math.floor(H * dpr / SCALE));
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.imageRendering = pixel ? 'pixelated' : 'auto';
    }

    function darker(hex) {
      var n = parseInt(hex.slice(1), 16);
      var r = Math.max(0, ((n >> 16) & 255) - 40), gr = Math.max(0, ((n >> 8) & 255) - 40), bl = Math.max(0, ((n & 255)) - 40);
      return 'rgb(' + r + ',' + gr + ',' + bl + ')';
    }

    // 相机（以玩家为中心）；y 是横版镜头的上移量：玩家爬到高处时跟着抬
    var cam = { x: 0, z: 0, y: 0 };
    function sx(s, x) { return canvas.width / 2 + (x - cam.x) * U; }
    function syTop(s, z) { return canvas.height / 2 - (z - cam.z) * U; }
    // 横版地面线放在约 2/3 高度：下面是地层，上面留给跳跃与平台（贴底会让动作挤在一条缝里）
    function groundY() { return Math.floor(canvas.height * 0.66) + cam.y * U; }
    function sySide(s, y) { return groundY() - y * U; }

    // ---------- 远山（横版）：视差 + 雾色大气透视，随 cam.x 缓移 ----------
    var ridges = null;
    function buildRidges() {
      ridges = [];
      var n = Math.max(0, Math.min(4, M.mountains | 0));
      var seed = 0;
      for (var c = 0; c < 6; c++) seed += rgbOf(P.sky)[c % 3] * (c + 1) + rgbOf(P.fog)[(c + 1) % 3];
      for (var i = 0; i < n; i++) {
        ridges.push({ path: ridgePath(S2G.mulberry32((seed + i * 7919) | 0), 256), par: 0.05 + i * 0.05, far: n <= 1 ? 1 : i / (n - 1) });
      }
    }
    function drawMountains() {
      if (!ridges.length) return;
      var horizon = mix(P.fog, P.sky, 0.3);
      // 墨色吃 warm：暖场景淡而轻，冷场景重而沉（与 view-3d 同公式）
      var ink = mix(shade(P.sky, 0.5 + 0.15 * (1 - M.warm)), P.fog, 0.2 + 0.08 * (1 - M.warm));
      var baseY = groundY() + 4;
      for (var i = 0; i < ridges.length; i++) {
        var L = ridges[i];
        var amp = Math.max(24, canvas.height * (0.26 - 0.1 * L.far));
        g.fillStyle = mix(ink, horizon, 0.12 + 0.78 * Math.pow(L.far, 0.75));
        g.beginPath();
        g.moveTo(0, baseY);
        var shift = cam.x * U * L.par;
        for (var px = 0; px <= canvas.width; px += 8) {
          var u = (px + shift) / (canvas.width * 1.4);
          var idx = Math.floor(((u % 1) + 1) % 1 * 256) % 256;
          g.lineTo(px, baseY - L.path[idx] * amp);
        }
        g.lineTo(canvas.width, baseY);
        g.closePath();
        g.fill();
      }
      // 山脚雾带：把山根晕回雾色（无远山则不画——室内/平原不该凭空多一条地平线雾）
      var mist = g.createLinearGradient(0, baseY - canvas.height * 0.1, 0, baseY);
      mist.addColorStop(0, 'rgba(0,0,0,0)');
      mist.addColorStop(1, P.fog);
      g.fillStyle = mist;
      g.fillRect(0, baseY - canvas.height * 0.1, canvas.width, canvas.height * 0.1);
    }

    // ---------- 氛围粒子（屏幕空间，循环飘） ----------
    var dots = null;
    function buildDots() {
      var kind = PARTICLES[M.particles];
      dots = kind ? { kind: kind, list: [] } : null;
      if (!dots) return;
      var rand = S2G.mulberry32(0x5EED);
      for (var i = 0; i < kind.count; i++) {
        dots.list.push({ x: rand(), y: rand(), ph: rand() * Math.PI * 2, sp: 0.5 + rand() });
      }
    }
    var dotT = 0;
    function drawDots(dt) {
      if (!dots) return;
      dotT += dt;
      var k = dots.kind, Wc = canvas.width, Hc = canvas.height;
      g.fillStyle = k.color;
      for (var i = 0; i < dots.list.length; i++) {
        var d = dots.list[i];
        var x = ((d.x + Math.sin(dotT * 0.14 * d.sp + d.ph) * k.sway / Wc) % 1 + 1) % 1;
        var y = ((d.y + dotT * k.rise * d.sp / Hc / 8) % 1 + 1) % 1;
        g.beginPath();
        g.arc(x * Wc, y * Hc, k.r * (pixel ? SCALE * 0.6 : 1), 0, Math.PI * 2);
        g.fill();
      }
    }

    function drawBackground(s) {
      var grad = g.createLinearGradient(0, 0, 0, canvas.height);
      if (side) {
        // 横版：天空 → 地平线 → 雾，远山与天体画在其上
        grad.addColorStop(0, P.sky);
        grad.addColorStop(0.62, mix(P.fog, P.sky, 0.3));
        grad.addColorStop(1, P.fog);
        g.fillStyle = grad;
        g.fillRect(0, 0, canvas.width, canvas.height);
        if (M.celestial === 'moon' || M.celestial === 'sun') {
          var cx = canvas.width * 0.72 - (cam.x * U * 0.02) % canvas.width, cy = canvas.height * 0.18;
          var r = M.celestial === 'sun' ? canvas.height * 0.055 : canvas.height * 0.034;
          var halo = g.createRadialGradient(cx, cy, r * 0.3, cx, cy, r * 4);
          halo.addColorStop(0, M.celestial === 'sun' ? 'rgba(255, 236, 190, 0.8)' : 'rgba(240, 238, 225, 0.45)');
          halo.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = halo;
          g.fillRect(cx - r * 4, cy - r * 4, r * 8, r * 8);
          g.fillStyle = M.celestial === 'sun' ? '#ffedc2' : '#f4f1e4';
          g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
        }
        drawMountains();
        // 地面向天色收两成、与背景的交界叠一条向上渐隐的雾——不再硬切
        var groundTint = mix(P.ground, P.sky, 0.18);
        g.fillStyle = groundTint;
        g.fillRect(0, groundY(), canvas.width, canvas.height - groundY() + 2);
        g.fillStyle = darker(P.ground);   // 表层土：一条略深的边，勾出地平线
        g.fillRect(0, groundY(), canvas.width, 7);
        var soften = g.createLinearGradient(0, groundY() - 12, 0, groundY());
        soften.addColorStop(0, 'rgba(0,0,0,0)');
        soften.addColorStop(1, P.fog);
        g.fillStyle = soften;
        g.fillRect(0, groundY() - 12, canvas.width, 12);
        // 地层竖纹：向雾色混一成半透明 + 逐根错位抖动，读作植被缝隙而不是栅栏
        g.strokeStyle = mix(P.grid, P.fog, 0.3); g.lineWidth = 1; g.globalAlpha = 0.5;
        for (var x = -world.bounds; x <= world.bounds; x += 2) {
          var jx2 = ((x * 2654435761) % 5 + 5) % 5 - 2;   // 确定性抖动（±2px）
          var px = Math.round(sx(s, x)) + 0.5 + jx2;
          g.beginPath(); g.moveTo(px, groundY()); g.lineTo(px, canvas.height); g.stroke();
        }
        g.globalAlpha = 1;
        // 边界墙：自下而上的雾色渐隐柱——标记不可通行，但不做生硬的实线
        function wallColumn(px0) {
          var wg = g.createLinearGradient(0, canvas.height * 0.25, 0, canvas.height);
          wg.addColorStop(0, 'rgba(0,0,0,0)');
          wg.addColorStop(1, P.wall);
          g.fillStyle = wg;
          g.fillRect(px0 - 6, 0, 6, canvas.height);
        }
        wallColumn(sx(s, -world.bounds));
        wallColumn(sx(s, world.bounds) + 6);
      } else {
        // 俯视：场地之外整体压暗。天空色的留白会让人误认为是另一块可走区域
        g.fillStyle = 'rgba(15, 13, 10, 0.6)';
        g.fillRect(0, 0, canvas.width, canvas.height);
        var x0 = sx(s, -world.bounds), y0 = syTop(s, world.bounds);
        var gw = world.bounds * 2 * U;
        g.fillStyle = 'rgba(0, 0, 0, 0.3)';   // 场地的落影，让场地从暗底上浮起来
        g.fillRect(x0 - 8, y0 - 5, gw + 16, gw + 14);
        g.fillStyle = P.ground;
        g.fillRect(x0, y0, gw, gw);
        g.strokeStyle = P.grid; g.lineWidth = 1;
        for (var i = -world.bounds; i <= world.bounds; i += 2) {
          var gx = Math.round(sx(s, i)) + 0.5, gy = Math.round(syTop(s, i)) + 0.5;
          g.beginPath(); g.moveTo(gx, y0); g.lineTo(gx, y0 + gw); g.stroke();
          g.beginPath(); g.moveTo(x0, gy); g.lineTo(x0 + gw, gy); g.stroke();
        }
        g.strokeStyle = P.wall; g.lineWidth = 4;
        g.strokeRect(x0, y0, gw, gw);
      }
      // 色温罩光：暖柔或冷峻的一层薄纱（克制的调色，不抢主体）
      if (M.warm > 0.55) {
        g.fillStyle = 'rgba(255, 214, 150, ' + ((M.warm - 0.55) * 0.16).toFixed(3) + ')';
        g.fillRect(0, 0, canvas.width, canvas.height);
      } else if (M.warm < 0.45) {
        g.fillStyle = 'rgba(138, 168, 208, ' + ((0.45 - M.warm) * 0.16).toFixed(3) + ')';
        g.fillRect(0, 0, canvas.width, canvas.height);
      }
    }

    // 玩家描边：俯视 / 横版里玩家只是个小方块，白边让视线一上来就能找到自己
    function outline(x, y, w, h) {
      g.lineWidth = 2;
      g.strokeStyle = 'rgba(255, 250, 240, 0.92)';
      g.strokeRect(x - 1.5, y - 1.5, w + 3, h + 3);
    }

    function drawEntity(s, e) {
      // 实体色吃一点雾（与 3D 材质同思路）：非发光体不再「默认原色」直出
      var color = e.emissive ? e.color : mix(e.color, P.fog, 0.08);
      var solid = e.solid;
      if (side) {
        var x = sx(s, e.x), bottom = sySide(s, e.y);
        // 接地暗斑：非发光体脚下的一枚柔边椭圆，给平面剪影以落地感
        if (!e.emissive) {
          var sw = Math.max(e.shape === 'sphere' || e.shape === 'octa' || e.shape === 'cyl' ? e.r : e.w / 2, 0.3) * U * 1.1;
          g.fillStyle = 'rgba(10, 12, 10, 0.26)';
          g.beginPath();
          g.ellipse(x, bottom + 2, sw, 3.2, 0, 0, Math.PI * 2);
          g.fill();
        }
        g.fillStyle = color;
        if (e.shape === 'sphere' || e.shape === 'octa' || e.shape === 'cyl') {
          var cy = bottom - e.r * U;
          g.beginPath(); g.arc(x, cy, e.r * U, 0, Math.PI * 2); g.fill();
          if (e.shape === 'octa') { g.fillStyle = darker(color); g.fillRect(x - 1, cy - e.r * U, 2, e.r * U * 2); }
        } else if (e.shape === 'cone') {
          g.beginPath(); g.moveTo(x, bottom - e.h * U); g.lineTo(x + e.r * U, bottom); g.lineTo(x - e.r * U, bottom); g.closePath(); g.fill();
        } else {
          g.fillRect(x - e.w * U / 2, bottom - e.h * U, e.w * U, e.h * U);
          if (e.kind === 'player') outline(x - e.w * U / 2, bottom - e.h * U, e.w * U, e.h * U);
          if (!solid && e.h >= 0.6) {   // 朝向标记
            g.fillStyle = '#1b1b22';
            g.fillRect(x + (e.face >= 0 ? 0 : -e.w * U * 0.3), bottom - e.h * U * 0.78, e.w * U * 0.3, e.h * U * 0.14);
          }
        }
        return;
      }
      var cx = sx(s, e.x), cy = syTop(s, e.z);
      g.fillStyle = color;
      if (e.shape === 'sphere' || e.shape === 'cyl') {
        g.beginPath(); g.arc(cx, cy, e.r * U, 0, Math.PI * 2); g.fill();
        if (e.kind === 'player') { g.lineWidth = 2; g.strokeStyle = '#fffaf0'; g.stroke(); }
      } else if (e.shape === 'octa') {
        g.beginPath(); g.moveTo(cx, cy - e.r * U); g.lineTo(cx + e.r * U, cy); g.lineTo(cx, cy + e.r * U); g.lineTo(cx - e.r * U, cy); g.closePath(); g.fill();
      } else if (e.shape === 'cone') {
        g.beginPath(); g.moveTo(cx + Math.sin(e.face || 0) * e.r * U, cy - Math.cos(e.face || 0) * e.r * U);
        g.lineTo(cx + Math.sin((e.face || 0) + 2.2) * e.r * U, cy - Math.cos((e.face || 0) + 2.2) * e.r * U);
        g.lineTo(cx + Math.sin((e.face || 0) - 2.2) * e.r * U, cy - Math.cos((e.face || 0) - 2.2) * e.r * U);
        g.closePath(); g.fill();
      } else {
        g.fillRect(cx - e.w * U / 2, cy - e.d * U / 2, e.w * U, e.d * U);
        if (e.kind === 'player') outline(cx - e.w * U / 2, cy - e.d * U / 2, e.w * U, e.d * U);
        if (!solid && e.h >= 0.6) {   // 朝向标记
          g.fillStyle = '#1b1b22';
          g.save(); g.translate(cx, cy); g.rotate(e.face || 0);
          g.fillRect(-e.w * U * 0.18, e.d * U * 0.28, e.w * U * 0.36, e.d * U * 0.2);
          g.restore();
        }
      }
      // 发光体的光晕
      if (e.emissive) {
        g.fillStyle = color; g.globalAlpha = 0.22;
        g.beginPath(); g.arc(cx, cy, (e.r || Math.max(e.w, e.d) / 2) * U * 1.9, 0, Math.PI * 2); g.fill();
        g.globalAlpha = 1;
      }
    }

    function drawFx(fxList) {
      for (var i = 0; i < fxList.length; i++) {
        var f = fxList[i];
        g.fillStyle = f.color; g.globalAlpha = 0.8;
        var cx = side ? 0 : sx(null, f.x), cy;
        if (side) { cx = sx(null, f.x); cy = sySide(null, f.y); }
        else cy = syTop(null, f.z);
        for (var k = 0; k < 8; k++) {
          var a = (k / 8) * Math.PI * 2, r = U * 0.5;
          g.fillRect(cx + Math.cos(a) * r - 3, cy + Math.sin(a) * r - 3, 6, 6);
        }
        g.globalAlpha = 1;
      }
    }

    buildRidges();
    buildDots();

    function render(s, fxList) {
      var p = s.player;
      if (p) { cam.x = p.x; cam.z = p.z; cam.y = Math.max(0, (p.y || 0) - 3); } else { cam.x = 0; cam.z = 0; cam.y = 0; }
      g.imageSmoothingEnabled = !pixel;
      drawBackground(s);
      var list = s.entities.slice();
      if (!side) list.sort(function (a, b) { return a.z - b.z; });  // 远的先画
      for (var i = 0; i < list.length; i++) drawEntity(s, list[i]);
      if (fxList && fxList.length) drawFx(fxList);
      drawDots(s.dt);
    }
    function dispose() {
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    }
    resize();
    return { render: render, resize: resize, dispose: dispose };
  };
})();
