(function () {
'use strict';

/* ------------------------------------------------------------------ */
/* basics                                                             */
/* ------------------------------------------------------------------ */
const COLS = 124;
const TAU = Math.PI * 2;
const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
const off = document.createElement('canvas');
const octx = off.getContext('2d');

const clamp = (v, a, b) => (v < a ? a : (v > b ? b : v));
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const easeInOut = g => { g = clamp(g, 0, 1); return g < 0.5 ? 0.5 * Math.pow(2 * g, 1.5) : 1 - 0.5 * Math.pow(2 * (1 - g), 1.5); };
const easeOut = x => { x = clamp(x, 0, 1); return 1 - (1 - x) * (1 - x) * (1 - x); };
const easeOutBack = x => { x = clamp(x, 0, 1); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const frac = x => x - Math.floor(x);

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function hash3(a, b, c) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const hcache = new Map();
function hsl(h, s, l) {
  h = Math.round(h) % 360; if (h < 0) h += 360;
  s = s < 0 ? 0 : (s > 100 ? 100 : Math.round(s));
  l = l < 0 ? 0 : (l > 100 ? 100 : Math.round(l));
  const k = h * 10000 + s * 100 + l;
  let v = hcache.get(k);
  if (v === undefined) { v = 'hsl(' + h + ',' + s + '%,' + l + '%)'; hcache.set(k, v); }
  return v;
}
function hsla(h, s, l, a) {
  const aq = Math.round(clamp(a, 0, 1) * 20);
  if (aq <= 0) return null;
  if (aq >= 20) return hsl(h, s, l);
  h = Math.round(h) % 360; if (h < 0) h += 360;
  s = s < 0 ? 0 : (s > 100 ? 100 : Math.round(s));
  l = l < 0 ? 0 : (l > 100 ? 100 : Math.round(l));
  const k = 100000000 + ((aq * 360 + h) * 101 + s) * 101 + l;
  let v = hcache.get(k);
  if (v === undefined) { v = 'hsla(' + h + ',' + s + '%,' + l + '%,' + (aq / 20) + ')'; hcache.set(k, v); }
  return v;
}

/* ------------------------------------------------------------------ */
/* layout and frame buffers                                           */
/* ------------------------------------------------------------------ */
let W, H, DPR, PW, CW, CH, AR, NC, NR, KL, KR, GX0, GY0, FONT;
let CX, FY, BASE, TIPROW, TREEH, TILT, GRAD;
let TREEH0 = 0, TRUNKH = 0, CYAW = 0, SP = 0.17, CP = 0.985, SPr = 1, FY0 = 0, FS = 0.28, YC = 1, YS = 0;
let FPX = 0, FPY = 0, FPZ = 0;
const cam = { yaw: 0, pit: 0.1708, ty: 0, tp: 0.1708 };
let camMode = 'film';
const theme = { h: 46, tgt: 46 };
function THM(b) { return (b + theme.h - 46 + 360) % 360; }
function camApply() {
  SP = Math.sin(cam.pit); CP = Math.cos(cam.pit); SPr = SP / 0.17;
  FS = 0.28 + (SP - 0.17) * (0.72 / 0.83);
  FY = FY0 - (FY0 - 0.6 * NR) * clamp((SP - 0.17) / 0.83, 0, 1);
  CYAW = cam.yaw; YC = Math.cos(CYAW); YS = Math.sin(CYAW);
  TREEH = TREEH0 * CP; BASE = FY - TRUNKH * CP; TIPROW = BASE - TREEH; TILT = SP * AR;
}
let ch, col, dep, dimF;

let ready = false;
function layout() {
  const nw = window.innerWidth, nh = window.innerHeight;
  if (!(nw > 16 && nh > 16)) { ready = false; return; }
  W = nw; H = nh;
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  cv.style.width = W + 'px'; cv.style.height = H + 'px';
  off.width = cv.width; off.height = cv.height;
  PW = Math.min(W, H * 9 / 16);
  CW = PW / COLS; CH = CW * 1.62; AR = CW / CH;
  const ox = (W - PW) / 2;
  KL = Math.ceil(ox / CW) + 1;
  KR = Math.ceil((W - ox - PW) / CW) + 1;
  NC = KL + COLS + KR;
  NR = Math.floor(H / CH);
  GX0 = ox - KL * CW;
  GY0 = (H - NR * CH) / 2;
  FONT = 'bold ' + (0.95 * CH) + 'px Menlo, Consolas, "DejaVu Sans Mono", monospace';
  ch = new Array(NC * NR).fill('');
  col = new Array(NC * NR).fill(null);
  dep = new Float32Array(NC * NR);
  dimF = new Float32Array(NC * NR);
  CX = COLS / 2;
  FY0 = 0.845 * NR;
  FY = FY0;
  TREEH0 = (0.698 - 0.273) * NR;
  TRUNKH = FY - 0.698 * NR;
  camApply();
  GRAD = ctx.createLinearGradient(0, 0, 0, H);
  GRAD.addColorStop(0, '#323a47');
  GRAD.addColorStop(0.55, '#394250');
  GRAD.addColorStop(0.86, '#4b5463');
  GRAD.addColorStop(1, '#666e7d');
  ready = true;
}

function floorPt(wx, wz) {
  const X = wx * YC + wz * YS, Z = -wx * YS + wz * YC;
  FPX = CX + X; FPY = FY + Z * AR * FS; FPZ = Z;
}

function put(x, y, c, color, z) {
  if (color === null) return false;
  const xi = Math.floor(x) + KL, yi = Math.floor(y);
  if (xi < 0 || xi >= NC || yi < 0 || yi >= NR) return false;
  const i = yi * NC + xi;
  if (z >= dep[i]) { dep[i] = z; ch[i] = c; col[i] = color; return true; }
  return false;
}

/* halo sources */
const HMAX = 7000;
const HX = new Int32Array(HMAX), HY = new Int32Array(HMAX);
const HS = new Float32Array(HMAX), HRAD = new Float32Array(HMAX);
const HHUE = new Float32Array(HMAX), HSAT = new Float32Array(HMAX);
let hn = 0;
function addHalo(x, y, strength, radius, hue, sat) {
  if (hn >= HMAX) return;
  HX[hn] = Math.floor(x); HY[hn] = Math.floor(y);
  HS[hn] = strength; HRAD[hn] = radius; HHUE[hn] = hue; HSAT[hn] = sat;
  hn++;
}

function drawHalos(t) {
  const ts = Math.floor(t * 9);
  for (let s = 0; s < hn; s++) {
    const hx = HX[s], hy = HY[s], st = HS[s], R = HRAD[s];
    const rx = Math.ceil(R), ry = Math.floor(R * AR) + 1;
    const hue = HHUE[s], sat = HSAT[s];
    for (let dy = -ry; dy <= ry; dy++) {
      const yi = hy + dy;
      if (yi < 0 || yi >= NR) continue;
      for (let dx = -rx; dx <= rx; dx++) {
        if (dx === 0 && dy === 0) continue;
        const dyc = dy / AR;
        const d = Math.sqrt(dx * dx + dyc * dyc);
        if (d > R) continue;
        const xi = hx + dx + KL;
        if (xi < 0 || xi >= NC) continue;
        const idx = yi * NC + xi;
        if (ch[idx] !== '') continue;
        const p = st * Math.pow(1 - d / R, 1.4) * 0.95;
        if (hash3(hx + dx, yi, ts) >= p) continue;
        const k = d / R;
        let g, L;
        if (k < 0.4) { g = '+'; L = 74; } else if (k < 0.7) { g = ':'; L = 66; } else { g = '.'; L = 58; }
        ch[idx] = g; col[idx] = hsla(hue, sat, L, 0.85); dep[idx] = -300;
        if (col[idx] === null) ch[idx] = '';
      }
    }
  }
}

function present() {
  octx.setTransform(1, 0, 0, 1, 0, 0);
  octx.clearRect(0, 0, off.width, off.height);
  octx.setTransform(DPR, 0, 0, DPR, 0, 0);
  octx.font = FONT;
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  let last = null;
  const yo = GY0 + CH * 0.54;
  for (let yi = 0; yi < NR; yi++) {
    const py = yo + yi * CH;
    const row = yi * NC;
    for (let xi = 0; xi < NC; xi++) {
      const i = row + xi;
      const c = ch[i];
      if (c === '') continue;
      const k = col[i];
      if (k === null) continue;
      if (k !== last) { octx.fillStyle = k; last = k; }
      octx.fillText(c, GX0 + (xi + 0.5) * CW, py);
    }
  }
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.fillStyle = GRAD;
  ctx.fillRect(0, 0, W, H);
  const tx = (theme.h - 46 + 360) % 360, tdist = Math.min(tx, 360 - tx);
  if (tdist > 4) {
    ctx.fillStyle = 'hsla(' + Math.round(theme.h) + ',55%,52%,' + (0.11 * clamp(tdist / 90, 0, 1)).toFixed(3) + ')';
    ctx.fillRect(0, 0, W, H);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(off, 0, 0);
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = 0.4;
  ctx.filter = 'blur(' + (0.006 * PW * DPR).toFixed(2) + 'px)';
  ctx.drawImage(off, 0, 0);
  ctx.globalAlpha = 0.12;
  ctx.filter = 'blur(' + (0.02 * PW * DPR).toFixed(2) + 'px)';
  ctx.drawImage(off, 0, 0);
  ctx.filter = 'none';
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

/* ------------------------------------------------------------------ */
/* tree data (generated once)                                         */
/* ------------------------------------------------------------------ */
const REL = [1.08, 0.80, 0.62, 0.46, 0.32, 0.19];
const NL = [13, 11, 9, 8, 7, 6];
const TS = [0, 0.16, 0.31, 0.47, 0.64, 0.81];
const TH = [0.31, 0.27, 0.24, 0.21, 0.19, 0.19];
const NOTCH = [0.55, 0.52, 0.47, 0.43, 0.39, 0.35];
const RU = [0.03, 0.28, 0.52, 0.76];
const RMAX = 0.32 * COLS;
const RT = REL.map(r => RMAX * r / 1.08);
const rng = mulberry32(20241225);

const LOB = [];
for (let i = 0; i < 6; i++) {
  const n = NL[i];
  const o = { len: new Float32Array(n), br: new Float32Array(n), dr: new Float32Array(n), fr: new Float32Array(n) };
  for (let k = 0; k < n; k++) {
    o.len[k] = 0.68 + 0.32 * rng();
    o.br[k] = 0.82 + 0.36 * rng();
    o.dr[k] = 0.55 + 0.8 * rng();
    o.fr[k] = rng() < 0.55 ? 0.5 + 0.5 * rng() : 0;
  }
  LOB.push(o);
}
let gK = 0, gSh = 0;
function lobeM(i, a) {
  const n = NL[i];
  const x = a / TAU * n;
  const fl = Math.floor(x);
  gK = ((fl % n) + n) % n;
  gSh = Math.sin(Math.PI * (x - fl));
  return LOB[i].len[gK] * (NOTCH[i] + (1 - NOTCH[i]) * Math.pow(gSh, 0.65));
}

const ENV = new Float32Array(202);
for (let s = 0; s <= 200; s++) {
  const f = s / 200;
  let m = 0;
  for (let i = 0; i < 6; i++) {
    if (f >= TS[i] && f <= TS[i] + TH[i]) {
      const u = (f - TS[i]) / TH[i];
      m = Math.max(m, RT[i] * (1 - 0.65 * u) * 0.96);
    }
  }
  ENV[s] = m;
}
ENV[201] = ENV[200];
function envAt(f) {
  if (f <= 0) return ENV[0];
  if (f >= 1) return ENV[200];
  const x = f * 200, i = Math.floor(x);
  return lerp(ENV[i], ENV[i + 1], x - i);
}

const NB = 150000;
const pf = new Float32Array(NB), pr = new Float32Array(NB), psa = new Float32Array(NB), pca = new Float32Array(NB);
const pang = new Float32Array(NB), pd = new Float32Array(NB), psb = new Float32Array(NB), pgl = new Float32Array(NB);
const pFr = new Float32Array(NB), pj = new Uint8Array(NB), pT = new Uint8Array(NB), ptier = new Uint8Array(NB);
(function genBody() {
  const WT = [], WS0 = [];
  let WS = 0;
  for (let i = 0; i < 6; i++) { WT[i] = REL[i] * TH[i]; WS += WT[i]; }
  let n = 0;
  for (let i = 0; i < 6; i++) {
    const cnt = (i === 5) ? NB - n : Math.round(NB * WT[i] / WS);
    for (let c = 0; c < cnt && n < NB; c++) {
      const a = rng() * TAU;
      const m = lobeM(i, a);
      const k = gK, sh = gSh, L = LOB[i];
      const core = rng() < 0.30;
      let u, q, r, dd, sb, tint = 0, fr = 0;
      if (core) {
        u = rng();
        q = Math.sqrt(rng()) * 0.8;
        r = q * RT[i] * (1 - 0.65 * u) * 0.62;
        dd = RT[i] * 0.02 * rng();
        const shd = 1 - 0.85 * sstep(0.5, 0.95, u) * (i === 5 ? 0.6 : 1);
        sb = (0.1 + 0.14 * rng()) * (0.6 + 0.4 * shd);
      } else {
        const j = Math.floor(rng() * 4);
        u = clamp(RU[j] + (rng() - 0.5) * 0.12, 0, 1);
        q = Math.pow(rng(), 0.55);
        r = q * RT[i] * (1 - 0.65 * u) * m;
        dd = Math.pow(q, 2.2) * RT[i] * 0.15 * L.dr[k] * (0.5 + 0.5 * Math.sqrt(sh)) * (1 - 0.5 * u);
        const shd = 1 - (i === 5 ? 0.5 : 0.85) * sstep(0.5, 0.95, u);
        const streak = 0.72 + 0.28 * Math.sin(a * (40 + 6 * i) + q * 2.5 + j * 1.3);
        sb = (0.35 + 0.65 * Math.pow(q, 0.8)) * shd * L.br[k] * streak * (0.88 + 0.12 * rng()) * 1.05;
        if (q > 0.85 && u < 0.3 && rng() < 0.6) tint = 1;
        fr = L.fr[k] * sstep(0.8, 1, q) * (0.6 + 0.4 * rng());
      }
      pf[n] = TS[i] + u * TH[i];
      pr[n] = r;
      psa[n] = Math.sin(a); pca[n] = Math.cos(a); pang[n] = a;
      pd[n] = dd;
      psb[n] = Math.min(sb, 1.2);
      pgl[n] = rng();
      pFr[n] = fr;
      pj[n] = Math.floor(rng() * 8);
      pT[n] = tint;
      ptier[n] = i;
      n++;
    }
  }
})();

/* lights */
const NLT = 5000;
const lf = new Float32Array(NLT), lr = new Float32Array(NLT), lsa = new Float32Array(NLT), lca = new Float32Array(NLT);
const ld = new Float32Array(NLT), lp = new Float32Array(NLT), lh = new Float32Array(NLT), lon = new Float32Array(NLT);
const lkind = new Uint8Array(NLT), lgl = new Uint8Array(NLT);
const HUEL = [318, 282, 228, 190, 150, 56, 38];
function hueRamp(p) {
  p = frac(p);
  const tri = p < 0.5 ? p * 2 : (1 - p) * 2;
  const pos = tri * 6;
  const i = Math.min(5, Math.floor(pos));
  return lerp(HUEL[i], HUEL[i + 1], pos - i);
}
function lightOnTime(f, a) {
  const tL = 5.95 + 3 * (1.05 - f) / 1.38;
  const om = 8 * Math.PI / 3 - 0.5;
  let best = 1e9;
  for (let c = 0; c < 2; c++) {
    const c0 = c * Math.PI - a - 8 * Math.PI * 5.95 / 3;
    const v = c0 + om * tL;
    const k = Math.ceil(v / TAU);
    const tt = (TAU * k - c0) / om;
    if (tt < best) best = tt;
  }
  return Math.min(best, 8.95);
}
const tierLitT = [];
for (let i = 0; i < 6; i++) tierLitT[i] = 5.95 + 3 * (1.05 - TS[i]) / 1.38 + 0.5;
(function genLights() {
  const NSEG = 44;
  const KEEP = [];
  for (let i = 0; i < 6; i++) {
    const arr = [];
    for (let s = 0; s < NSEG; s++) if (rng() < 0.75) arr.push(s);
    KEEP.push(arr);
  }
  let tot = 0;
  for (let i = 0; i < 6; i++) tot += RT[i];
  for (let n = 0; n < NLT; n++) {
    let pick = rng() * tot, i = 0;
    while (i < 5 && pick > RT[i]) { pick -= RT[i]; i++; }
    const seg = KEEP[i][Math.floor(rng() * KEEP[i].length)];
    const a = (seg + rng()) / NSEG * TAU;
    const m = lobeM(i, a);
    const k = gK, sh = gSh, L = LOB[i];
    const gold = rng() < 0.13;
    const u = 0.015 + 0.03 * rng();
    const gs = gold ? 0.9 : 1.0;
    lf[n] = TS[i] + u * TH[i] + (gold ? 0.012 : 0);
    lr[n] = RT[i] * (1 - 0.65 * u) * m * gs;
    ld[n] = RT[i] * 0.15 * L.dr[k] * (0.5 + 0.5 * Math.sqrt(sh)) * (1 - 0.5 * u) * gs;
    lsa[n] = Math.sin(a); lca[n] = Math.cos(a);
    lp[n] = frac(a / TAU + i * 0.13);
    lkind[n] = gold ? 1 : 0;
    lgl[n] = Math.floor(rng() * 4);
    lh[n] = rng();
    lon[n] = lightOnTime(lf[n], a);
  }
})();
const LGL = ['@', 'o', '*', '0'];

/* baubles */
const baubles = [];
(function genBaubles() {
  const counts = [5, 4, 4, 3, 2, 2];
  for (let i = 0; i < 6; i++) {
    for (let c = 0; c < counts[i]; c++) {
      const a = ((c + 0.2 + rng() * 0.6) / counts[i]) * TAU;
      const m = lobeM(i, a);
      const k = gK, sh = gSh;
      const u = 0.05;
      baubles.push({
        f: TS[i] + u * TH[i],
        a: a,
        r: RT[i] * (1 - 0.65 * u) * m * 0.9,
        dd: RT[i] * 0.15 * LOB[i].dr[k] * (0.5 + 0.5 * Math.sqrt(sh)) * 0.9
      });
    }
  }
})();

/* growth ring particles */
const NRS = 54;
const rsAng = new Float32Array(NRS), rsV = new Float32Array(NRS), rsUp = new Float32Array(NRS), rsHue = new Float32Array(NRS);
for (let j = 0; j < NRS; j++) { rsAng[j] = rng() * TAU; rsV[j] = 8 + 10 * rng(); rsUp[j] = 6 + 8 * rng(); rsHue[j] = rng() * 360; }
const NRSP = 16;
const rpX = new Float32Array(NRSP), rpP = new Float32Array(NRSP);
for (let j = 0; j < NRSP; j++) { rpX[j] = rng() - 0.5; rpP[j] = rng(); }

/* dust */
const ND = 170;
const dsP = new Float32Array(ND), dsA = new Float32Array(ND), dsH = new Float32Array(ND), dsG = new Uint8Array(ND);
for (let j = 0; j < ND; j++) { dsP[j] = rng(); dsA[j] = rng() * TAU; dsH[j] = rng() * 360; dsG[j] = Math.floor(rng() * 3); }
const DUSTG = ['.', '+', '*'];

/* snow */
const snow = [];
(function () {
  const r = mulberry32(77);
  for (let i = 0; i < 230; i++) {
    const d = r();
    const a = 0.22 + 0.78 * d;
    snow.push({ xn: r(), yn: r(), sp: 0.015 + 0.035 * d, sw: 0.25 + 0.5 * r(), ph: r() * TAU, col: 'rgba(248,250,255,' + a.toFixed(2) + ')' });
  }
})();

/* impact sparks and motes */
const NSPK = 80;
const spA = new Float32Array(NSPK), spVx = new Float32Array(NSPK), spVy = new Float32Array(NSPK), spL = new Float32Array(NSPK);
for (let j = 0; j < NSPK; j++) { spVx[j] = (rng() * 2 - 1) * 55; spVy[j] = 10 + 16 * rng(); spL[j] = 0.7 + 0.3 * rng(); spA[j] = rng(); }
const NMT = 16;
const mtX = new Float32Array(NMT), mtT = new Float32Array(NMT), mtS = new Float32Array(NMT);
for (let j = 0; j < NMT; j++) { mtX[j] = (rng() * 2 - 1) * 55; mtT[j] = rng() * 4; mtS[j] = rng() < 0.5 ? -1 : 1; }

/* gifts */
const GDEF = [
  { w: 10, h: 10, d: 10, a: 0.55, dist: 0.92, box: [354, 76], rib: [44, 66], rot: 0.3 },
  { w: 6, h: 6, d: 6, a: 1.75, dist: 0.97, box: [44, 66], rib: [354, 76], rot: -0.5 },
  { w: 13, h: 5, d: 8, a: 2.85, dist: 0.93, box: [140, 55], rib: [44, 66], rot: 0.8 },
  { w: 5, h: 13, d: 5, a: 3.95, dist: 0.98, box: [215, 66], rib: [44, 66], rot: -0.2 },
  { w: 8, h: 8, d: 8, a: 5.2, dist: 0.92, box: [316, 62], rib: [44, 66], rot: 0.45 }
];
const NGP = 2400;
GDEF.forEach(function (g) {
  const X = new Float32Array(NGP), Y = new Float32Array(NGP), Z = new Float32Array(NGP);
  const NX = new Int8Array(NGP), NZ = new Int8Array(NGP), NY = new Int8Array(NGP);
  const K = new Uint8Array(NGP), R = new Float32Array(NGP);
  const rw = Math.max(0.9, 0.12 * Math.min(g.w, g.d));
  let n = 0;
  for (let f = 0; f < 4; f++) {
    for (let c = 0; c < 350; c++) {
      const u = rng() - 0.5, v = rng();
      let x, z, nx = 0, nz = 0, lat;
      if (f === 0) { x = g.w / 2; z = u * g.d; nx = 1; lat = z; }
      else if (f === 1) { x = -g.w / 2; z = u * g.d; nx = -1; lat = z; }
      else if (f === 2) { z = g.d / 2; x = u * g.w; nz = 1; lat = x; }
      else { z = -g.d / 2; x = u * g.w; nz = -1; lat = x; }
      X[n] = x; Y[n] = v * g.h; Z[n] = z; NX[n] = nx; NZ[n] = nz; NY[n] = 0;
      K[n] = Math.abs(lat) < rw ? 1 : 0;
      R[n] = rng(); n++;
    }
  }
  for (let c = 0; c < 650; c++) {
    const x = (rng() - 0.5) * g.w, z = (rng() - 0.5) * g.d;
    X[n] = x; Y[n] = g.h; Z[n] = z; NX[n] = 0; NZ[n] = 0; NY[n] = 1;
    K[n] = (Math.abs(x) < rw || Math.abs(z) < rw) ? 2 : 0;
    R[n] = rng(); n++;
  }
  for (let c = 0; c < 350; c++) {
    const s = rng() < 0.5 ? -1 : 1;
    const p = rng() * TAU;
    X[n] = s * (0.2 * g.w + 0.16 * g.w * Math.cos(p)) * 0.9;
    Y[n] = g.h + 0.08 * g.w + 0.14 * g.w * (1 + Math.sin(p));
    Z[n] = (rng() - 0.5) * 0.12 * g.w;
    NX[n] = 0; NZ[n] = 1; NY[n] = 0; K[n] = 3; R[n] = rng(); n++;
  }
  g.X = X; g.Y = Y; g.Z = Z; g.NX = NX; g.NZ = NZ; g.NY = NY; g.K = K; g.R = R;
});

/* time at which the growth front reaches 0.96 */
let TQ = 5.2;
for (let t = 1.8; t < 6.3; t += 0.001) { if (growF(t) >= 0.96) { TQ = t; break; } }
function growF(t) { return easeInOut((t - 1.8) / 4.35) * 1.12; }

/* ------------------------------------------------------------------ */
/* deer                                                               */
/* ------------------------------------------------------------------ */
const DE = new Float64Array(6 * 6);
const DC = new Float64Array(6 * 40);
let nEll = 0, nCap = 0;
function dEll(cx_, cy_, rx, ry, rot) {
  const o = nEll * 6;
  DE[o] = cx_; DE[o + 1] = cy_; DE[o + 2] = rx; DE[o + 3] = ry; DE[o + 4] = Math.cos(rot); DE[o + 5] = Math.sin(rot);
  nEll++;
}
function dCap(x1, y1, x2, y2, r1, r2) {
  const o = nCap * 6;
  DC[o] = x1; DC[o + 1] = y1; DC[o + 2] = x2; DC[o + 3] = y2; DC[o + 4] = r1; DC[o + 5] = r2;
  nCap++;
}
const FP = [[3.5, -2.2, 7.5, -3.2], [1.8, -3.2, 2.2, -7], [-0.5, -3.4, -4, -6], [2.6, -2.4, 0.6, -4.6]];
const HP = [[-1.5, -3.5, 2.5, -5.5], [-2.8, -3.2, -1.0, -7.2], [-4.5, -2.8, -8, -5], [-3.8, -2.8, -1.8, -2.4]];
const legOut = [0, 0, 0, 0];
function legPose(P, c) {
  const cc = (((c % 1) + 1) % 1) * 4;
  const k = Math.floor(cc), fr = cc - k;
  const e = fr * fr * (3 - 2 * fr);
  const a = P[k % 4], b = P[(k + 1) % 4];
  for (let i = 0; i < 4; i++) legOut[i] = lerp(a[i], b[i], e);
}
function antler(bx, by, sc) {
  dCap(bx, by, bx - 0.6 * sc, by + 3.2 * sc, 0.5 * sc, 0.45 * sc);
  dCap(bx - 0.6 * sc, by + 3.2 * sc, bx - 2.6 * sc, by + 6.4 * sc, 0.45 * sc, 0.3 * sc);
  dCap(bx - 0.4 * sc, by + 2.2 * sc, bx + 1.6 * sc, by + 3.8 * sc, 0.32 * sc, 0.2 * sc);
  dCap(bx - 1.4 * sc, by + 4.4 * sc, bx + 0.2 * sc, by + 6.2 * sc, 0.32 * sc, 0.2 * sc);
  dCap(bx - 2.6 * sc, by + 6.4 * sc, bx - 4.2 * sc, by + 7.4 * sc, 0.3 * sc, 0.2 * sc);
}
function buildDeer(c) {
  nEll = 0; nCap = 0;
  const w = TAU * c;
  const bob = 0.8 * Math.sin(w + 0.3);
  const hs = 0.5 * Math.sin(w + 0.6);
  const ts = 0.8 * Math.sin(w + 2.0);
  dEll(5, 0.5, 4.3, 3.5, -0.1);
  dEll(0, -0.2, 5.3, 3.1, 0);
  dEll(-5.6, 0.8, 3.9, 3.6, 0.15);
  dEll(14.3, 8.0 + hs, 2.6, 1.4, -0.35);
  dCap(6.2, 2.2, 9.5, 5.8 + hs * 0.5, 2.7, 2.0);
  dCap(9.5, 5.8 + hs * 0.5, 13, 8.0 + hs, 2.0, 1.5);
  dCap(16, 7.6 + hs, 18.4, 6.7 + hs, 1.0, 0.75);
  dCap(13, 9.2 + hs, 11.8, 11.3 + hs, 0.6, 0.3);
  dCap(-8.8, 1.8, -11.5, 4.8 + ts, 1.1, 0.4);
  antler(13.6, 9.4 + hs, 1.0);
  antler(12.0, 9.9 + hs, 0.85);
  const legs = [[5.6, -2.3, 0, 0], [4.0, -2.5, 0.5, 0], [-5.4, -1.9, 0.5, 1], [-3.9, -2.2, 0, 1]];
  for (let i = 0; i < 4; i++) {
    const L = legs[i];
    legPose(L[3] ? HP : FP, c + L[2]);
    const kx = L[0] + legOut[0], ky = L[1] + legOut[1];
    const fx = L[0] + legOut[2], fy = L[1] + legOut[3];
    if (L[3]) { dCap(L[0], L[1], kx, ky, 2.1, 1.3); dCap(kx, ky, fx, fy, 1.1, 0.6); }
    else { dCap(L[0], L[1], kx, ky, 1.6, 1.1); dCap(kx, ky, fx, fy, 1.0, 0.55); }
  }
  return bob;
}
function sdfDeer(px, py) {
  let d = 1e9;
  for (let i = 0; i < nEll; i++) {
    const o = i * 6;
    const dx = px - DE[o], dy = py - DE[o + 1];
    const rx = dx * DE[o + 4] + dy * DE[o + 5];
    const ry = -dx * DE[o + 5] + dy * DE[o + 4];
    const k = Math.sqrt((rx / DE[o + 2]) * (rx / DE[o + 2]) + (ry / DE[o + 3]) * (ry / DE[o + 3]));
    const e = (k - 1) * Math.min(DE[o + 2], DE[o + 3]);
    if (e < d) d = e;
  }
  for (let i = 0; i < nCap; i++) {
    const o = i * 6;
    const pax = px - DC[o], pay = py - DC[o + 1];
    const bax = DC[o + 2] - DC[o], bay = DC[o + 3] - DC[o + 1];
    const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay + 1e-9), 0, 1);
    const ex = pax - bax * h, ey = pay - bay * h;
    const e = Math.sqrt(ex * ex + ey * ey) - (DC[o + 4] + (DC[o + 5] - DC[o + 4]) * h);
    if (e < d) d = e;
  }
  return d;
}

let deerOn = false, dbx0 = 0, dby0 = 0, dbw = 0, dbh = 0;
const dDist = new Float32Array(500 * 160);
function prepareDeer(t) {
  deerOn = false;
  if (t < 10.55) return;
  const p = clamp((t - 10.55) / 1.4, 0, 1);
  const sc = easeOutBack((t - 10.55) / 1.4);
  if (sc < 0.04) return;
  const pe = easeOut(p);
  const dX = lerp(CX, CX - 4, pe);
  const dY = lerp(BASE - 0.5 * TREEH, BASE - 0.20 * TREEH, pe);
  const bob = buildDeer(t);
  const x0 = Math.max(-KL, Math.floor(dX - 13 * sc - 6));
  const x1 = Math.min(NC - KL - 1, Math.ceil(dX + 20.5 * sc + 6));
  const y0 = Math.max(0, Math.floor(dY - (18 + bob) * sc * AR - 4));
  const y1 = Math.min(NR - 1, Math.ceil(dY + 10 * sc * AR + 4));
  if (x1 < x0 || y1 < y0) return;
  dbx0 = x0; dby0 = y0; dbw = x1 - x0 + 1; dbh = y1 - y0 + 1;
  if (dbw * dbh > dDist.length) return;
  dimF.fill(1);
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      const lx = (xx + 0.5 - dX) / sc;
      const ly = (dY - (yy + 0.5)) / (sc * AR) - bob;
      const d = sdfDeer(lx, ly) * sc;
      dDist[(yy - y0) * dbw + (xx - x0)] = d;
      if (d < 5) {
        const dm = d <= 3 ? 0.25 : 0.25 + 0.75 * sstep(3, 5, d);
        const idx = yy * NC + xx + KL;
        if (dm < dimF[idx]) dimF[idx] = dm;
      }
    }
  }
  deerOn = true;
}
function drawDeer(t) {
  if (!deerOn) return;
  const ts = Math.floor(t * 7);
  for (let yy = dby0; yy < dby0 + dbh; yy++) {
    for (let xx = dbx0; xx < dbx0 + dbw; xx++) {
      const d = dDist[(yy - dby0) * dbw + (xx - dbx0)];
      if (d > 0.3) continue;
      const hs = hash3(xx, yy, 3);
      if (-d < 1.2) {
        const g = hs < 0.5 ? '@' : (hs < 0.8 ? '#' : '8');
        put(xx, yy, g, hsl(215, 30, 97 - 5 * hs), 500);
      } else {
        const hh = hash3(xx, yy, ts);
        if (hh < 0.38) {
          const g = '+*x:'.charAt(Math.floor(hs * 4));
          put(xx, yy, g, hsl(205, 55, 82 + 10 * hh), 500);
        }
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* scene drawing                                                      */
/* ------------------------------------------------------------------ */
function drawSnow(t) {
  for (let i = 0; i < snow.length; i++) {
    const s = snow[i];
    const x = -KL + s.xn * NC + Math.sin(t * 0.6 + s.ph) * s.sw;
    const y = frac(s.yn + t * s.sp) * (NR + 2) - 1;
    put(x, y, i % 4 === 0 ? '*' : '+', s.col, -1000);
  }
}

function drawFall(t) {
  if (t < 0.05 || t >= 0.39) return;
  const tau = clamp((t - 0.05) / 0.34, 0, 1);
  const yh = lerp(-2, FY, tau * tau);
  for (let j = 1; j <= 22; j++) {
    const y = yh - j;
    if (y < 0) break;
    const a = 1 - j / 22;
    put(CX, y, j <= 6 ? '#' : '|', hsla(THM(46), 85, 90 - 25 * (j / 22), a), 400);
  }
  put(CX, yh, '@', hsl(THM(46), 70, 94), 401);
  addHalo(CX, yh, 0.9, 5, THM(46), 90);
}

function discPat(rr, th) {
  if (Math.abs(rr - 0.965) < 0.014 || Math.abs(rr - 0.912) < 0.012) return 1;
  if (Math.abs(rr - 0.52) < 0.022) return 1;
  if (Math.abs(rr - 0.16) < 0.014 || rr < 0.045) return 1;
  if (rr > 0.57 && rr < 0.89) {
    const w = frac(th * 16 / TAU);
    const arch = 0.60 + 0.27 * (1 - (2 * w - 1) * (2 * w - 1));
    if (Math.abs(rr - arch) < 0.016) return 1;
    if (w < 0.035 || w > 0.965) return 1;
  }
  if (rr > 0.2 && rr < 0.48) {
    const s = frac(th * 8 / TAU);
    const ang = Math.min(s, 1 - s) * TAU / 8;
    const arc = ang * rr;
    if (arc < 0.016) return 1;
    if (rr > 0.3 && Math.abs(arc - (0.46 - rr) * 0.45) < 0.011) return 1;
  }
  return 0;
}

function drawDisc(t) {
  if (t < 0.39) return;
  const sp = easeOut((t - 0.39) / 1.0);
  const Rd = 0.8 * COLS, Ry = Rd * AR * FS;
  const rot = t * 0.5 + CYAW;
  const y0 = Math.max(0, Math.floor(FY - Ry * 1.15)), y1 = Math.min(NR - 1, Math.ceil(FY + Ry * 1.15));
  const xmin = -KL, xmax = NC - KL - 1;
  const sweep = frac(t * 0.11) * TAU;
  const pulse = frac((t - 1.4) * 0.3) * 1.1;
  const flash = t >= 8.95 ? Math.max(0, 1 - (t - 8.95) / 0.5) : 0;
  const imp = t < 1.6;
  for (let yy = y0; yy <= y1; yy++) {
    const ny = (yy + 0.5 - FY) / Ry;
    for (let xx = xmin; xx <= xmax; xx++) {
      const nx = (xx + 0.5 - CX) / Rd;
      const rr = Math.sqrt(nx * nx + ny * ny);
      if (imp) {
        let hit = false;
        for (let k = 0; k < 3; k++) {
          const p = (t - 0.39 - 0.07 * k) / 0.75;
          if (p > 0 && p < 1) {
            const rk = p * 1.15, w = 0.035 * (1 - 0.5 * p);
            if (Math.abs(rr - rk) < w) {
              put(xx, yy, '#', hsla(THM(46), 60, 94 - 30 * p, 1 - p * 0.85), -400);
              hit = true; break;
            }
          }
        }
        if (hit) continue;
      }
      if (rr > 1 || rr > sp) continue;
      if (sp < 1 && rr > sp - 0.035) {
        put(xx, yy, '#', hsl(THM(46), 60, 88), -500);
        continue;
      }
      const wa = Math.atan2(ny, nx);
      const th = wa + rot;
      const pat = discPat(rr, th);
      const h1 = hash3(xx, yy, 7), h2 = hash3(xx, yy, 11);
      let L, g;
      if (pat) {
        if (h1 > 0.94) continue;
        g = h2 < 0.5 ? '#' : (h2 < 0.8 ? '=' : '+');
        L = 56 + 14 * h2;
      } else {
        if (h1 > 0.70) continue;
        g = '-';
        L = 28 + 14 * h2;
      }
      let da = Math.abs(wa - (sweep > Math.PI ? sweep - TAU : sweep));
      if (da > Math.PI) da = TAU - da;
      L += 16 * Math.exp(-da * da * 6) + 14 * Math.exp(-((rr - pulse) / 0.05) * ((rr - pulse) / 0.05)) + 22 * flash;
      L *= 1 - 0.25 * sstep(0.85, 1, rr);
      put(xx, yy, g, hsl(THM(46), 16 + 18 * h2, Math.min(L, 92)), -500);
    }
  }
  if (t >= 1.6) {
    for (let j = 0; j < 90; j++) {
      const hx = hash3(j, 1, 1), hy = hash3(j, 2, 1), hp = hash3(j, 3, 1);
      const gx = -KL + Math.floor(hx * NC);
      const gy = Math.floor(FY + (hy * 2 - 1) * Ry * 0.9);
      const gnx = (gx + 0.5 - CX) / Rd, gny = (gy + 0.5 - FY) / Ry;
      const grr = Math.sqrt(gnx * gnx + gny * gny);
      if (grr > 0.95 || grr > sp) continue;
      const tw = Math.sin(t * 3 + hp * 40);
      if (tw > 0.9) put(gx, gy, tw > 0.97 ? '*' : '+', hsl(THM(46), 60, 90), -450);
    }
    for (let j = 0; j < NMT; j++) {
      const life = 4;
      const ph = frac((t * 0.25) + mtT[j] / life);
      const xo = mtX[j];
      const rimy = FY + mtS[j] * Ry * Math.sqrt(Math.max(0, 1 - (xo / Rd) * (xo / Rd)));
      const y = rimy - ph * 16;
      const a = Math.sin(Math.PI * ph);
      put(CX + xo, y, ph < 0.4 ? '+' : (ph < 0.75 ? '*' : '.'), hsla(THM(46), 70, 78, a), -400);
    }
  }
}

function drawSparks(t) {
  if (t < 0.39 || t > 1.4) return;
  const tt = t - 0.39;
  for (let j = 0; j < NSPK; j++) {
    const life = spL[j];
    if (tt > life) continue;
    const x = CX + spVx[j] * tt;
    const y = FY - spVy[j] * tt * 2.2 + 0.5 * 55 * tt * tt;
    const k = tt / life;
    put(x, y, k < 0.33 ? '*' : (k < 0.66 ? '+' : '.'), hsla(THM(46) - 6 * spA[j], 80, 88 - 20 * k, 1 - k * k), 380);
  }
}

function drawTrunk(t) {
  if (t < 1.05) return;
  const p = clamp((t - 1.05) / 0.45, 0, 1);
  const yb = Math.floor(FY - 1);
  const yt = BASE - 0.10 * TREEH;
  const cur = lerp(yb + 1, yt, p);
  const GT = ['#', '8', '%', '@'];
  for (let y = Math.floor(cur); y <= yb; y++) {
    const fl = clamp((y - (yb - 6)) / 6, 0, 1);
    const hw = 3.6 + 1.7 * fl * fl;
    const xa = Math.ceil(CX - hw), xb = Math.floor(CX + hw);
    for (let x = xa; x <= xb; x++) {
      const c = (x + 0.5 - CX) / hw;
      const b = clamp(1 - ((c + 0.3) / 1.15) * ((c + 0.3) / 1.15), 0, 1);
      let L = 2 + 13 * b;
      if (p < 1 && y < cur + 2) L += 6;
      const hh = hash3(x, y, 5);
      let bi = Math.floor(b * 3.99);
      if (hh < 0.15 && bi > 0) bi--;
      put(x, y, GT[bi], hsl(20, 46, L), 0);
    }
  }
}

const TG = ['8', '&', '%', '#', '@'];
function drawTree(t) {
  const F = growF(t);
  if (F <= 0) return;
  const rot = t * 0.5 + CYAW, cr = Math.cos(rot), sr = Math.sin(rot);
  const useDim = deerOn;
  for (let i = 0; i < NB; i++) {
    const f = pf[i];
    if (f > F) continue;
    const age = F - f;
    let ext = 1;
    if (age < 0.10) { const e = age / 0.10; ext = e * e * (3 - 2 * e); }
    const r = pr[i] * ext;
    const sa = psa[i], ca = pca[i];
    const sp = sa * cr + ca * sr, cp = ca * cr - sa * sr;
    const z = r * cp;
    const xi = Math.floor(CX + r * sp) + KL;
    const yi = Math.floor(BASE - f * TREEH + pd[i] * AR * ext + z * TILT);
    if (xi < 0 || xi >= NC || yi < 0 || yi >= NR) continue;
    const idx = yi * NC + xi;
    if (z < dep[idx]) continue;
    const lit = Math.pow(clamp((-sp * 0.93 + cp * 0.37 + 0.25) / 1.25, 0, 1), 1.2);
    let b = psb[i] * (0.12 + 1.05 * lit);
    let bl = 1;
    if (age < 0.31) {
      bl = clamp((age - 0.05) / 0.26, 0, 1);
      const cap = 0.35 + 0.65 * bl;
      if (b > cap) b = cap;
    }
    let dm = 1;
    if (useDim) dm = dimF[idx];
    b *= dm;
    if (b > 1) b = 1;
    const L = 4 + 66 * b, S = 72 - 22 * b, Hh = 150 + (pj[i] - 3.5) * 1.6;
    let bi = b < 0.2 ? 0 : (b < 0.4 ? 1 : (b < 0.6 ? 2 : (b < 0.8 ? 3 : 4)));
    const g2 = pgl[i];
    if (g2 < 0.1 && bi > 0) bi--; else if (g2 > 0.9 && bi < 4) bi++;
    let glyph = TG[bi];
    if (age < 0.05) glyph = '#';
    let color;
    const fr = dm < 0.9 ? 0 : pFr[i] * clamp((lit - 0.35) / 0.5, 0, 1) * bl;
    if (fr > 0.12) {
      const m = Math.min(1, fr * 1.25);
      color = hsl(lerp(Hh, 46, m), lerp(S, 4, m), lerp(L, 97, m));
      glyph = fr > 0.5 ? '@' : '#';
    } else {
      color = hsl(Hh, S, L);
    }
    if (pT[i] === 1 && pgl[i] < 0.6) {
      const ti = ptier[i];
      if (t >= tierLitT[ti]) {
        const k = clamp((t - tierLitT[ti]) / 0.6, 0, 1);
        const hh = hueRamp(frac(pang[i] / TAU + ti * 0.13));
        let s3 = 80, l3 = (30 + 28 * b) * dm + 6 * k;
        if (hh > 34 && hh < 75) { s3 = 66; l3 -= 4; }
        color = hsl(hh, s3, l3);
        glyph = '8';
      }
    }
    if (g2 > 0.9994 && frac(t * 3 + g2 * 977) < 0.2 && dm >= 0.9) { glyph = '*'; color = hsl(50, 20, 97); }
    dep[idx] = z; ch[idx] = glyph; col[idx] = color;
  }
}

function drawLights(t) {
  if (t < 6.0) return;
  const rot = t * 0.5 + CYAW, cr = Math.cos(rot), sr = Math.sin(rot);
  const useDim = deerOn;
  for (let i = 0; i < NLT; i++) {
    const on = lon[i];
    if (t < on) continue;
    const age = t - on;
    const sa = lsa[i], ca = lca[i];
    const sp = sa * cr + ca * sr, cp = ca * cr - sa * sr;
    const r = lr[i];
    const z = r * cp;
    const xi = Math.floor(CX + r * sp) + KL;
    const yf = BASE - lf[i] * TREEH + ld[i] * AR + z * TILT + 0.6;
    const yi = Math.floor(yf);
    if (xi < 0 || xi >= NC || yi < 0 || yi >= NR) continue;
    const idx = yi * NC + xi;
    if (useDim && dimF[idx] < 0.9) continue;
    const z2 = z + 1;
    if (z2 < dep[idx]) continue;
    const hs = lh[i];
    let tw = 0.5 + 0.5 * Math.sin(t * (2.5 + hs * 4) + hs * 40);
    let L, glyph;
    if (age < 0.4) { L = lerp(60, 92, 1 - age / 0.4); glyph = '@'; tw = 1; }
    else { L = lerp(54, 64, tw); glyph = LGL[lgl[i]]; }
    let H1, S1 = 100;
    if (lkind[i] === 1) { H1 = 44; S1 = 66; L -= 3; }
    else {
      H1 = hueRamp(lp[i]);
      if (H1 > 34 && H1 < 75) { S1 = 66; L -= 4; }
    }
    dep[idx] = z2; ch[idx] = glyph; col[idx] = hsl(H1, S1, L);
    if (tw > 0.82 || age < 0.4) addHalo(CX + r * sp, yf, age < 0.4 ? 0.8 : 0.55, 2.6, H1, S1);
  }
}

function drawBaubles(t) {
  HIT.b.length = 0;
  const F = growF(t);
  const rot = t * 0.5 + CYAW;
  for (let i = 0; i < baubles.length; i++) {
    const b = baubles[i];
    if (F < b.f + 0.02) continue;
    const p = clamp((F - b.f - 0.02) / 0.12, 0, 1);
    const e = easeOutBack(p);
    const yoff = -(1 - e) * 10;
    const phi = b.a + rot;
    const x = CX + b.r * Math.sin(phi);
    const z = b.r * Math.cos(phi);
    const y = BASE - b.f * TREEH + b.dd * AR + z * TILT + 1.5 + yoff;
    if (z > -b.r * 0.2) HIT.b.push([x + 1, y + 1, i]);
    const lit = clamp((-Math.sin(phi) * 0.93 + Math.cos(phi) * 0.37 + 0.25) / 1.25, 0, 1);
    const L = 26 + 30 * lit;
    const c = hsl(354, 80, L);
    const bx = Math.floor(x) - 1, by = Math.floor(y);
    const zz = z + 4;
    put(bx, by, '@', c, zz); put(bx + 1, by, '@', c, zz); put(bx + 2, by, '@', c, zz);
    put(bx, by + 1, '@', c, zz); put(bx + 1, by + 1, 'O', c, zz); put(bx + 2, by + 1, '@', c, zz);
    put(bx, by, '*', hsl(40, 25, 96), zz + 0.1);
  }
}

function drawRing(t) {
  if (t < 1.2) return;
  const F = growF(t);
  const fr = t < 1.8 ? 0 : Math.min(F + 0.03, 1);
  let shrink = 1;
  if (t >= TQ) { shrink = 1 - clamp((t - TQ) / 0.2, 0, 1); if (shrink <= 0) return; }
  const R = (envAt(fr) * 1.14 + 2) * shrink * (1 + 0.012 * Math.sin(t * 6));
  const psi0 = Math.PI;
  let psi1 = Math.PI + TAU;
  const entering = t < 1.8;
  if (entering) psi1 = Math.PI + TAU * clamp((t - 1.2) / 0.6, 0, 1);
  const yc = BASE - fr * TREEH;
  const nFull = Math.ceil(TAU * R * 1.3) + 8;
  const n = Math.max(2, Math.ceil(nFull * (psi1 - psi0) / TAU));
  for (let ring = 0; ring < 4; ring++) {
    const Rk = R + ring * 1.7 * shrink;
    for (let s = 0; s <= n; s++) {
      const psi = psi0 + (psi1 - psi0) * s / n;
      const trail = entering ? 1 - 0.6 * ((psi1 - psi) / TAU) : 1;
      const m = 0.7 + 0.3 * Math.sin(5 * psi + t * 2.2);
      const x = CX + Rk * Math.sin(psi);
      const z = Rk * Math.cos(psi);
      const y = yc + z * TILT;
      const zz = z + 6;
      if (ring === 0) {
        put(x, y, '#', hsla(48, 30, 98, trail), zz);
        put(x, y - 1, '#', hsla(48, 30, 88, trail * 0.7), zz);
        put(x, y - 2, '#', hsla(48, 30, 76, trail * 0.4), zz);
      } else {
        const hue = (psi * 57.3 + t * 90 + ring * 50) % 360;
        put(x, y, '#', hsla(hue, 90, 62 - 6 * ring, trail * (0.85 - 0.18 * ring) * (0.75 + 0.25 * m)), zz);
      }
    }
  }
  const px = CX + R * Math.sin(psi1), pz = R * Math.cos(psi1);
  const py = yc + pz * TILT;
  if (entering) {
    put(px, py, '@', hsl(48, 20, 99), pz + 8);
    addHalo(px, py, 0.9, 4, 50, 60);
  } else {
    addHalo(CX, yc, 0.5, 3, 50, 40);
  }
  if (t >= 1.8) {
    const nr = Math.ceil(nFull / 3);
    for (let j = 0; j < 3; j++) {
      const rad = (R + 4) + frac(t * 0.45 + j / 3) * 10;
      const al = 1 - frac(t * 0.45 + j / 3);
      for (let s = 0; s < nr; s++) {
        const psi = TAU * s / nr + j;
        const x = CX + rad * Math.sin(psi);
        const z = rad * Math.cos(psi);
        const y = yc + z * TILT;
        const hh = hash3(s, j, 2);
        if (hh > 0.6) continue;
        put(x, y, hh < 0.3 ? ':' : '.', hsla((psi * 57.3 + t * 60) % 360, 70, 78, al * 0.7), z + 5);
      }
    }
    for (let j = 0; j < NRS; j++) {
      const ts = 1.8 + (j + 0.5) / NRS * 3.6;
      if (ts > TQ) break;
      const tau = t - ts;
      if (tau < 0 || tau > 1.1) continue;
      const fj = clamp(growF(ts) + 0.03, 0, 1);
      const Rj = envAt(fj) * 1.14 + 2;
      const sx = Math.sin(rsAng[j] + ts * 0.5), cz = Math.cos(rsAng[j] + ts * 0.5);
      const x = CX + Rj * sx + sx * rsV[j] * tau;
      const z0 = Rj * cz;
      const y = BASE - fj * TREEH + z0 * TILT - rsUp[j] * tau * AR * 1.6 + 0.5 * 20 * tau * tau;
      const k = tau / 1.1;
      put(x, y, k < 0.35 ? '*' : (k < 0.7 ? '+' : '.'), hsla(rsHue[j], 85, 78, 1 - k * k), z0 + 10);
    }
    if (F < 1.0) {
      for (let j = 0; j < NRSP; j++) {
        const ph = frac(t * 0.5 + rpP[j]);
        const y = yc + 1 - ph * 12;
        put(CX + rpX[j] * R * 0.6, y, ph < 0.5 ? '*' : '+', hsla(rpP[j] * 360, 70, 85, Math.sin(Math.PI * ph)), 60);
      }
    }
  }
}

function drawDust(t) {
  const F = growF(t);
  if (F < 0.3) return;
  const fade = sstep(0.3, 0.42, F);
  for (let j = 0; j < ND; j++) {
    const ph = frac(dsP[j] + t * 0.035);
    if (ph > F) continue;
    const R = envAt(ph) * 1.18 + 3;
    const ang = dsA[j] + t * 0.45 + ph * 6 + CYAW;
    const x = CX + R * Math.sin(ang);
    const z = R * Math.cos(ang);
    const y = BASE - ph * TREEH + z * TILT;
    put(x, y, DUSTG[dsG[j]], hsla(dsH[j], 80, 82, 0.8 * Math.sin(Math.PI * ph) * fade), z + 3);
  }
}

function drawStar(t) {
  if (t < 5.27) return;
  const sp = clamp((t - 5.27) / 0.9, 0, 1);
  const sx = CX, sy = TIPROW - 2;
  const Z = 300;
  const glintPhase = (t - 6.2) % 3.6;
  const glint = (t > 6.2 && glintPhase >= 0 && glintPhase < 0.4) ? Math.sin(Math.PI * glintPhase / 0.4) : 0;
  const breath = 1 + 0.06 * Math.sin(t * 1.6);
  const gold = (l) => hsl(THM(44), 66, l);
  if (sp < 0.35) {
    put(sx - 1, sy, '#', gold(76), Z); put(sx, sy, '@', gold(84), Z + 1); put(sx + 1, sy, '#', gold(76), Z);
  } else {
    const cs = clamp((sp - 0.3) / 0.25, 0, 1);
    const Lc = 74 + 8 * cs + 6 * glint;
    const rowT = ['  ###  ', '##@@@##', '  ###  '];
    for (let r = 0; r < 3; r++) {
      if (r !== 1 && cs < 0.4) continue;
      const s = rowT[r];
      for (let c = 0; c < 7; c++) {
        const g = s.charAt(c);
        if (g === ' ') continue;
        if (cs < 0.7 && (c === 0 || c === 6)) continue;
        put(sx - 3 + c, sy - 1 + r, g, gold(g === '@' ? Math.min(Lc + 4, 92) : Lc - 4), Z + 1);
      }
    }
  }
  const rs = easeOut(clamp((sp - 0.4) / 0.6, 0, 1));
  if (rs > 0.02) {
    const lenL = 13 * rs * breath * (1 + 0.25 * glint);
    const lenD = lenL * 0.5;
    const dirs = [[1, 0, '-'], [-1, 0, '-'], [0, 1, '|'], [0, -1, '|']];
    for (let d = 0; d < 4; d++) {
      const dx = dirs[d][0], dy = dirs[d][1], g = dirs[d][2];
      const steps = Math.floor(dy === 0 ? lenL : lenL * AR);
      for (let k = 2; k <= steps + 1; k++) {
        const fk = k / (steps + 1);
        const isEnd = k >= steps;
        const gg = isEnd ? (k === steps + 1 ? '.' : ':') : g;
        put(sx + dx * k, sy + dy * k, gg, gold(clamp(84 - 26 * fk + 6 * glint, 50, 92)), Z - 1);
      }
    }
    const diag = [[1, -1, '/'], [-1, 1, '/'], [1, 1, '\\'], [-1, -1, '\\']];
    for (let d = 0; d < 4; d++) {
      const dx = diag[d][0], dy = diag[d][1];
      const steps = Math.floor(lenD);
      for (let k = 2; k <= steps; k++) {
        const fk = k / steps;
        const gg = k === steps ? '.' : diag[d][2];
        put(sx + dx * k, sy + dy * Math.round(k * AR), gg, gold(clamp(78 - 26 * fk, 50, 90)), Z - 1);
      }
    }
    for (let d = 0; d < 8; d++) {
      const ang = Math.PI / 8 + d * Math.PI / 4 + t * 0.25;
      for (let s = 3; s <= 8; s += 1.5) {
        const sc = s * rs;
        put(sx + Math.cos(ang) * sc, sy + Math.sin(ang) * sc * AR, (Math.floor(s * 2) % 2) ? '.' : ':', gold(72 - 2 * s), Z - 2);
      }
    }
    for (let k = 0; k < 16; k++) {
      const ang = t * 0.8 + k * TAU / 16;
      const rad = 11 * rs;
      put(sx + Math.cos(ang) * rad, sy + Math.sin(ang) * rad * AR, (k % 2) ? '+' : '*', hsl((k * 22 + t * 40) % 360, 80, 82), Z - 3);
    }
  }
  addHalo(sx, sy, 0.9, 6, THM(44), 70);
}

function cometPt(c, tau, out) {
  const f = lerp(1.05, -0.33, tau);
  const phi = c * Math.PI + tau * 8 * Math.PI + CYAW;
  const R = Math.max(envAt(Math.max(f, 0)) * 1.1, 3.5);
  out[0] = CX + R * Math.sin(phi);
  out[2] = R * Math.cos(phi);
  out[1] = BASE - f * TREEH + out[2] * TILT;
}
const cpt = [0, 0, 0];
function drawComets(t) {
  if (t < 5.95 || t > 9.1) return;
  const tau = (t - 5.95) / 3;
  if (tau < 0) return;
  const tauC = Math.min(tau, 1);
  const tailFade = clamp((0.97 - tau) / 0.1, 0, 1);
  for (let c = 0; c < 2; c++) {
    if (tailFade > 0) {
      for (let s = 0; s < 110; s++) {
        const sf = s / 110;
        const ts = tauC - sf * 0.1;
        if (ts < 0) break;
        cometPt(c, ts, cpt);
        let x = cpt[0], y = cpt[1];
        const z = cpt[2] + 12;
        if (s >= 44) {
          x += Math.sin(s * 12.9 + c * 5) * sf * 2.2;
          y += sf * sf * 5 + (hash3(s, c, 9) - 0.5) * sf * 2;
        }
        const g = sf < 0.15 ? '#' : (sf < 0.45 ? '*' : (sf < 0.75 ? '+' : '.'));
        const hue = (c * 180 + sf * 300 + t * 80) % 360;
        const al = Math.pow(1 - sf, 0.8) * tailFade;
        put(x, y, g, hsla(hue, 100, 78 - 48 * sf, al), z);
        if (s < 22) put(x, y + 1, g, hsla(hue, 100, 70 - 40 * sf, al * 0.8), z - 1);
      }
    }
    if (tau < 0.985) {
      cometPt(c, tauC, cpt);
      const x = cpt[0], y = cpt[1], z = cpt[2] + 14;
      const hue = (c * 180 + t * 80) % 360;
      const sc = hsl(hue, 100, 62);
      put(x, y, '@', hsl(hue, 30, 98), z + 1);
      put(x - 1, y, '@', sc, z); put(x + 1, y, '@', sc, z);
      put(x, y - 1, '@', sc, z); put(x, y + 1, '@', sc, z);
      const tw = Math.floor(t * 14 + c * 3);
      const rl = 2 + (tw % 2);
      put(x - 1 - rl, y, '-', hsl(hue, 90, 80), z - 1); put(x + 1 + rl, y, '-', hsl(hue, 90, 80), z - 1);
      put(x, y - 2, '|', hsl(hue, 90, 80), z - 1); put(x, y + 2, '|', hsl(hue, 90, 80), z - 1);
      addHalo(x, y, 0.85, 5, hue, 100);
    }
  }
}

function drawGifts(t) {
  HIT.g.length = 0;
  if (t < 9.0) return;
  const rot = t * 0.5 + CYAW;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const GG = ['8', '%', '&', '#', '@'];
  for (let gi = 0; gi < GDEF.length; gi++) {
    const g = GDEF[gi];
    const st = 9.0 + 0.26 * gi;
    if (t < st) continue;
    const sc = easeOutBack((t - st) / 0.42);
    if (sc < 0.01) continue;
    const Cx = g.dist * RMAX * Math.sin(g.a), Cz = g.dist * RMAX * Math.cos(g.a);
    const X = Cx * cr + Cz * sr;
    const Z = -Cx * sr + Cz * cr;
    HIT.g[gi] = [CX + X, FY - g.h * sc * 0.5 * AR * CP + Z * AR * FS, Math.max(g.w, g.d, g.h) * sc * 0.75];
    const bth = g.rot + rot;
    const cb = Math.cos(bth), sb = Math.sin(bth);
    for (let i = 0; i < NGP; i++) {
      const lx = g.X[i] * sc, lz = g.Z[i] * sc, ly = g.Y[i] * sc;
      const x = X + lx * cb + lz * sb;
      const z = Z - lx * sb + lz * cb;
      const xi = Math.floor(CX + x) + KL;
      const yi = Math.floor(FY - ly * AR * CP + z * AR * FS);
      if (xi < 0 || xi >= NC || yi < 0 || yi >= NR) continue;
      const idx = yi * NC + xi;
      if (z < dep[idx]) continue;
      const nx = g.NX[i] * cb + g.NZ[i] * sb;
      const nz = -g.NX[i] * sb + g.NZ[i] * cb;
      let b;
      if (g.NY[i] === 1) b = 0.88 + 0.08 * g.R[i];
      else {
        const d = clamp(-nx * 0.93 + nz * 0.37, 0, 1);
        b = 0.08 + 0.85 * Math.pow(d, 0.8);
        b *= 0.92 + 0.08 * g.R[i];
      }
      const k = g.K[i];
      let glyph, color;
      if (k === 0) {
        let bi = Math.min(4, Math.floor(b * 5));
        if (g.R[i] < 0.12 && bi > 0) bi--;
        glyph = GG[bi];
        color = hsl(g.box[0], g.box[1], 5 + 52 * b);
      } else if (k === 1) {
        glyph = '|';
        color = hsl(g.rib[0], g.rib[1], 8 + 56 * b);
      } else if (k === 2) {
        glyph = g.R[i] < 0.5 ? '#' : '=';
        color = hsl(g.rib[0], g.rib[1], 14 + 56 * b);
      } else {
        glyph = g.R[i] < 0.6 ? '@' : '#';
        color = hsl(g.rib[0], g.rib[1], 24 + 46 * b);
      }
      dep[idx] = z; ch[idx] = glyph; col[idx] = color;
    }
  }
}

/* ------------------------------------------------------------------ */
/* start screen                                                       */
/* ------------------------------------------------------------------ */
function drawSnowman(t) {
  const st = 12.05;
  if (t < st) return;
  const sc = easeOutBack((t - st) / 0.8);
  if (sc < 0.03) return;
  floorPt(-40, 23);
  const bx = FPX, by = FPY;
  const sway = Math.sin(t * 1.4) * 0.35;
  const wave = Math.sin(t * 3.2);
  const Z = FPZ + 4;
  const BODY = [[0, 6.2, 6.2], [0.2, 15.6, 4.6], [0.4, 22.6, 3.4]];
  const x0 = Math.floor(bx - 14 * sc), x1 = Math.ceil(bx + 14 * sc);
  const y0 = Math.floor(by - 33 * sc * AR * CP), y1 = Math.ceil(by);
  const arms = [
    [-4.0, 16.4, -9.5, 20.6 + 1.6 * wave, 0.55, '\\'],
    [-7.2, 18.6 + 0.9 * wave, -8.4, 22.0 + 1.4 * wave, 0.4, '|'],
    [4.6, 15.8, 9.8, 13.0, 0.55, '\\'],
    [7.8, 14.1, 9.4, 16.8, 0.4, '/']
  ];
  const dark = hsl(220, 20, 12);
  for (let yy = y0; yy <= y1; yy++) {
    const ly = (by - (yy + 0.5)) / (sc * AR * CP);
    if (ly < -0.5) continue;
    for (let xx = x0; xx <= x1; xx++) {
      const lx = (xx + 0.5 - bx) / sc - sway * ly / 26;
      let g = '', c = null;
      for (let k = 0; k < 3; k++) {
        const B = BODY[k];
        const dx = lx - B[0], dy = ly - B[1], r = B[2];
        if (dx * dx + dy * dy <= r * r) {
          const nx = dx / r, ny = dy / r;
          const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
          const lit = clamp(-0.62 * nx + 0.5 * ny + 0.6 * nz, 0, 1);
          const b = 0.22 + 0.78 * lit;
          const hs = hash3(xx, yy, 21);
          g = b > 0.85 ? '@' : (b > 0.7 ? '#' : (b > 0.55 ? '%' : (b > 0.4 ? '&' : '8')));
          c = hsl(214, 30 - 18 * b, 38 + 56 * b + (hs < 0.04 ? 10 : 0));
          if (hs < 0.04) g = '*';
        }
      }
      {
        const dx = lx - 0.4, dy = ly - 25.0;
        if (dx * dx + dy * dy <= 3.8 * 3.8 && ly >= 24.6) {
          const nx = dx / 3.8, ny = dy / 3.8;
          const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
          const lit = clamp(-0.62 * nx + 0.5 * ny + 0.6 * nz, 0, 1);
          const b = 0.25 + 0.75 * lit;
          if (ly < 25.8) { g = '='; c = hsl(40, 25, 70 + 20 * b); }
          else { g = b > 0.6 ? '%' : '#'; c = hsl(354, 75, 20 + 34 * b); }
        }
        const px = lx - 0.4, py = ly - 29.0;
        if (px * px + py * py <= 1.3 * 1.3) { g = '@'; c = hsl(210, 20, 96); }
      }
      if (ly >= 18.3 && ly < 20.0 && Math.abs(lx - 0.3) < 4.2) {
        const stripe = Math.floor((lx + 20) * 0.9) % 2;
        g = '#'; c = stripe ? hsl(354, 75, 46) : hsl(140, 55, 36);
      }
      if (lx > 2.4 && lx < 4.4 && ly >= 12.6 && ly < 18.3) {
        const stripe = Math.floor(ly * 0.7) % 2;
        g = '#'; c = stripe ? hsl(354, 75, 46) : hsl(140, 55, 36);
      }
      if (Math.abs(ly - 23.6) < 0.9 && (Math.abs(lx + 0.9) < 0.75 || Math.abs(lx - 1.7) < 0.75)) { g = '0'; c = dark; }
      if (Math.abs(ly - 22.3) < 0.8 && lx > 0.7 && lx < 3.8) { g = lx > 3.0 ? '>' : '='; c = hsl(24, 92, 54); }
      if (ly > 19.4 && ly < 21.8) {
        for (let k = -2; k <= 2; k++) {
          if (Math.abs(lx - (0.4 + k * 0.75)) < 0.5 && Math.abs(ly - (20.3 + 0.25 * k * k)) < 0.8) { g = '.'; c = dark; }
        }
      }
      for (let b3 = 0; b3 < 3; b3++) {
        if (Math.abs(lx - 0.2) < 0.65 && Math.abs(ly - (16.8 - 1.9 * b3)) < 0.9) { g = '0'; c = dark; }
      }
      for (let a = 0; a < 4; a++) {
        const A = arms[a];
        const bax = A[2] - A[0], bay = A[3] - A[1];
        const pax = lx - A[0], pay = ly - A[1];
        const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay), 0, 1);
        const ex = pax - bax * h, ey = pay - bay * h;
        if (Math.sqrt(ex * ex + ey * ey) < A[4]) { g = A[5]; c = hsl(26, 45, 30 + 10 * hash3(xx, yy, 5)); }
      }
      if (g !== '') put(xx, yy, g, c, Z);
    }
  }
  for (let j = 0; j < 9; j++) {
    const tw = Math.sin(t * 1.8 + j * 1.7 * 2 + j);
    if (tw <= 0.2) continue;
    const sx = bx + Math.cos(j * 2.4) * (11 + 3 * Math.sin(j)) * sc;
    const sy = by - (6 + (j * 3.7) % 24) * sc * AR * CP;
    put(sx, sy, tw > 0.7 ? '*' : '+', hsl(205, 70, 88), Z - 1);
  }
}

function drawCandy(t) {
  const st = 12.9;
  if (t < st) return;
  const sc = easeOutBack((t - st) / 0.6);
  if (sc < 0.03) return;
  const canes = [[36, 29, 1], [45, 35, 0.8]];
  for (let c = 0; c < canes.length; c++) {
    floorPt(canes[c][0], canes[c][1]);
    const bx = FPX, by = FPY, Z = FPZ + 4, k = canes[c][2] * sc;
    const Hh = 15 * k, R = 3.4 * k;
    const pts = [];
    const n1 = Math.max(2, Math.ceil(Hh * 2));
    for (let s = 0; s <= n1; s++) pts.push([bx, by - (s / n1) * Hh * CP]);
    const n2 = Math.max(2, Math.ceil(R * 5));
    for (let s = 1; s <= n2; s++) {
      const th = Math.PI - Math.PI * 1.1 * s / n2;
      pts.push([bx + R + R * Math.cos(th), by - (Hh + R * AR * 1.25 * Math.sin(th)) * CP]);
    }
    for (let i = 0; i < pts.length; i++) {
      const red = Math.floor(i / 3) % 2 === 0;
      const x = Math.floor(pts[i][0]), y = Math.floor(pts[i][1]);
      put(x, y, red ? '@' : '#', red ? hsl(354, 80, 56) : hsl(210, 12, 96), Z);
      put(x + 1, y, red ? '#' : '%', red ? hsl(354, 78, 38) : hsl(214, 14, 74), Z);
    }
    const tp = pts[pts.length - 1 - Math.floor(pts.length * 0.3)];
    if (Math.sin(t * 3 + c * 2) > 0.6) put(Math.floor(tp[0]) + 2, Math.floor(tp[1]) - 1, '*', hsl(48, 40, 96), Z + 1);
  }
}

function drawWreath(t) {
  const st = 13.5;
  if (t < st) return;
  const sc = easeOutBack((t - st) / 0.6);
  if (sc < 0.03) return;
  const W0 = 0, W1 = 42, R = 15 * sc;
  const n = Math.ceil(R * 12) + 8;
  for (let i = 0; i < n; i++) {
    const th = i / n * TAU;
    for (let k = -2; k <= 2; k++) {
      const rr = R + k * 0.9;
      floorPt(W0 + rr * Math.cos(th), W1 + rr * Math.sin(th));
      const hh = hash3(i, k + 5, 31);
      const lit = 0.55 + 0.45 * Math.cos(th + 0.6 - CYAW);
      const L = 10 + 26 * lit * (0.6 + 0.4 * hh);
      put(FPX, FPY - (0.4 + 0.4 * (k === 0 ? 1 : 0)) * CP, L > 30 ? '%' : (L > 20 ? '&' : '8'), hsl(148 + hh * 12, 62, L), FPZ + 3);
    }
  }
  const rot = t * 0.6;
  for (let b = 0; b < 8; b++) {
    const th = b * TAU / 8 + rot;
    floorPt(W0 + (R + 0.5) * Math.cos(th), W1 + (R + 0.5) * Math.sin(th));
    put(FPX, FPY - CP, '@', hsl(354, 80, 50), FPZ + 4);
  }
  for (let c = 0; c < 4; c++) {
    const th = Math.PI / 4 + c * Math.PI / 2;
    floorPt(W0 + R * Math.cos(th), W1 + R * Math.sin(th));
    const x = Math.floor(FPX), y = Math.floor(FPY), z = FPZ + 5;
    const hgt = Math.max(1, Math.round(3 * sc * CP + 1));
    for (let r = 0; r < hgt; r++) {
      put(x, y - r, '|', hsl(46, 30, 90 - 6 * r), z);
      put(x + 1, y - r, '|', hsl(46, 22, 74), z);
    }
    if (sc > 0.8) {
      const fl = Math.sin(t * 9 + c * 2.1);
      put(x, y - hgt - 1, fl > 0 ? '^' : '*', hsl(40, 100, 62), z + 1);
      put(x, y - hgt, '@', hsl(46, 100, 82), z + 1);
      addHalo(x, y - hgt, 0.7, 3.6, 40, 100);
    }
  }
  floorPt(W0, W1 + R);
  const bx = Math.floor(FPX - 3 * sc), by = Math.floor(FPY) - 1, bz = FPZ + 8;
  const rd = hsl(354, 80, 46), rl = hsl(354, 80, 58);
  put(bx, by, '>', rl, bz); put(bx + 1, by, '@', rd, bz); put(bx + 2, by, '@', rd, bz);
  put(bx + 3, by, '@', rd, bz); put(bx + 4, by, '<', rl, bz); put(bx + 5, by, '<', rl, bz);
  put(bx + 1, by + 1, '#', rd, bz); put(bx + 4, by + 1, '#', rd, bz);
}

const stockings = [];
(function () {
  const tiers = [1, 2, 3, 1], angs = [0.9, 2.5, 4.2, 5.4];
  for (let s = 0; s < 4; s++) {
    const i = tiers[s], a = angs[s];
    const m = lobeM(i, a);
    const k = gK, sh = gSh, u = 0.05;
    stockings.push({
      f: TS[i] + u * TH[i], a: a, red: s % 2 === 0,
      r: RT[i] * (1 - 0.65 * u) * m * 0.9,
      dd: RT[i] * 0.15 * LOB[i].dr[k] * (0.5 + 0.5 * Math.sqrt(sh)) * 0.9
    });
  }
})();
const STK = ['#####', ' @@@ ', ' @@@ ', ' @@@@', ' @@@@'];
function drawStockings(t) {
  const st = 14.1, rot = t * 0.5;
  for (let i = 0; i < stockings.length; i++) {
    const s = stockings[i];
    const p = (t - st - 0.15 * i) / 0.45;
    if (p <= 0) continue;
    const e = easeOutBack(p);
    const phi = s.a + rot;
    const x = CX + s.r * Math.sin(phi), z = s.r * Math.cos(phi);
    const y = BASE - s.f * TREEH + s.dd * AR + z * TILT + 2.5 - (1 - e) * 10;
    const lit = clamp((-Math.sin(phi) * 0.93 + Math.cos(phi) * 0.37 + 0.35) / 1.3, 0.25, 1);
    const bx = Math.floor(x) - 2, by = Math.floor(y);
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const g = STK[r].charAt(c);
        if (g === ' ') continue;
        let color;
        if (r === 0) color = hsl(210, 12, 60 + 36 * lit);
        else if (s.red) color = hsl(354, 78, 22 + 34 * lit);
        else color = hsl(140, 55, 18 + 30 * lit);
        if (r === 3 && c >= 3 || r === 4) color = hsl(46, 60, 40 + 26 * lit);
        put(bx + c, by + r, g, color, z + 5);
      }
    }
  }
}

const SLEIGH = [
  '       o       ',
  '      rrr      ',
  '      www      ',
  '  sss rrrrr    ',
  ' ssssssrrrrrr  ',
  ' rrrrrrrrrrrrr ',
  ' gggggggggggg  ',
  'kkkkkkkkkkkkkk,'
];
function sleighPos(t, back) {
  const psi = (t - 14.9) * 0.42 + Math.PI * 1.5 - back;
  const wx = 78 * Math.sin(psi), wz = 78 * Math.cos(psi);
  const hgt = 94 + 3 * Math.sin(t * 0.9 - back * 5);
  floorPt(wx, wz);
  return hgt;
}
function drawSleigh(t) {
  const st = 14.9;
  if (t < st) return;
  const fade = clamp((t - st) / 0.8, 0, 1);
  for (let j = 36; j >= 1; j--) {
    const hg = sleighPos(t, j * 0.014);
    const hue = (j * 10 + t * 100) % 360;
    put(FPX, FPY - hg * CP + 4 * CP + Math.sin(j * 0.5 + t * 6) * 0.7, j < 10 ? '*' : (j < 22 ? '+' : '.'), hsla(hue, 90, 78, (1 - j / 36) * fade), FPZ + 60);
  }
  const hg = sleighPos(t, 0);
  const sx = FPX, sy = FPY - hg * CP, sz = FPZ + 60;
  const hg2 = sleighPos(t + 0.05, 0);
  const flip = FPX < sx;
  for (let r = 0; r < SLEIGH.length; r++) {
    for (let c = 0; c < 15; c++) {
      const s = SLEIGH[r].charAt(flip ? 14 - c : c);
      if (s === ' ') continue;
      let g = '#', col2;
      if (s === 'r') col2 = hsl(354, 78, 48);
      else if (s === 'w') { g = '@'; col2 = hsl(210, 12, 95); }
      else if (s === 'o') { g = '@'; col2 = hsl(210, 12, 98); }
      else if (s === 's') { g = '8'; col2 = hsl(28, 50, 34); }
      else if (s === 'g') { g = '='; col2 = hsl(44, 66, 62); }
      else if (s === ',') { g = '.'; col2 = hsl(44, 66, 70); }
      else col2 = hsl(26, 40, 28);
      put(sx - 7 + c, sy + (r - 4) * CP, g, col2, sz + 1);
    }
  }
  addHalo(sx, sy, 0.5, 4, 44, 70);
}

function drawSky(t) {
  const st = 15.6;
  if (t < st) return;
  for (let i = 0; i < 44; i++) {
    const ts = st + i * 0.035;
    if (t < ts) continue;
    const x = hash3(i, 1, 41) * COLS;
    const y = hash3(i, 2, 41) * NR * 0.21 + 1.5;
    const tw = Math.sin(t * (1.2 + hash3(i, 3, 41) * 2) + i * 3);
    const fade = clamp((t - ts) / 0.4, 0, 1);
    const g = tw > 0.6 ? '*' : (tw > 0 ? '+' : '.');
    const hue = hash3(i, 4, 41) < 0.5 ? 48 : 210;
    put(x, y, g, hsla(hue, 55, 90, fade * (0.45 + 0.4 * (tw * 0.5 + 0.5))), -900);
  }
}

function drawMini(t) {
  const defs = [[-52, 17, 16.0], [52, 23, 16.3]];
  for (let d = 0; d < 2; d++) {
    const st = defs[d][2];
    if (t < st) continue;
    const sc = easeOutBack((t - st) / 0.5);
    if (sc < 0.03) continue;
    floorPt(defs[d][0], defs[d][1]);
    const bx = FPX, by = FPY, Z = FPZ + 2;
    const Hh = Math.max(2, Math.round(13 * sc));
    const ws = Math.min(1, sc);
    for (let q = 0; q < Hh; q++) {
      const y = by - (2 + (Hh - 1 - q)) * CP;
      const tier = Math.floor(q / 4.3), w = (q % 4.3) / 4.3;
      const hw = (0.7 + tier * 1.6 + w * 1.5) * ws;
      const xr = Math.ceil(hw);
      for (let x = -xr; x <= xr; x++) {
        if (Math.abs(x) > hw + 0.3) continue;
        const hh = hash3(x + d * 9, q, 43);
        const lit = clamp(0.62 - 0.5 * x / (hw + 0.5), 0.1, 1);
        const L = 9 + 30 * lit * (0.6 + 0.4 * hh);
        put(bx + x, y, L > 30 ? '%' : (L > 20 ? '&' : '8'), hsl(148 + hh * 12, 62, L), Z);
        if (hh > 0.93 && sc > 0.9) put(bx + x, y, '@', hsl((hh * 900) % 360, 90, 52 + 14 * Math.sin(t * 3 + hh * 90)), Z + 1);
      }
    }
    put(bx, by - CP, '#', hsl(22, 46, 14), Z); put(bx + 1, by - CP, '#', hsl(22, 46, 9), Z);
    put(bx, by - 2 * CP, '#', hsl(22, 46, 14), Z);
    if (sc > 0.8) {
      const topY = by - (2 + (Hh - 1) + 1) * CP;
      put(bx, topY, '*', hsl(44, 66, 78), Z + 2);
      addHalo(bx, topY, 0.6, 3, 44, 70);
    }
  }
}

const GINGER = [
  '  #####  ',
  '  #o.o#  ',
  '  ##v##  ',
  '   ###   ',
  'o#######o',
  ' ###o### ',
  '  ##o##  ',
  ' ###.### ',
  ' ##   ## ',
  '##     ##'
];
function drawGinger(t) {
  const st = 17.0;
  if (t < st) return;
  const e = easeOutBack((t - st) / 0.5);
  if (e < 0.03) return;
  floorPt(-30, 52);
  const bx = FPX - 4, by = FPY, Z = FPZ + 4;
  const yo = -(1 - e) * 8;
  const wob = Math.sin(t * 3) > 0.5 ? 1 : 0;
  for (let r = 0; r < GINGER.length; r++) {
    for (let c = 0; c < 9; c++) {
      const s = GINGER[r].charAt(c);
      if (s === ' ') continue;
      let g, col2;
      if (s === '#') { g = (r + c) % 3 === 0 ? '8' : '#'; col2 = hsl(28, 55, c < 4 ? 46 : 34); }
      else if (s === 'v') { g = 'v'; col2 = hsl(210, 12, 95); }
      else if (s === '.') { g = '.'; col2 = hsl(210, 12, 95); }
      else { g = 'o'; col2 = hsl(r === 4 ? 354 : 210, r === 4 ? 78 : 12, r === 4 ? 56 : 96); }
      put(bx + c + (r === 4 ? wob : 0), by - (9 - r) * CP + yo, g, col2, Z);
    }
  }
}

function drawHolly(t) {
  const st = 17.5;
  if (t < st) return;
  const e = easeOutBack((t - st) / 0.5);
  if (e < 0.03) return;
  const rows = ['  @ @  ', '&&&@&&&', ' &&&&& '];
  const sites = [[-18, 52], [17, 52]];
  for (let s = 0; s < 2; s++) {
    floorPt(sites[s][0], sites[s][1]);
    const bx = FPX - 3, by = FPY + (e < 1 ? (1 - e) * -3 : 0), Z = FPZ + 4;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 7; c++) {
        const g = rows[r].charAt(c);
        if (g === ' ') continue;
        const hh = hash3(c + s * 7, r, 47);
        put(bx + c, by - (2 - r) * CP, g, g === '@' ? hsl(354, 80, 50) : hsl(140, 60, 20 + 12 * hh), Z);
      }
    }
    put(bx + 3, by - 3 * CP, '*', hsl(40, 25, 96), Z + 1);
  }
}


