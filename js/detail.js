// ============================================================
//  Otthon megkeresése, részletes zóna (kerítések, lámpák, házszámok,
//  nagy felbontású térkép) és úti célok (POI-k) listája
// ============================================================
import * as THREE from 'three';
import { Buf, hex } from './buildgeom.js';
import { ringCentroid, signedArea } from './osm.js';
import { drawMapCanvas } from './mapTexture.js';
import { makeNumberAtlas } from './textures.js';

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\./g, '').replace(/\s+/g, ' ').trim();
const streetMatch = (a, b) => { const x = norm(a), y = norm(b); if (!x || !y) return false; if (x === y) return true; const s1 = x.split(' ')[0]; return s1 === y.split(' ')[0] && x.endsWith(y.split(' ').pop()); };
const numMatch = (a, want) => new RegExp('^' + want + '(?![0-9])', 'i').test(String(a || '').trim());

/** Otthon keresése: épület címe → címpont → utca középpontja. (Nominatim a main.js-ben.) */
export function findHome(data, picks, home) {
  for (const p of picks) {
    const t = p.parentTags || p.tags;
    const st = p.tags['addr:street'] || t['addr:street'], hn = p.tags['addr:housenumber'] || t['addr:housenumber'];
    if (streetMatch(st, home.street) && numMatch(hn, home.housenumber)) return { x: p.cx, z: p.cz, source: 'OSM épület-címadat (pontos)', pick: p };
  }
  for (const pt of data.points) {
    const t = pt.tags;
    if (streetMatch(t['addr:street'], home.street) && numMatch(t['addr:housenumber'], home.housenumber)) {
      const pick = picks.find(b => pt.p[0] >= b.minX && pt.p[0] <= b.maxX && pt.p[1] >= b.minZ && pt.p[1] <= b.maxZ && pip(pt.p[0], pt.p[1], b.ring));
      const near = pick || nearestBuilding(picks, pt.p[0], pt.p[1], 25);
      return { x: pt.p[0], z: pt.p[1], source: 'OSM címpont (pontos)', pick: near };
    }
  }
  return null;
}

/** Az utca középső pontja (tartalék, ha a házszám nincs az OSM-ben). */
export function streetMidpoint(data, street) {
  const pts = [];
  for (const l of data.lines) if (l.tags.highway && streetMatch(l.tags.name, street)) pts.push(...l.pts);
  if (!pts.length) return null;
  let sx = 0, sz = 0; for (const p of pts) { sx += p[0]; sz += p[1]; }
  const c = [sx / pts.length, sz / pts.length];
  let best = pts[0], bd = Infinity; for (const p of pts) { const d = Math.hypot(p[0] - c[0], p[1] - c[1]); if (d < bd) { bd = d; best = p; } }
  return { x: best[0], z: best[1] };
}

function pip(x, z, r) { let inside = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const xi = r[i][0], zi = r[i][1], xj = r[j][0], zj = r[j][1]; if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside; } return inside; }
export function nearestBuilding(picks, x, z, maxD = 40) {
  let best = null, bd = maxD;
  for (const b of picks) { const d = Math.hypot(b.cx - x, b.cz - z); if (d < bd) { bd = d; best = b; } }
  return best;
}

