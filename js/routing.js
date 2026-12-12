// ============================================================
//  Útvonaltervező: gyalogos és autós gráf az OSM úthálózatból,
//  Dijkstra/A* keresés, menetidő-becslés, útleírás.
//  (Three.js-független, Node-ban is tesztelhető.)
// ============================================================

const CAR_SPEED = { // átlagos városi haladási sebesség km/h, ha nincs maxspeed címke
  motorway: 100, motorway_link: 50, trunk: 70, trunk_link: 40, primary: 42, primary_link: 30,
  secondary: 38, secondary_link: 28, tertiary: 34, tertiary_link: 25, unclassified: 30,
  residential: 27, living_street: 10, service: 12, road: 25
};
const FOOT_FORBIDDEN = new Set(['motorway', 'motorway_link', 'construction', 'proposed', 'raceway', 'bus_guideway', 'abandoned', 'platform']);
const NO = new Set(['no', 'private']);

const HU_TYPE = {
  footway: 'gyalogút', path: 'ösvény', cycleway: 'kerékpárút', steps: 'lépcső', pedestrian: 'gyalogos zóna',
  service: 'szervizút', track: 'földút', living_street: 'lakó-pihenő övezet', residential: 'névtelen utca',
  unclassified: 'névtelen út', tertiary: 'mellékút', secondary: 'összekötő út', primary: 'főút', trunk: 'főút', road: 'út', bridleway: 'ösvény', corridor: 'folyosó'
};

export function parseMaxspeed(v) {
  if (!v) return undefined;
  const s = String(v).toLowerCase();
  if (s.includes('urban')) return 50;
  if (s.includes('rural')) return 90;
  if (s.includes('living_street')) return 20;
  if (s.includes('walk')) return 7;
  const m = s.match(/(\d+(?:\.\d+)?)\s*(mph)?/);
  if (!m) return undefined;
  return m[2] ? parseFloat(m[1]) * 1.609 : parseFloat(m[1]);
}

/** Tobler-féle gyaloglási sebesség (km/h) a lejtő (dh/dx) függvényében, sík terepen = base. */
export function toblerKmh(slope, base) {
  const v = 6 * Math.exp(-3.5 * Math.abs(slope + 0.05));
  return v / 5.0368 * base; // 5.0368 = Tobler sík terepen
}

function footAllowed(t) {
  const hw = t.highway;
  if (!hw || FOOT_FORBIDDEN.has(hw)) return false;
  if (t.foot === 'no' || t.foot === 'use_sidepath') return false;
  if (['yes', 'designated', 'permissive'].includes(t.foot)) return true;
  if (NO.has(t.access)) return false;
  if ((hw === 'trunk' || hw === 'trunk_link') && t.foot !== 'yes') return false;
  return true;
}
function carAllowed(t) {
  const hw = t.highway;
  if (!hw || !(hw in CAR_SPEED)) return false;
  if (t.area === 'yes') return false;
  if (['yes', 'designated', 'destination', 'permissive'].includes(t.motor_vehicle) || ['yes', 'designated', 'destination', 'permissive'].includes(t.motorcar)) return true;
  if (NO.has(t.motor_vehicle) || NO.has(t.motorcar) || NO.has(t.vehicle)) return false;
  if (NO.has(t.access) || t.access === 'agricultural' || t.access === 'forestry' || t.access === 'delivery') return false;
  if (hw === 'service' && ['parking_aisle', 'drive-through', 'emergency_access'].includes(t.service) && false) return false;
  return true;
}
function carOneway(t) {
  const o = t['oneway:motor_vehicle'] || t.oneway;
  if (o === 'yes' || o === 'true' || o === '1') return 1;
  if (o === '-1' || o === 'reverse') return -1;
  if (o === 'no') return 0;
  if (t.junction === 'roundabout' || t.junction === 'circular' || t.highway === 'motorway') return 1;
  return 0;
}

