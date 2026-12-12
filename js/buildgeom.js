// ============================================================
//  Épületgeometria-generátor (Three.js-független, tesztelhető)
//  Falak ablak-UV-vel, tetőformák: flat, gabled, hipped, pyramidal,
//  skillion, mansard (behúzott), dome, cone, onion + building:part
// ============================================================
import { signedArea, pointInRing, ringCentroid, parseLength } from './osm.js';

/* ---------- Növekvő vertex-puffer ---------- */
export class Buf {
  constructor(cap = 1 << 15) {
    this.cap = cap; this.n = 0;
    this.pos = new Float32Array(cap * 3); this.nor = new Float32Array(cap * 3);
    this.uv = new Float32Array(cap * 2); this.col = new Float32Array(cap * 3);
  }
  ensure(k) {
    if (this.n + k <= this.cap) return;
    let c = this.cap; while (c < this.n + k) c *= 2;
    const g = (a, s) => { const b = new Float32Array(c * s); b.set(a); return b; };
    this.pos = g(this.pos, 3); this.nor = g(this.nor, 3); this.uv = g(this.uv, 2); this.col = g(this.col, 3);
    this.cap = c;
  }
  vert(p, n, u, v, c) {
    const i = this.n++;
    this.pos[i * 3] = p[0]; this.pos[i * 3 + 1] = p[1]; this.pos[i * 3 + 2] = p[2];
    this.nor[i * 3] = n[0]; this.nor[i * 3 + 1] = n[1]; this.nor[i * 3 + 2] = n[2];
    this.uv[i * 2] = u; this.uv[i * 2 + 1] = v;
    this.col[i * 3] = c[0]; this.col[i * 3 + 1] = c[1]; this.col[i * 3 + 2] = c[2];
  }
  /** Háromszög; a csúcssorrendet a kívánt normálirányhoz (want) igazítja. */
  tri(a, b, c, want, col, ua = [0, 0], ub = [0, 0], uc = [0, 0]) {
    const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2];
    const e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-7) return;
    nx /= len; ny /= len; nz /= len;
    this.ensure(3);
    if (nx * want[0] + ny * want[1] + nz * want[2] < 0) {
      const n = [-nx, -ny, -nz];
      this.vert(a, n, ua[0], ua[1], col); this.vert(c, n, uc[0], uc[1], col); this.vert(b, n, ub[0], ub[1], col);
    } else {
      const n = [nx, ny, nz];
      this.vert(a, n, ua[0], ua[1], col); this.vert(b, n, ub[0], ub[1], col); this.vert(c, n, uc[0], uc[1], col);
    }
  }
  trimmed() {
    return { pos: this.pos.subarray(0, this.n * 3), nor: this.nor.subarray(0, this.n * 3),
      uv: this.uv.subarray(0, this.n * 2), col: this.col.subarray(0, this.n * 3), count: this.n };
  }
}

/* ---------- Segédfüggvények ---------- */
const hash = (n) => { let x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };
const srgb2lin = (c) => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
const hex = (h) => { const v = parseInt(h.slice(1), 16); return [srgb2lin((v >> 16 & 255) / 255), srgb2lin((v >> 8 & 255) / 255), srgb2lin((v & 255) / 255)]; };
const jitter = (c, r, amt = 0.05) => c.map((v, i) => Math.max(0, Math.min(1, v * (1 + (hash(r * 7.3 + i) - 0.5) * 2 * amt))));
const num = (v) => { const f = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(f) ? f : undefined; };

const PAL = {
  wallRes: ['#f1e9d8', '#ebe0c9', '#f4f1e8', '#e2d6bf', '#eee4d0', '#f0e2c4', '#e7e3da', '#f3e7cf'].map(hex),
  wallCom: ['#dfe2e3', '#e8e4dc', '#d7dadc', '#ece9e2'].map(hex),
  wallInd: ['#c9c7c0', '#bfc1bf', '#d0ccc2'].map(hex),
  wallChurch: ['#f4ecd6', '#efe6cf'].map(hex),
  wallGarage: ['#cfc9bd', '#c8c3ba'].map(hex),
  roofTile: ['#a5523a', '#b3603f', '#94493a', '#9c5842', '#b8694a', '#8d4632'].map(hex),
  roofSlate: ['#5a5d63', '#64676b', '#4e5257'].map(hex),
  roofFlat: ['#9a9a97', '#8e9092', '#a3a29d', '#868887'].map(hex),
  copper: hex('#5f9a85'), towerSlate: hex('#474b52')
};