/* ------------------------------------------------------------------ */
/* scenery: sprites standing in the 3D world                          */
/* ------------------------------------------------------------------ */
let WX = 0, WZ = 0, SBX = 0, SBY = 0, SBS = 1;
function floorInv(x, y) {
  const X = x + 0.5 - CX, Z = (y + 0.5 - FY) / (AR * FS);
  WX = X * YC - Z * YS; WZ = X * YS + Z * YC;
}
const PAL = {
  red: hsl(354, 78, 48), grn: hsl(140, 55, 30), wht: hsl(210, 12, 96), brn: hsl(26, 50, 30),
  gld: hsl(44, 66, 62), org: hsl(24, 92, 54), nav: hsl(215, 30, 24), yel: hsl(48, 100, 66),
  skin: hsl(24, 60, 72), blu: hsl(210, 70, 52), blk: hsl(220, 25, 12), ice: hsl(200, 45, 70)
};
function drawSprite(t, t0, wx, wz, rows, leg, o) {
  if (t < t0) return false;
  const e = easeOutBack((t - t0) / 0.5);
  if (e < 0.03) return false;
  o = o || {};
  const S = o.s || 1;
  floorPt(wx, wz);
  const w = rows[0].length, h = rows.length;
  const bx = Math.floor(FPX - w * S / 2), by = FPY - (o.lift || 0) * CP + (o.bob || 0) - (1 - e) * 8;
  const Z = FPZ + 3 + (o.zb || 0);
  SBX = bx; SBY = by; SBS = S;
  for (let r = 0; r < h; r++) {
    const row = rows[r];
    for (let c = 0; c < w; c++) {
      const g = row.charAt(o.flip ? w - 1 - c : c);
      if (g === ' ') continue;
      const L = leg[g];
      if (!L) continue;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) put(bx + c * S + sx, by - ((h - 1 - r) * S + (S - 1 - sy)) * CP, L[0], L[1], Z);
      }
    }
  }
  return true;
}
const SP_ELF = ['  w  ', ' ggg ', ' sss ', 'rgggr', ' ggg ', ' b b '];
const LG_ELF = { w: ['@', PAL.wht], g: ['#', PAL.grn], s: ['@', PAL.skin], r: ['#', PAL.red], b: ['#', PAL.brn] };
const SP_BOX = ['yyyy', 'rrrr', 'rrrr'];
const LG_BOX = { y: ['=', PAL.gld], r: ['#', PAL.red] };
const SP_CAR = [' tt ', ' ss ', 'cccc', 'bbbw', 'bbbw', ' kk '];
function carLeg(coat, scarf) {
  return { t: ['#', hsl(coat, 60, 30)], s: ['@', PAL.skin], c: ['#', hsl(scarf, 80, 50)], b: ['#', hsl(coat, 55, 38)], w: ['=', PAL.wht], k: ['#', PAL.blk] };
}
const LG_CAR = [carLeg(354, 140), carLeg(210, 44), carLeg(140, 354)];
const SP_PEN = [' kkk ', 'kwkwk', 'kkokk', 'kwwwk', 'kwwwk', ' o o '];
const LG_PEN = { k: ['#', PAL.nav], w: ['@', PAL.wht], o: ['>', PAL.org] };
const SP_NUT = ['  y  ', ' yyy ', ' sss ', ' kkk ', 'rrrrr', 'rgrgr', 'rrrrr', 'rrrrr', ' w w ', ' w w ', 'kkkkk'];
const LG_NUT = { y: ['=', PAL.gld], s: ['@', PAL.skin], k: ['#', PAL.blk], r: ['#', PAL.red], g: ['@', PAL.gld], w: ['#', PAL.wht] };
const SP_HOUSE = [
  '       *       ',
  '      /#\\  cc  ',
  '     /###\\ cc  ',
  '    /#####\\cc  ',
  '   /#######\\   ',
  '  wwwwwwwwwww  ',
  '  byybbbbyybb  ',
  '  byybbkbyybb  ',
  '  rbbbbkbbbbr  ',
  '  wwwwwwwwwww  '
];
const LG_HOUSE = {
  '*': ['*', PAL.gld], '/': ['/', PAL.red], '\\': ['\\', PAL.red], '#': ['#', hsl(354, 70, 40)],
  c: ['8', hsl(14, 50, 34)], w: ['=', PAL.wht], b: ['#', hsl(28, 55, 36)], y: ['@', PAL.yel],
  k: ['#', hsl(22, 40, 14)], r: ['|', PAL.red]
};

