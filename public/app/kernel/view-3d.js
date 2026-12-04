/*! story2game 3D 视图适配器（three.js r128）：读取 sim.state 渲染世界。
 * 依赖：先加载 three.min.js 与 kernel.js。S2G.createView3D({ state, world, container }) → { render(state, fx), resize(), dispose() } */
(function () {
  'use strict';
  var S2G = globalThis.S2G;

  S2G.createView3D = function (opts) {
    var world = opts.world, container = opts.container;
    var P = opts.state.palette;
    var persp = world.perspective;
    var voxel = world.stylized === 'voxel';

    var scene = new THREE.Scene();
    scene.background = new THREE.Color(P.sky);
    scene.fog = new THREE.Fog(P.fog, 18, 78);
    var renderer = new THREE.WebGLRenderer({ antialias: !voxel });
    renderer.setPixelRatio(voxel ? 0.5 : Math.min(window.devicePixelRatio || 1, 2));
    container.appendChild(renderer.domElement);

    var camera = new THREE.PerspectiveCamera(60, 1, 0.1, 400);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x808080, 0.95));
    var sun = new THREE.DirectionalLight(0xffffff, 0.6);
    sun.position.set(10, 18, 8);
    scene.add(sun);

    var b = world.bounds;
    var groundMat = new THREE.MeshLambertMaterial({ color: P.ground });
    var ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), groundMat);
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);
    var grid = new THREE.GridHelper(b * 2, Math.min(120, b * 2), P.grid, P.grid);
    grid.position.y = 0.01;
    scene.add(grid);
    var wallMat = new THREE.MeshLambertMaterial({ color: P.wall, transparent: true, opacity: 0.85 });
    [[0, -b, b * 2 + 0.4, 0.3], [0, b, b * 2 + 0.4, 0.3], [-b, 0, 0.3, b * 2 + 0.4], [b, 0, 0.3, b * 2 + 0.4]].forEach(function (w) {
      var m = new THREE.Mesh(new THREE.BoxGeometry(w[2], 0.6, w[3]), wallMat);
      m.position.set(w[0], 0.3, w[1]);
      scene.add(m);
    });

    // ---------- 实体网格 ----------
    var records = {}, geoCache = {}, matCache = {};
    var visorMat = new THREE.MeshBasicMaterial({ color: 0x1b1b22 });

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
      var key = e.color + (e.emissive ? '|e' : '');
      if (!matCache[key]) {
        matCache[key] = new THREE.MeshLambertMaterial({ color: e.color, emissive: e.emissive ? e.color : 0x000000, emissiveIntensity: 0.5 });
      }
      return matCache[key];
    }
    function keyOf(e) { return e.shape + '|' + e.w.toFixed(2) + '|' + e.h.toFixed(2) + '|' + e.d.toFixed(2) + '|' + e.r.toFixed(2) + '|' + e.color + '|' + e.emissive; }
    function yOffset(e) {
      if (e.shape === 'sphere' || e.shape === 'octa') return e.r;
      if (e.shape === 'cone' || e.shape === 'cyl') return e.h / 2;
      return e.h / 2;
    }
    function build(e) {
      var group = new THREE.Group();
      var mesh = new THREE.Mesh(geometryFor(e), materialFor(e));
      group.add(mesh);
      // 面朝标记：让玩家能看出角色朝向（实心障碍物不加）
      if (e.shape === 'box' && !e.solid && e.h >= 0.6) {
        var visor = new THREE.Mesh(new THREE.BoxGeometry(Math.min(e.w * 0.6, 0.5), Math.min(e.h * 0.18, 0.18), 0.06), visorMat);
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
        var p = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), mat);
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
        camera.lookAt(px, py + 1.3, pz + 1.5);
      }
      camera.updateProjectionMatrix();
    }

    function syncPalette() {
      if (scene.background.getHexString() !== P.sky.slice(1)) scene.background.set(P.sky);
      if (scene.fog.color.getHexString() !== P.fog.slice(1)) scene.fog.color.set(P.fog);
      if (groundMat.color.getHexString() !== P.ground.slice(1)) groundMat.color.set(P.ground);
      if (wallMat.color.getHexString() !== P.wall.slice(1)) wallMat.color.set(P.wall);
    }

    function render(s, fxList) {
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
        if (u.life <= 0) { scene.remove(pt); particles.splice(p, 1); continue; }
        u.vy -= 9 * s.dt;
        pt.position.x += u.vx * s.dt; pt.position.y += u.vy * s.dt; pt.position.z += u.vz * s.dt;
        pt.material.opacity = Math.min(1, u.life * 2.5);
      }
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
      if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
    }
    resize();
    return { render: render, resize: resize, dispose: dispose };
  };
})();