class Heap {
  constructor() { this.k = []; this.v = []; }
  push(key, val) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v; const top = v[0];
    const lk = k.pop(), lv = v.pop();
    if (k.length) {
      let i = 0; const n = k.length;
      while (true) {
        let c = 2 * i + 1; if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
  get size() { return this.k.length; }
}

class Graph {
  constructor(profile) { this.profile = profile; this.idx = new Map(); this.x = []; this.z = []; this.osm = []; this.adj = []; this.penalty = []; this.vmax = 1; }
  node(id, p) {
    let i = this.idx.get(id);
    if (i === undefined) { i = this.x.length; this.idx.set(id, i); this.x.push(p[0]); this.z.push(p[1]); this.osm.push(id); this.adj.push([]); this.penalty.push(0); }
    return i;
  }
  edge(a, b, time, len, name, hw) { this.adj[a].push({ to: b, time, len, name, hw }); }

  finalize() {
    // legnagyobb összefüggő komponens (irányítatlanul) – csak oda illesztünk
    const n = this.x.length, parent = new Int32Array(n);
    for (let i = 0; i < n; i++) parent[i] = i;
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (let a = 0; a < n; a++) for (const e of this.adj[a]) { const ra = find(a), rb = find(e.to); if (ra !== rb) parent[ra] = rb; }
    const cnt = new Map();
    for (let i = 0; i < n; i++) { const r = find(i); cnt.set(r, (cnt.get(r) || 0) + 1); }
    let best = -1, bc = 0; for (const [r, c] of cnt) if (c > bc) { bc = c; best = r; }
    this.main = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (find(i) === best) this.main[i] = 1;
    // térbeli rács a gyors illesztéshez
    this.cell = 60; this.grid = new Map();
    for (let i = 0; i < n; i++) {
      if (!this.main[i]) continue;
      const k = Math.floor(this.x[i] / this.cell) + ',' + Math.floor(this.z[i] / this.cell);
      let a = this.grid.get(k); if (!a) this.grid.set(k, a = []); a.push(i);
    }
    this.nodes = n; this.mainSize = bc;
  }

  /** Legközelebbi (fő komponensbeli) csomópont. */
  nearest(x, z) {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    let best = -1, bd = Infinity;
    for (let r = 0; r < 40; r++) {
      for (let i = cx - r; i <= cx + r; i++) for (let j = cz - r; j <= cz + r; j++) {
        if (Math.max(Math.abs(i - cx), Math.abs(j - cz)) !== r) continue;
        const a = this.grid.get(i + ',' + j); if (!a) continue;
        for (const k of a) { const d = Math.hypot(this.x[k] - x, this.z[k] - z); if (d < bd) { bd = d; best = k; } }
      }
      if (best >= 0 && bd < r * this.cell) break;
    }
    return best < 0 ? null : { i: best, d: bd };
  }

  /** A* keresés (idő-alapú költség). */
  search(s, t) {
    const n = this.x.length;
    const g = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), pe = new Array(n);
    const done = new Uint8Array(n);
    const tx = this.x[t], tz = this.z[t], vmax = this.vmax;
    const h = (i) => Math.hypot(this.x[i] - tx, this.z[i] - tz) / vmax;
    const heap = new Heap();
    g[s] = 0; heap.push(h(s), s);
    while (heap.size) {
      const u = heap.pop();
      if (done[u]) continue; done[u] = 1;
      if (u === t) break;
      for (const e of this.adj[u]) {
        const nd = g[u] + e.time + this.penalty[e.to];
        if (nd < g[e.to]) { g[e.to] = nd; prev[e.to] = u; pe[e.to] = e; heap.push(nd + h(e.to), e.to); }
      }
    }
    if (!Number.isFinite(g[t])) return null;
    const path = [], edges = [];
    for (let v = t; v !== -1; v = prev[v]) { path.push(v); if (pe[v] && v !== s) edges.push(pe[v]); }
    path.reverse(); edges.reverse();
    return { path, edges, time: g[t] };
  }
}

export class Router {
  /**
   * @param data parseOSM() kimenet (lines.ids, nodes, points)
   * @param hf HeightField (realElev)
   * @param cfg CONFIG.routing
   */
  constructor(data, hf, cfg) {
    this.cfg = cfg;
    this.foot = new Graph('foot');
    this.car = new Graph('car');
    const N = data.nodes;
    const signals = new Set();
    for (const p of data.points) if (p.tags.highway === 'traffic_signals' || p.tags.crossing === 'traffic_signals') signals.add(p.id);
    const carDeg = new Map(); // csomópont → hány autós útszakaszhoz tartozik
    const elev = (p) => hf ? hf.realElev(p[0], p[1]) : 0;
    const walkBase = cfg.walkSpeedKmh;

    for (const l of data.lines) {
      const t = l.tags; if (!t.highway || !l.ids) continue;
      const fa = footAllowed(t), ca = carAllowed(t);
      if (!fa && !ca) continue;
      const name = t.name || t.ref || (t.junction === 'roundabout' ? 'körforgalom' : (t.footway === 'sidewalk' ? 'járda' : t.footway === 'crossing' || t.highway === 'crossing' ? 'gyalogátkelő' : HU_TYPE[t.highway] || 'út'));
      const ow = carOneway(t);
      let vcar = CAR_SPEED[t.highway] || 25;
      const ms = parseMaxspeed(t.maxspeed);
      if (ms) vcar = Math.min(ms * cfg.carUrbanFactor, vcar * 1.5);
      if (t.surface && /unpaved|gravel|dirt|ground|grass/.test(t.surface)) vcar = Math.min(vcar, 15);
      const stepsF = t.highway === 'steps' ? 0.55 : 1;
      for (let k = 0; k < l.ids.length - 1; k++) {
        const A = N.get(l.ids[k]), B = N.get(l.ids[k + 1]);
        if (!A || !B) continue;
        const len = Math.hypot(B.p[0] - A.p[0], B.p[1] - A.p[1]);
        if (len < 0.01) continue;
        if (fa) {
          const a = this.foot.node(l.ids[k], A.p), b = this.foot.node(l.ids[k + 1], B.p);
          const dh = elev(B.p) - elev(A.p);
          const vf = toblerKmh(dh / len, walkBase) * stepsF, vb = toblerKmh(-dh / len, walkBase) * stepsF;
          this.foot.edge(a, b, len / (vf / 3.6), len, name, t.highway);
          this.foot.edge(b, a, len / (vb / 3.6), len, name, t.highway);
        }
        if (ca) {
          const a = this.car.node(l.ids[k], A.p), b = this.car.node(l.ids[k + 1], B.p);
          const tt = len / (vcar / 3.6);
          if (ow >= 0) this.car.edge(a, b, tt, len, name, t.highway);
          if (ow <= 0) this.car.edge(b, a, tt, len, name, t.highway);
          this.car.vmax = Math.max(this.car.vmax, vcar / 3.6);
        }
      }
      if (ca) for (let k = 0; k < l.ids.length; k++) {
        const id = l.ids[k]; const inner = k > 0 && k < l.ids.length - 1;
        carDeg.set(id, (carDeg.get(id) || 0) + (inner ? 2 : 1));
      }
    }
    this.foot.vmax = toblerKmh(-0.05, walkBase) / 3.6;
    // autós időbüntetések: kereszteződés, jelzőlámpa
    for (const [id, i] of this.car.idx) {
      let p = 0;
      if ((carDeg.get(id) || 0) >= 3) p += cfg.carJunctionSec;
      if (signals.has(id)) p += cfg.carSignalSec;
      this.car.penalty[i] = p;
    }
    this.foot.finalize(); this.car.finalize();
  }