const T_ELF = 17.8, T_CAR = 18.3, T_PEN = 18.8, T_NUT = 19.2, T_FIRE = 19.6, T_HOUSE = 20.0;
function drawCast(t) {
  const bob = function (k, a) { return -Math.max(0, Math.sin(t * 6 + k)) * a; };
  drawSprite(t, T_ELF, 12, 66, SP_ELF, LG_ELF, { bob: bob(0, 1.2), s: 2 });
  drawSprite(t, T_ELF + 0.1, 28, 66, SP_ELF, LG_ELF, { bob: bob(2, 1.2), flip: true, s: 2 });
  drawSprite(t, T_ELF + 0.2, 20, 70, SP_BOX, LG_BOX, { s: 2 });
  for (let i = 0; i < 3; i++) {
    drawSprite(t, T_CAR + 0.1 * i, -58 + i * 11, 58 + (i === 1 ? 5 : 0), SP_CAR, LG_CAR[i], { bob: bob(i * 1.7, 1), s: 2 });
  }
  drawSprite(t, T_PEN, 28, -52, SP_PEN, LG_PEN, { bob: -Math.abs(Math.sin(t * 5)) * 1, flip: true, s: 2 });
  drawSprite(t, T_PEN + 0.1, 42, -46, SP_PEN, LG_PEN, { bob: -Math.abs(Math.sin(t * 5 + 1.3)) * 1, s: 2 });
  drawSprite(t, T_NUT, 60, -6, SP_NUT, LG_NUT, { s: 2 });
  if (drawSprite(t, T_HOUSE, -46, -60, SP_HOUSE, LG_HOUSE, { s: 2 })) {
    const h = SP_HOUSE.length, S = SBS;
    const hy = SBY - ((h - 1 - 6) * S) * CP;
    addHalo(SBX + 3 * S + 1, hy, 0.8, 5, 46, 100); addHalo(SBX + 9 * S + 1, hy, 0.8, 5, 46, 100);
    floorPt(-46, -60);
    for (let k = 0; k < 6; k++) {
      const ph = frac(t * 0.22 + k / 6);
      put(SBX + 11.5 * S + Math.sin(ph * 5 + k) * 2 + ph * 6, SBY - (h - 2) * S * CP - ph * 14, ph < 0.4 ? 'o' : (ph < 0.75 ? ':' : '.'), hsla(210, 10, 82, 1 - ph), FPZ + 6);
    }
  }
}
function drawFire(t) {
  if (t < T_FIRE) return;
  const e = clamp((t - T_FIRE) / 0.6, 0, 1);
  floorPt(-62, 38);
  const bx = Math.floor(FPX), by = Math.floor(FPY), Z = FPZ + 3;
  put(bx - 2, by, '=', PAL.brn, Z); put(bx - 1, by, '=', PAL.brn, Z); put(bx, by, '8', hsl(20, 60, 22), Z);
  put(bx + 1, by, '=', PAL.brn, Z); put(bx + 2, by, '=', PAL.brn, Z);
  put(bx - 1, by - 1, '/', PAL.brn, Z); put(bx + 1, by - 1, '\\', PAL.brn, Z);
  for (let k = -2; k <= 2; k++) {
    const hh = Math.round((3 - Math.abs(k) * 0.7 + 1.2 * Math.sin(t * 11 + k * 2.3)) * e * CP + 1);
    for (let r = 0; r < hh; r++) {
      const v = r / Math.max(1, hh);
      put(bx + k, by - 1 - r, v > 0.7 ? '^' : (v > 0.35 ? '*' : '@'), hsl(52 - 36 * v, 100, 66 - 12 * v), Z + 1);
    }
  }
  for (let j = 0; j < 5; j++) {
    const ph = frac(t * 0.8 + j * 0.37);
    put(bx - 2 + j + Math.sin(t * 4 + j) , by - 3 - ph * 8, '.', hsla(30, 100, 70, 1 - ph), Z + 2);
  }
  addHalo(bx, by - 2, 0.9 * e, 6, 28, 100);
}


