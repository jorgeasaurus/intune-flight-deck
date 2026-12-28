// Two canvases: the orbital fleet map and the wireframe hull display.
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const C = { ink: '#eaf3ef', dim: '#93aaa2', mint: '#a9d8bf', lime: '#e2f01c', amber: '#ff9b45', red: '#ff3b28' };
const stateColor = s => s === 'compliant' ? C.ink : s === 'inGracePeriod' ? C.lime : s === 'unknown' ? C.dim : C.red;

function fit(cv) {
  const d = Math.min(devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
  const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
  return { g, w, h, d };
}

/* ---------- Orbit ---------- */
const RINGS = [[1, '1 h'], [24, '1 day'], [168, '7 days'], [720, '30 days'], [2160, '90 days']];
// Log scale: an hour and a quarter are both readable.
const radius = h => Math.min(1.06, .14 + .86 * Math.log10(1 + Math.max(0, h)) / Math.log10(2161));

const orbit = {
  dots: [], sectors: [], sel: null, rot: -.5, pitch: .62, hover: null, held: false, last: 0,
  stars: Array.from({ length: 260 }, (_, i) => { const f = n => { const v = Math.sin(i * n) * 43758.5453; return v - Math.floor(v); }; return [f(12.9898), f(78.233), f(37.719)]; }),
  set(devices, groups, platform) {
    const old = new Map(this.dots.map(d => [d.id, d])), n = devices.length || 1;
    let a = 0; this.sectors = []; this.dots = [];
    for (const name of groups) {
      const list = devices.filter(d => platform(d) === name); if (!list.length) continue;
      const span = Math.PI * 2 * (.06 + (1 - .06 * groups.length) * list.length / n);
      this.sectors.push({ name, a, span });
      list.forEach((d, i) => {
        const age = (Date.now() - Date.parse(d.lastSyncDateTime)) / 36e5, r = radius(Number.isFinite(age) ? age : 1e6);
        const o = old.get(d.id);
        // Golden-ratio spread keeps neighbours apart without randomness.
        this.dots.push({ id: d.id, d, r, now: o && !calm ? o.now : r, a: a + span * (.05 + .9 * ((i * .61803) % 1)) });
      });
      a += span;
    }
  },
  view(w, h) {
    const R = Math.min(w * .47, h * .5 / this.pitch) * .92, cx = w * .5, cy = h * .5, c = Math.cos(this.rot), s = Math.sin(this.rot), p = this.pitch;
    return { R, cx, cy, m: [c, s * p, -s, c * p], at: (x, y) => [cx + (x * c - y * s) * R, cy + (x * s + y * c) * p * R] };
  },
  draw(cv) {
    const { g, w, h, d } = fit(cv); if (!w || !h) return;
    const v = this.view(w, h), P = v.at, polar = (r, a) => P(r * Math.cos(a), r * Math.sin(a));
    const line = (a, b) => { g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); };
    const ring = (r, a0 = 0, a1 = Math.PI * 2) => { g.beginPath(); for (let i = 0; i <= 90; i++) g.lineTo(...polar(r, a0 + (a1 - a0) * i / 90)); g.stroke(); };
    const flat = (t, r, a, size, col, weight = 600) => { // Text lying in the orbital plane, flipped so it never reads upside down.
      const [x, y] = polar(r, a); g.save(); g.setTransform(d * v.m[0], d * v.m[1], d * v.m[2], d * v.m[3], d * x, d * y);
      g.rotate(-this.rot + Math.sin(this.rot) * .45);
      g.font = `${weight} ${size}px "Chakra Petch",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 5; g.strokeStyle = '#070c0ccc'; g.strokeText(t, 0, 0); g.fillStyle = col; g.fillText(t, 0, 0); g.restore();
    };
    for (const [x, y, z] of this.stars) { g.fillStyle = `rgba(234,243,239,${.12 + z * .4})`; g.fillRect(x * w, y * h, z > .9 ? 2 : 1, 1); }
    // Reference grid
    g.lineWidth = 1; g.strokeStyle = '#8fb0a647'; g.setLineDash([1.5, 4]);
    for (let i = -8; i <= 8; i++) { line(P(i / 4, -2), P(i / 4, 2)); line(P(-2, i / 4), P(2, i / 4)); }
    g.setLineDash([]);
    // Check-in rings; 30 days and beyond is the red boundary
    RINGS.forEach(([hrs]) => { const red = hrs >= 720; g.strokeStyle = red ? C.red : C.ink; g.globalAlpha = .16; g.lineWidth = 5; ring(radius(hrs)); g.globalAlpha = red ? .9 : .7; g.lineWidth = hrs === 720 ? 2 : 1.2; ring(radius(hrs)); });
    g.globalAlpha = 1;
    // Platform sectors
    for (const s of this.sectors) {
      g.strokeStyle = '#ff3b2899'; g.lineWidth = 1; if (this.sectors.length > 1) line(polar(.14, s.a), polar(1.12, s.a));
    }
    // Centre
    g.fillStyle = '#e2f01c33'; g.beginPath(); g.arc(v.cx, v.cy, 15, 0, 7); g.fill(); g.fillStyle = C.lime; g.beginPath(); g.arc(v.cx, v.cy, 8, 0, 7); g.fill();
    // Devices
    const big = this.dots.length > 1500 ? 1.6 : this.dots.length > 500 ? 2.2 : 3.2; let sel = null;
    for (const o of this.dots) {
      if (o.now !== o.r) { o.now += (o.r - o.now) * .06; if (Math.abs(o.r - o.now) < .001) o.now = o.r; }
      const [x, y] = polar(o.now, o.a); o.x = x; o.y = y;
      const st = o.d.complianceState, hot = st !== 'compliant' && st !== 'unknown';
      if (o.id === this.sel) sel = o;
      if (hot) { g.fillStyle = stateColor(st) + '38'; g.beginPath(); g.arc(x, y, big * 2.6, 0, 7); g.fill(); }
      g.fillStyle = stateColor(st);
      if (st === 'compliant') g.fillRect(x - big, y - big * .55, big * 2, big * 1.1); else { g.beginPath(); g.arc(x, y, big * 1.25, 0, 7); g.fill(); }
    }
    const sz = Math.max(13, Math.min(20, w / 48));
    RINGS.forEach(([hrs, t]) => { const a = -this.rot + Math.PI * .5; flat(t, radius(hrs), a + .16, Math.max(13, sz * .75), hrs >= 720 ? '#ff7a6b' : C.dim); });
    for (const s of this.sectors) { const t = s.name.split(' ')[0].toUpperCase(); flat(t, .62, s.a + s.span / 2, Math.min(sz * 1.7, s.span * .62 * v.R / t.length * 1.1), C.ink, 700); }
    // Track to the selected device
    if (sel) {
      const col = stateColor(sel.d.complianceState), n = Math.max(6, Math.round(sel.now * 34));
      g.fillStyle = col === C.ink ? C.amber : col;
      for (let i = 2; i < n; i++) { const [x, y] = polar(sel.now * i / n, sel.a + (1 - i / n) * .5); g.beginPath(); g.arc(x, y, 1.2 + 2 * i / n, 0, 7); g.fill(); }
      g.strokeStyle = C.amber; g.lineWidth = 2; g.beginPath(); g.arc(sel.x, sel.y, 11, 0, 7); g.stroke();
      const right = sel.x < w * .7, up = sel.y > 60, lx = sel.x + (right ? 30 : -30), ly = sel.y + (up ? -28 : 28);
      g.lineWidth = 1; g.beginPath(); g.moveTo(sel.x + (right ? 8 : -8), sel.y + (up ? -8 : 8)); g.lineTo(lx, ly); g.lineTo(lx + (right ? 12 : -12), ly); g.stroke();
      g.font = '700 15px "Chakra Petch",sans-serif'; g.textAlign = right ? 'left' : 'right'; g.textBaseline = 'middle';
      const tx = lx + (right ? 17 : -17), tw = g.measureText(sel.d.deviceName).width; g.fillStyle = C.amber; g.fillRect(right ? tx - 4 : tx - tw - 4, ly - 11, tw + 8, 21); g.fillStyle = '#170a00'; g.fillText(sel.d.deviceName, tx, ly);
    }
  },
  pick(x, y) { let b = null, m = 200; for (const o of this.dots) { const q = (o.x - x) ** 2 + (o.y - y) ** 2; if (q < m) { m = q; b = o; } } return b; }
};

/* ---------- Hull wireframe ---------- */
// A solid is a list of faces; each face has an outline and optional surface lines drawn on it.
function box(x, y, z, w, h, d, top = [], front = []) {
  const X = x + w, Y = y + h, Z = z + d;
  return [
    { p: [[x, Y, z], [X, Y, z], [X, Y, Z], [x, Y, Z]], l: top.map(s => s.map(([a, b]) => [x + a * w, Y, z + b * d])) },
    { p: [[x, y, z], [X, y, z], [X, y, Z], [x, y, Z]], l: [] },
    { p: [[x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z]], l: front.map(s => s.map(([a, b]) => [x + a * w, y + b * h, Z])) },
    { p: [[x, y, z], [X, y, z], [X, Y, z], [x, Y, z]], l: [[[x + w * .3, y + h * .5, z], [x + w * .7, y + h * .5, z]]] },
    { p: [[x, y, z], [x, y, Z], [x, Y, Z], [x, Y, z]], l: [] },
    { p: [[X, y, z], [X, y, Z], [X, Y, Z], [X, Y, z]], l: [] }];
}
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
const circ = (x, y, rx, ry) => Array.from({ length: 19 }, (_, i) => [x + rx * Math.cos(i / 18 * Math.PI * 2), y + ry * Math.sin(i / 18 * Math.PI * 2)]);
const MODELS = {
  laptop() {
    const keys = []; for (let r = 0; r < 5; r++) for (let c = 0; c < 13; c++) keys.push(rect(.07 + c * .0665, .1 + r * .095, .056, .075));
    keys.push(rect(.05, .07, .9, .52), rect(.33, .66, .34, .27));
    const f = box(-1.25, -.55, -.75, 2.5, .09, 1.7, keys);
    const scr = [rect(.03, .05, .94, .88), rect(.06, .09, .4, .5), rect(.5, .09, .44, .2), rect(.5, .33, .44, .26), [[.06, .7], [.94, .7]], [[.06, .78], [.7, .78]]];
    const t = -.28, tilt = ([x, y, z]) => [x, -.46 + y * Math.cos(t) - z * Math.sin(t), -.72 + y * Math.sin(t) + z * Math.cos(t)];
    for (const q of box(-1.25, 0, -.03, 2.5, 1.6, .06, [], scr)) f.push({ p: q.p.map(tilt), l: q.l.map(s => s.map(tilt)) });
    return f;
  },
  phone: () => slab(.92, 1.95, .1), tablet: () => slab(1.6, 2.15, .08),
  desktop() {
    const v = []; for (let i = 0; i < 9; i++) v.push([[.14, .1 + i * .035], [.86, .1 + i * .035]]);
    v.push(rect(.12, .62, .76, .1), rect(.12, .75, .76, .1), circ(.5, .52, .08, .035), rect(.05, .04, .9, .92));
    const f = box(-.45, -1, -.95, .9, 2, 1.9, [rect(.12, .1, .76, .8), [[.12, .5], [.88, .5]]], v);
    f[5].l = [[[.45, -.8, -.75], [.45, .8, -.75], [.45, .8, .75], [.45, -.8, .75], [.45, -.8, -.75]], ...[0, 1].map(k => Array.from({ length: 25 }, (_, i) => [.45, .1 - k * .55 + .22 * Math.sin(i / 12 * Math.PI), .3 + .22 * Math.cos(i / 12 * Math.PI)]))];
    return f;
  }
};
function slab(w, h, d) {
  const ui = [rect(.04, .025, .92, .95), [[.4, .955], [.6, .955]]];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 4; c++) ui.push(rect(.12 + c * .2, .36 + r * .11, .15, .15 * w / h));
  ui.push(rect(.12, .06, .76, .12), [[.12, .27], [.7, .27]]);
  const f = box(-w / 2, -h / 2, -d / 2, w, h, d, [], ui), z = -d / 2;
  f[3].l = [[.12, .84], [.12, .72], [.3, .84]].map(([a, b]) => Array.from({ length: 19 }, (_, i) => [w / 2 - a * w - .09 + .09 * Math.cos(i / 9 * Math.PI), -h / 2 + b * h + .09 * Math.sin(i / 9 * Math.PI), z]));
  return f;
}
const hull = {
  yaw: .65, tip: .38, kind: 'laptop', cache: {}, alert: false, on: false,
  set(d, alert) { this.on = !!d; this.alert = alert; if (d) { const m = `${d.model} ${d.operatingSystem}`; this.kind = /ipad|tablet|galaxy tab/i.test(m) ? 'tablet' : /ios|android|iphone/i.test(m) ? 'phone' : /optiplex|desktop|thinkcentre|tower|imac|mac mini|studio|prodesk|elitedesk/i.test(m) ? 'desktop' : 'laptop'; } },
  draw(cv, room) { // room: the area the readouts leave free
    const { g, w, h } = fit(cv); if (!w || !h) return;
    const main = this.alert ? C.red : C.mint, L = 24, T = 20, R = w - 24, B = h - 18;
    // Ruled frame
    g.strokeStyle = main; g.lineWidth = 2; g.strokeRect(L, T, R - L, B - T); g.lineWidth = 1; g.beginPath();
    for (let x = L, i = 0; x < R; x += 14, i++) { const n = i % 5 ? 4 : 9; g.moveTo(x, T); g.lineTo(x, T + n); g.moveTo(x, B); g.lineTo(x, B - n); }
    for (let y = T, i = 0; y < B; y += 14, i++) { const n = i % 5 ? 4 : 9; g.moveTo(L, y); g.lineTo(L + n, y); g.moveTo(R, y); g.lineTo(R - n, y); }
    g.stroke();
    // Check pattern and status ring
    g.fillStyle = main; for (let i = 0; i < 24; i++) if ((i + (i / 8 | 0)) % 2) g.fillRect(R - 116 + (i % 8) * 6, T + 14 + (i / 8 | 0) * 6, 6, 6);
    const rx = R - 34, ry = T + 26; g.lineWidth = 5; g.strokeStyle = '#e2f01c59'; g.beginPath(); g.arc(rx, ry, 11, 0, 7); g.stroke(); g.strokeStyle = this.alert ? C.amber : C.lime; g.beginPath(); g.arc(rx, ry, 11, this.yaw * 2, this.yaw * 2 + 4); g.stroke();
    // Guide lines
    const cx = (room.l + room.r) / 2, cy = (room.t + room.b) / 2; g.lineWidth = 1.2; g.strokeStyle = main; g.globalAlpha = .75; g.setLineDash([7, 6]);
    const ln = (a, b, c, e) => { g.beginPath(); g.moveTo(a, b); g.lineTo(c, e); g.stroke(); };
    ln(L, cy + 26, R, cy - 34); ln(cx - 26, T, cx + 30, B); ln(rx - 6, ry + 14, L + w * .22, B);
    g.strokeStyle = C.amber; g.globalAlpha = .9; ln(L, h * .79, R, h * .68); g.setLineDash([]); g.globalAlpha = 1;
    if (!this.on) return;
    // Project, sort far to near, fill each face so nearer parts hide what is behind
    const cY = Math.cos(this.yaw), sY = Math.sin(this.yaw), cT = Math.cos(this.tip), sT = Math.sin(this.tip), k = Math.max(20, Math.min((room.r - room.l) / 3.2, (room.b - room.t) / 2.75, 150));
    const pr = ([x, y, z]) => { const a = x * cY + z * sY, b = -x * sY + z * cY, yy = y * cT - b * sT, zz = y * sT + b * cT, q = 5.2 / (5.2 - zz); return [cx + a * k * q, cy - yy * k * q, zz]; };
    const faces = (this.cache[this.kind] ||= MODELS[this.kind]()).map(f => { const p = f.p.map(pr); return { p, f, z: p.reduce((s, q) => s + q[2], 0) / p.length }; }).sort((a, b) => a.z - b.z);
    const path = p => { g.beginPath(); p.forEach(q => g.lineTo(q[0], q[1])); };
    g.lineJoin = 'round';
    for (const { p } of faces) { path(p); g.closePath(); g.strokeStyle = this.alert ? '#ff3b28' : '#eafff533'; g.lineWidth = this.alert ? 7 : 8; g.stroke(); }
    for (const { p, f } of faces) { path(p); g.closePath(); g.fillStyle = this.alert ? '#1b241fee' : '#2a4034ee'; g.fill(); g.strokeStyle = '#f2fff8'; g.lineWidth = 1.7; g.stroke(); g.lineWidth = .9; g.globalAlpha = .8; for (const l of f.l) { path(l.map(pr)); g.stroke(); } g.globalAlpha = 1; }
  }
};
