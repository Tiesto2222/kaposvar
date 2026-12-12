// ============================================================
//  Makett-stílusú térkép-textúra rajzolása OSM-adatokból
//  (területhasználat, víz, utak, vasút, épület-alapterületek)
// ============================================================

const AREA = {
  landuse: {
    residential: '#e4ded2', commercial: '#ead8d2', retail: '#ecd4cf', industrial: '#dcd4dc', railway: '#d8d2ce',
    grass: '#b7d696', meadow: '#c3dd9c', village_green: '#b7d696', recreation_ground: '#bfe0a6', forest: '#8dbb70',
    farmland: '#ebedc3', farmyard: '#e6d8bd', cemetery: '#a9c9a9', allotments: '#cfe4b3', orchard: '#b5dc9c',
    vineyard: '#bfdc9e', construction: '#d6d0bd', brownfield: '#d0cbb6', greenfield: '#d2e2b0', garages: '#d4d0ca',
    religious: '#e4dccb', education: '#eee6c9', basin: '#8ec5e8', reservoir: '#8ec5e8', flowerbed: '#c9df9f', plant_nursery: '#c4e0a8'
  },
  leisure: {
    park: '#b2da92', garden: '#bfe1a2', playground: '#d3ebbd', pitch: '#9ccf96', sports_centre: '#c6e4c6',
    stadium: '#c6e4c6', swimming_pool: '#7fc0ea', track: '#d4a68a', dog_park: '#c6e2ad', common: '#c3dd9c', golf_course: '#b5dc9c'
  },
  natural: { wood: '#8dbb70', scrub: '#b2d18b', grassland: '#c3dd9c', heath: '#d0d8a0', water: '#8ec5e8', wetland: '#b3d6cc', bare_rock: '#d0cbc4', sand: '#eee0b8' },
  amenity: { parking: '#cdcdcb', school: '#eee6c9', university: '#eee6c9', college: '#eee6c9', kindergarten: '#eee6c9', hospital: '#eadfd6', grave_yard: '#a9c9a9', marketplace: '#e6d9cf' }
};

const ROAD = {
  motorway: [16, '#f0b968'], trunk: [14, '#f3c579'], primary: [12, '#f6d183'], secondary: [10.5, '#f9e0a0'],
  tertiary: [9, '#ffffff'], unclassified: [7, '#ffffff'], residential: [7, '#ffffff'], living_street: [6, '#f7f7f4'],
  service: [4.5, '#fbfbf8'], pedestrian: [6, '#efe9e2'], track: [3.2, '#d9c7a4'], footway: [2.2, '#f4efe8'],
  path: [1.8, '#ece3d2'], cycleway: [2.2, '#e3ecf4'], steps: [2.2, '#e5ddd2'], bridleway: [2, '#e0d4bd'], road: [6, '#ffffff']
};
const ROAD_ORDER = ['path', 'bridleway', 'track', 'footway', 'cycleway', 'steps', 'service', 'pedestrian', 'living_street', 'unclassified', 'residential', 'road', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];
const WATERWAY = { river: 22, canal: 9, stream: 4, ditch: 2, drain: 2.5 };

function areaStyle(t) {
  if (t.natural === 'water' || t.waterway === 'riverbank' || t.water) return { c: AREA.natural.water, z: 6 };
  if (t.highway === 'pedestrian' || t.place === 'square') return { c: '#ece6de', z: 7 };
  if (t.amenity && AREA.amenity[t.amenity]) return { c: AREA.amenity[t.amenity], z: t.amenity === 'parking' ? 5 : 2 };
  if (t.leisure && AREA.leisure[t.leisure]) return { c: AREA.leisure[t.leisure], z: 4 };
  if (t.natural && AREA.natural[t.natural]) return { c: AREA.natural[t.natural], z: 3 };
  if (t.landuse && AREA.landuse[t.landuse]) return { c: AREA.landuse[t.landuse], z: 1 };
  return null;
}

/**
 * Rajzolt makett-térkép vászonra.
 * @returns {HTMLCanvasElement}
 */