const T_POND = 20.5, T_FENCE = 21.4, T_DRIFT = 21.8, T_TRAIN = 22.2, T_OWL = 22.6, T_ROBIN = 22.9, T_AUR = 23.3, T_MOON = 23.9;
const SP_SKT = [' s ', 'bbb', ' b ', 'kkk'];
function sktLeg(h) { return { s: ['@', PAL.skin], b: ['#', hsl(h, 75, 48)], k: ['-', PAL.wht] }; }
const LG_SKT = [sktLeg(354), sktLeg(210)];
function drawPond(t) {
  if (t < T_POND) return;
  const e = easeOut((t - T_POND) / 1.0), R = 18 * e, px = 46, pz = -58;
  floorPt(px, pz);
  const cx0 = FPX, cy0 = FPY;
  const ry = R * AR * FS + 2;
  for (let yy = Math.floor(cy0 - ry); yy <= Math.ceil(cy0 + ry); yy++) {
    for (let xx = Math.floor(cx0 - R - 2); xx <= Math.ceil(cx0 + R + 2); xx++) {
      floorInv(xx, yy);
      const d = Math.sqrt((WX - px) * (WX - px) + (WZ - pz) * (WZ - pz)) / Math.max(R, 0.01);
      if (d > 1) continue;
      const h = hash3(xx, yy, 71);
      if (d > 0.86) { put(xx, yy, '#', hsl(210, 15, 80 + 12 * h), -480); continue; }
      const L = 40 + 22 * h + 14 * Math.sin(t * 2 + xx * 0.4 + yy * 0.7);
      put(xx, yy, h < 0.5 ? '=' : '-', hsl(200, 50, L), -480);
    }
  }
  if (e < 0.9) return;
  for (let k = 0; k < 2; k++) {
    const a = t * 0.9 + k * Math.PI;
    const dX = -9 * Math.sin(a) * YC + 7 * Math.cos(a) * YS;
    drawSprite(t, T_POND + 1, px + 9 * Math.cos(a), pz + 7 * Math.sin(a), SP_SKT, LG_SKT[k], { flip: dX < 0, zb: 2, s: 2 });
  }
}
function drawFence(t) {
  if (t < T_FENCE) return;
  const e = clamp((t - T_FENCE) / 1.2, 0, 1);
  const N = 11, R = 84;
  let pwx = 0, pwz = 0;
  const hgt = Math.max(1, Math.round(5 * e * CP) + 1);
  for (let i = 0; i < N; i++) {
    const a = (-75 + 150 * i / (N - 1)) * Math.PI / 180;
    const wx = R * Math.sin(a), wz = -R * Math.cos(a);
    floorPt(wx, wz);
    const x = Math.floor(FPX), y = FPY, z = FPZ + 2;
    for (let r = 0; r < hgt; r++) put(x, y - r, '|', PAL.brn, z);
    if (e > 0.7) {
      const lamp = 0.6 + 0.4 * Math.sin(t * 3 + i * 1.7);
      put(x, y - hgt, '@', hsl(44 + 6 * lamp, 100, 55 + 25 * lamp), z + 1);
      addHalo(x, y - hgt, 0.55, 3, 44, 100);
    }
    if (i > 0) {
      for (let k = 1; k < 9; k++) {
        floorPt(lerp(pwx, wx, k / 9), lerp(pwz, wz, k / 9));
        put(FPX, FPY - hgt * 0.6, '-', PAL.brn, FPZ + 1);
      }
    }
    pwx = wx; pwz = wz;
  }
}
const DRIFTS = [[-72, -14, 11, 3], [74, -4, 12, 3], [-18, -72, 13, 4], [22, -74, 11, 3], [70, 50, 10, 3], [-74, 40, 9, 2]];
function drawDrifts(t) {
  if (t < T_DRIFT) return;
  const g = clamp((t - T_DRIFT) / 3, 0, 1);
  for (let d = 0; d < DRIFTS.length; d++) {
    floorPt(DRIFTS[d][0], DRIFTS[d][1]);
    const rx = DRIFTS[d][2], bx = Math.floor(FPX);
    for (let dx = -rx; dx <= rx; dx++) {
      const f = Math.sqrt(1 - (dx / rx) * (dx / rx));
      const hh = Math.round(DRIFTS[d][3] * g * f * CP);
      for (let r = 0; r <= hh; r++) {
        put(bx + dx, FPY - r, r === hh ? ':' : '.', r === hh ? hsl(210, 30, 94) : hsl(215, 22, 78 - 6 * r), FPZ + 1);
      }
    }
  }
  const Ry = 0.8 * COLS * AR * FS;
  for (let k = 0; k < 14; k++) {
    const x = frac(t * 0.1 + hash3(k, 1, 60)) * (COLS + KL + KR + 20) - KL - 10;
    const y = FY + (hash3(k, 2, 60) * 2 - 1) * Ry * 0.8;
    put(x, y, k % 2 ? '~' : '-', hsla(210, 25, 90, 0.5 * g), -300);
  }
}
const SP_ENG = [' k  ', 'bbbb', 'bbbr', ' oo '];
const LG_ENG = { k: ['#', PAL.blk], b: ['#', hsl(210, 70, 46)], r: ['@', PAL.red], o: ['0', PAL.blk] };
const SP_WAG = ['cccc', 'cwwc', ' oo '];
function wagLeg(h) { return { c: ['#', hsl(h, 75, 46)], w: ['@', PAL.wht], o: ['0', PAL.blk] }; }
const LG_WAG = [wagLeg(354), wagLeg(140), wagLeg(44), wagLeg(290)];
function drawTrain(t) {
  if (t < T_TRAIN) return;
  const e = clamp((t - T_TRAIN) / 1.0, 0, 1), R = 66;
  for (let i = 0; i < 240; i++) {
    if (hash3(i, 5, 61) > e) continue;
    const th = i / 240 * TAU;
    floorPt(R * Math.cos(th), R * Math.sin(th));
    put(FPX, FPY, i % 3 === 0 ? '+' : '.', hsl(26, 30, 44), -470);
  }
  for (let k = 0; k < 5; k++) {
    const th = t * 0.3 - k * 0.15;
    floorPt(R * Math.cos(th), R * Math.sin(th));
    const x0 = FPX;
    floorPt(R * Math.cos(th + 0.02), R * Math.sin(th + 0.02));
    const flip = FPX < x0;
    drawSprite(t, T_TRAIN + 0.3, R * Math.cos(th), R * Math.sin(th), k === 0 ? SP_ENG : SP_WAG, k === 0 ? LG_ENG : LG_WAG[k - 1], { flip: flip, zb: 1, s: 2 });
  }
}
const perches = [];
(function () {
  const defs = [[2, 2.0], [4, 4.4]];
  for (let q = 0; q < defs.length; q++) {
    const i = defs[q][0], a = defs[q][1];
    const m = lobeM(i, a);
    const k = gK, sh = gSh, u = 0.05;
    perches.push({
      f: TS[i] + u * TH[i], a: a,
      r: RT[i] * (1 - 0.65 * u) * m * 0.9,
      dd: RT[i] * 0.15 * LOB[i].dr[k] * (0.5 + 0.5 * Math.sqrt(sh)) * 0.9
    });
  }
})();
const SP_OWL = ['b   b', 'bbbbb', 'byoyb', 'bwwwb', ' bbb '];
const LG_OWL = { b: ['#', hsl(26, 45, 34)], y: ['@', PAL.yel], o: ['>', PAL.org], w: ['%', hsl(30, 40, 70)] };
const SP_ROB = ['bbo', 'brr', ' k '];
const LG_ROB = { b: ['#', hsl(26, 35, 36)], o: ['>', PAL.org], r: ['@', hsl(8, 85, 56)], k: ['|', PAL.blk] };
function drawPerches(t) {
  const T0s = [T_OWL, T_ROBIN], rot = t * 0.5 + CYAW;
  for (let q = 0; q < perches.length; q++) {
    if (t < T0s[q]) continue;
    const e = easeOutBack((t - T0s[q]) / 0.5);
    if (e < 0.03) continue;
    const p = perches[q], phi = p.a + rot;
    const x = CX + p.r * Math.sin(phi), z = p.r * Math.cos(phi);
    let y = BASE - p.f * TREEH + p.dd * AR + z * TILT + 2.5 - (1 - e) * 10;
    const rows = q === 0 ? SP_OWL : SP_ROB, leg = q === 0 ? LG_OWL : LG_ROB;
    if (q === 1) y -= Math.max(0, Math.sin(t * 4)) * 1.2;
    const w = rows[0].length, h = rows.length, bx = Math.floor(x - w / 2), by = Math.floor(y);
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const g = rows[r].charAt(c);
        if (g === ' ') continue;
        put(bx + c, by - (h - 1 - r) * CP, leg[g][0], leg[g][1], z + 6);
      }
    }
  }
}
function drawAurora(t) {
  if (t < T_AUR) return;
  const fade = clamp((t - T_AUR) / 3, 0, 1);
  for (let x = -KL; x < COLS + KR; x++) {
    for (let b = 0; b < 3; b++) {
      const ph = x + CYAW * 30;
      const yc = NR * (0.07 + 0.035 * b) + Math.sin(ph * (0.07 + 0.02 * b) + t * (0.3 + 0.1 * b) + b * 2) * 3.2;
      const bright = 0.5 + 0.5 * Math.sin(ph * 0.19 - t * 0.7 + b);
      for (let k = 0; k < 6; k++) {
        const a = fade * (0.1 + 0.34 * bright) * (1 - k / 6);
        put(x, yc + k, k < 2 ? '|' : (k < 4 ? ':' : '.'), hsla(130 + b * 45 + 18 * Math.sin(x * 0.05 + t * 0.3), 80, 62, a), -950);
      }
    }
  }
}
function drawMoon(t) {
  if (t < T_MOON) return;
  const fade = clamp((t - T_MOON) / 1.5, 0, 1), a = 0.5 + CYAW;
  if (Math.cos(a) < 0.05) return;
  const mx = CX + 58 * Math.sin(a), my = NR * 0.1, R = 6;
  for (let yy = -R; yy <= R; yy++) {
    for (let xx = -R; xx <= R; xx++) {
      const dyc = yy / AR;
      if (xx * xx + dyc * dyc > R * R) continue;
      const cx2 = xx + 2.6;
      if (cx2 * cx2 + dyc * dyc < R * R * 0.9) continue;
      put(mx + xx, my + yy, hash3(xx, yy, 81) < 0.6 ? '@' : '#', hsla(50, 35, 92, fade), -940);
    }
  }
  addHalo(mx - 2, my, 0.5 * fade, 9, 50, 40);
}

