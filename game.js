// かくれんぼ 本体：1台で交互に「隠れる → 懐中電灯で探す」を繰り返す。
(() => {
  'use strict';
  const GAME_ID = 'kakurenbo';
  const T = window.KAKURENBO_TUNE;
  const ERASERS = window.ERASER_TYPES;
  const COLORS = ['#e05a47', '#3f7fd1'];
  const NAMES = ['1P あか', '2P あお'];
  const SAVE_KEY = GAME_ID + ':lastSelect';
  const HISTORY_KEY = 'asobi:history';
  const $ = (s) => document.querySelector(s);
  const findType = (id) => ERASERS.find((e) => e.id === id) || ERASERS[0];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };

  const el = {
    stage: $('#stage'), gl: $('#gl'), fog: $('#fog'), stick: $('#stick'), fx: $('#fx'), banner: $('#banner'),
    cover: $('#cover'), coverBig: $('#coverBig'), coverText: $('#coverText'), select: $('#select'),
    phase: $('#phase'), timer: $('#timer'), score: [$('#score1'), $('#score2')],
    msg: $('#msg'), mainBtn: $('#mainBtn'), subBtn: $('#subBtn'), hubBtn: $('#hubBtn'),
  };

  // ---------------- 入口からのパラメータ ----------------
  const params = new URLSearchParams(location.search);
  const fromHub = params.has('hub') || params.has('e1') || params.has('opp');
  const hubUrl = (() => {
    const h = params.get('hub');
    if (!h) return null;
    try {
      const u = new URL(h, location.href);
      return u.origin === location.origin ? u.href : null; // よそのサイトへは飛ばさない
    } catch (e) { return null; }
  })();

  // ---------------- 状態 ----------------
  const S = {
    phase: 'select',
    picks: ['normal', 'normal'],
    opp: 'local',
    mode: 'normal',
    W: 1000, H: 640,
    objs: [],
    score: [0, 0],
    round: 0,
    hider: 0, // 隠れる人（0 or 1）
    chars: [],
    crumbs: [],
    time: 0,
    lastTick: 0,
    found: false,
    paused: false,
  };

  // ---------------- Three.js ----------------
  const renderer = new THREE.WebGLRenderer({ canvas: el.gl, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 3000);
  camera.up.set(0, 0, -1);
  scene.add(new THREE.AmbientLight(0xffffff, 0.62));
  const sun = new THREE.DirectionalLight(0xfff3df, 0.62);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  scene.add(sun); scene.add(sun.target);
  let world = new THREE.Group();
  scene.add(world);
  let view = { scale: 1, cw: 1, ch: 1 };
  const fogCtx = el.fog.getContext('2d');

  function resize() {
    const r = el.stage.getBoundingClientRect();
    const cw = Math.max(1, r.width), ch = Math.max(1, r.height);
    renderer.setSize(cw, ch, false);
    const dpr = renderer.getPixelRatio();
    el.fog.width = Math.round(cw * dpr); el.fog.height = Math.round(ch * dpr);
    const scale = Math.min(cw / (S.W + 40), ch / (S.H + 40));
    view = { scale, cw, ch, dpr };
    const hw = cw / scale / 2, hh = ch / scale / 2;
    camera.left = -hw; camera.right = hw; camera.top = hh; camera.bottom = -hh;
    camera.position.set(S.W / 2, 1500, S.H / 2);
    camera.lookAt(S.W / 2, 0, S.H / 2);
    camera.updateProjectionMatrix();
    sun.position.set(S.W / 2 - 350, 900, S.H / 2 - 450);
    sun.target.position.set(S.W / 2, 0, S.H / 2);
    const sc = sun.shadow.camera, m = Math.max(S.W, S.H) * 0.8;
    sc.left = -m; sc.right = m; sc.top = m; sc.bottom = -m; sc.near = 10; sc.far = 3000;
    sc.updateProjectionMatrix();
  }
  const toScreen = (x, y) => [(x - S.W / 2) * view.scale + view.cw / 2, (y - S.H / 2) * view.scale + view.ch / 2];

  // ---- 手描き風のテクスチャ ----
  function canvasTex(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 4;
    return t;
  }
  function wobbleLine(g, x1, y1, x2, y2, amp = 1.5) {
    const n = Math.max(2, Math.floor(Math.hypot(x2 - x1, y2 - y1) / 12));
    g.beginPath(); g.moveTo(x1, y1);
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      g.lineTo(x1 + (x2 - x1) * t + rand(-amp, amp), y1 + (y2 - y1) * t + rand(-amp, amp));
    }
    g.stroke();
  }
  function sketchRect(g, x, y, w, h, amp = 1.5) {
    wobbleLine(g, x, y, x + w, y, amp); wobbleLine(g, x + w, y, x + w, y + h, amp);
    wobbleLine(g, x + w, y + h, x, y + h, amp); wobbleLine(g, x, y + h, x, y, amp);
  }

  function deskTexture(W, H) {
    const k = 2;
    return canvasTex(W * k, H * k, (g, w, h) => {
      g.fillStyle = '#d8ae78'; g.fillRect(0, 0, w, h);
      // 木目
      for (let i = 0; i < 70; i++) {
        g.strokeStyle = `rgba(120,75,35,${rand(0.05, 0.16)})`; g.lineWidth = rand(1, 4);
        const y = rand(0, h);
        g.beginPath(); g.moveTo(0, y);
        for (let x = 0; x <= w; x += 40) g.lineTo(x, y + Math.sin(x / rand(80, 200)) * rand(2, 8));
        g.stroke();
      }
      // 鉛筆の落書き
      g.strokeStyle = 'rgba(60,60,70,0.45)'; g.lineWidth = 2.2; g.lineCap = 'round';
      g.font = `${46 * k / 2}px Yomogi, sans-serif`; g.fillStyle = 'rgba(60,60,70,0.4)';
      const words = ['あいうえお', 'もういいかい', 'まーだだよ', '★', 'さんすう', 'ねむい', '1+1=2', 'すき', 'おにごっこ'];
      for (let i = 0; i < 14; i++) {
        const x = rand(30, w - 160), y = rand(40, h - 40), kind = i % 4;
        g.save(); g.translate(x, y); g.rotate(rand(-0.4, 0.4));
        if (kind === 0) g.fillText(words[(Math.random() * words.length) | 0], 0, 0);
        else if (kind === 1) { // 星
          g.beginPath();
          for (let j = 0; j <= 10; j++) { const r = j % 2 ? 14 : 34; const a = j * Math.PI / 5 - Math.PI / 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
          g.stroke();
        } else if (kind === 2) { // にこにこ顔
          g.beginPath(); g.arc(0, 0, 30, 0, Math.PI * 2); g.stroke();
          g.beginPath(); g.arc(-10, -8, 3, 0, Math.PI * 2); g.arc(10, -8, 3, 0, Math.PI * 2); g.fill();
          g.beginPath(); g.arc(0, 4, 15, 0.2, Math.PI - 0.2); g.stroke();
        } else { // ぐるぐる
          g.beginPath();
          for (let a = 0; a < 18; a += 0.2) g.lineTo(Math.cos(a) * a * 2.2, Math.sin(a) * a * 2.2);
          g.stroke();
        }
        g.restore();
      }
    });
  }

  // 文房具の定義（大きさは机の単位）。tall＝光をさえぎる、low＝下にもぐれる
  const OBJ_DEFS = [
    { kind: 'case', name: 'ふでばこ', w: 230, h: 82, height: 56, tall: true },
    { kind: 'case', name: 'ふでばこ', w: 210, h: 76, height: 52, tall: true },
    { kind: 'note', name: 'こくご', w: 250, h: 180, height: 6, tall: false },
    { kind: 'note', name: 'さんすう', w: 240, h: 175, height: 6, tall: false },
    { kind: 'sharpener', name: 'えんぴつ\nけずり', w: 86, h: 86, height: 90, tall: true },
    { kind: 'glue', name: 'のり', w: 58, h: 58, height: 100, tall: true },
    { kind: 'book', name: 'じしょ', w: 150, h: 110, height: 70, tall: true },
  ];
  const CASE_COLORS = ['#6aa0d8', '#e6a23c', '#8bc06a', '#d77fb0', '#9b86d6'];

  function layoutObjects(W, H) {
    const cx = W / 2, cy = H / 2;
    for (let attempt = 0; attempt < 300; attempt++) {
      const objs = [];
      let ok = true;
      for (const d of OBJ_DEFS) {
        let placed = false;
        for (let k = 0; k < 120 && !placed; k++) {
          const rot = d.kind !== 'note' && Math.random() < 0.5;
          const w = rot ? d.h : d.w, h = rot ? d.w : d.h;
          const m = 24;
          if (w > W - 2 * m || h > H - 2 * m) continue;
          const o = { ...d, w, h, x: rand(m, W - m - w), y: rand(m, H - m - h) };
          // 開始地点のまわりはあける
          const nx = clamp(cx, o.x, o.x + w), ny = clamp(cy, o.y, o.y + h);
          if (Math.hypot(nx - cx, ny - cy) < T.startClear) continue;
          const g = T.passGap;
          if (objs.some((p) => o.x < p.x + p.w + g && o.x + w + g > p.x && o.y < p.y + p.h + g && o.y + h + g > p.y)) continue;
          objs.push(o); placed = true;
        }
        if (!placed) { ok = false; break; }
      }
      if (ok) return objs;
    }
    return [];
  }

  function topLabel(o, color) {
    const k = 3;
    return canvasTex(Math.round(o.w * k), Math.round(o.h * k), (g, w, h) => {
      const vertical = o.h > o.w * 1.3;
      if (o.kind === 'note') {
        g.fillStyle = '#fbfaf4'; g.fillRect(0, 0, w, h);
        g.strokeStyle = '#b8cde6'; g.lineWidth = 2;
        for (let y = 26; y < h; y += 26) wobbleLine(g, 8, y, w - 8, y, 0.6);
        g.fillStyle = color; g.fillRect(0, 0, 18, h);
        g.fillStyle = '#fff'; g.fillRect(w * 0.25, h * 0.18, w * 0.55, h * 0.24);
        g.strokeStyle = '#444'; g.lineWidth = 3; sketchRect(g, w * 0.25, h * 0.18, w * 0.55, h * 0.24, 1.2);
        g.fillStyle = '#333'; g.font = `${h * 0.15}px Yomogi, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(o.name, w * 0.525, h * 0.30);
      } else {
        g.fillStyle = color; g.fillRect(0, 0, w, h);
        g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(0, 0, w, h * 0.3);
        g.save();
        g.restore();
        const light = new THREE.Color(color).getHSL({}).l > 0.75;
        g.fillStyle = light ? 'rgba(60,60,60,0.85)' : 'rgba(255,255,255,0.92)';
        g.textAlign = 'center'; g.textBaseline = 'middle';
        const lines = o.name.split('\n');
        if (vertical) { // 縦書き：1文字ずつ下へ並べる
          const chars = [...o.name.replace('\n', '')];
          const fs = Math.min(w * 0.55, (h * 0.85) / chars.length);
          g.font = `bold ${fs}px Yomogi, sans-serif`;
          chars.forEach((ch, i) => g.fillText(ch, w / 2, h / 2 + (i - (chars.length - 1) / 2) * fs * 1.05));
        } else {
          const longest = Math.max(...lines.map((l) => l.length));
          const fs = Math.min((h * 0.8) / lines.length, (w * 0.9) / (longest + 0.5));
          g.font = `bold ${fs}px Yomogi, sans-serif`;
          lines.forEach((l, i) => g.fillText(l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * fs * 1.1));
        }
      }
      g.strokeStyle = 'rgba(40,40,40,0.85)'; g.lineWidth = 4; sketchRect(g, 3, 3, w - 6, h - 6, 2);
    });
  }

  function addOutline(mesh) {
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), new THREE.LineBasicMaterial({ color: 0x2b2b2b }));
    mesh.add(e);
  }

  function buildWorld() {
    scene.remove(world);
    world.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) [].concat(o.material).forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); }); });
    world = new THREE.Group();
    scene.add(world);
    const { W, H } = S;
    // 机
    const deskGeo = new THREE.BoxGeometry(W, 30, H);
    const deskTop = new THREE.MeshLambertMaterial({ map: deskTexture(W, H) });
    const deskSide = new THREE.MeshLambertMaterial({ color: 0x9c7346 });
    const desk = new THREE.Mesh(deskGeo, [deskSide, deskSide, deskTop, deskSide, deskSide, deskSide]);
    desk.position.set(W / 2, -15, H / 2);
    desk.receiveShadow = true;
    addOutline(desk);
    world.add(desk);
    // 文房具
    S.objs.forEach((o, i) => {
      const color = o.kind === 'case' ? CASE_COLORS[(Math.random() * CASE_COLORS.length) | 0]
        : o.kind === 'note' ? (i % 2 ? '#e07b5f' : '#5fa3e0')
          : o.kind === 'sharpener' ? '#f2c84b' : o.kind === 'glue' ? '#f4efe2' : '#7a5c9e';
      const side = new THREE.MeshLambertMaterial({ color: new THREE.Color(color).multiplyScalar(0.8), transparent: o.kind === 'note' });
      const top = new THREE.MeshLambertMaterial({ map: topLabel(o, color), transparent: o.kind === 'note' });
      const geo = new THREE.BoxGeometry(o.w, o.height, o.h);
      const mesh = new THREE.Mesh(geo, [side, side, top, side, side, side]);
      mesh.position.set(o.x + o.w / 2, o.kind === 'note' ? o.height / 2 + 30 : o.height / 2, o.y + o.h / 2);
      mesh.castShadow = true; mesh.receiveShadow = true;
      if (o.kind !== 'note') addOutline(mesh);
      o.mesh = mesh; o.mats = [side, top];
      world.add(mesh);
      if (o.kind === 'note') {
        // ノートは消しゴムの上に浮かせて「下にもぐれる」ことを見せる（角に消しゴムの支え）
        const legMat = new THREE.MeshLambertMaterial({ color: 0xf1f1f1 });
        [[0, 0], [1, 0], [0, 1], [1, 1]].forEach(([a, b]) => {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(18, 30, 12), legMat);
          leg.position.set(o.x + 10 + a * (o.w - 20), 15, o.y + 7 + b * (o.h - 14));
          leg.castShadow = true; addOutline(leg);
          world.add(leg);
        });
      }
    });
  }

  // ---- キャラ（顔つきの消しゴム） ----
  function faceTexture(type, color, idx) {
    const k = 4;
    return canvasTex(type.w * k, type.h * k, (g, w, h) => {
      g.save(); g.scale(k, k); g.translate(type.w / 2, type.h / 2);
      g.fillStyle = color; g.fillRect(-type.w / 2, -type.h / 2, type.w, type.h);
      window.drawEraserDeco(g, type, 1);
      // 顔（進む向き＝右側）
      const ex = type.w / 2 - Math.min(16, type.w * 0.22), ey = type.h * 0.2;
      g.fillStyle = '#fff';
      g.beginPath(); g.ellipse(ex, -ey, 5.5, 6.5, 0, 0, Math.PI * 2); g.ellipse(ex, ey, 5.5, 6.5, 0, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#222'; g.lineWidth = 1.2; g.stroke();
      g.fillStyle = '#222';
      g.beginPath(); g.arc(ex + 2, -ey, 2.6, 0, Math.PI * 2); g.arc(ex + 2, ey, 2.6, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#222'; g.lineWidth = 1.6;
      g.beginPath(); g.arc(ex - 8, 0, 4, -Math.PI / 2 + 0.4, Math.PI / 2 - 0.4, false); g.stroke();
      g.fillStyle = 'rgba(255,120,120,0.55)';
      g.beginPath(); g.arc(ex - 5, -ey - 6, 3, 0, Math.PI * 2); g.arc(ex - 5, ey + 6, 3, 0, Math.PI * 2); g.fill();
      g.restore();
      g.strokeStyle = 'rgba(30,30,30,0.9)'; g.lineWidth = 5; sketchRect(g, 3, 3, w - 6, h - 6, 2);
      g.fillStyle = 'rgba(255,255,255,0.9)'; g.font = `bold ${h * 0.34}px Yomogi, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.save(); g.translate(w * 0.28, h / 2); g.rotate(Math.PI / 2); g.fillText(idx === 0 ? '1P' : '2P', 0, 0); g.restore();
    });
  }

  function makeChar(idx) {
    const type = findType(S.picks[idx]);
    const color = COLORS[idx];
    const st = type.stats;
    const geo = new THREE.BoxGeometry(type.w, 24, type.h);
    const side = new THREE.MeshLambertMaterial({ color: new THREE.Color(color).multiplyScalar(0.82) });
    const top = new THREE.MeshLambertMaterial({ map: faceTexture(type, color, idx) });
    const mesh = new THREE.Mesh(geo, [side, side, top, side, side, side]);
    mesh.castShadow = true;
    addOutline(mesh);
    const holder = new THREE.Group();
    holder.add(mesh);
    world.add(holder);
    return {
      idx, type, color, holder, mesh,
      x: S.W / 2, y: S.H / 2, a: -Math.PI / 2, vx: 0, vy: 0,
      r: (type.w + type.h) / 4,
      speed: T.baseSpeed * T.speedBySlide[st.slide],
      turn: T.turnByWeight[st.weight],
      bounce: T.bounceByBounce[st.bounce],
      walk: 0, stepAcc: 0, crumbAcc: 0, squash: 0,
    };
  }

  // ---------------- 当たり判定・見える判定 ----------------
  const tallObjs = () => S.objs.filter((o) => o.tall);
  const notes = () => S.objs.filter((o) => !o.tall);
  const inside = (x, y, o, pad = 0) => x > o.x - pad && x < o.x + o.w + pad && y > o.y - pad && y < o.y + o.h + pad;

  function collide(c) {
    let bumped = false;
    for (const o of tallObjs()) {
      let nx = clamp(c.x, o.x, o.x + o.w), ny = clamp(c.y, o.y, o.y + o.h);
      let dx = c.x - nx, dy = c.y - ny;
      const d2 = dx * dx + dy * dy;
      if (d2 < c.r * c.r) {
        let d = Math.sqrt(d2);
        if (d < 1e-4) { // 中心が中に入った：一番近い辺から外へ出す
          const opts = [[c.x - o.x, -1, 0], [o.x + o.w - c.x, 1, 0], [c.y - o.y, 0, -1], [o.y + o.h - c.y, 0, 1]].sort((a, b) => a[0] - b[0]);
          dx = opts[0][1]; dy = opts[0][2]; d = 1;
          if (dx) nx = dx < 0 ? o.x : o.x + o.w;
          if (dy) ny = dy < 0 ? o.y : o.y + o.h;
        }
        c.x = nx + (dx / d) * c.r;
        c.y = ny + (dy / d) * c.r;
        // 跳ね返り
        const nX = dx / d, nY = dy / d, vn = c.vx * nX + c.vy * nY;
        if (vn < 0) { c.vx -= (1 + c.bounce) * vn * nX; c.vy -= (1 + c.bounce) * vn * nY; if (-vn > 120) bumped = true; }
      }
    }
    if (c.x < c.r) { c.x = c.r; c.vx = Math.abs(c.vx) * c.bounce; }
    if (c.x > S.W - c.r) { c.x = S.W - c.r; c.vx = -Math.abs(c.vx) * c.bounce; }
    if (c.y < c.r) { c.y = c.r; c.vy = Math.abs(c.vy) * c.bounce; }
    if (c.y > S.H - c.r) { c.y = S.H - c.r; c.vy = -Math.abs(c.vy) * c.bounce; }
    return bumped;
  }

  // 線分が箱に入るまでの距離（入らなければ Infinity）
  function rayBox(ox, oy, dx, dy, b) {
    let tmin = 0, tmax = Infinity;
    const o = [ox, oy], d = [dx, dy], mn = [b.x, b.y], mx = [b.x + b.w, b.y + b.h];
    for (let i = 0; i < 2; i++) {
      if (Math.abs(d[i]) < 1e-9) { if (o[i] < mn[i] || o[i] > mx[i]) return Infinity; }
      else {
        let t1 = (mn[i] - o[i]) / d[i], t2 = (mx[i] - o[i]) / d[i];
        if (t1 > t2) [t1, t2] = [t2, t1];
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
        if (tmin > tmax) return Infinity;
      }
    }
    return tmin;
  }
  function maxLight(seeker, ang) {
    return Math.abs(angDiff(ang, seeker.a)) <= T.coneHalf ? T.lightRange : T.ambient;
  }
  function castDist(sx, sy, ang, maxd) {
    const dx = Math.cos(ang), dy = Math.sin(ang);
    let d = maxd;
    for (const o of tallObjs()) d = Math.min(d, rayBox(sx, sy, dx, dy, o));
    return d;
  }
  function pointVisible(seeker, px, py) {
    const dx = px - seeker.x, dy = py - seeker.y, d = Math.hypot(dx, dy);
    if (d < 1) return true;
    const ang = Math.atan2(dy, dx);
    if (d > maxLight(seeker, ang)) return false;
    for (const o of tallObjs()) if (rayBox(seeker.x, seeker.y, dx / d, dy / d, o) < d - 0.5) return false;
    for (const n of notes()) if (inside(px, py, n) && !inside(seeker.x, seeker.y, n) && d > T.noteNear) return false;
    return true;
  }
  function samplePoints(c) {
    const pts = [], cos = Math.cos(c.a), sin = Math.sin(c.a);
    for (const u of [-0.5, -0.25, 0, 0.25, 0.5]) for (const v of [-0.5, 0, 0.5]) {
      const lx = u * (c.type.w - 4), ly = v * (c.type.h - 4);
      pts.push([c.x + lx * cos - ly * sin, c.y + lx * sin + ly * cos]);
    }
    return pts;
  }

  // ---------------- 入力 ----------------
  const keys = new Set();
  const stick = { on: false, ox: 0, oy: 0, x: 0, y: 0, id: null };
  window.addEventListener('keydown', (e) => {
    keys.add(e.key.toLowerCase());
    if ((e.key === ' ' || e.key === 'Enter') && !el.mainBtn.hidden && !el.mainBtn.classList.contains('ghost') && document.activeElement !== el.mainBtn) {
      e.preventDefault(); el.mainBtn.click();
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => keys.clear());
  el.stage.addEventListener('pointerdown', (e) => {
    if (!(S.phase === 'hide' || S.phase === 'seek') || stick.on) return;
    const r = el.stage.getBoundingClientRect();
    Object.assign(stick, { on: true, id: e.pointerId, ox: e.clientX - r.left, oy: e.clientY - r.top, x: 0, y: 0 });
    el.stick.hidden = false;
    el.stick.style.left = stick.ox + 'px'; el.stick.style.top = stick.oy + 'px';
    el.stick.firstElementChild.style.transform = '';
    el.stage.setPointerCapture(e.pointerId);
  });
  el.stage.addEventListener('pointermove', (e) => {
    if (!stick.on || e.pointerId !== stick.id) return;
    const r = el.stage.getBoundingClientRect();
    let dx = e.clientX - r.left - stick.ox, dy = e.clientY - r.top - stick.oy;
    const d = Math.hypot(dx, dy), max = 55;
    if (d > max) { dx *= max / d; dy *= max / d; }
    stick.x = dx / max; stick.y = dy / max;
    el.stick.firstElementChild.style.transform = `translate(${dx}px, ${dy}px)`;
  });
  const endStick = (e) => { if (e.pointerId !== stick.id) return; stick.on = false; stick.x = stick.y = 0; el.stick.hidden = true; };
  el.stage.addEventListener('pointerup', endStick);
  el.stage.addEventListener('pointercancel', endStick);

  function inputVec() {
    let x = 0, y = 0;
    if (keys.has('arrowleft') || keys.has('a')) x -= 1;
    if (keys.has('arrowright') || keys.has('d')) x += 1;
    if (keys.has('arrowup') || keys.has('w')) y -= 1;
    if (keys.has('arrowdown') || keys.has('s')) y += 1;
    if (stick.on) { x += stick.x; y += stick.y; }
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    return [x, y];
  }

  // ---------------- 演出 ----------------
  function banner(text, color, stay = false) {
    el.banner.textContent = text;
    el.banner.style.color = color || '#fff';
    el.banner.className = 'banner';
    void el.banner.offsetWidth;
    el.banner.classList.add(stay ? 'stay' : 'show');
  }
  function confetti(n = 60) {
    const cols = ['#e05a47', '#3f7fd1', '#ffd84a', '#7bd389', '#ff9ad5', '#fff'];
    for (let i = 0; i < n; i++) {
      const b = document.createElement('i');
      b.className = 'bit';
      b.style.left = rand(30, 70) + '%'; b.style.top = rand(35, 55) + '%';
      b.style.background = cols[i % cols.length];
      b.style.setProperty('--dx', rand(-400, 400) + 'px');
      b.style.setProperty('--dy', rand(-300, 350) + 'px');
      b.style.setProperty('--rot', rand(-900, 900) + 'deg');
      b.style.animationDelay = rand(0, 0.15) + 's';
      el.fx.appendChild(b);
      setTimeout(() => b.remove(), 1900);
    }
  }
  function flash() {
    const f = document.createElement('div'); f.className = 'flash'; el.fx.appendChild(f);
    setTimeout(() => f.remove(), 600);
  }
  function shake() { el.stage.classList.remove('shake'); void el.stage.offsetWidth; el.stage.classList.add('shake'); }

  // ---------------- 画面の切り替え ----------------
  function setButtons(main, { cls = '', sub = null, hub = false } = {}) {
    el.mainBtn.className = 'btn main ' + cls;
    el.mainBtn.textContent = main || '　'; // ボタンが無い間も下の帯の高さを変えない
    if (!main) el.mainBtn.classList.add('ghost');
    el.subBtn.hidden = !sub;
    if (sub) el.subBtn.textContent = sub;
    el.hubBtn.hidden = !(hub && hubUrl);
    if (hubUrl) el.hubBtn.href = hubUrl;
  }
  function showCover(big, text, opts = {}) {
    el.cover.hidden = false;
    el.cover.classList.toggle('see-through', !!opts.seeThrough);
    el.coverBig.innerHTML = big;
    el.coverText.innerHTML = text;
  }
  const hideCover = () => { el.cover.hidden = true; };
  const nameHtml = (i) => `<span class="c${i + 1}">${NAMES[i]}</span>`;

  function renderScore() {
    for (let i = 0; i < 2; i++) {
      const pts = el.score[i].querySelector('.pts');
      let h = '';
      for (let k = 0; k < T.winScore; k++) h += k < S.score[i] ? '<span class="on">●</span>' : '○';
      pts.innerHTML = h;
      el.score[i].classList.toggle('active', S.phase === 'hide' ? i === S.hider : S.phase === 'seek' ? i !== S.hider : false);
    }
  }

  // ---- 選択画面 ----
  function buildSelect() {
    document.querySelectorAll('.picker').forEach((pk) => {
      const p = +pk.dataset.p;
      const list = pk.querySelector('.list');
      list.innerHTML = '';
      ERASERS.forEach((t) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'ebtn';
        const dots = (n) => '●'.repeat(n) + '○'.repeat(3 - n);
        const hide = t.w * t.h < 2400 ? '●●●' : t.w * t.h < 3200 ? '●●○' : '●○○';
        b.innerHTML = `<span class="nm">${t.name}</span><span class="st">はやさ${dots(t.stats.slide)}</span><span class="st">かくれ${hide}</span>`;
        b.title = t.desc;
        b.setAttribute('aria-pressed', String(S.picks[p] === t.id));
        b.addEventListener('click', () => {
          S.picks[p] = t.id;
          list.querySelectorAll('.ebtn').forEach((x) => x.setAttribute('aria-pressed', 'false'));
          b.setAttribute('aria-pressed', 'true');
          Sound.crumb();
        });
        list.appendChild(b);
      });
    });
  }
  function enterSelect() {
    S.phase = 'select';
    try {
      const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (saved && Array.isArray(saved.picks)) S.picks = saved.picks.map((id) => findType(id).id);
    } catch (e) { /* 読めなければ初期値 */ }
    buildSelect();
    el.select.hidden = false; hideCover();
    el.phase.textContent = 'じゅんび'; el.timer.textContent = '';
    el.msg.textContent = 'ふたりで1台を交互に使って遊びます。';
    setButtons('はじめる！');
    renderScore();
  }

  // ---- 対戦 ----
  function startMatch() {
    el.select.hidden = true;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ picks: S.picks })); } catch (e) { /* 保存できなくても遊べる */ }
    const r = el.stage.getBoundingClientRect();
    const portrait = r.height > r.width * 1.1;
    S.W = portrait ? 640 : 1000; S.H = portrait ? 1000 : 640;
    S.score = [0, 0]; S.round = 0;
    resize();
    startRound();
  }

  function startRound() {
    S.hider = S.round % 2;
    S.objs = layoutObjects(S.W, S.H);
    buildWorld();
    S.chars = [makeChar(0), makeChar(1)];
    S.crumbs = [];
    S.found = false;
    const h = S.chars[S.hider], k = S.chars[1 - S.hider];
    h.x = S.W / 2; h.y = S.H / 2;
    k.x = S.W / 2; k.y = S.H / 2;
    k.holder.visible = false;
    setNotesSeeThrough(true);
    S.phase = 'cover-hide';
    renderScore();
    el.phase.textContent = `だい${S.round + 1}かい`;
    el.timer.textContent = '';
    showCover(`${nameHtml(S.hider)} が かくれるよ`,
      `${nameHtml(1 - S.hider)} は 目をつぶって<br>「もういいかい？」まで 見ないでね！`);
    el.msg.textContent = `${NAMES[S.hider]}は準備ができたらボタンを押してね。`;
    setButtons('かくれる！', { cls: 'p' + (S.hider + 1) });
  }

  function startHide() {
    hideCover();
    S.phase = 'hide';
    S.time = T.hideTime; S.lastTick = Math.ceil(S.time);
    el.phase.innerHTML = `${nameHtml(S.hider)} が かくれる番`;
    el.msg.textContent = 'ふでばこの陰やノートの下に隠れよう。歩いたところには消しカスが落ちるよ。';
    setButtons('もういいよ！', { cls: 'p' + (S.hider + 1) });
    renderScore();
    Sound.start();
    banner('かくれろ！', COLORS[S.hider]);
  }

  function endHide() {
    S.phase = 'cover-seek';
    stick.on = false; el.stick.hidden = true;
    const h = S.chars[S.hider]; h.vx = h.vy = 0;
    showCover(`もういいかい？<br>もういいよ！`, `${nameHtml(1 - S.hider)} の番だよ。<br>懐中電灯で ${nameHtml(S.hider)} を探そう！`);
    el.phase.textContent = 'こうたい';
    el.timer.textContent = '';
    el.msg.textContent = `${NAMES[1 - S.hider]}に交代してね。`;
    setButtons('さがす！', { cls: 'p' + (2 - S.hider) });
    Sound.whoosh();
  }

  function startSeek() {
    hideCover();
    S.phase = 'seek';
    const k = S.chars[1 - S.hider];
    k.holder.visible = true;
    S.chars[S.hider].holder.visible = false;
    setNotesSeeThrough(false);
    S.time = T.seekTime; S.lastTick = Math.ceil(S.time);
    el.phase.innerHTML = `${nameHtml(1 - S.hider)} が さがす番`;
    el.msg.textContent = '光の中に少しでも見えたら みーつけた！ 消しカスが手がかりだよ。';
    setButtons(null);
    renderScore();
    Sound.start();
    banner('さがせ！', COLORS[1 - S.hider]);
  }

  function endSeek(found) {
    S.phase = 'result';
    S.found = found;
    stick.on = false; el.stick.hidden = true;
    const h = S.chars[S.hider];
    h.holder.visible = true;
    setNotesSeeThrough(true);
    const winner = found ? 1 - S.hider : S.hider;
    S.score[winner]++;
    renderScore();
    el.timer.textContent = '';
    if (found) {
      Sound.found(); flash(); shake(); confetti(70);
      h.squash = 1;
      banner('みーつけた！', COLORS[1 - S.hider], true);
      el.msg.innerHTML = `${nameHtml(1 - S.hider)} が見つけた！ 1点！`;
    } else {
      Sound.escape(); confetti(40);
      h.squash = 1;
      banner('にげきった！', COLORS[S.hider], true);
      el.msg.innerHTML = `${nameHtml(S.hider)} は ここに隠れていた！ 1点！`;
    }
    const done = S.score[winner] >= T.winScore;
    setTimeout(() => {
      if (S.phase !== 'result') return;
      if (done) endMatch(winner);
      else setButtons('つぎへ');
    }, 1400);
  }

  function endMatch(winner) {
    S.phase = 'end';
    recordHistory(winner);
    Sound.win(); confetti(140);
    el.banner.className = 'banner';
    showCover(`${nameHtml(winner)} の かち！`, `${S.score[0]} 対 ${S.score[1]}`, { seeThrough: true });
    el.phase.textContent = 'けっちゃく';
    el.msg.textContent = 'もういちど遊ぶ？';
    setButtons('もういちど', { sub: fromHub ? null : 'えらびなおす', hub: true });
  }

  function recordHistory(winner) {
    try {
      const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      const arr = Array.isArray(list) ? list : [];
      arr.push({
        game: GAME_ID, mode: S.mode, opp: S.opp, at: new Date().toISOString(),
        winner: winner + 1, score: [...S.score], e1: S.picks[0], e2: S.picks[1],
      });
      while (arr.length > 200) arr.shift();
      localStorage.setItem(HISTORY_KEY, JSON.stringify(arr));
    } catch (e) { /* 保存できなくても遊べる */ }
  }

  function setNotesSeeThrough(on, only) {
    for (const n of notes()) {
      const see = on || n === only;
      n.mats.forEach((m) => { m.opacity = see ? 0.4 : 1; m.depthWrite = !see; });
    }
  }

  el.mainBtn.addEventListener('click', () => {
    Sound.unlock();
    switch (S.phase) {
      case 'select': startMatch(); break;
      case 'cover-hide': startHide(); break;
      case 'hide': endHide(); break;
      case 'cover-seek': startSeek(); break;
      case 'result': S.round++; startRound(); break;
      case 'end': hideCover(); startMatch(); break;
      default: break;
    }
  });
  el.subBtn.addEventListener('click', () => { if (S.phase === 'end') enterSelect(); });

  // ---------------- 毎フレーム ----------------
  function moveChar(c, dt, canWalk) {
    const [ix, iy] = canWalk ? inputVec() : [0, 0];
    const moving = Math.hypot(ix, iy) > 0.1;
    // 速度は入力に向かってすぐ近づく（跳ね返りの勢いは少し残る）
    const k = 1 - Math.exp(-dt * 12);
    c.vx += (ix * c.speed - c.vx) * k;
    c.vy += (iy * c.speed - c.vy) * k;
    c.x += c.vx * dt; c.y += c.vy * dt;
    if (collide(c)) { Sound.bump(); c.squash = 0.6; }
    if (moving) {
      const target = Math.atan2(iy, ix);
      c.a += angDiff(target, c.a) * Math.min(1, dt * c.turn);
    }
    const sp = Math.hypot(c.vx, c.vy);
    c.walk += sp * dt * 0.06;
    c.stepAcc += sp * dt;
    if (c.stepAcc > 70) { c.stepAcc = 0; Sound.step(); }
    return sp * dt;
  }

  function update(dt) {
    if (S.paused) return; // 一時停止（サムネイル作りやポーズ用）
    if (S.phase === 'hide') {
      const h = S.chars[S.hider];
      const moved = moveChar(h, dt, true);
      h.crumbAcc += moved;
      if (h.crumbAcc > T.crumbEvery && S.crumbs.length < T.crumbMax) {
        h.crumbAcc = 0;
        dropCrumb(h);
      }
      tickTimer(dt, endHide);
    } else if (S.phase === 'seek') {
      const k = S.chars[1 - S.hider];
      moveChar(k, dt, true);
      // ノートの下にもぐったらそのノートを透かす
      const under = notes().find((n) => inside(k.x, k.y, n));
      setNotesSeeThrough(false, under);
      for (const c of S.crumbs) c.m.visible = pointVisible(k, c.x, c.y);
      const h = S.chars[S.hider];
      if (samplePoints(h).some(([px, py]) => pointVisible(k, px, py))) { endSeek(true); return; }
      tickTimer(dt, () => endSeek(false));
    }
  }

  function tickTimer(dt, onEnd) {
    S.time -= dt;
    const sec = Math.max(0, Math.ceil(S.time));
    el.timer.textContent = sec;
    el.timer.classList.toggle('hurry', sec <= 3);
    if (sec < S.lastTick) { S.lastTick = sec; if (sec <= 3 && sec > 0) Sound.tick(sec === 1); }
    if (S.time <= 0) { el.timer.classList.remove('hurry'); onEnd(); }
  }

  const crumbGeo = new THREE.BoxGeometry(11, 5, 7);
  function dropCrumb(c) {
    const back = c.type.w / 2;
    const x = c.x - Math.cos(c.a) * back + rand(-6, 6), y = c.y - Math.sin(c.a) * back + rand(-6, 6);
    const m = new THREE.Mesh(crumbGeo, new THREE.MeshLambertMaterial({ color: new THREE.Color(c.color).lerp(new THREE.Color('#ffffff'), 0.55) }));
    m.position.set(x, 2, y); m.rotation.y = rand(0, Math.PI);
    world.add(m);
    S.crumbs.push({ x, y, m });
    Sound.crumb();
  }

  function syncMeshes(t) {
    for (const c of S.chars) {
      const bob = Math.abs(Math.sin(c.walk)) * 6;
      c.squash *= 0.9;
      const sq = c.squash * Math.sin(t * 30);
      c.holder.position.set(c.x, 12 + bob, c.y);
      c.holder.rotation.y = -c.a;
      c.mesh.scale.set(1 + sq * 0.25, 1 - sq * 0.35, 1 + sq * 0.25);
      c.mesh.rotation.z = Math.sin(c.walk * 2) * 0.08;
    }
  }

  function drawFog() {
    const g = fogCtx, { dpr } = view;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, el.fog.width, el.fog.height);
    if (S.phase !== 'seek') return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const k = S.chars[1 - S.hider];
    g.fillStyle = 'rgba(8,10,28,0.96)';
    g.fillRect(0, 0, view.cw, view.ch);
    // 見える範囲（光線を飛ばして作る多角形）
    const pts = [], lit = new Set();
    for (let i = 0; i < T.rays; i++) {
      const a = (i / T.rays) * Math.PI * 2;
      const maxd = maxLight(k, a);
      const dx = Math.cos(a), dy = Math.sin(a);
      let d = maxd, hit = null;
      for (const o of tallObjs()) { const t = rayBox(k.x, k.y, dx, dy, o); if (t < d) { d = t; hit = o; } }
      if (hit) lit.add(hit);
      pts.push(toScreen(k.x + dx * d, k.y + dy * d));
    }
    const [sx, sy] = toScreen(k.x, k.y);
    const R = T.lightRange * view.scale;
    g.save();
    g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
    g.globalCompositeOperation = 'destination-out';
    const grad = g.createRadialGradient(sx, sy, 0, sx, sy, R);
    grad.addColorStop(0, 'rgba(0,0,0,1)'); grad.addColorStop(0.75, 'rgba(0,0,0,0.95)'); grad.addColorStop(1, 'rgba(0,0,0,0.6)');
    g.fillStyle = grad; g.fill();
    // 光が当たった文房具は上の面ごと見せる
    g.fillStyle = 'rgba(0,0,0,0.8)';
    for (const o of lit) {
      const [x1, y1] = toScreen(o.x, o.y), [x2, y2] = toScreen(o.x + o.w, o.y + o.h);
      g.fillRect(x1 - 2, y1 - 2, x2 - x1 + 4, y2 - y1 + 4);
    }
    g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
    g.globalCompositeOperation = 'lighter';
    const glow = g.createRadialGradient(sx, sy, 0, sx, sy, R);
    glow.addColorStop(0, 'rgba(255,230,140,0.22)'); glow.addColorStop(1, 'rgba(255,200,80,0)');
    g.fillStyle = glow; g.fill();
    g.restore();
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (S.chars.length) {
      update(dt);
      syncMeshes(now / 1000);
    }
    renderer.render(scene, camera);
    drawFog();
    requestAnimationFrame(frame);
  }

  // ---------------- はじまり ----------------
  window.addEventListener('resize', resize);
  if (window.ResizeObserver) new ResizeObserver(resize).observe(el.stage);
  resize();
  if (fromHub) {
    S.picks = [findType(params.get('e1')).id, findType(params.get('e2')).id];
    S.opp = params.get('opp') || 'local';
    S.mode = params.get('mode') || 'normal';
    if (S.opp !== 'local') S.opp = 'local'; // CPU・オンラインはまだ。1台交互で始める
    startMatch();
  } else {
    enterSelect();
  }
  requestAnimationFrame(frame);

  // 確認用（自動テストから状態を見る）
  window.__kakurenbo = { S, pointVisible, samplePoints };
})();