const NOWIN = new Set(['garage', 'garages', 'carport', 'shed', 'roof', 'storage_tank', 'silo', 'transformer_tower', 'service', 'ruins', 'container', 'tank', 'bunker', 'kiosk']);
const FLAT_TYPES = new Set(['industrial', 'warehouse', 'garages', 'garage', 'carport', 'roof', 'service', 'parking', 'construction', 'storage_tank', 'silo', 'transformer_tower', 'container', 'grandstand', 'sports_hall', 'supermarket', 'manufacture', 'kiosk']);
const CHURCH = new Set(['church', 'cathedral', 'chapel', 'basilica', 'temple', 'synagogue', 'mosque']);

function defaults(type, area) {
  switch (type) {
    case 'apartments': return { levels: 4, lh: 3.0 };
    case 'residential': return { levels: area > 400 ? 3 : 1, lh: 3.1 };
    case 'house': case 'detached': case 'semidetached_house': case 'terrace': case 'bungalow': case 'farm': return { levels: 1, lh: 3.2 };
    case 'commercial': return { levels: 2, lh: 3.6 };
    case 'retail': case 'supermarket': return { levels: 1, lh: 4.5 };
    case 'office': return { levels: 3, lh: 3.4 };
    case 'school': case 'kindergarten': return { levels: type === 'school' ? 2 : 1, lh: 3.6 };
    case 'university': case 'college': case 'hospital': return { levels: 3, lh: 3.6 };
    case 'hotel': return { levels: 4, lh: 3.2 };
    case 'public': case 'civic': case 'government': case 'townhall': case 'train_station': case 'museum': case 'theatre': return { levels: 2, lh: 4.2 };
    case 'industrial': case 'warehouse': case 'manufacture': return { levels: 1, lh: 7 };
    case 'garage': case 'garages': case 'carport': case 'shed': case 'hut': case 'kiosk': return { levels: 1, lh: 2.7 };
    case 'roof': return { levels: 1, lh: 3.5 };
    default: return { levels: area < 150 ? 1 : 2, lh: 3.2 };
  }
}

function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  up.pop(); lo.pop();
  return lo.concat(up);
}

/** Minimális területű befoglaló téglalap (orientált), u = hossztengely. */
export function obb(pts) {
  const h = hull(pts);
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    let ux = b[0] - a[0], uz = b[1] - a[1]; const l = Math.hypot(ux, uz); if (l < 1e-6) continue;
    ux /= l; uz /= l; const vx = -uz, vz = ux;
    let mnU = Infinity, mxU = -Infinity, mnV = Infinity, mxV = -Infinity;
    for (const q of h) {
      const u = q[0] * ux + q[1] * uz, v = q[0] * vx + q[1] * vz;
      if (u < mnU) mnU = u; if (u > mxU) mxU = u; if (v < mnV) mnV = v; if (v > mxV) mxV = v;
    }
    const area = (mxU - mnU) * (mxV - mnV);
    if (!best || area < best.area) best = { area, ux, uz, vx, vz, mnU, mxU, mnV, mxV };
  }
  if (!best) return null;
  const cu = (best.mnU + best.mxU) / 2, cv = (best.mnV + best.mxV) / 2;
  let o = { cx: best.ux * cu + best.vx * cv, cz: best.uz * cu + best.vz * cv,
    ux: best.ux, uz: best.uz, vx: best.vx, vz: best.vz,
    hl: (best.mxU - best.mnU) / 2, hw: (best.mxV - best.mnV) / 2, area: best.area };
  if (o.hl < o.hw) o = { ...o, ux: best.vx, uz: best.vz, vx: -best.ux, vz: -best.uz, hl: o.hw, hw: o.hl };
  return o;
}