const FONT5 = {
  P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..']
};
function drawPlay(ts) {
  const word = 'PLAY';
  const x0 = Math.floor(CX - 34.5);
  const y0 = Math.floor(NR * 0.5 - 7);
  for (let li = 0; li < 4; li++) {
    const rows = FONT5[word.charAt(li)];
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (rows[r].charAt(c) !== '#') continue;
        const hh = hash3(li * 10 + c, r, 3);
        const tw = 0.5 + 0.5 * Math.sin(ts * 2.2 + hh * 20);
        const g = tw > 0.8 ? '@' : (tw > 0.45 ? '#' : '%');
        const colr = hsl(44 + 6 * hh, 66, 58 + 26 * tw);
        for (let bx = 0; bx < 3; bx++) {
          for (let by = 0; by < 2; by++) {
            put(x0 + (li * 6 + c) * 3 + bx, y0 + r * 2 + by, g, colr, 10);
          }
        }
        if (tw > 0.85) addHalo(x0 + (li * 6 + c) * 3 + 1, y0 + r * 2, 0.4, 3, 46, 66);
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* audio                                                              */
/* ------------------------------------------------------------------ */
let AC = null, BUS = null, NOISEBUF = null;
function initAudio() {
  if (AC) { if (AC.state !== 'running') { try { AC.resume(); } catch (e) {} } return; }
  const C = window.AudioContext || window.webkitAudioContext;
  if (!C) return;
  try {
    AC = new C();
    BUS = AC.createGain(); BUS.gain.value = sceneVolume;
    const dry = AC.createGain(); dry.gain.value = 0.85;
    const wet = AC.createGain(); wet.gain.value = 0.32;
    const conv = AC.createConvolver();
    const len = Math.floor(AC.sampleRate * 2.4);
    const ir = AC.createBuffer(2, len, AC.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) { const k = 1 - i / len; d[i] = (Math.random() * 2 - 1) * k * k * k; }
    }
    conv.buffer = ir;
    const comp = AC.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 4;
    const master = AC.createGain(); master.gain.value = 1.3;
    BUS.connect(dry); BUS.connect(conv); conv.connect(wet);
    dry.connect(comp); wet.connect(comp); comp.connect(master); master.connect(AC.destination);
    NOISEBUF = AC.createBuffer(1, AC.sampleRate * 2, AC.sampleRate);
    const nd = NOISEBUF.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    AC.resume();
  } catch (e) { AC = null; }
}
function audioOK() { return AC !== null && AC.state === 'running'; }
const DEG = [0, 2, 4, 7, 9];
function note(i) {
  const oct = Math.floor(i / 5);
  const idx = ((i % 5) + 5) % 5;
  return 523.25 * Math.pow(2, (DEG[idx] + 12 * oct) / 12);
}
function panNode(p) {
  if (!p || !AC.createStereoPanner) return BUS;
  const n = AC.createStereoPanner();
  n.pan.value = clamp(p, -1, 1);
  n.connect(BUS);
  return n;
}
function envGain(t0, atk, peak, dec) {
  const g = AC.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(peak, t0 + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + atk + dec);
  return g;
}
function bell(f, t0, vol, dec, pan) {
  const out = panNode(pan);
  const P = [[1, 1, 1], [2.76, 0.2, 0.6], [5.4, 0.07, 0.35]];
  for (let i = 0; i < 3; i++) {
    const fr = f * P[i][0];
    if (fr > 18000) continue;
    const o = AC.createOscillator();
    o.type = 'sine'; o.frequency.value = fr;
    const d = dec * P[i][2];
    const g = envGain(t0, 0.004, vol * P[i][1], d);
    o.connect(g); g.connect(out);
    o.start(t0); o.stop(t0 + 0.004 + d + 0.05);
  }
}
function noise(t0, dur, vol, f0, f1, Q, pan, atk) {
  const a = Math.min(atk === undefined ? 0.01 : atk, dur * 0.5);
  const s = AC.createBufferSource();
  s.buffer = NOISEBUF; s.loop = true;
  const bp = AC.createBiquadFilter();
  bp.type = 'bandpass'; bp.Q.value = Q || 1;
  bp.frequency.setValueAtTime(f0, t0);
  bp.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
  const g = envGain(t0, a, vol, dur - a);
  s.connect(bp); bp.connect(g); g.connect(panNode(pan));
  s.start(t0, Math.random() * 1.5);
  s.stop(t0 + dur + 0.05);
}
function glide(f0, f1, t0, dur, vol, type) {
  const o = AC.createOscillator();
  o.type = type || 'sine';
  o.frequency.setValueAtTime(f0, t0);
  o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
  const a = Math.min(0.005, dur * 0.4);
  const g = envGain(t0, a, vol, dur - a);
  o.connect(g); g.connect(BUS);
  o.start(t0); o.stop(t0 + dur + 0.05);
}
function pad(f, t0, atk, dur, vol) {
  const o = AC.createOscillator();
  o.type = 'sine'; o.frequency.value = f;
  const g = AC.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(BUS);
  o.start(t0); o.stop(t0 + dur + 0.05);
}
function leavesBed(t0, dur, freq, Q, vol) {
  const s = AC.createBufferSource();
  s.buffer = NOISEBUF; s.loop = true;
  const bp = AC.createBiquadFilter();
  bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = Q;
  const g = AC.createGain();
  g.gain.setValueAtTime(0, t0);
  const steps = Math.floor(dur / 0.045);
  for (let i = 1; i <= steps; i++) {
    const x = i / steps;
    const swell = Math.pow(Math.sin(Math.PI * x), 0.8);
    const fl = 0.25 + 0.75 * Math.pow(Math.random(), 1.4);
    g.gain.linearRampToValueAtTime(Math.max(0.0001, vol * swell * fl), t0 + x * dur);
  }
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.05);
  s.connect(bp); bp.connect(g); g.connect(BUS);
  s.start(t0, Math.random() * 1.5);
  s.stop(t0 + dur + 0.1);
}
const now0 = () => AC.currentTime + 0.02;

