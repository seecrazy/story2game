/*! story2game 2D 视图适配器（Canvas 2D）：俯视 / 横版。依赖先加载 kernel.js。
 * S2G.createView2D({ state, world, container }) → { render(state, fx), resize(), dispose() } */
(function () {
  'use strict';
  var S2G = globalThis.S2G;

  S2G.createView2D = function (opts) {
    var world = opts.world, container = opts.container;
    var P = opts.state.palette;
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
      var r = Math.max(0, ((n >> 16) & 255) - 40), gr = Math.max(0, ((n >> 8) & 255) - 40), bl = Math.max(0, (n & 255) - 40);
      return 'rgb(' + r + ',' + gr + ',' + bl + ')';
    }

    // 相机（以玩家为中心）；y 是横版镜头的上移量：玩家爬到高处时跟着抬
    var cam = { x: 0, z: 0, y: 0 };
    function sx(s, x) { return canvas.width / 2 + (x - cam.x) * U; }
    function syTop(s, z) { return canvas.height / 2 - (z - cam.z) * U; }
    // 横版地面线放在约 2/3 高度：下面是地层，上面留给跳跃与平台（贴底会让动作挤在一条缝里）
    function groundY() { return Math.floor(canvas.height * 0.66) + cam.y * U; }
    function sySide(s, y) { return groundY() - y * U; }

    function drawBackground(s) {
      var grad = g.createLinearGradient(0, 0, 0, canvas.height);
      grad.addColorStop(0, P.sky);
      grad.addColorStop(1, P.fog);
      g.fillStyle = grad;
      g.fillRect(0, 0, canvas.width, canvas.height);
      if (side) {
        g.fillStyle = P.ground;
        g.fillRect(0, groundY(), canvas.width, canvas.height - groundY() + 2);
        g.fillStyle = darker(P.ground);   // 表层土：一条略深的边，勾出地平线
        g.fillRect(0, groundY(), canvas.width, 7);
        g.strokeStyle = P.grid; g.lineWidth = 1;
        for (var x = -world.bounds; x <= world.bounds; x += 2) {
          var px = Math.round(sx(s, x)) + 0.5;
          g.beginPath(); g.moveTo(px, groundY()); g.lineTo(px, canvas.height); g.stroke();
        }
        // 边界墙
        g.fillStyle = P.wall;
        g.fillRect(sx(s, -world.bounds) - 6, 0, 6, canvas.height);
        g.fillRect(sx(s, world.bounds), 0, 6, canvas.height);
      } else {
        // 俯视：场地之外整体压暗。天空色的留白会让人误以为是另一块可走区域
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
    }

    // 玩家描边：俯视 / 横版里玩家只是个小方块，白边让视线一上来就能找到自己
    function outline(x, y, w, h) {
      g.lineWidth = 2;
      g.strokeStyle = 'rgba(255, 250, 240, 0.92)';
      g.strokeRect(x - 1.5, y - 1.5, w + 3, h + 3);
    }

    function drawEntity(s, e) {
      var color = e.color;
      var solid = e.solid;
      if (side) {
        var x = sx(s, e.x), bottom = sySide(s, e.y);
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

    function render(s, fxList) {
      var p = s.player;
      if (p) { cam.x = p.x; cam.z = p.z; cam.y = Math.max(0, (p.y || 0) - 3); } else { cam.x = 0; cam.z = 0; cam.y = 0; }
      g.imageSmoothingEnabled = !pixel;
      drawBackground(s);
      var list = s.entities.slice();
      if (!side) list.sort(function (a, b) { return a.z - b.z; });  // 远的先画
      for (var i = 0; i < list.length; i++) drawEntity(s, list[i]);
      if (fxList && fxList.length) drawFx(fxList);
    }
    function dispose() {
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    }
    resize();
    return { render: render, resize: resize, dispose: dispose };
  };
})();