/** Lineáris függvény a helyi síkon: L(p) = A*x + B*z + C, megadva e (hossz) / d (kereszt) tengelyekkel. */
function lin(b, ae, ad, k) {
  const A = ae * b.ux + ad * b.vx, B = ae * b.uz + ad * b.vz;
  return { A, B, C: k - A * b.cx - B * b.cz };
}
const evalL = (L, p) => L.A * p[0] + L.B * p[1] + L.C;

/** Sutherland–Hodgman vágás: megtartja ahol f(p) <= 0. */
function clipHalf(poly, f) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const fp = f(p), fq = f(q);
    if (fp <= 1e-9) out.push(p);
    if ((fp <= 1e-9) !== (fq <= 1e-9)) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

/** Gyűrűbe beszúrja azokat a pontokat, ahol f előjelet vált (tetőgerinc/él a falon). */
function insertCrossings(ring, f) {
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    out.push(p);
    const fp = f(p), fq = f(q);
    if ((fp > 1e-6 && fq < -1e-6) || (fp < -1e-6 && fq > 1e-6)) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

function perimeter(r) { let s = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; s += Math.hypot(q[0] - p[0], q[1] - p[1]); } return s; }

/** Gyűrű befelé tolása w távolsággal (gérvágás). null ha érvénytelen. */
function insetRing(r, w) {
  const n = r.length, out = [];
  const nrm = (a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [dz / l, -dx / l]; };
  for (let i = 0; i < n; i++) {
    const a = r[(i - 1 + n) % n], p = r[i], b = r[(i + 1) % n];
    const n1 = nrm(a, p), n2 = nrm(p, b);
    const dot = n1[0] * n2[0] + n1[1] * n2[1];
    let mx = (n1[0] + n2[0]) / Math.max(0.15, 1 + dot) * w, mz = (n1[1] + n2[1]) / Math.max(0.15, 1 + dot) * w;
    const ml = Math.hypot(mx, mz); if (ml > 2.5 * w) { mx *= 2.5 * w / ml; mz *= 2.5 * w / ml; }
    out.push([p[0] - mx, p[1] - mz]);
  }
  for (let i = 0; i < n; i++) {
    const p = r[i], q = r[(i + 1) % n], P = out[i], Q = out[(i + 1) % n];
    if ((q[0] - p[0]) * (Q[0] - P[0]) + (q[1] - p[1]) * (Q[1] - P[1]) <= 0) return null;
  }
  const A0 = signedArea(r), A1 = signedArea(out);
  if (Math.sign(A0) !== Math.sign(A1) || Math.abs(A1) < 0.12 * Math.abs(A0)) return null;
  return out;
}

const orient = (r, positive) => { const a = signedArea(r); return (a > 0) === positive ? r : r.slice().reverse(); };

/* ---------- Fő generátor ---------- */
/**
 * @param {Array} buildings  parseOSM().buildings
 * @param {object} hf        HeightField ( at(x,z) )
 * @param {Function} triangulate (contour, holes) => [[i,j,k],...]  (összefűzött pontlistára)
 * @param {Function} parseColor (string) => [r,g,b] lineáris | null
 * @param {object} proj      Projection (bbox-szűréshez)
 */