function cueDrop() {
  const t0 = now0();
  glide(2400, 620, t0, 0.34, 0.1, 'sine');
  bell(note(7), t0, 0.1, 1.2, 0.2);
}
function cueLand() {
  const t0 = now0();
  glide(120, 44, t0, 0.5, 0.5, 'sine');
  noise(t0, 1.2, 0.22, 300, 3000, 1.2, 0, 0.5);
  bell(note(-5), t0, 0.14, 2.8, -0.2);
  bell(note(-3), t0 + 0.03, 0.12, 2.8, 0.2);
  const hi = [5, 7, 9];
  for (let k = 0; k < 3; k++) bell(note(hi[k]), t0 + 0.2 + 0.13 * k, 0.07, 1.0, (k - 1) * 0.5);
}
function cueTrunk() {
  const t0 = now0();
  for (let k = 0; k < 6; k++) {
    const tk = t0 + 0.07 * k;
    glide(180 + k * 28, (180 + k * 28) * 0.7, tk, 0.09, 0.14, 'triangle');
    noise(tk, 0.03, 0.06, 900 + k * 80, 900 + k * 80, 1.5, 0, 0.003);
  }
}
function cueRing() {
  const t0 = now0();
  noise(t0, 0.6, 0.2, 400, 3500, 1.5, 0, 0.3);
  glide(330, 990, t0, 0.6, 0.09, 'sine');
  bell(note(7), t0 + 0.6, 0.1, 1.4, 0);
}
function cueLeaves() {
  const t0 = now0();
  leavesBed(t0, 3.6, 3200, 1.1, 0.03);
  leavesBed(t0, 3.6, 6200, 1.3, 0.018);
}
function cueStar() {
  const t0 = now0();
  for (let k = 0; k < 5; k++) bell(note(5 + k), t0 + 0.06 * k, 0.08, 0.6, (k - 2) * 0.15);
  const t1 = t0 + 0.38;
  const ch4 = [5, 7, 8, 10], pn = [-0.6, -0.2, 0.2, 0.6];
  for (let k = 0; k < 4; k++) bell(note(ch4[k]), t1, 0.1, 2.2, pn[k]);
  noise(t1, 1.0, 0.035, 8000, 8000, 1.0, 0, 0.2);
}
function cueComets() {
  const t0 = now0();
  noise(t0, 3.0, 0.12, 5000, 500, 1.2, 0, 0.8);
  for (let k = 0; k < 24; k++) {
    const idx = 11 - Math.floor(k * 13 / 24);
    bell(note(idx), t0 + k * 0.125, 0.08, 0.9, (k % 2) ? 0.9 : -0.9);
  }
}
function cueLit() {
  const t0 = now0();
  const ids = [-5, -3, -2, 0];
  for (let k = 0; k < 4; k++) pad(note(ids[k]), t0, 0.4, 3.0, 0.07);
  bell(note(10), t0, 0.1, 2.0, 0);
}
function cueGift(i) {
  const t0 = now0();
  const f0 = 300 + i * 50;
  glide(f0, f0 * 3.2, t0, 0.075, 0.1, 'sine');
  noise(t0, 0.03, 0.05, 2600, 2600, 1.2, 0, 0.003);
  bell(note([5, 7, 8, 10, 12][i]), t0 + 0.06, 0.1, 1.2, (i - 2) * 0.3);
}
function cueDeer() {
  const t0 = now0();
  for (let k = 0; k < 7; k++) bell(note(5 + k), t0 + 0.1 * k, 0.08, 0.9, -0.8 + k * 0.8 / 3);
  for (let s = 0; s < 8; s++) {
    const ts = t0 + 0.9 + 0.17 * s;
    const v = 1 - 0.1 * s;
    noise(ts, 0.05, 0.05 * v, 6000, 6000, 3, 0, 0.004);
    for (let k = 0; k < 4; k++) bell(note(11) * (1 + (k - 1.5) * 0.004) * (k < 2 ? 1 : 1.26), ts, 0.025 * v, 0.14, 0.3);
  }
}
function cueSnowman() {
  const t0 = now0();
  glide(260, 830, t0, 0.09, 0.1, 'sine');
  noise(t0, 0.05, 0.06, 2800, 2800, 1.2, 0, 0.004);
  const ns = [3, 5, 7, 8, 10, 12];
  for (let k = 0; k < ns.length; k++) bell(note(ns[k]), t0 + 0.08 + 0.09 * k, 0.08, 1.4, -0.7 + 0.28 * k);
  const ids = [0, 2, 4, 7];
  for (let k = 0; k < 4; k++) pad(note(ids[k]), t0 + 0.2, 0.3, 2.6, 0.05);
}
function cueWreath() {
  const t0 = now0();
  const ids = [0, 2, 4];
  for (let k = 0; k < 3; k++) pad(note(ids[k]), t0, 0.25, 2.2, 0.05);
  bell(note(9), t0, 0.08, 1.4, -0.3); bell(note(12), t0 + 0.12, 0.07, 1.4, 0.3);
}
function cueStock() {
  const t0 = now0();
  for (let k = 0; k < 4; k++) bell(note(7 + k * 2), t0 + 0.15 * k, 0.07, 1.0, -0.6 + 0.4 * k);
}
function cueSleigh() {
  const t0 = now0();
  noise(t0, 4.2, 0.05, 700, 2200, 1.0, 0, 1.2);
  for (let s = 0; s < 26; s++) {
    const ts = t0 + 0.16 * s;
    const pan = -0.9 + 1.8 * s / 25;
    const v = Math.sin(Math.PI * s / 25) * 0.9 + 0.1;
    noise(ts, 0.05, 0.045 * v, 6000, 6000, 3, pan, 0.004);
    for (let k = 0; k < 3; k++) bell(note(11) * (1 + k * 0.004) * (k === 2 ? 1.26 : 1), ts, 0.02 * v, 0.14, pan);
  }
}
function cueStars() {
  const t0 = now0();
  for (let k = 0; k < 10; k++) bell(note(12 + (k * 2) % 6), t0 + 0.14 * k, 0.045, 1.2, Math.sin(k * 2.3) * 0.8);
}
function cueMini() {
  const t0 = now0();
  glide(280, 900, t0, 0.07, 0.07, 'sine');
  bell(note(9), t0 + 0.06, 0.07, 1.0, 0); bell(note(12), t0 + 0.16, 0.06, 1.0, 0);
}
function cueGinger() {
  const t0 = now0();
  glide(250, 800, t0, 0.08, 0.09, 'sine');
  const ns = [7, 9, 7, 10];
  for (let k = 0; k < ns.length; k++) bell(note(ns[k]), t0 + 0.08 + 0.1 * k, 0.07, 0.8, -0.4 + 0.25 * k);
}
function cueHolly() {
  const t0 = now0();
  bell(note(11), t0, 0.07, 1.4, -0.4); bell(note(14), t0 + 0.1, 0.07, 1.6, 0.4);
}
function cueCandy() {
  const t0 = now0();
  glide(300, 960, t0, 0.07, 0.08, 'sine');
  const ns = [10, 12, 14, 12, 15];
  for (let k = 0; k < ns.length; k++) bell(note(ns[k]), t0 + 0.07 + 0.1 * k, 0.06, 1.1, 0.5 - 0.2 * k);
}
const CUES = [
  [0.05, cueDrop], [0.39, cueLand], [1.05, cueTrunk], [1.2, cueRing], [1.8, cueLeaves],
  [5.27, cueStar], [5.95, cueComets], [8.95, cueLit], [10.55, cueDeer], [12.05, cueSnowman], [12.9, cueCandy], [13.5, cueWreath], [14.1, cueStock], [14.9, cueSleigh], [15.6, cueStars], [16.0, cueMini], [16.3, cueMini], [17.0, cueGinger], [17.5, cueHolly]
];
for (let i = 0; i < 5; i++) CUES.push([9.05 + 0.26 * i, (function (n) { return function () { cueGift(n); }; })(i)]);