export function drawMapCanvas(data, proj, size, buildingPicks) {
  const W = size, H = Math.round(size * proj.depth / proj.width);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const k = W / proj.width;
  const X = x => (x - proj.minX) * k, Z = z => (z - proj.minZ) * k;

  // alap + finom zaj (makett-fű)
  ctx.fillStyle = '#d9dcc4'; ctx.fillRect(0, 0, W, H);
  const noise = document.createElement('canvas'); noise.width = noise.height = 256;
  const nctx = noise.getContext('2d'); const id = nctx.createImageData(256, 256);
  for (let i = 0; i < id.data.length; i += 4) { const v = 120 + Math.random() * 30; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 22; }
  nctx.putImageData(id, 0, 0);

  const pathRing = (r) => { ctx.moveTo(X(r[0][0]), Z(r[0][1])); for (let i = 1; i < r.length; i++) ctx.lineTo(X(r[i][0]), Z(r[i][1])); ctx.closePath(); };
  const area = a => { let s = 0; const r = a.outer; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; s += p[0] * q[1] - q[0] * p[1]; } return Math.abs(s / 2); };

  // területek: z-szint, majd méret szerint (nagy alul)
  const areas = data.areas.map(a => ({ a, s: areaStyle(a.tags), A: area(a) })).filter(o => o.s);
  areas.sort((p, q) => p.s.z - q.s.z || q.A - p.A);
  for (const { a, s } of areas) {
    ctx.beginPath(); pathRing(a.outer); for (const h of a.holes) pathRing(h);
    ctx.fillStyle = s.c; ctx.fill('evenodd');
    if (s.z >= 4) { ctx.strokeStyle = 'rgba(0,0,0,0.10)'; ctx.lineWidth = 1; ctx.stroke(); }
  }
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = ctx.createPattern(noise, 'repeat'); ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'source-over';

  const line = (pts) => { ctx.beginPath(); ctx.moveTo(X(pts[0][0]), Z(pts[0][1])); for (let i = 1; i < pts.length; i++) ctx.lineTo(X(pts[i][0]), Z(pts[i][1])); };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  // vízfolyások
  for (const l of data.lines) {
    const w = WATERWAY[l.tags.waterway]; if (!w || l.tags.tunnel === 'culvert') continue;
    line(l.pts); ctx.strokeStyle = '#8ec5e8'; ctx.lineWidth = Math.max(1.5, w * k); ctx.stroke();
  }

  // utak – először szegély, aztán burkolat, fontosság szerint
  const roads = data.lines.filter(l => l.tags.highway && ROAD[l.tags.highway.replace('_link', '')] && l.tags.area !== 'yes' && l.tags.tunnel !== 'yes');
  const rk = l => ROAD_ORDER.indexOf(l.tags.highway.replace('_link', ''));
  roads.sort((a, b) => rk(a) - rk(b));
  const minor = new Set(['footway', 'path', 'cycleway', 'steps', 'bridleway', 'track']);
  for (const l of roads) {
    const [w] = ROAD[l.tags.highway.replace('_link', '')];
    if (minor.has(l.tags.highway)) continue;
    line(l.pts); ctx.strokeStyle = '#a9a196'; ctx.lineWidth = Math.max(2, (w + 1.6) * k); ctx.stroke();
  }
  for (const l of roads) {
    const [w, c] = ROAD[l.tags.highway.replace('_link', '')];
    line(l.pts); ctx.strokeStyle = c; ctx.lineWidth = Math.max(1, w * k);
    if (l.tags.highway === 'steps') ctx.setLineDash([2, 2]); else ctx.setLineDash([]);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // útfelfestés főutakon
  for (const l of roads) {
    if (!['primary', 'secondary', 'trunk'].includes(l.tags.highway)) continue;
    line(l.pts); ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = Math.max(0.8, 0.25 * k);
    ctx.setLineDash([3 * k, 3 * k]); ctx.stroke();
  }
  ctx.setLineDash([]);

  // vasút
  for (const l of data.lines) {
    const r = l.tags.railway; if (!r || !['rail', 'light_rail', 'narrow_gauge', 'tram', 'disused', 'siding'].includes(r) || l.tags.tunnel === 'yes') continue;
    const sw = l.tags.service ? 0.7 : 1;
    line(l.pts); ctx.strokeStyle = '#6f6a66'; ctx.lineWidth = Math.max(2, 3.4 * k * sw); ctx.stroke();
    line(l.pts); ctx.strokeStyle = '#f2f0ec'; ctx.lineWidth = Math.max(1, 1.6 * k * sw); ctx.setLineDash([5 * k, 5 * k]); ctx.stroke();
    ctx.setLineDash([]);
  }

  // épület-alapterületek (épületek alatti „árnyék”)
  ctx.fillStyle = '#b9b0a3';
  for (const b of buildingPicks) { ctx.beginPath(); pathRing(b.ring); ctx.fill(); }
  return cv;
}