export function generateBuildings(buildings, hf, triangulate, parseColor, proj) {
  const walls = new Buf(1 << 17), wallsPlain = new Buf(1 << 15), roofs = new Buf(1 << 17);
  const picks = [];
  const stats = { total: 0, parts: 0, skippedOutlines: 0, pitched: 0, tagged: 0 };

  // előkészítés
  const items = [];
  for (const b of buildings) {
    const [cx, cz] = ringCentroid(b.outer);
    if (!proj.inside(cx, cz, -2)) continue;
    const outer = orient(b.outer, true);
    const holes = b.holes.map(h => orient(h, false));
    let area = Math.abs(signedArea(outer)); for (const h of holes) area -= Math.abs(signedArea(h));
    if (area < 3) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of outer) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    const isPart = !!b.tags['building:part'] && !(b.tags.building && b.tags.building !== 'no');
    items.push({ ...b, outer, holes, area, cx, cz, minX, maxX, minZ, maxZ, isPart, covered: 0 });
  }

  // building:part → szülő épület
  const outlines = items.filter(i => !i.isPart);
  for (const part of items.filter(i => i.isPart)) {
    for (const o of outlines) {
      if (part.cx < o.minX || part.cx > o.maxX || part.cz < o.minZ || part.cz > o.maxZ) continue;
      if (pointInRing(part.cx, part.cz, o.outer)) { part.parent = o; o.covered += part.area; o.hasParts = true; break; }
    }
  }

  // talajszint
  for (const it of items) {
    if (it.isPart) continue;
    let g = hf.at(it.cx, it.cz);
    for (const p of it.outer) g = Math.min(g, hf.at(p[0], p[1]));
    it.ground = g;
  }
  for (const it of items) if (it.isPart) {
    if (it.parent) it.ground = it.parent.ground;
    else { let g = hf.at(it.cx, it.cz); for (const p of it.outer) g = Math.min(g, hf.at(p[0], p[1])); it.ground = g; }
  }

  for (const it of items) {
    if (!it.isPart && it.hasParts && it.covered >= 0.5 * it.area) { stats.skippedOutlines++; continue; }
    try { buildOne(it); } catch (e) { console.warn('épület hiba', it.id, e); }
  }

  function buildOne(it) {
    const t = it.tags;
    const type = it.isPart ? (it.parent?.tags.building || 'yes') : (t.building || 'yes');
    const rid = it.id % 100003;
    const box = obb(it.outer);
    if (!box) return;
    const rect = it.holes.length ? 0 : it.area / Math.max(1e-6, box.area);
    const def = defaults(type, it.area);
    const isChurch = CHURCH.has(type) || t.amenity === 'place_of_worship';

    let H = parseLength(t.height), minH = parseLength(t.min_height);
    let levels = num(t['building:levels']); const minLevel = num(t['building:min_level']);
    const roofLevels = num(t['roof:levels']); let RH = parseLength(t['roof:height']);
    let lh = def.lh;
    if (levels === undefined) levels = H ? Math.max(1, Math.round(H / lh)) : def.levels;
    levels = Math.max(0, Math.min(60, levels));
    if (minH === undefined) minH = minLevel ? minLevel * lh : 0;
    if (H !== undefined || t['building:levels'] !== undefined) stats.tagged++;

    // tetőforma
    let shape = (t['roof:shape'] || '').toLowerCase();
    if (!shape && !it.isPart) {
      const pitchedOK = !FLAT_TYPES.has(type) && !(type === 'apartments' && levels >= 5) && levels <= 5 && it.area <= 4000;
      if (pitchedOK) {
        if (rect > 0.8 && !it.holes.length) shape = (box.hl / box.hw > 1.8 || hash(rid) < 0.3 || isChurch) ? 'gabled' : 'hipped';
        else if (it.area > 50) shape = 'mansard';
        else shape = 'flat';
      } else shape = 'flat';
    }
    if (!shape) shape = 'flat';
    const map = { 'half-hipped': 'hipped', gambrel: 'gabled', saltbox: 'gabled', round: 'gabled', side_hipped: 'hipped', 'side-hipped': 'hipped', crosspitched: 'hipped', many: 'hipped', double_saltbox: 'gabled', 'quadruple_saltbox': 'hipped', pyramid: 'pyramidal', 'cone': 'cone', 'onion': 'onion', 'dome': 'dome', 'skillion': 'skillion', 'lean_to': 'skillion' };
    if (map[shape]) shape = map[shape];
    if (!['flat', 'gabled', 'hipped', 'pyramidal', 'skillion', 'mansard', 'dome', 'cone', 'onion'].includes(shape)) shape = 'flat';
    if ((shape === 'gabled' || shape === 'hipped' || shape === 'skillion') && (it.holes.length || rect < 0.6)) shape = it.area > 50 ? 'mansard' : 'flat';
    if (shape === 'mansard' && it.area < 30) shape = 'flat';

    const rEq = Math.sqrt(it.area / Math.PI);
    const thick = 2 * it.area / Math.max(1, perimeter(it.outer));
    if (RH === undefined && roofLevels !== undefined) RH = roofLevels * 2.6;
    if (RH === undefined) {
      switch (shape) {
        case 'flat': RH = 0; break;
        case 'gabled': case 'hipped': RH = Math.min(12, Math.max(1.5, box.hw * (isChurch ? 1.05 : 0.78))); break;
        case 'skillion': RH = Math.min(4, Math.max(0.8, box.hw * 0.35)); break;
        case 'pyramidal': RH = Math.min(25, Math.max(1.5, box.hw * (it.isPart ? 2.2 : 0.9))); break;
        case 'mansard': RH = Math.min(5, Math.max(1.2, thick * 0.35)); break;
        case 'dome': RH = rEq; break;
        case 'cone': RH = rEq * 2.5; break;
        case 'onion': RH = rEq * 1.8; break;
      }
    }
    let wallTop;
    if (H !== undefined) {
      if (H - RH < minH + 0.8) RH = Math.max(0, H - minH - 0.8);
      wallTop = H - RH;
    } else if (isChurch && t['building:levels'] === undefined && !it.isPart) {
      wallTop = 12;
    } else if (type === 'roof' && t['building:levels'] === undefined) {
      wallTop = 3.5; minH = Math.max(minH, 3.0);
    } else wallTop = Math.max(minH + 1, levels * lh);
    if (wallTop <= minH) wallTop = minH + 0.5;

    const g = it.ground;
    const yb = minH > 0 ? g + minH : g - 3;
    const yw = g + wallTop;
    const effLh = Math.max(2.4, Math.min(7, (wallTop - minH) / Math.max(1, levels - (minLevel || 0)))) || lh;

    // színek
    const wcTag = t['building:colour'] || t['building:color'] || (it.parent && (it.parent.tags['building:colour'] || it.parent.tags['building:color']));
    const rcTag = t['roof:colour'] || t['roof:color'] || (it.parent && (it.parent.tags['roof:colour'] || it.parent.tags['roof:color']));
    let wallC = wcTag && parseColor(wcTag);
    if (!wallC) {
      const pal = isChurch ? PAL.wallChurch : ['commercial', 'retail', 'office', 'supermarket', 'hotel', 'hospital', 'university'].includes(type) ? PAL.wallCom
        : ['industrial', 'warehouse', 'manufacture'].includes(type) ? PAL.wallInd : ['garage', 'garages', 'shed', 'carport'].includes(type) ? PAL.wallGarage : PAL.wallRes;
      wallC = jitter(pal[Math.floor(hash(rid) * pal.length)], rid, 0.03);
    }
    let roofC = rcTag && parseColor(rcTag);
    if (!roofC) {
      if (shape === 'flat') roofC = jitter(PAL.roofFlat[Math.floor(hash(rid + 3) * PAL.roofFlat.length)], rid, 0.06);
      else if (shape === 'dome' || shape === 'onion') roofC = isChurch || it.isPart ? PAL.copper : PAL.towerSlate;
      else if (shape === 'cone' || (shape === 'pyramidal' && it.isPart)) roofC = PAL.towerSlate;
      else {
        const h = hash(rid + 11);
        const pal = h < 0.18 ? PAL.roofSlate : PAL.roofTile;
        roofC = jitter(pal[Math.floor(hash(rid + 5) * pal.length)], rid, 0.07);
      }
    }

    const windowed = !NOWIN.has(type) && (wallTop - minH) >= 2.3;
    const wb = windowed ? walls : wallsPlain;
    const UVW = 3.3; // ablakköz (m)

    // --- tető síkjai (min-of-planes modell) ---
    let planes = null;
    if (shape === 'gabled' || shape === 'hipped' || shape === 'skillion' || (shape === 'pyramidal' && rect > 0.85)) {
      let b = box;
      if (shape === 'gabled' && (t['roof:orientation'] === 'across')) b = { ...box, ux: box.vx, uz: box.vz, vx: -box.ux, vz: -box.uz, hl: box.hw, hw: box.hl };
      const s = RH / b.hw;
      if (shape === 'gabled') planes = [lin(b, 0, -s, RH), lin(b, 0, s, RH)];
      else if (shape === 'hipped') planes = [lin(b, 0, -s, RH), lin(b, 0, s, RH), lin(b, -s, 0, s * b.hl), lin(b, s, 0, s * b.hl)];
      else if (shape === 'skillion') planes = [lin(b, 0, -RH / (2 * b.hw), RH / 2)];
      else { const sl = RH / b.hl; planes = [lin(b, 0, -s, RH), lin(b, 0, s, RH), lin(b, -sl, 0, RH), lin(b, sl, 0, RH)]; }
    }
    const roofAt = (p) => { if (!planes) return 0; let m = Infinity; for (const L of planes) m = Math.min(m, evalL(L, p)); return Math.max(0, m); };

    // falgyűrűk (gerinc-metszéspontokkal)
    let outerW = it.outer;
    if (planes && planes.length > 1) {
      for (let i = 0; i < planes.length; i++) for (let j = i + 1; j < planes.length; j++) {
        const Li = planes[i], Lj = planes[j];
        outerW = insertCrossings(outerW, p => evalL(Li, p) - evalL(Lj, p));
      }
    }

    const addWalls = (ring, topFn) => {
      let u = 0;
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        const dx = q[0] - p[0], dz = q[1] - p[1], len = Math.hypot(dx, dz);
        if (len < 1e-4) continue;
        const n = [dz / len, 0, -dx / len];
        const tp = topFn(p), tq = topFn(q);
        const u0 = u / UVW, u1 = (u + len) / UVW; u += len;
        const v = y => (y - g) / effLh;
        const P0 = [p[0], yb, p[1]], Q0 = [q[0], yb, q[1]], Q1 = [q[0], tq, q[1]], P1 = [p[0], tp, p[1]];
        wb.tri(P0, Q0, Q1, n, wallC, [u0, v(yb)], [u1, v(yb)], [u1, v(tq)]);
        wb.tri(P0, Q1, P1, n, wallC, [u0, v(yb)], [u1, v(tq)], [u0, v(tp)]);
      }
    };
    addWalls(outerW, p => yw + roofAt(p));
    for (const h of it.holes) addWalls(h, () => yw);

    const UP = [0, 1, 0];
    const cap = (outer, holes, y) => {
      const tris = triangulate(outer, holes);
      const all = outer.concat(...holes);
      for (const [a, b, c] of tris) {
        const A = all[a], B = all[b], C = all[c];
        if (!A || !B || !C) continue;
        roofs.tri([A[0], y, A[1]], [B[0], y, B[1]], [C[0], y, C[1]], UP, roofC);
      }
    };

    let maxTop = yw;
    if (shape === 'flat' || RH <= 0.05) {
      cap(it.outer, it.holes, yw);
      // alacsony attika lapos tetős, többszintes épületeken
    } else if (planes) {
      stats.pitched++;
      planes.forEach((L, i) => {
        let poly = it.outer;
        for (let j = 0; j < planes.length && poly.length >= 3; j++) {
          if (j === i) continue;
          const Lj = planes[j];
          poly = clipHalf(poly, p => evalL(L, p) - evalL(Lj, p));
        }
        if (poly.length < 3 || Math.abs(signedArea(poly)) < 0.01) return;
        const tris = triangulate(poly, []);
        for (const [a, b, c] of tris) {
          const A = poly[a], B = poly[b], C = poly[c];
          const y = p => yw + Math.max(0, evalL(L, p));
          roofs.tri([A[0], y(A), A[1]], [B[0], y(B), B[1]], [C[0], y(C), C[1]], UP, roofC);
        }
      });
      maxTop = yw + RH;
    } else if (shape === 'mansard') {
      stats.pitched++;
      const w = Math.min(5, Math.max(0.8, thick * 0.32));
      const inO = insetRing(it.outer, w);
      const inH = it.holes.map(h => insetRing(h, w));
      if (!inO || inH.some(h => !h)) { cap(it.outer, it.holes, yw); }
      else {
        const yt = yw + RH;
        const slope = (ring, inset) => {
          for (let i = 0; i < ring.length; i++) {
            const j = (i + 1) % ring.length;
            const p = ring[i], q = ring[j], P = inset[i], Q = inset[j];
            const dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1;
            const want = [dz / l, 1, -dx / l];
            roofs.tri([p[0], yw, p[1]], [q[0], yw, q[1]], [Q[0], yt, Q[1]], want, roofC);
            roofs.tri([p[0], yw, p[1]], [Q[0], yt, Q[1]], [P[0], yt, P[1]], want, roofC);
          }
        };
        slope(it.outer, inO);
        it.holes.forEach((h, k) => slope(h, inH[k]));
        cap(inO, inH, yt);
        maxTop = yt;
      }
    } else {
      // profil-tetők: dome, cone, onion, pyramidal (nem téglalap)
      stats.pitched++;
      const [cx, cz] = ringCentroid(it.outer);
      let prof;
      if (shape === 'dome') prof = [0, 1, 2, 3, 4, 5, 6].map(k => { const a = k / 6 * Math.PI / 2; return [Math.cos(a), Math.sin(a)]; });
      else if (shape === 'onion') prof = [[1, 0], [1.22, 0.16], [1.25, 0.32], [1.05, 0.5], [0.65, 0.66], [0.3, 0.8], [0.12, 0.9], [0, 1]];
      else prof = [[1, 0], [0, 1]];
      const ring = it.outer;
      for (let k = 0; k < prof.length - 1; k++) {
        const [s0, f0] = prof[k], [s1, f1] = prof[k + 1];
        const y0 = yw + f0 * RH, y1 = yw + f1 * RH;
        for (let i = 0; i < ring.length; i++) {
          const p = ring[i], q = ring[(i + 1) % ring.length];
          const P0 = [cx + (p[0] - cx) * s0, y0, cz + (p[1] - cz) * s0], Q0 = [cx + (q[0] - cx) * s0, y0, cz + (q[1] - cz) * s0];
          const P1 = [cx + (p[0] - cx) * s1, y1, cz + (p[1] - cz) * s1], Q1 = [cx + (q[0] - cx) * s1, y1, cz + (q[1] - cz) * s1];
          const mx = (p[0] + q[0]) / 2 - cx, mz = (p[1] + q[1]) / 2 - cz;
          const want = [mx, 0.05 * Math.hypot(mx, mz), mz];
          roofs.tri(P0, Q0, Q1, want, roofC);
          if (s1 > 1e-6) roofs.tri(P0, Q1, P1, want, roofC);
        }
      }
      if (shape === 'onion' || shape === 'cone') {
        // kis gömb/csúcsdísz
        maxTop = yw + RH;
      }
      maxTop = yw + RH;
    }

    stats.total++; if (it.isPart) stats.parts++;
    picks.push({
      id: it.id, osmType: it.type, tags: t, parentTags: it.parent ? it.parent.tags : null, type,
      ring: it.outer, holes: it.holes, yb: Math.max(yb, g - 0.5), yt: maxTop, ground: g,
      minX: it.minX, maxX: it.maxX, minZ: it.minZ, maxZ: it.maxZ, cx: it.cx, cz: it.cz, area: it.area,
      height: maxTop - g, levels, estimated: H === undefined && t['building:levels'] === undefined, shape
    });
  }

  return { walls: walls.trimmed(), wallsPlain: wallsPlain.trimmed(), roofs: roofs.trimmed(), picks, stats };
}