function cuePop(n) {
  if (!audioOK()) return;
  const t0 = now0();
  const f0 = 280 + n * 22;
  glide(f0, f0 * 3, t0, 0.07, 0.07, 'sine');
  bell(note(4 + (n * 3) % 9), t0 + 0.06, 0.07, 1.1, Math.sin(n * 2.1) * 0.6);
  bell(note(7 + (n * 2) % 7), t0 + 0.16, 0.05, 1.0, Math.sin(n * 1.3) * 0.6);
}
(function () {
  const L = [T_ELF, T_CAR, T_PEN, T_NUT, T_FIRE, T_HOUSE, T_POND, T_FENCE, T_DRIFT, T_TRAIN, T_OWL, T_ROBIN, T_AUR, T_MOON];
  L.forEach(function (tt, n) { CUES.push([tt, function () { cuePop(n); }]); });
})();


/* ------------------------------------------------------------------ */
/* taps, shake, fireworks finale, snow-globe dome                     */
/* ------------------------------------------------------------------ */
const EV = [];
const HIT = { g: [], b: [] };
function addEv(type, x, y, life, extra) {
  const e = extra || {};
  e.type = type; e.t0 = lastT; e.x = x; e.y = y; e.life = life; e.seed = Math.floor(Math.random() * 1000000);
  EV.push(e);
  if (EV.length > 40) EV.shift();
}
const EMB = [
  ['  *  ', '*****', ' *** ', '*   *'],
  [' @@@ ', '@@@@@', '@@@@@', '  o  '],
  ['  ^  ', ' /#\\ ', '/###\\', '  |  '],
  [' @ @ ', '@@@@@', ' @@@ ', '  @  '],
  ['\\ | /', ' \\|/ ', '--*--', ' /|\\ ', '/ | \\']
];
function drawEvents(t) {
  for (let i = EV.length - 1; i >= 0; i--) {
    const e = EV[i], tau = t - e.t0;
    if (tau > e.life || tau < -1) { EV.splice(i, 1); continue; }
    if (tau < 0) continue;
    const fr = tau / e.life;
    if (e.type === 'burst') {
      for (let k = 0; k < e.n; k++) {
        const ang = hash3(k, e.seed, 1) * TAU, sp = e.R * (0.35 + 0.65 * hash3(k, e.seed, 2));
        const r = sp * (1 - Math.exp(-tau * 2.6));
        const hue = e.hue + (hash3(k, e.seed, 3) - 0.5) * 70;
        put(e.x + Math.cos(ang) * r, e.y + Math.sin(ang) * r * AR + 6 * tau * tau, fr < 0.35 ? '*' : (fr < 0.7 ? '+' : '.'), hsla(hue, 90, 74, 1 - fr * fr), 700);
      }
      if (tau < 0.25) addHalo(e.x, e.y, 0.9 * (1 - tau / 0.25), 6, e.hue, 90);
    } else if (e.type === 'rise') {
      const rows = EMB[e.k], y0 = e.y - tau * 9, a = 1 - fr * fr;
      for (let r = 0; r < rows.length; r++) {
        for (let c = 0; c < 5; c++) {
          const g = rows[r].charAt(c);
          if (g !== ' ') put(e.x - 2 + c, y0 + r, g, hsla(e.hue, 90, 72, a), 710);
        }
      }
    } else if (e.type === 'flakes') {
      for (let k = 0; k < e.n; k++) {
        const x0 = hash3(k, e.seed, 1) * (COLS + KL + KR) - KL, v = 22 + 30 * hash3(k, e.seed, 2);
        const y0 = FY + (hash3(k, e.seed, 3) * 2 - 1) * 10;
        put(x0 + Math.sin(tau * 3 + k) * 2, y0 - v * tau + 17 * tau * tau, k % 3 ? '+' : '*', hsla(210, 25, 96, 1 - fr * 0.6), -200);
      }
    } else if (e.type === 'shower') {
      for (let k = 0; k < e.n; k++) {
        const ang = -Math.PI / 2 + (hash3(k, e.seed, 1) - 0.5) * 1.8, sp = 10 + 24 * hash3(k, e.seed, 2);
        put(e.x + Math.cos(ang) * sp * tau * 1.2, e.y + Math.sin(ang) * sp * tau * 1.2 * AR + 14 * tau * tau * AR, k % 2 ? '*' : '+', hsla((k * 37) % 360, 90, 74, 1 - fr * fr), 700);
      }
    }
  }
}
function handleTap(cx, cy) {
  if (paused) return false;
  const px = (cx - GX0) / CW - KL, py = (cy - GY0) / CH, t = lastT;
  for (let gi = 0; gi < HIT.g.length; gi++) {
    const h = HIT.g[gi];
    if (!h) continue;
    const dx = px - h[0], dy = (py - h[1]) / AR;
    if (dx * dx + dy * dy < h[2] * h[2]) {
      const hue = GDEF[gi].box[0];
      addEv('burst', h[0], h[1] - 2, 1.8, { n: 70, R: 22, hue: hue });
      addEv('rise', h[0], h[1] - 4, 2.0, { k: gi, hue: GDEF[gi].rib[0] });
      cueGiftOpen(gi);
      return true;
    }
  }
  let best = -1, bd = 12;
  for (let q = 0; q < HIT.b.length; q++) {
    const b = HIT.b[q], dx = px - b[0], dy = (py - b[1]) / AR, d = Math.sqrt(dx * dx + dy * dy);
    if (d < bd) { bd = d; best = q; }
  }
  if (best >= 0) {
    const b = HIT.b[best];
    addEv('burst', b[0], b[1], 1.3, { n: 30, R: 9, hue: 354 });
    cueBauble(b[2]);
    return true;
  }
  const f = (BASE - py) / TREEH;
  if (f > -0.05 && f < 1.05 && Math.abs(px - CX) < envAt(clamp(f, 0, 1)) * 1.05) {
    addEv('shower', px, py, 1.8, { n: 70 });
    cueTreeTap();
    return true;
  }
  return false;
}
function doShake() {
  if (state !== 'play' || paused) return;
  addEv('flakes', 0, 0, 3.6, { n: 260 });
  cueShake();
}
const FW = [[25.6, 0.30, 0.16, 350], [26.1, 0.72, 0.12, 50], [26.5, 0.50, 0.20, 200], [27.0, 0.20, 0.10, 140], [27.4, 0.80, 0.18, 290], [27.9, 0.50, 0.10, 44]];
function drawFinale(t) {
  if (t < 25.0) return;
  for (let b = 0; b < FW.length; b++) {
    const tau = t - FW[b][0], bx = FW[b][1] * COLS, by = FW[b][2] * NR, hue = FW[b][3];
    if (tau > -0.55 && tau < 0) {
      const y = lerp(FY - 6, by, easeOut((tau + 0.55) / 0.55));
      put(bx, y, '|', hsl(44, 80, 88), 700); put(bx, y + 1, ':', hsla(44, 80, 70, 0.7), 700); put(bx, y + 2, '.', hsla(44, 80, 60, 0.5), 700);
    } else if (tau >= 0 && tau < 2.4) {
      const fr = tau / 2.4;
      for (let k = 0; k < 56; k++) {
        const ring = k % 2, ang = (k / 56) * TAU + hash3(k, b, 5) * 0.12;
        const r = (ring ? 22 : 15) * (0.8 + 0.2 * hash3(k, b, 6)) * (1 - Math.exp(-tau * 2.4));
        put(bx + Math.cos(ang) * r, by + Math.sin(ang) * r * AR + 7 * tau * tau, fr < 0.3 ? '@' : (fr < 0.55 ? '*' : (fr < 0.8 ? '+' : '.')), hsla(hue + ring * 40 + (k % 7) * 4, 95, 70, 1 - fr * fr), 700);
      }
      if (tau < 0.3) addHalo(bx, by, 1 - tau / 0.3, 9, hue, 90);
    }
  }
  if (t < 28.3) return;
  const e = easeOut(clamp((t - 28.3) / 1.4, 0, 1));
  const dcx = CX, dcy = 0.5 * NR, rx = 60, ry = 0.43 * NR, n = 480;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    if (u > e) break;
    const th = Math.PI + u * TAU;
    const x = dcx + rx * Math.cos(th), y = dcy + ry * Math.sin(th);
    const glint = th > 3.9 && th < 4.5;
    put(x, y, glint ? '(' : (i % 5 ? ':' : '.'), glint ? hsl(205, 40, 96) : hsla(205, 40, 86, 0.65), 720);
    if (glint) put(x + 1, y, '(', hsla(205, 40, 90, 0.7), 720);
  }
  for (let r = 0; r < 3; r++) {
    for (let x = -Math.floor(rx * 0.62 * e); x <= Math.floor(rx * 0.62 * e); x++) {
      put(dcx + x, dcy + ry + 1 + r, r === 0 ? '=' : '#', r === 0 ? hsl(44, 66, 62) : hsl(22, 50, 22 + 8 * r), 720);
    }
  }
}
function cueGiftOpen(i) {
  if (!audioOK()) return;
  const t0 = now0();
  glide(300, 1000, t0, 0.08, 0.08, 'sine');
  const ch = [0, 2, 4, 7];
  for (let k = 0; k < 4; k++) bell(note(ch[k] + 5 + i), t0 + 0.07 + 0.05 * k, 0.07, 1.6, -0.5 + 0.33 * k);
}
function cueBauble(n) {
  if (!audioOK()) return;
  bell(note(4 + (n % 7)), now0(), 0.12, 2.2, 0);
}
function cueTreeTap() {
  if (!audioOK()) return;
  const t0 = now0();
  for (let k = 0; k < 7; k++) bell(note(3 + k), t0 + 0.07 * k, 0.06, 1.2, -0.7 + 0.23 * k);
}
function cueShake() {
  if (!audioOK()) return;
  const t0 = now0();
  for (let k = 0; k < 24; k++) {
    const ts = t0 + 0.065 * k, v = Math.sin(Math.PI * k / 23) * 0.8 + 0.2;
    noise(ts, 0.045, 0.04 * v, 5500 + 800 * (k % 3), 5500, 3, Math.sin(k) * 0.7, 0.004);
    if (k % 3 === 0) bell(note(11 + (k % 4)), ts, 0.02 * v, 0.2, Math.sin(k) * 0.7);
  }
}
function cueBoom(h) {
  if (!audioOK()) return;
  const t0 = now0();
  glide(500, 2200, t0, 0.5, 0.05, 'sine');
  const tb = t0 + 0.55;
  noise(tb, 0.5, 0.2, 2500, 300, 1.0, 0, 0.01);
  glide(110, 40, tb, 0.35, 0.3, 'sine');
  for (let k = 0; k < 5; k++) bell(note(7 + (k * 2 + h) % 8), tb + 0.05 * k, 0.07, 1.4, -0.8 + 0.4 * k);
  for (let k = 0; k < 8; k++) noise(tb + 0.2 + 0.09 * k, 0.03, 0.03, 6500, 6500, 3, Math.sin(k * 2) * 0.8, 0.003);
}
function cueDome() {
  if (!audioOK()) return;
  const t0 = now0();
  const ids = [-5, -3, -1, 2];
  for (let k = 0; k < 4; k++) pad(note(ids[k]), t0, 0.5, 3.5, 0.06);
  bell(note(12), t0, 0.1, 3, 0);
  noise(t0, 1.4, 0.04, 8000, 8000, 1.0, 0, 0.5);
}
FW.forEach(function (f, n) { CUES.push([f[0] - 0.55, function () { cueBoom(n); }]); });
CUES.push([28.3, cueDome]);