/* ------------------------------------------------------------------ */
/*  Részletes zóna                                                     */
/* ------------------------------------------------------------------ */
export function buildDetailZone({ data, picks, hf, proj, center, radius, texSize, renderer, maxNumbers }) {
  const group = new THREE.Group(); group.name = 'detail';
  const R = radius, cx = center.x, cz = center.z;
  const inZone = (x, z, m = 0) => Math.hypot(x - cx, z - cz) < R + m;

  // 1) Nagy felbontású térkép-folt a terepre simítva (kör alakú, puha széllel)
  const view = { minX: cx - R, minZ: cz - R, width: 2 * R, depth: 2 * R };
  const cv = drawMapCanvas(data, view, texSize, picks);
  const g2 = cv.getContext('2d');
  g2.globalCompositeOperation = 'destination-in';
  const rg = g2.createRadialGradient(texSize / 2, texSize / 2, texSize * 0.46, texSize / 2, texSize / 2, texSize / 2);
  rg.addColorStop(0, 'rgba(0,0,0,1)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
  g2.fillStyle = rg; g2.fillRect(0, 0, texSize, texSize);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const res = 128, n = res + 1;
  const pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, x = view.minX + view.width * i / res, z = view.minZ + view.depth * j / res;
    const xc = Math.max(proj.minX, Math.min(proj.maxX, x)), zc = Math.max(proj.minZ, Math.min(proj.maxZ, z));
    pos[k * 3] = xc; pos[k * 3 + 1] = hf.at(xc, zc) + 0.12; pos[k * 3 + 2] = zc;
    uv[k * 2] = (xc - view.minX) / view.width; uv[k * 2 + 1] = 1 - (zc - view.minZ) / view.depth;
  }
  const idx = [];
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) { const a = j * n + i, b = a + 1, c = a + n, d = c + 1; idx.push(a, c, b, b, c, d); }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); pg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  pg.setIndex(idx); pg.computeVertexNormals();
  const patch = new THREE.Mesh(pg, new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  patch.receiveShadow = true; patch.name = 'detailPatch'; group.add(patch);

  // 2) Kerítések, falak, sövények 3D-ben
  const B = new Buf(1 << 14);
  const BAR = { fence: [1.5, 0.08, '#6e5c48'], wall: [1.9, 0.3, '#b8aea2'], hedge: [1.4, 0.8, '#4c7a35'], retaining_wall: [1.0, 0.4, '#9d978f'], city_wall: [3.5, 1.0, '#b8aea2'], gate: [1.6, 0.1, '#5a4a3a'], guard_rail: [0.8, 0.1, '#a7adb3'] };
  let fenceLen = 0;
  for (const l of data.lines) {
    const spec = BAR[l.tags.barrier]; if (!spec) continue;
    const hgt = parseFloat(l.tags.height) || spec[0], w = spec[1] / 2, col = hex(spec[2]);
    for (let i = 0; i < l.pts.length - 1; i++) {
      const [x0, z0] = l.pts[i], [x1, z1] = l.pts[i + 1];
      if (!inZone((x0 + x1) / 2, (z0 + z1) / 2)) continue;
      const len = Math.hypot(x1 - x0, z1 - z0); if (len < 0.05) continue;
      const ux = (x1 - x0) / len, uz = (z1 - z0) / len;
      const steps = Math.max(1, Math.ceil(len / 6));
      for (let s = 0; s < steps; s++) { // terepkövető darabok
        const a = s / steps, b = (s + 1) / steps;
        const mx = x0 + (x1 - x0) * (a + b) / 2, mz = z0 + (z1 - z0) * (a + b) / 2;
        const y = hf.at(mx, mz);
        B.box(mx, mz, ux, uz, len / steps / 2 + 0.02, w, y - 0.3, y + hgt, col);
      }
      fenceLen += len;
    }
  }
  if (B.n) {
    const t = B.trimmed(), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(t.pos.slice(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(t.nor.slice(), 3));
    g.setAttribute('color', new THREE.BufferAttribute(t.col.slice(), 3));
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
    m.castShadow = m.receiveShadow = true; group.add(m);
  }

  // 3) Közvilágítás, buszmegállók, padok (OSM-pontok)
  const lamps = data.points.filter(p => p.tags.highway === 'street_lamp' && inZone(p.p[0], p.p[1]));
  const stops = data.points.filter(p => (p.tags.highway === 'bus_stop' || p.tags.public_transport === 'platform') && inZone(p.p[0], p.p[1]));
  const benches = data.points.filter(p => p.tags.amenity === 'bench' && inZone(p.p[0], p.p[1]));
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3();
  if (lamps.length) {
    const post = new THREE.CylinderGeometry(0.08, 0.12, 7, 6); post.translate(0, 3.5, 0);
    const head = new THREE.SphereGeometry(0.35, 8, 6);
    const pm = new THREE.InstancedMesh(post, new THREE.MeshStandardMaterial({ color: '#3c4148', metalness: 0.5, roughness: 0.5 }), lamps.length);
    const hm = new THREE.InstancedMesh(head, new THREE.MeshStandardMaterial({ color: '#fff3c4', emissive: '#ffd77a', emissiveIntensity: 0.8 }), lamps.length);
    lamps.forEach((l, i) => {
      const y = hf.at(l.p[0], l.p[1]);
      M.compose(P.set(l.p[0], y, l.p[1]), Q.identity(), S.set(1, 1, 1)); pm.setMatrixAt(i, M);
      M.compose(P.set(l.p[0], y + 7.1, l.p[1]), Q, S.set(1, 0.7, 1)); hm.setMatrixAt(i, M);
    });
    pm.castShadow = true; group.add(pm, hm);
  }
  if (stops.length) {
    const sign = new THREE.BoxGeometry(0.6, 0.6, 0.06); sign.translate(0, 2.6, 0);
    const pole = new THREE.CylinderGeometry(0.05, 0.05, 2.9, 6); pole.translate(0, 1.45, 0);
    const sm = new THREE.InstancedMesh(sign, new THREE.MeshStandardMaterial({ color: '#2a62b8', emissive: '#10306a', emissiveIntensity: 0.4 }), stops.length);
    const po = new THREE.InstancedMesh(pole, new THREE.MeshStandardMaterial({ color: '#8a9099' }), stops.length);
    stops.forEach((s, i) => { M.compose(P.set(s.p[0], hf.at(s.p[0], s.p[1]), s.p[1]), Q.identity(), S.set(1.5, 1.5, 1.5)); sm.setMatrixAt(i, M); po.setMatrixAt(i, M); });
    group.add(sm, po);
  }
  if (benches.length) {
    const bg = new THREE.BoxGeometry(1.8, 0.45, 0.5); bg.translate(0, 0.45, 0);
    const bm = new THREE.InstancedMesh(bg, new THREE.MeshStandardMaterial({ color: '#7a5634' }), benches.length);
    benches.forEach((b, i) => { M.compose(P.set(b.p[0], hf.at(b.p[0], b.p[1]), b.p[1]), Q.identity(), S.set(1, 1, 1)); bm.setMatrixAt(i, M); });
    group.add(bm);
  }

  // 4) Házszámok (csak nagyításkor / utcaszinten látszanak)
  const numbers = new THREE.Group(); numbers.name = 'houseNumbers';
  const items = [];
  const seen = new Set();
  for (const p of picks) {
    if (!p.inDetail) continue;
    const t = p.tags, hn = t['addr:housenumber']; if (!hn) continue;
    const key = (t['addr:street'] || '') + hn; if (seen.has(key)) continue; seen.add(key);
    items.push({ text: String(hn).slice(0, 7), x: p.cx, z: p.cz, y: p.yt + 2 });
  }
  for (const pt of data.points) {
    const hn = pt.tags['addr:housenumber']; if (!hn || !inZone(pt.p[0], pt.p[1])) continue;
    const key = (pt.tags['addr:street'] || '') + hn; if (seen.has(key)) continue; seen.add(key);
    const b = nearestBuilding(picks, pt.p[0], pt.p[1], 20);
    items.push({ text: String(hn).slice(0, 7), x: pt.p[0], z: pt.p[1], y: (b ? b.yt : hf.at(pt.p[0], pt.p[1]) + 6) + 2 });
  }
  items.sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
  const shown = items.slice(0, maxNumbers);
  if (shown.length) {
    const mk = makeNumberAtlas(shown.map(i => i.text));
    shown.forEach((it, i) => { const s = mk(i); s.position.set(it.x, it.y, it.z); s.userData.baseY = it.y; numbers.add(s); });
  }
  group.add(numbers);

  // 5) Zóna-határ jelölése (vékony szaggatott kör a terepen)
  const ring = [];
  for (let a = 0; a <= 128; a++) { const t = a / 128 * Math.PI * 2; const x = cx + Math.cos(t) * R, z = cz + Math.sin(t) * R; const xc = Math.max(proj.minX, Math.min(proj.maxX, x)), zc = Math.max(proj.minZ, Math.min(proj.maxZ, z)); ring.push(new THREE.Vector3(xc, hf.at(xc, zc) + 0.6, zc)); }
  const rl = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring), new THREE.LineDashedMaterial({ color: '#e8b923', dashSize: 12, gapSize: 8 }));
  rl.computeLineDistances(); group.add(rl);

  return { group, patch, numbers, stats: { fenceLen: Math.round(fenceLen), lamps: lamps.length, stops: stops.length, benches: benches.length, numbers: shown.length } };
}