  get stats() { return { footNodes: this.foot.nodes, carNodes: this.car.nodes, footMain: this.foot.mainSize, carMain: this.car.mainSize }; }

  /** Útvonal két pont (helyi x,z) között. mode: 'foot' | 'car' */
  route(mode, sx, sz, tx, tz) {
    const G = mode === 'car' ? this.car : this.foot;
    const a = G.nearest(sx, sz), b = G.nearest(tx, tz);
    if (!a || !b) return null;
    const r = a.i === b.i ? { path: [a.i], edges: [], time: 0 } : G.search(a.i, b.i);
    if (!r) return null;
    const walk = this.cfg.walkSpeedKmh / 3.6;
    const pts = [[sx, sz], ...r.path.map(i => [G.x[i], G.z[i]]), [tx, tz]];
    let len = 0; for (const e of r.edges) len += e.len;
    const access = a.d + b.d; // a hálózatra rálépés/lelépés légvonalban
    let time = r.time;
    let extra = 0;
    if (mode === 'foot') time += access / walk;
    else { extra = access / walk + this.cfg.carParkingSec; }
    // útleírás: azonos nevű szakaszok összevonása + kanyarodási irány
    const legs = [];
    for (let k = 0; k < r.edges.length; k++) {
      const e = r.edges[k];
      const last = legs[legs.length - 1];
      if (last && last.name === e.name) { last.len += e.len; last.time += e.time; last.endK = k; }
      else legs.push({ name: e.name, len: e.len, time: e.time, startK: k, endK: k });
    }
    const P = (k) => [G.x[r.path[k]], G.z[r.path[k]]];
    const dir = (k0, k1) => { const p = P(k0), q = P(k1); const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; };
    for (let i = 1; i < legs.length; i++) {
      const d1 = dir(legs[i - 1].endK, legs[i - 1].endK + 1), d2 = dir(legs[i].startK, legs[i].startK + 1);
      const cross = d1[0] * d2[1] - d1[1] * d2[0], dot = d1[0] * d2[0] + d1[1] * d2[1];
      const ang = Math.atan2(cross, dot) * 180 / Math.PI; // + = jobbra (x kelet, z dél)
      legs[i].turn = Math.abs(ang) < 25 ? 'egyenesen tovább' : Math.abs(ang) > 150 ? 'megfordulás' : ang > 0 ? (ang > 110 ? 'élesen jobbra' : 'jobbra') : (ang < -110 ? 'élesen balra' : 'balra');
    }
    // emelkedés (gyalogosnak érdekes)
    return { mode, pts, len, access, time, extra, total: time + extra, legs: legs.filter(l => l.len >= 8 || legs.length < 3), snapStart: a.d, snapEnd: b.d };
  }
}

/** Idő formázása magyarul. */
export function fmtTime(sec) {
  const m = Math.round(sec / 60);
  if (m < 1) return '< 1 perc';
  if (m < 60) return `${m} perc`;
  return `${Math.floor(m / 60)} óra ${m % 60} perc`;
}
export function fmtDist(m) { return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`; }