/* ---------------- christmas songs (public domain melodies) ---------------- */
const SONGS = [
  { name: 'Jingle Bells', bpm: 150, notes:
    'E5:1 E5:1 E5:2 E5:1 E5:1 E5:2 E5:1 G5:1 C5:1.5 D5:0.5 E5:4 ' +
    'F5:1 F5:1 F5:1.5 F5:0.5 F5:1 E5:1 E5:1 E5:0.5 E5:0.5 E5:1 D5:1 D5:1 E5:1 D5:2 G5:2' },
  { name: 'We Wish You a Merry Christmas', bpm: 132, notes:
    'D5:1 G5:1 G5:0.5 A5:0.5 G5:0.5 F#5:0.5 E5:1 E5:1 E5:1 A5:1 A5:0.5 B5:0.5 A5:0.5 G5:0.5 ' +
    'F#5:1 D5:1 D5:1 B5:1 B5:0.5 C6:0.5 B5:0.5 A5:0.5 G5:1 E5:1 D5:0.5 D5:0.5 E5:1 A5:1 F#5:1 G5:3' },
  { name: 'Silent Night', bpm: 150, notes:
    'G5:1.5 A5:0.5 G5:1 E5:3 G5:1.5 A5:0.5 G5:1 E5:3 D6:2 D6:1 B5:3 C6:2 C6:1 G5:3 ' +
    'A5:2 A5:1 C6:1.5 B5:0.5 A5:1 G5:1.5 A5:0.5 G5:1 E5:3 A5:2 A5:1 C6:1.5 B5:0.5 A5:1 ' +
    'G5:1.5 A5:0.5 G5:1 E5:3 D6:2 D6:1 F6:1.5 D6:0.5 B5:1 C6:3 E6:3 C6:1 G5:1 E5:1 G5:1.5 F5:0.5 D5:1 C5:3' },
  { name: 'Deck the Halls', bpm: 160, notes:
    'G5:1.5 F5:0.5 E5:1 D5:1 C5:1 D5:1 E5:1 C5:1 D5:0.5 E5:0.5 F5:0.5 D5:0.5 E5:1.5 D5:0.5 C5:1 B4:1 C5:2' },
  { name: 'Joy to the World', bpm: 140, notes:
    'C6:1 B5:0.75 A5:0.25 G5:1.5 F5:0.5 E5:1 D5:1 C5:2 G5:1 A5:1.5 A5:0.5 B5:1.5 B5:0.5 C6:3' },
  { name: 'O Come All Ye Faithful', bpm: 120, notes:
    'G5:1 G5:1 D5:1 G5:1 A5:1 D5:2 D5:1 B5:1 A5:1 B5:1 A5:1 D5:1 G5:1 G5:3' },
  { name: 'Music off', bpm: 120, notes: '' }
];
const NMAP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function nfreq(s) {
  const m = /^([A-G])(#|b)?(\d)$/.exec(s);
  if (!m) return 0;
  const semis = NMAP[m[1]] + (m[2] === '#' ? 1 : (m[2] === 'b' ? -1 : 0)) + 12 * (parseInt(m[3], 10) - 4);
  return 261.63 * Math.pow(2, semis / 12);
}
SONGS.forEach(function (s) {
  s.seq = s.notes === '' ? [] : s.notes.split(' ').map(function (tok) {
    const p = tok.split(':');
    return [nfreq(p[0]), parseFloat(p[1])];
  });
});
const SONGMETA = {
  'Jingle Bells': { key: 0, shake: true, theme: 46 },
  'We Wish You a Merry Christmas': { key: 7, shake: true, theme: 350 },
  'Silent Night': { key: 0, shake: false, theme: 200 },
  'Deck the Halls': { key: 0, shake: true, theme: 140 },
  'Joy to the World': { key: 0, shake: true, theme: 30 },
  'O Come All Ye Faithful': { key: 7, shake: false, theme: 270 },
  'Music off': { key: 0, shake: false, theme: 46 }
};
SONGS.forEach(function (sg) { const m = SONGMETA[sg.name]; sg.key = m.key; sg.shake = m.shake; sg.theme = m.theme; });
let songIdx = 0;
const mus = { gain: null, i: 0, next: 0, nb: 0, bk: 0, nc: 0, ci: 0 };
function musNote(f, t0, dur) {
  const out = mus.gain;
  const d = Math.max(0.6, dur * 1.8);
  const o = AC.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
  const g = AC.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(0.055, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.012 + d);
  o.connect(g); g.connect(out);
  o.start(t0); o.stop(t0 + d + 0.08);
  const o2 = AC.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2;
  const g2 = AC.createGain();
  g2.gain.setValueAtTime(0, t0);
  g2.gain.linearRampToValueAtTime(0.02, t0 + 0.008);
  g2.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.008 + d * 0.5);
  o2.connect(g2); g2.connect(out);
  o2.start(t0); o2.stop(t0 + d * 0.5 + 0.08);
}
function musicRestart() {
  if (!AC) return;
  if (mus.gain) {
    const old = mus.gain;
    try { old.gain.cancelScheduledValues(AC.currentTime); old.gain.setTargetAtTime(0, AC.currentTime, 0.05); } catch (e) {}
    setTimeout(function () { try { old.disconnect(); } catch (e) {} }, 400);
    mus.gain = null;
  }
  if (SONGS[songIdx].seq.length === 0) return;
  const g = AC.createGain(); g.gain.value = 1; g.connect(BUS);
  mus.gain = g; mus.i = 0; mus.next = AC.currentTime + 0.12;
  mus.nb = mus.next; mus.bk = 0; mus.nc = mus.next; mus.ci = 0;
}
function musShake(t0, v) {
  noise(t0, 0.035, 0.016 * v, 6500, 6500, 3, Math.sin(t0 * 3) * 0.5, 0.004);
  const f = note(11);
  bell(f, t0, 0.007 * v, 0.12, Math.sin(t0 * 3) * 0.5);
  bell(f * 1.26, t0 + 0.004, 0.005 * v, 0.1, Math.sin(t0 * 3) * 0.5);
}
const CHORDS = [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]];
function musChord(t0, idx, dur, key) {
  const ch2 = CHORDS[idx];
  for (let k = 0; k < 3; k++) {
    const f = 130.81 * Math.pow(2, (key + ch2[k]) / 12);
    [['sine', 0.011, 1], ['triangle', 0.006, 1.004]].forEach(function (v) {
      const o = AC.createOscillator(); o.type = v[0]; o.frequency.value = f * v[2];
      const g = AC.createGain();
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(v[1], t0 + 0.55);
      g.gain.setValueAtTime(v[1], t0 + dur - 0.1);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 0.5);
      o.connect(g); g.connect(mus.gain);
      o.start(t0); o.stop(t0 + dur + 0.6);
    });
  }
}
function musicStep() {
  if (!audioOK() || !mus.gain || paused) return;
  const S = SONGS[songIdx], beat = 60 / S.bpm;
  if (mus.next < AC.currentTime - 0.2) mus.next = AC.currentTime + 0.05;
  while (mus.next < AC.currentTime + 1.0) {
    const n = S.seq[mus.i];
    const dur = n[1] * beat;
    if (n[0] > 0) musNote(n[0], mus.next, dur);
    mus.next += dur;
    mus.i++;
    if (mus.i >= S.seq.length) { mus.i = 0; mus.next += beat * 2; }
  }
  if (mus.nb < AC.currentTime - 0.2) mus.nb = AC.currentTime + 0.05;
  while (S.shake && mus.nb < AC.currentTime + 1.0) {
    musShake(mus.nb, mus.bk % 2 === 0 ? 1 : 0.55);
    mus.nb += beat / 2; mus.bk++;
  }
  if (!S.shake) mus.nb = AC.currentTime + 1;
  if (mus.nc < AC.currentTime - 0.2) mus.nc = AC.currentTime + 0.05;
  while (mus.nc < AC.currentTime + 1.5) {
    musChord(mus.nc, mus.ci % 4, beat * 4, S.key);
    mus.nc += beat * 4; mus.ci++;
  }
}

function audioStep(prev, t) {
  if (!audioOK()) return;
  for (let i = 0; i < CUES.length; i++) {
    if (prev < CUES[i][0] && t >= CUES[i][0]) CUES[i][1]();
  }
  if (t >= 1.8 && t <= 5.6) {
    const f0 = Math.min(growF(prev), 1), f1 = Math.min(growF(t), 1);
    const s0 = Math.floor(f0 * 40), s1 = Math.floor(f1 * 40);
    for (let s = s0 + 1; s <= s1; s++) {
      if (Math.random() < 0.75) bell(note(5 + Math.floor(Math.random() * 7)), AC.currentTime + 0.01, 0.035, 0.9, Math.random() * 1.6 - 0.8);
    }
    const g0 = Math.floor(f0 * 70), g1 = Math.floor(f1 * 70);
    for (let s = g0 + 1; s <= g1; s++) {
      const fq = 3500 + Math.random() * 3500;
      noise(AC.currentTime + 0.01, 0.03, 0.025, fq, fq, 1.5, Math.random() * 1.6 - 0.8, 0.004);
    }
  }
}

/* ------------------------------------------------------------------ */
/* frame                                                              */
/* ------------------------------------------------------------------ */
function clearFrame() {
  ch.fill('');
  col.fill(null);
  dep.fill(-1e9);
  hn = 0;
}

function renderFilm(t) {
  clearFrame();
  drawSnow(t);
  drawFall(t);
  drawDisc(t);
  drawSparks(t);
  drawGifts(t);
  drawTrunk(t);
  prepareDeer(t);
  drawTree(t);
  drawBaubles(t);
  drawLights(t);
  drawRing(t);
  drawDust(t);
  drawStar(t);
  drawComets(t);
  drawDeer(t);
  drawSnowman(t);
  drawCandy(t);
  drawWreath(t);
  drawStockings(t);
  drawSleigh(t);
  drawSky(t);
  drawEvents(t);
  drawFinale(t);
  drawAurora(t);
  drawMoon(t);
  drawPond(t);
  drawFence(t);
  drawDrifts(t);
  drawTrain(t);
  drawPerches(t);
  drawCast(t);
  drawFire(t);
  drawMini(t);
  drawGinger(t);
  drawHolly(t);
  drawHalos(t);
  present();
}

function renderStart(ts) {
  clearFrame();
  drawSnow(ts);
  drawPlay(ts);
  drawHalos(ts);
  present();
}

/* ------------------------------------------------------------------ */
/* control                                                            */
/* ------------------------------------------------------------------ */
let state = 'start';
let T0 = 0, pauseAt = 0, paused = false, prevT = -1, lastT = 0;
const FILM_END = 31.0;

function startFilm() {
  EV.length = 0;
  initAudio();
  musicRestart();
  state = 'play';
  paused = false;
  T0 = performance.now();
  prevT = -1;
  lastT = 0;
}
function ended() { return state === 'play' && lastT >= FILM_END; }
function togglePause() {
  if (state !== 'play') return;
  const n = performance.now();
  if (!paused) {
    paused = true; pauseAt = n;
    if (AC && AC.state === 'running') { try { AC.suspend(); } catch (e) {} }
  } else {
    paused = false; T0 += n - pauseAt;
    if (AC) { try { AC.resume(); } catch (e) {} }
  }
}
window.addEventListener('click', function (e) {
  initAudio(); // A trusted tap can unlock sound after automatic visual playback.
  if (dragMoved) return;
  if (state === 'play' && handleTap(e.clientX, e.clientY)) return;
  if (state === 'start') startFilm();
  else if (ended()) startFilm();
});
window.addEventListener('keydown', function (e) {
  initAudio();
  const k = e.key;
  if (k === 'Enter') {
    if (state === 'start' || ended()) startFilm();
  } else if (k === ' ' || k === 'Spacebar') {
    e.preventDefault();
    if (state === 'start') startFilm(); else togglePause();
  } else if (k === 'r' || k === 'R') {
    if (state === 'start' || ended()) startFilm();
  } else if (k === 'n' || k === 'N' || k === 'm' || k === 'M') {
    nextSong();
  }
  showBtn();
});

/* song button: sits above the stage, fades out while the film plays */
const btn = document.createElement('button');
let lastMove = 0;
function btnLabel() { btn.textContent = (songIdx === SONGS.length - 1 ? '♪ ' : '♪ ') + SONGS[songIdx].name + '  ▸'; }
function showBtn() { lastMove = performance.now(); btn.style.opacity = '1'; bar.style.opacity = '1'; }
function nextSong() {
  songIdx = (songIdx + 1) % SONGS.length;
  theme.tgt = SONGS[songIdx].theme;
  btnLabel();
  initAudio();
  musicRestart();
  showBtn();
}
(function () {
  const s = btn.style;
  s.position = 'fixed'; s.top = '14px'; s.left = '50%'; s.transform = 'translateX(-50%)';
  s.zIndex = '10'; s.padding = '8px 16px'; s.border = '1px solid rgba(248,250,255,0.45)';
  s.borderRadius = '999px'; s.background = 'rgba(50,58,71,0.55)'; s.color = '#f4f6ff';
  s.font = 'bold 14px Menlo, Consolas, "DejaVu Sans Mono", monospace'; s.cursor = 'pointer';
  s.transition = 'opacity 0.6s'; s.whiteSpace = 'nowrap'; s.maxWidth = '92vw';
  s.overflow = 'hidden'; s.textOverflow = 'ellipsis';
  btn.setAttribute('aria-label', 'Change Christmas song');
  btn.addEventListener('click', function (e) { e.stopPropagation(); nextSong(); btn.blur(); });
  btn.addEventListener('keydown', function (e) { e.stopPropagation(); });
  btnLabel();
  document.body.appendChild(btn);
  window.addEventListener('mousemove', showBtn);
  window.addEventListener('touchstart', showBtn, { passive: true });
})();

/* ---------------- camera controls ---------------- */
let dragMoved = false, dragging = false, dragSX = 0, dragSY = 0, dragLX = 0, dragLY = 0;
let flyStart = 0, camLast = 0;
const bar = document.createElement('div');
function wrapPI(a) { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; }
function setCam(mode, yaw, pit) {
  camMode = mode;
  if (yaw !== undefined) cam.ty = cam.yaw + wrapPI(yaw - cam.yaw);
  if (pit !== undefined) cam.tp = pit;
  if (mode === 'fly') flyStart = performance.now();
  showBtn();
}
function camUpdate(nowMs) {
  const dt = clamp((nowMs - camLast) / 1000, 0, 0.1);
  camLast = nowMs;
  if (camMode === 'auto') cam.ty += dt * 0.22;
  else if (camMode === 'fly') {
    const tt = (nowMs - flyStart) / 1000;
    cam.ty += dt * (0.3 + 0.15 * Math.sin(tt * 0.45));
    cam.tp = 0.14 + 0.5 * (0.5 - 0.5 * Math.cos(tt * 0.42));
  }
  cam.tp = clamp(cam.tp, 0.05, 1.05);
  theme.h = (theme.h + wrapPI((theme.tgt - theme.h) * Math.PI / 180) * 180 / Math.PI * (1 - Math.exp(-dt * 3)) + 360) % 360;
  const k = 1 - Math.exp(-dt * (camMode === 'manual' ? 18 : 5));
  cam.yaw += (cam.ty - cam.yaw) * k;
  cam.pit += (cam.tp - cam.pit) * k;
  camApply();
}
function mkBtn(label, fn) {
  const b = document.createElement('button');
  const s = b.style;
  s.padding = '6px 11px'; s.border = '1px solid rgba(248,250,255,0.45)'; s.borderRadius = '999px';
  s.background = 'rgba(50,58,71,0.55)'; s.color = '#f4f6ff'; s.cursor = 'pointer';
  s.font = 'bold 12px Menlo, Consolas, "DejaVu Sans Mono", monospace';
  b.textContent = label;
  b.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  b.addEventListener('click', function (e) { e.stopPropagation(); fn(); b.blur(); });
  b.addEventListener('keydown', function (e) { e.stopPropagation(); });
  bar.appendChild(b);
  return b;
}
(function () {
  const s = bar.style;
  s.position = 'fixed'; s.bottom = '14px'; s.left = '50%'; s.transform = 'translateX(-50%)';
  s.display = 'flex'; s.flexWrap = 'wrap'; s.justifyContent = 'center'; s.gap = '6px';
  s.maxWidth = '94vw'; s.zIndex = '10'; s.transition = 'opacity 0.6s';
  const P = [['Front', 0, 0.17], ['Side', Math.PI / 2, 0.17], ['Back', Math.PI, 0.17], ['Top', 0, 1.0], ['Low', 0.6, 0.05]];
  P.forEach(function (p) { mkBtn(p[0], function () { setCam('glide', p[1], p[2]); }); });
  mkBtn('Orbit', function () { setCam(camMode === 'auto' ? 'manual' : 'auto'); });
  mkBtn('Fly', function () { setCam(camMode === 'fly' ? 'manual' : 'fly'); });
  mkBtn('Shake', function () { doShake(); });
  document.body.appendChild(bar);
  window.addEventListener('pointerdown', function (e) {
    dragging = true; dragMoved = false;
    dragSX = dragLX = e.clientX; dragSY = dragLY = e.clientY;
  });
  window.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    if (!dragMoved && Math.hypot(e.clientX - dragSX, e.clientY - dragSY) < 8) return;
    dragMoved = true;
    camMode = 'manual';
    cam.ty -= (e.clientX - dragLX) * 0.008;
    cam.tp = clamp(cam.tp + (e.clientY - dragLY) * 0.005, 0.05, 1.05);
    dragLX = e.clientX; dragLY = e.clientY;
    showBtn();
  });
  window.addEventListener('pointerup', function () { dragging = false; });
  window.addEventListener('pointercancel', function () { dragging = false; });
  window.addEventListener('keydown', function (e) {
    const k = e.key;
    if (k === 'ArrowLeft') { camMode = 'manual'; cam.ty -= 0.15; }
    else if (k === 'ArrowRight') { camMode = 'manual'; cam.ty += 0.15; }
    else if (k === 'ArrowUp') { camMode = 'manual'; cam.tp = clamp(cam.tp - 0.08, 0.05, 1.05); }
    else if (k === 'ArrowDown') { camMode = 'manual'; cam.tp = clamp(cam.tp + 0.08, 0.05, 1.05); }
    else if (k === 'o' || k === 'O') setCam(camMode === 'auto' ? 'manual' : 'auto');
    else if (k === 'f' || k === 'F') setCam(camMode === 'fly' ? 'manual' : 'fly');
    else if (k >= '1' && k <= '5') { const q = P[parseInt(k, 10) - 1]; setCam('glide', q[1], q[2]); }
    else if (k === 's' || k === 'S') doShake();
    else return;
    if (k.indexOf('Arrow') === 0) e.preventDefault();
  });
})();
window.addEventListener('resize', layout);

// A sandboxed child has no access to the game's DOM, storage or session.
const CHANNEL = 'boost-circuit.christmas.v1';
const parentOrigin = new URL(location.href).origin;
let runId = '', sceneDisposed = false, animationRequest = 0;
let lastRenderAt = -Infinity, sceneVolume = 0;
function notify(type) {
  // Opaque child origin requires '*'; payloads contain only a presentation ID.
  parent.postMessage({channel: CHANNEL, type, id: runId}, '*');
}
function stopScene() {
  sceneDisposed = true;
  cancelAnimationFrame(animationRequest);
  if (AC) AC.close().catch(() => {});
}
window.addEventListener('message', event => {
  const message = event.data;
  if (event.source !== parent || event.origin !== parentOrigin ||
      message?.channel !== CHANNEL || typeof message.id !== 'string' ||
      message.id.length < 1 || message.id.length > 80) return;
  if (message.type === 'start' && !runId && !sceneDisposed) {
    runId = message.id;
    sceneVolume = typeof message.volume === 'number' && Number.isFinite(message.volume)
      ? Math.max(0, Math.min(1, message.volume)) : 0;
    if (BUS) BUS.gain.value = sceneVolume;
    startFilm();
  } else if (message.type === 'stop' && message.id === runId) stopScene();
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && runId) {
    event.preventDefault(); notify('exit'); stopScene();
  }
});
window.addEventListener('pagehide', stopScene, {once: true});

function loop(nowMs) {
  if (sceneDisposed) return;
  animationRequest = window.requestAnimationFrame(loop);
  if (nowMs - lastRenderAt < 1000 / 30 - 0.5) return;
  lastRenderAt = nowMs;
  if (!ready) { layout(); if (!ready) return; }
  musicStep();
  camUpdate(performance.now());
  if (state === 'play' && !paused && performance.now() - lastMove > 2500) { btn.style.opacity = '0'; bar.style.opacity = '0'; }
  if (state === 'start') {
    renderStart(performance.now() / 1000);
    return;
  }
  const n = paused ? pauseAt : performance.now();
  const t = Math.max(0, (n - T0) / 1000);
  if (!paused) {
    audioStep(prevT, t);
    prevT = t;
  }
  lastT = t;
  renderFilm(t);
  if (runId && t >= FILM_END) { notify('finished'); stopScene(); }
}

layout();
notify('ready');
animationRequest = window.requestAnimationFrame(loop);
})();