/* ------------------------------------------------------------------ */
/*  Úti célok (POI) listája                                            */
/* ------------------------------------------------------------------ */
const CAT = [
  [t => t.amenity === 'townhall', 'városháza', 10], [t => t.railway === 'station' || t.building === 'train_station', 'vasútállomás', 10],
  [t => t.amenity === 'bus_station', 'buszpályaudvar', 10], [t => t.amenity === 'hospital', 'kórház', 9],
  [t => t.amenity === 'theatre', 'színház', 9], [t => t.amenity === 'cinema', 'mozi', 7], [t => t.tourism === 'museum', 'múzeum', 8],
  [t => t.amenity === 'place_of_worship', 'templom', 7], [t => t.amenity === 'marketplace', 'piac', 8],
  [t => t.shop === 'mall' || t.shop === 'supermarket', 'áruház', 7], [t => t.amenity === 'university' || t.amenity === 'college', 'felsőoktatás', 7],
  [t => t.amenity === 'school', 'iskola', 6], [t => t.amenity === 'kindergarten', 'óvoda', 4], [t => t.amenity === 'library', 'könyvtár', 6],
  [t => t.amenity === 'post_office', 'posta', 6], [t => t.amenity === 'pharmacy', 'gyógyszertár', 5], [t => t.amenity === 'doctors' || t.amenity === 'clinic', 'rendelő', 5],
  [t => t.amenity === 'police', 'rendőrség', 5], [t => t.amenity === 'fuel', 'benzinkút', 5], [t => t.leisure === 'park', 'park', 6],
  [t => t.place === 'square' || (t.highway === 'pedestrian' && t.area === 'yes'), 'tér', 8], [t => t.leisure === 'sports_centre' || t.leisure === 'stadium', 'sport', 5],
  [t => t.amenity === 'restaurant' || t.amenity === 'cafe', 'vendéglátás', 2], [t => !!t.shop, 'üzlet', 1], [t => t.tourism === 'hotel', 'szálloda', 4]
];
function categorize(t) { for (const [f, c, w] of CAT) if (f(t)) return [c, w]; return null; }

export function collectDestinations(data, picks, proj, home) {
  const out = [], seen = new Set();
  const add = (name, cat, w, x, z, pick) => {
    if (!name || !proj.inside(x, z, -5)) return;
    const key = name + '|' + cat; if (seen.has(key)) return; seen.add(key);
    out.push({ name, cat, w, x, z, pick, dist: home ? Math.hypot(x - home.x, z - home.z) : 0 });
  };
  for (const p of picks) { const t = p.parentTags || p.tags; const c = categorize(t); if (c && t.name) add(t.name, c[0], c[1], p.cx, p.cz, p); }
  for (const a of data.areas) { const c = categorize(a.tags); if (c && a.tags.name) { const [x, z] = ringCentroid(a.outer); add(a.tags.name, c[0], c[1] + Math.min(3, Math.abs(signedArea(a.outer)) / 5000), x, z, null); } }
  for (const pt of data.points) { const c = categorize(pt.tags); if (c && pt.tags.name) add(pt.tags.name, c[0], c[1], pt.p[0], pt.p[1], nearestBuilding(picks, pt.p[0], pt.p[1], 25)); }
  out.sort((a, b) => b.w - a.w || a.dist - b.dist);
  return out.slice(0, 60);
}
