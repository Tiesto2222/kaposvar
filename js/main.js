// ============================================================
//  Kaposvár VR terepasztal – fő program (Three.js + WebXR)
// ============================================================
import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CONFIG } from './config.js';
import { Projection, DEM, HeightField, loadAerialCanvas } from './geo.js';
import { fetchOSM, parseOSM, pointInRing, ringCentroid, signedArea } from './osm.js';
import { generateBuildings } from './buildgeom.js';
import { drawMapCanvas } from './mapTexture.js';
import { makeWindowTexture, makeWoodTexture, makeLabel, makeArrowTexture } from './textures.js';
import { Router, fmtTime, fmtDist } from './routing.js';
import { findHome, streetMidpoint, buildDetailZone, collectDestinations, nearestBuilding } from './detail.js';

/* ------------------------------------------------------------------ */
/*  Alap jelenet                                                       */
/* ------------------------------------------------------------------ */
const $ = (id) => document.getElementById(id);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.xr.setFoveation(0.6);
renderer.shadowMap.enabled = CONFIG.shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
document.body.appendChild(renderer.domElement);
document.body.appendChild(VRButton.createButton(renderer, { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] }));

const scene = new THREE.Scene();
const ROOM_BG = new THREE.Color('#1e232b'), SKY_BG = new THREE.Color('#bcd6ea');
scene.background = ROOM_BG.clone();

const rig = new THREE.Group(); scene.add(rig);
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.03, 8000);
camera.position.set(0, 1.75, 0.55);
rig.add(camera);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.49;

scene.add(new THREE.HemisphereLight('#e8f0ff', '#6b5a48', 1.15));
const sun = new THREE.DirectionalLight('#fff4e2', 2.6);
sun.castShadow = CONFIG.shadows;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0002;
scene.add(sun, sun.target);
const SUN_DIR = new THREE.Vector3(-0.45, 0.78, 0.43).normalize();
scene.add(new THREE.AmbientLight('#ffffff', 0.25));

/* ------------------------------------------------------------------ */
/*  Projekció, asztal                                                  */
/* ------------------------------------------------------------------ */
const proj = new Projection(CONFIG.bbox);
const S0 = CONFIG.scale;
const tableW = proj.width * S0 + 0.28, tableD = proj.depth * S0 + 0.28;
const TABLE_CENTER = new THREE.Vector3(0, CONFIG.tableHeight, -(tableD / 2 + 0.3));

const room = new THREE.Group(); scene.add(room);
{
  const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64), new THREE.MeshStandardMaterial({ color: '#3a3f47', roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; room.add(floor);
  const grid = new THREE.GridHelper(28, 28, '#59606b', '#4a5059'); grid.position.y = 0.002; room.add(grid);
  const wood = makeWoodTexture(renderer);
  wood.repeat.set(tableW / 1.2, tableD / 1.2);
  const top = new THREE.Mesh(new THREE.BoxGeometry(tableW, 0.05, tableD), new THREE.MeshStandardMaterial({ map: wood, roughness: 0.55 }));
  top.position.copy(TABLE_CENTER); top.position.y -= 0.025; top.castShadow = top.receiveShadow = true; room.add(top);
  const legMat = new THREE.MeshStandardMaterial({ map: makeWoodTexture(renderer, true), roughness: 0.6 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, CONFIG.tableHeight - 0.05, 0.08), legMat);
    leg.position.set(TABLE_CENTER.x + sx * (tableW / 2 - 0.12), (CONFIG.tableHeight - 0.05) / 2, TABLE_CENTER.z + sz * (tableD / 2 - 0.12));
    leg.castShadow = true; room.add(leg);
  }
  const apron = new THREE.Mesh(new THREE.BoxGeometry(tableW - 0.1, 0.12, tableD - 0.1), legMat);
  apron.position.set(TABLE_CENTER.x, CONFIG.tableHeight - 0.11, TABLE_CENTER.z); room.add(apron);

  const pc = document.createElement('canvas'); pc.width = 2048; pc.height = 256;
  const g = pc.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, '#c9a45c'); gr.addColorStop(1, '#8f6d2f');
  g.fillStyle = gr; g.fillRect(0, 0, 2048, 256);
  g.strokeStyle = '#5e4519'; g.lineWidth = 8; g.strokeRect(12, 12, 2024, 232);
  g.fillStyle = '#2b1e08'; g.textAlign = 'center';
  g.font = '700 84px Georgia, serif'; g.fillText(`${CONFIG.title} — ${CONFIG.subtitle}`, 1024, 112);
  g.font = '400 33px Georgia, serif';
  g.fillText(`M = 1:${Math.round(1 / S0)}  ·  Adatok: © OpenStreetMap közreműködők (ODbL) · Domborzat: AWS Terrain Tiles`, 1024, 190);
  const pt = new THREE.CanvasTexture(pc); pt.colorSpace = THREE.SRGBColorSpace; pt.anisotropy = 8;
  const plaque = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.1125), new THREE.MeshStandardMaterial({ map: pt, metalness: 0.5, roughness: 0.35 }));
  plaque.position.set(TABLE_CENTER.x, CONFIG.tableHeight - 0.105, TABLE_CENTER.z + tableD / 2 - 0.045 + 0.002);
  room.add(plaque);
}

/* ------------------------------------------------------------------ */
/*  Info-tábla (falon + bal csuklón)                                   */
/* ------------------------------------------------------------------ */
const board = { canvas: document.createElement('canvas'), dirty: true, status: 'Indítás…', progress: 0, info: null, mode: 'Makett', toast: '', toastUntil: 0 };
board.canvas.width = 1024; board.canvas.height = 1024;
const boardTex = new THREE.CanvasTexture(board.canvas); boardTex.colorSpace = THREE.SRGBColorSpace;
const boardMat = new THREE.MeshBasicMaterial({ map: boardTex, transparent: true });
const wallBoard = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), boardMat);
wallBoard.position.set(0, 2.1, TABLE_CENTER.z - tableD / 2 - 0.6); room.add(wallBoard);
const wristBoard = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), boardMat);
wristBoard.position.set(0, 0.1, 0.02); wristBoard.rotation.x = -0.75;

const F = (w, s) => `${w} ${s}px "Segoe UI", system-ui, sans-serif`;
function drawBoard() {
  const g = board.canvas.getContext('2d'), W = 1024, H = 1024;
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'rgba(20,24,30,0.93)'; roundRect(g, 0, 0, W, H, 36); g.fill();
  g.fillStyle = '#ffd36b'; g.font = F(700, 50); g.fillText('Kaposvár VR terepasztal', 40, 72);
  g.fillStyle = '#9fb3c8'; g.font = F(400, 28); g.fillText(`Nézet: ${board.mode}`, 40, 112);
  let y = 160;
  if (board.progress < 1) {
    g.fillStyle = '#e8edf2'; g.font = F(400, 32);
    y = wrapText(g, board.status, 40, y, W - 80, 40) + 30;
    g.fillStyle = '#39414c'; g.fillRect(40, y, W - 80, 24);
    g.fillStyle = '#ffd36b'; g.fillRect(40, y, (W - 80) * board.progress, 24);
  } else {
    if (home) { g.fillStyle = '#ffcf4a'; g.font = F(600, 28); g.fillText(`⌂ ${home.label}`, 40, y); g.fillStyle = '#8796a8'; g.font = F(400, 22); g.fillText(home.source, 40, y + 30); y += 74; }
    if (board.info) {
      g.fillStyle = '#ffffff'; g.font = F(700, 34); y = wrapText(g, board.info.title, 40, y, W - 80, 40) + 40;
      g.font = F(400, 26); g.fillStyle = '#c9d3dd';
      for (const l of board.info.lines.slice(0, 4)) { g.fillText(l, 40, y); y += 32; }
      y += 14;
    }
    // útvonal
    g.strokeStyle = '#3a4350'; g.lineWidth = 2; g.beginPath(); g.moveTo(40, y); g.lineTo(W - 40, y); g.stroke(); y += 44;
    g.fillStyle = '#ffffff'; g.font = F(700, 32); g.fillText('Útvonal', 40, y); y += 40;
    g.font = F(400, 26); g.fillStyle = '#c9d3dd';
    y = wrapText(g, `Honnan: ${route.start ? route.start.name : '—'}`, 40, y, W - 80, 32) + 32;
    y = wrapText(g, `Hová: ${route.dest ? route.dest.name : '— (jobb ravasz: cél kijelölése)'}`, 40, y, W - 80, 32) + 40;
    if (route.foot || route.car) {
      if (route.foot) { g.fillStyle = '#4fc3f7'; g.font = F(700, 30); g.fillText(`🚶 Gyalog: ${fmtTime(route.foot.total)} · ${fmtDist(route.foot.len + route.foot.access)}`, 40, y); y += 32; g.font = F(400, 22); g.fillStyle = '#9fb3c8'; g.fillText(`emelkedés ↑${Math.round(route.foot.climb)} m  ↓${Math.round(route.foot.descent)} m`, 72, y); y += 40; }
      if (route.car) { g.fillStyle = '#ff7a59'; g.font = F(700, 30); g.fillText(`🚗 Autóval: ${fmtTime(route.car.total)} · ${fmtDist(route.car.len)}`, 40, y); y += 32; g.font = F(400, 22); g.fillStyle = '#9fb3c8'; g.fillText(`ebből vezetés ${fmtTime(route.car.time)} + parkolás/gyalog ${fmtTime(route.car.extra)}`, 72, y); y += 40; }
      const legs = (route.show === 'car' ? route.car : route.foot)?.legs || [];
      g.fillStyle = '#e8edf2'; g.font = F(600, 24); g.fillText(route.show === 'car' ? 'Autós útleírás:' : 'Gyalogos útleírás:', 40, y); y += 32;
      g.font = F(400, 23); g.fillStyle = '#c9d3dd';
      const maxL = Math.max(1, Math.floor((H - 150 - y) / 30));
      legs.slice(0, maxL).forEach((l, i) => { g.fillText(`${i + 1}. ${l.turn ? l.turn + ' → ' : ''}${l.name} – ${fmtDist(l.len)}`, 56, y); y += 30; });
      if (legs.length > maxL) g.fillText(`… további ${legs.length - maxL} szakasz`, 56, y);
    } else if (route.error) { g.fillStyle = '#ff9a8a'; g.font = F(400, 26); wrapText(g, route.error, 40, y, W - 80, 32); }
  }
  if (board.toast && performance.now() < board.toastUntil) {
    g.fillStyle = 'rgba(255,211,107,0.95)'; roundRect(g, 40, H - 210, W - 80, 56, 16); g.fill();
    g.fillStyle = '#1e232b'; g.font = F(600, 26); g.fillText(board.toast, 60, H - 173);
  }
  g.fillStyle = '#7f8fa1'; g.font = F(400, 21);
  const help = ['Jobb ravasz: CÉL · Bal ravasz: INDULÁS · Jobb kar-nyomás: következő nevezetes cél',
    'Bal kar-nyomás: ugrás haza (nagyítás) · Markolat: mozgatás/forgatás, 2 kézzel nagyítás',
    'A: térkép/légifotó · B: visszaállítás · X: gyalog/autó útleírás (útvonal nélkül: feliratok) · Y: utcaszint'];
  let hy = H - 110; for (const h of help) { g.fillText(h, 40, hy); hy += 30; }
  boardTex.needsUpdate = true; board.dirty = false;
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function wrapText(g, text, x, y, maxW, lh) {
  const words = String(text).split(' '); let line = '';
  for (const w of words) { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = w; } else line = t; }
  if (line) g.fillText(line, x, y);
  return y;
}
function setStatus(msg, progress) {
  board.status = msg; if (progress !== undefined) board.progress = progress; board.dirty = true;
  $('status').textContent = msg;
  $('bar').style.width = Math.round((progress ?? board.progress) * 100) + '%';
}
function toast(msg) { board.toast = msg; board.toastUntil = performance.now() + 3500; board.dirty = true; setTimeout(() => { board.dirty = true; }, 3600); }

/* ------------------------------------------------------------------ */
/*  Makett-modell                                                      */
/* ------------------------------------------------------------------ */
const model = new THREE.Group(); scene.add(model);
let hf = null, picks = [], terrain = null, mapTex = null, aerialTex = null, labelsGroup = null, osmRaw = null;
let highlight = null, router = null, home = null, detail = null, destinations = [], destIdx = -1, dataRef = null;
const shadowState = { dirty: true, frame: 0 };
const route = { start: null, dest: null, foot: null, car: null, show: 'foot', group: new THREE.Group(), error: '' };
model.add(route.group);

function placeOnTable() {
  model.scale.setScalar(S0);
  model.rotation.set(0, 0, 0);
  model.position.set(TABLE_CENTER.x, CONFIG.tableHeight + CONFIG.plinthDepth * S0, TABLE_CENTER.z);
  shadowState.dirty = true;
}
placeOnTable();

const frame = () => new Promise(r => setTimeout(r, 0));

async function geocodeHome() {
  const h = CONFIG.home;
  const url = `${CONFIG.nominatimUrl}?format=json&limit=1&countrycodes=hu&accept-language=hu&street=${encodeURIComponent(h.housenumber + ' ' + h.street)}&city=${encodeURIComponent(h.city)}`;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 10000);
    const r = await fetch(url, { signal: ctl.signal }); clearTimeout(t);
    const j = await r.json();
    if (j && j[0]) {
      const [x, z] = proj.project(parseFloat(j[0].lat), parseFloat(j[0].lon));
      if (proj.inside(x, z)) return { x, z, source: 'Nominatim geokódolás', exact: j[0].addresstype === 'building' || j[0].type === 'house' || /\b\d/.test(j[0].display_name) };
    }
  } catch (e) { console.warn('Nominatim hiba', e); }
  return null;
}

async function build() {
  try {
    setStatus('OSM és domborzati adatok letöltése…', 0.05);
    const [osm, dem] = await Promise.all([
      fetchOSM(CONFIG, (m) => setStatus(m, 0.1)),
      DEM.load(CONFIG, CONFIG.bbox, () => {})
    ]);
    osmRaw = osm.json;
    if (osm.source !== 'helyi fájl' || osm.outdated) $('saveBtn').disabled = false;
    setStatus(`Adatfeldolgozás… (forrás: ${osm.source}${dem.flat ? ', domborzat nélkül' : ''})`, 0.22);
    await frame();

    const data = parseOSM(osm.json, proj); dataRef = data;
    hf = new HeightField(proj, dem, CONFIG.verticalExaggeration, 256);

    // Otthon előzetes helye (épületek előtt kell a részletes zónához)
    const preHome = findHome(data, data.buildings.map(b => { const [cx, cz] = ringCentroid(b.outer); let mnx = Infinity, mxx = -Infinity, mnz = Infinity, mxz = -Infinity; for (const p of b.outer) { mnx = Math.min(mnx, p[0]); mxx = Math.max(mxx, p[0]); mnz = Math.min(mnz, p[1]); mxz = Math.max(mxz, p[1]); } return { tags: b.tags, parentTags: null, cx, cz, ring: b.outer, minX: mnx, maxX: mxx, minZ: mnz, maxZ: mxz }; }), CONFIG.home);
    let homePos = preHome;
    if (!homePos) { setStatus('Otthon címének keresése (Nominatim)…', 0.27); homePos = await geocodeHome(); }
    if (!homePos) { const m = streetMidpoint(data, CONFIG.home.street); if (m) homePos = { ...m, source: 'az utca középpontja (a házszám nem szerepel az OSM-ben)' }; }
    if (!homePos) { const [x, z] = proj.project(CONFIG.homeFallback.lat, CONFIG.homeFallback.lon); homePos = { x, z, source: 'közelítő tartalék-koordináta' }; }

    setStatus(`Épületek generálása (${data.buildings.length.toLocaleString('hu')} alaprajz)…`, 0.32);
    await frame();
    const triangulate = (contour, holes) => THREE.ShapeUtils.triangulateShape(
      contour.map(p => new THREE.Vector2(p[0], p[1])), holes.map(h => h.map(p => new THREE.Vector2(p[0], p[1]))));
    const col = new THREE.Color();
    const parseColor = (s) => {
      s = String(s).trim().toLowerCase().replace(/[_ ]/g, '');
      if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(s) && !(s in THREE.Color.NAMES)) return null;
      col.setStyle(s); return [col.r, col.g, col.b];
    };
    const B = generateBuildings(data.buildings, hf, triangulate, parseColor, proj, { detail: { x: homePos.x, z: homePos.z, r: CONFIG.detailRadius } });
    picks = B.picks;
    console.log('Épület-statisztika', B.stats);

    // végleges otthon-objektum
    const hp = findHome(data, picks, CONFIG.home);
    const pick = hp ? hp.pick : nearestBuilding(picks, homePos.x, homePos.z, 30);
    home = { x: (hp || homePos).x, z: (hp || homePos).z, source: 'Helymeghatározás: ' + (hp || homePos).source, pick,
      label: `${CONFIG.home.label}: ${CONFIG.home.street} ${CONFIG.home.housenumber}.` };

    setStatus('Térkép-textúra rajzolása…', 0.5); await frame();
    const mapCanvas = drawMapCanvas(data, proj, CONFIG.mapTextureSize, picks);
    mapTex = new THREE.CanvasTexture(mapCanvas);
    mapTex.colorSpace = THREE.SRGBColorSpace;
    mapTex.anisotropy = renderer.capabilities.getMaxAnisotropy();

    setStatus('Domborzat és talapzat…', 0.58); await frame();
    buildTerrain();

    setStatus('Épülethálók feltöltése…', 0.64); await frame();
    const winTex = makeWindowTexture(renderer);
    const mk = (b, mat) => {
      if (!b.count) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(b.pos.slice(), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(b.nor.slice(), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(b.uv.slice(), 2));
      g.setAttribute('color', new THREE.BufferAttribute(b.col.slice(), 3));
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; model.add(m);
    };
    mk(B.walls, new THREE.MeshStandardMaterial({ map: winTex, vertexColors: true, roughness: 0.85 }));
    mk(B.wallsPlain, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
    mk(B.roofs, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }));

    setStatus('Részletes zóna az otthon körül (kerítések, lámpák, házszámok)…', 0.7); await frame();
    detail = buildDetailZone({ data, picks, hf, proj, center: home, radius: CONFIG.detailRadius, texSize: CONFIG.detailTextureSize, renderer, maxNumbers: CONFIG.houseNumberLabels });
    model.add(detail.group);
    console.log('Részletes zóna', detail.stats);
    buildHomeMarker();

    setStatus('Fák ültetése…', 0.78); await frame();
    plantTrees(data);
    setStatus('Útvonal-hálózat felépítése (gyalogos + autós gráf)…', 0.86); await frame();
    router = new Router(data, hf, CONFIG.routing);
    console.log('Útgráf', router.stats);
    destinations = collectDestinations(data, picks, proj, home);
    fillDestinationSelect();

    setStatus('Feliratok…', 0.94); await frame();
    buildLabels(data);
    buildCompass();

    route.start = { x: home.x, z: home.z, name: home.label, isHome: true };
    const tris = (B.walls.count + B.wallsPlain.count + B.roofs.count) / 3;
    setStatus(`Kész! ${B.stats.total.toLocaleString('hu')} épület (részletes zónában ${B.stats.detailed}), ${Math.round(tris / 1000)} ezer háromszög. Útháló: ${router.stats.footMain.toLocaleString('hu')} gyalogos / ${router.stats.carMain.toLocaleString('hu')} autós csomópont.${osm.outdated ? ' FIGYELEM: a helyi OSM-fájl régi – töltsd le újra (útvonalhoz kellenek a lámpa-csomópontok).' : ''}`, 1);
    $('loader').classList.add('done');
    $('routeBox').hidden = false;
    updateRoutePanel();
    shadowState.dirty = true;
  } catch (e) {
    console.error(e);
    setStatus('HIBA: ' + e.message, 0);
  }
}

function buildTerrain() {
  const res = hf.res, n = res + 1;
  const pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i;
    pos[k * 3] = proj.minX + proj.width * i / res; pos[k * 3 + 1] = hf.h[k]; pos[k * 3 + 2] = proj.minZ + proj.depth * j / res;
    uv[k * 2] = i / res; uv[k * 2 + 1] = 1 - j / res;
  }
  const idx = [];
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) { const a = j * n + i, b = a + 1, c = a + n, d = c + 1; idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  terrain = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: mapTex, roughness: 0.95 }));
  terrain.receiveShadow = true; model.add(terrain);

  const bottom = -CONFIG.plinthDepth, N = 128, X = proj.minX, Z = proj.minZ, W = proj.width, D = proj.depth;
  const side = [];
  const edge = (pts) => { for (let k = 0; k < pts.length - 1; k++) side.push([...pts[k], ...pts[k + 1]]); };
  const along = (f) => Array.from({ length: N + 1 }, (_, k) => f(k / N));
  edge(along(t => [X + W * t, Z])); edge(along(t => [X + W, Z + D * t]));
  edge(along(t => [X + W * (1 - t), Z + D])); edge(along(t => [X, Z + D * (1 - t)]));
  const sp = [], sn = [];
  for (const [x0, z0, x1, z1] of side) {
    const h0 = hf.at(x0, z0), h1 = hf.at(x1, z1);
    const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz); const nx = dz / l, nz = -dx / l;
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2; const s = (mx * nx + mz * nz) > 0 ? 1 : -1;
    const quad = s < 0 ? [[x0, bottom, z0], [x1, bottom, z1], [x1, h1, z1], [x0, bottom, z0], [x1, h1, z1], [x0, h0, z0]]
      : [[x0, bottom, z0], [x1, h1, z1], [x1, bottom, z1], [x0, bottom, z0], [x0, h0, z0], [x1, h1, z1]];
    for (const p of quad) { sp.push(...p); sn.push(nx * s, 0, nz * s); }
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  sg.setAttribute('normal', new THREE.Float32BufferAttribute(sn, 3));
  const sides = new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ color: '#4b3322', roughness: 0.6, side: THREE.DoubleSide }));
  sides.castShadow = true; model.add(sides);
}

/* ------------------------------------------------------------------ */
/*  Fák                                                                */
/* ------------------------------------------------------------------ */
function plantTrees(data) {
  const MW = 1024, MH = Math.round(MW * proj.depth / proj.width), k = MW / proj.width;
  const mc = document.createElement('canvas'); mc.width = MW; mc.height = MH;
  const g = mc.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000'; g.fillRect(0, 0, MW, MH);
  g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineCap = 'round';
  const X = x => (x - proj.minX) * k, Z = z => (z - proj.minZ) * k;
  for (const b of picks) { g.beginPath(); b.ring.forEach((p, i) => i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1]))); g.closePath(); g.fill(); }
  for (const l of data.lines) {
    if (!l.tags.highway && !l.tags.railway && !l.tags.waterway) continue;
    g.lineWidth = Math.max(1, (l.tags.highway === 'footway' || l.tags.highway === 'path' ? 2.5 : 8) * k);
    g.beginPath(); l.pts.forEach((p, i) => i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1]))); g.stroke();
  }
  for (const a of data.areas) {
    const t = a.tags;
    if (t.natural === 'water' || t.amenity === 'parking' || t.leisure === 'pitch' || t.leisure === 'swimming_pool' || (t.highway && t.area === 'yes') || t.place === 'square') {
      g.beginPath(); a.outer.forEach((p, i) => i ? g.lineTo(X(p[0]), Z(p[1])) : g.moveTo(X(p[0]), Z(p[1]))); g.closePath(); g.fill();
    }
  }
  const mask = g.getImageData(0, 0, MW, MH).data;
  const blocked = (x, z) => { const px = Math.floor(X(x)), pz = Math.floor(Z(z)); if (px < 0 || pz < 0 || px >= MW || pz >= MH) return true; return mask[(pz * MW + px) * 4] > 127; };

  const trees = [];
  const rnd = mulberry(1234);
  const add = (x, z, size = 1, conifer = false) => { if (trees.length < CONFIG.maxTrees && proj.inside(x, z, -3)) trees.push([x, z, size, conifer]); };
  for (const t of data.trees) add(t.p[0], t.p[1], 1.1, /conifer|needle/.test(t.tags.leaf_type || ''));
  for (const l of data.lines) {
    if (l.tags.natural !== 'tree_row') continue;
    for (let i = 0; i < l.pts.length - 1; i++) {
      const [x0, z0] = l.pts[i], [x1, z1] = l.pts[i + 1], len = Math.hypot(x1 - x0, z1 - z0);
      for (let d = 0; d < len; d += 9) add(x0 + (x1 - x0) * d / len, z0 + (z1 - z0) * d / len, 0.95);
    }
  }
  const dens = (t) => t.landuse === 'forest' || t.natural === 'wood' ? 45 : t.natural === 'scrub' ? 110 : t.leisure === 'park' ? 140 :
    t.leisure === 'garden' ? 200 : t.landuse === 'cemetery' || t.amenity === 'grave_yard' ? 160 : t.landuse === 'residential' ? 650 : t.landuse === 'orchard' ? 70 : 0;
  const areas = data.areas.map(a => ({ a, d: dens(a.tags) })).filter(o => o.d > 0);
  areas.sort((p, q) => p.d - q.d);
  for (const { a, d } of areas) {
    let n = Math.floor(Math.abs(signedArea(a.outer)) / d);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of a.outer) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    let tries = n * 4;
    while (n > 0 && tries-- > 0 && trees.length < CONFIG.maxTrees) {
      const x = minX + rnd() * (maxX - minX), z = minZ + rnd() * (maxZ - minZ);
      if (!pointInRing(x, z, a.outer) || a.holes.some(h => pointInRing(x, z, h)) || blocked(x, z)) continue;
      add(x, z, 0.7 + rnd() * 0.6, a.tags.leaf_type === 'needleleaved' || (a.tags.landuse === 'cemetery' && rnd() < 0.4)); n--;
    }
  }
  if (!trees.length) return;
  const crownGeo = new THREE.IcosahedronGeometry(1, 1);
  const coneGeo = new THREE.ConeGeometry(1, 2.2, 7);
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.25, 1, 6); trunkGeo.translate(0, 0.5, 0);
  const leafMat = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true });
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#5b4330', roughness: 0.9 });
  const decid = trees.filter(t => !t[3]), conif = trees.filter(t => t[3]);
  const crowns = new THREE.InstancedMesh(crownGeo, leafMat, Math.max(1, decid.length));
  const cones = new THREE.InstancedMesh(coneGeo, leafMat, Math.max(1, conif.length));
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  const greens = ['#5f8f3e', '#6d9a45', '#4f7f36', '#7aa64f', '#58873b', '#86ad5a'];
  const Y = new THREE.Vector3(0, 1, 0);
  let di = 0, ci = 0;
  trees.forEach(([x, z, size, conifer], i) => {
    const y = hf.at(x, z), r = (2.6 + rnd() * 1.6) * size, th = 2.2 * size + rnd();
    m.compose(p.set(x, y, z), q.identity(), s.set(1.2 * size, th, 1.2 * size)); trunks.setMatrixAt(i, m);
    q.setFromAxisAngle(Y, rnd() * 6.28);
    c.set(greens[Math.floor(rnd() * greens.length)]).multiplyScalar(0.9 + rnd() * 0.2);
    if (conifer) { m.compose(p.set(x, y + th + r * 0.9, z), q, s.set(r * 0.75, r, r * 0.75)); cones.setMatrixAt(ci, m); cones.setColorAt(ci++, c.multiplyScalar(0.8)); }
    else { m.compose(p.set(x, y + th + r * 0.75, z), q, s.set(r, r * 1.05, r)); crowns.setMatrixAt(di, m); crowns.setColorAt(di++, c); }
  });
  crowns.count = di; cones.count = ci;
  for (const im of [crowns, cones, trunks]) { im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); model.add(im); }
}
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/* ------------------------------------------------------------------ */
/*  Feliratok, iránytű, otthon-jelölő                                  */
/* ------------------------------------------------------------------ */
function buildLabels(data) {
  labelsGroup = new THREE.Group(); model.add(labelsGroup);
  const seen = new Set(), cands = [];
  const special = t => t && (t.amenity || t.tourism || t.historic || ['church', 'cathedral', 'chapel', 'townhall', 'train_station', 'theatre', 'museum', 'civic', 'government', 'public', 'university', 'hospital'].includes(t.building));
  for (const p of picks) {
    const t = p.parentTags || p.tags; if (!t.name) continue;
    cands.push({ name: t.name, x: p.cx, z: p.cz, y: p.yt, score: p.area * (special(t) ? 5 : 1) + p.height * 40 });
  }
  for (const a of data.areas) {
    const t = a.tags; if (!t.name || !(t.place === 'square' || t.highway === 'pedestrian' || t.leisure === 'park')) continue;
    const [x, z] = ringCentroid(a.outer); if (!proj.inside(x, z)) continue;
    cands.push({ name: t.name, x, z, y: hf.at(x, z) + 8, score: Math.abs(signedArea(a.outer)) * 1.5 });
  }
  cands.sort((a, b) => b.score - a.score);
  for (const c of cands) {
    if (seen.has(c.name) || labelsGroup.children.length >= CONFIG.labelCount) continue;
    seen.add(c.name);
    const s = makeLabel(c.name);
    s.position.set(c.x, c.y, c.z); s.userData.baseY = c.y;
    labelsGroup.add(s);
  }
}
function updateLabels() {
  const sc = model.scale.x;
  if (labelsGroup && labelsGroup.visible) {
    const h = Math.max(0.028 / sc, 3.0);
    for (const s of labelsGroup.children) { s.scale.set(h * s.userData.aspect, h, 1); s.position.y = s.userData.baseY + h * 0.9; }
  }
  if (detail) {
    const show = labelsOn && (street || sc >= 1 / 600);
    detail.numbers.visible = show;
    if (show) { const h = Math.max(0.010 / sc, 1.4); for (const s of detail.numbers.children) { s.scale.set(h * s.userData.aspect, h, 1); s.position.y = s.userData.baseY + h * 0.5; } }
  }
  for (const pin of pins) {
    const lab = pin.userData.label; if (!lab) continue;
    const h = Math.max(0.022 / sc, 3.0); lab.scale.set(h * lab.userData.aspect, h, 1); lab.position.y = pin.userData.top + h * 0.8;
  }
}
function buildCompass() {
  const grp = new THREE.Group();
  const x = proj.maxX - 70, z = proj.minZ + 70, y = hf.at(x, z) + 6;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(12, 50, 4), new THREE.MeshStandardMaterial({ color: '#c0392b', metalness: 0.3, roughness: 0.4 })); cone.rotation.x = -Math.PI / 2; grp.add(cone);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(12, 30, 4), new THREE.MeshStandardMaterial({ color: '#ecf0f1' })); tail.rotation.x = Math.PI / 2; tail.position.z = 38; grp.add(tail);
  cone.castShadow = tail.castShadow = true;
  const lab = makeLabel('É', { bg: 'rgba(192,57,43,0.9)' }); lab.scale.set(30 * lab.userData.aspect, 30, 1); lab.position.set(0, 10, -55); grp.add(lab);
  grp.position.set(x, y, z); model.add(grp);
}

const pins = [];
function makePin(color, text, x, z, h = 32) {
  const g = new THREE.Group();
  const y = hf.at(x, z);
  const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.4 });
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, h, 8), mat); stem.position.y = h / 2;
  const head = new THREE.Mesh(new THREE.SphereGeometry(4, 16, 12), mat); head.position.y = h + 3;
  const base = new THREE.Mesh(new THREE.RingGeometry(3, 5, 24), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
  base.rotation.x = -Math.PI / 2; base.position.y = 0.4;
  stem.castShadow = head.castShadow = true;
  g.add(stem, head, base);
  g.position.set(x, y, z);
  g.userData.top = h + 8;
  if (text) { const l = makeLabel(text, { bg: color === '#ffcf4a' ? 'rgba(120,85,0,0.92)' : 'rgba(25,28,34,0.85)' }); g.add(l); g.userData.label = l; }
  pins.push(g);
  return g;
}
function buildHomeMarker() {
  const pin = makePin('#ffcf4a', `⌂ ${CONFIG.home.label}`, home.x, home.z, 40);
  model.add(pin);
  if (home.pick) {
    const p = home.pick;
    const pts = p.ring.map(([x, z]) => new THREE.Vector3(x, p.ground + 0.5, z)); pts.push(pts[0].clone());
    const pts2 = p.ring.map(([x, z]) => new THREE.Vector3(x, p.yt - (p.shape === 'flat' ? 0 : (p.yt - p.ground) * 0.35), z)); pts2.push(pts2[0].clone());
    const m = new THREE.LineBasicMaterial({ color: '#ffcf4a' });
    model.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), m), new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts2), m));
  }
}

/* ------------------------------------------------------------------ */
/*  Útvonaltervezés és megjelenítés                                    */
/* ------------------------------------------------------------------ */
const ROUTE_STYLE = { foot: { color: '#1e9be0', width: 4.5, offset: -3.2, lift: 1.4 }, car: { color: '#e8553a', width: 6, offset: 3.6, lift: 1.0 } };
const arrowTex = { foot: makeArrowTexture('#1e9be0'), car: makeArrowTexture('#e8553a') };

function densify(pts, step = 5) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [x0, z0] = pts[i - 1], [x1, z1] = pts[i]; const l = Math.hypot(x1 - x0, z1 - z0);
    if (l < 0.3) continue;
    const n = Math.ceil(l / step);
    for (let k = 1; k <= n; k++) out.push([x0 + (x1 - x0) * k / n, z0 + (z1 - z0) * k / n]);
  }
  return out;
}
/** Terepkövető szalag mozgó nyilakkal (felső lap + két oldalfal). */
function makeRibbon(rawPts, st) {
  const pts = densify(rawPts);
  if (pts.length < 2) return null;
  const n = pts.length, hw = st.width / 2;
  const pos = [], uv = [], idx = [];
  let dist = 0;
  const side = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const nx = -dz, nz = dx; // jobb oldali normál (x kelet, z dél → jobbra)
    if (i > 0) dist += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    const cx = p[0] - nx * st.offset * -1, cz = p[1] - nz * st.offset * -1;
    const y = hf.at(cx, cz) + st.lift;
    const L = [cx - nx * hw, y, cz - nz * hw], R = [cx + nx * hw, y, cz + nz * hw];
    side.push([L, R, y]);
    pos.push(...L, ...R); const u = dist / (st.width * 2); uv.push(u, 1, u, 0);
  }
  for (let i = 0; i < n - 1; i++) { const a = i * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, c, b, b, c, d); }
  // oldalfalak (hogy oldalról is látszódjon)
  const base = pos.length / 3;
  for (let i = 0; i < n; i++) { const [L, R] = side[i]; pos.push(L[0], L[1], L[2], L[0], L[1] - st.lift - 0.5, L[2], R[0], R[1], R[2], R[0], R[1] - st.lift - 0.5, R[2]); uv.push(0, 0.02, 0, 0.02, 0, 0.02, 0, 0.02); }
  for (let i = 0; i < n - 1; i++) {
    const a = base + i * 4, b = base + (i + 1) * 4;
    idx.push(a, a + 1, b, b, a + 1, b + 1);       // bal
    idx.push(a + 2, b + 2, a + 3, b + 2, b + 3, a + 3); // jobb
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: arrowTex[st === ROUTE_STYLE.car ? 'car' : 'foot'], side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 }));
  mesh.renderOrder = 3;
  return mesh;
}

function climbOf(pts) {
  let up = 0, down = 0;
  const d = densify(pts, 10);
  for (let i = 1; i < d.length; i++) { const dh = hf.realElev(d[i][0], d[i][1]) - hf.realElev(d[i - 1][0], d[i - 1][1]); if (dh > 0) up += dh; else down -= dh; }
  return [up, down];
}

function clearRouteGroup() {
  for (const c of [...route.group.children]) {
    route.group.remove(c);
    c.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    const i = pins.indexOf(c); if (i >= 0) pins.splice(i, 1);
  }
}

function computeRoutes() {
  clearRouteGroup();
  route.foot = route.car = null; route.error = '';
  if (!router || !route.start || !route.dest) { board.dirty = true; updateRoutePanel(); return; }
  const { start: s, dest: d } = route;
  if (Math.hypot(s.x - d.x, s.z - d.z) < 5) { route.error = 'Az indulási és a célpont ugyanaz.'; board.dirty = true; updateRoutePanel(); return; }
  const t0 = performance.now();
  route.foot = router.route('foot', s.x, s.z, d.x, d.z);
  route.car = router.route('car', s.x, s.z, d.x, d.z);
  console.log('Útvonaltervezés', Math.round(performance.now() - t0), 'ms');
  if (route.foot) { [route.foot.climb, route.foot.descent] = climbOf(route.foot.pts); const m = makeRibbon(route.foot.pts, ROUTE_STYLE.foot); if (m) route.group.add(m); }
  if (route.car) { const m = makeRibbon(route.car.pts, ROUTE_STYLE.car); if (m) route.group.add(m); }
  if (!route.foot && !route.car) route.error = 'Nem található útvonal a két pont között (a modell területén).';
  if (!s.isHome) route.group.add(makePin('#2ecc71', 'Indulás', s.x, s.z));
  route.group.add(makePin('#e74c3c', 'Cél', d.x, d.z));
  board.dirty = true; updateRoutePanel(); shadowState.dirty = true;
}

function pointName(hit, x, z) {
  if (hit) { const d = describe(hit); return d.title; }
  return `Térképi pont (${Math.round(Math.hypot(x - home.x, z - home.z))} m-re otthonról)`;
}
function setRouteEnd(which, x, z, name) {
  route[which] = { x, z, name, isHome: which === 'start' && Math.hypot(x - home.x, z - home.z) < 3 };
  if (which === 'start' && !route.dest) toast('Indulás beállítva – jelölj ki célt a jobb ravasszal');
  computeRoutes();
}
function nextDestination(dirn = 1) {
  if (!destinations.length) return;
  destIdx = (destIdx + dirn + destinations.length) % destinations.length;
  const d = destinations[destIdx];
  if (d.pick) setSelected(d.pick, false);
  setRouteEnd('dest', d.x, d.z, `${d.name} (${d.cat})`);
  $('destSel').value = String(destIdx);
  toast(`Cél: ${d.name}`);
}

/* ---- asztali útvonal-panel ---- */
function fillDestinationSelect() {
  const sel = $('destSel');
  sel.innerHTML = '<option value="">– válassz nevezetes célt –</option>' + destinations.map((d, i) => `<option value="${i}">${esc(d.name)} · ${esc(d.cat)} · ${fmtDist(d.dist)}</option>`).join('');
}
function legsHtml(r) {
  if (!r) return '<i>nincs útvonal</i>';
  return '<ol>' + r.legs.map(l => `<li>${l.turn ? `<b>${esc(l.turn)}</b> → ` : ''}${esc(l.name)} <span class="mut">${fmtDist(l.len)}</span></li>`).join('') + '</ol>';
}
function updateRoutePanel() {
  const box = $('routeOut'); if (!box) return;
  $('startLbl').textContent = route.start ? route.start.name : '—';
  $('destLbl').textContent = route.dest ? route.dest.name : '—';
  if (route.error) { box.innerHTML = `<div class="err">${esc(route.error)}</div>`; return; }
  if (!route.foot && !route.car) { box.innerHTML = '<div class="mut">Kattints egy épületre (cél), Shift+kattintás: indulási pont, vagy válassz a listából.</div>'; return; }
  const f = route.foot, c = route.car;
  box.innerHTML = `
    <div class="sum foot">🚶 <b>Gyalog:</b> ${f ? `${fmtTime(f.total)} · ${fmtDist(f.len + f.access)} · ↑${Math.round(f.climb)} m` : '—'}</div>
    <div class="sum car">🚗 <b>Autóval:</b> ${c ? `${fmtTime(c.total)} · ${fmtDist(c.len)} <span class="mut">(vezetés ${fmtTime(c.time)} + parkolás/gyalog ${fmtTime(c.extra)})</span>` : '—'}</div>
    <details open><summary>Gyalogos útleírás</summary>${legsHtml(f)}</details>
    <details><summary>Autós útleírás</summary>${legsHtml(c)}</details>`;
}

/* ------------------------------------------------------------------ */
/*  Kijelölés (sugár–épület/terep)                                     */
/* ------------------------------------------------------------------ */
const _inv = new THREE.Matrix4(), _o = new THREE.Vector3(), _e = new THREE.Vector3(), _d = new THREE.Vector3();
function toLocalRay(origin, dir) {
  _inv.copy(model.matrixWorld).invert();
  _o.copy(origin).applyMatrix4(_inv);
  _e.copy(origin).add(dir).applyMatrix4(_inv);
  _d.copy(_e).sub(_o);
  return { o: _o.clone(), d: _d.clone() };
}
function slab(o, d, mn, mx) {
  let t0 = -Infinity, t1 = Infinity;
  for (const a of ['x', 'y', 'z']) {
    if (Math.abs(d[a]) < 1e-12) { if (o[a] < mn[a] || o[a] > mx[a]) return null; continue; }
    let ta = (mn[a] - o[a]) / d[a], tb = (mx[a] - o[a]) / d[a]; if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) return null;
  }
  return t1 < 0 ? null : [Math.max(0, t0), t1];
}
const _mn = new THREE.Vector3(), _mx = new THREE.Vector3();
function pickBuilding(origin, dir) {
  if (!picks.length) return null;
  const { o, d } = toLocalRay(origin, dir);
  const hits = [];
  for (const p of picks) {
    _mn.set(p.minX, p.yb, p.minZ); _mx.set(p.maxX, p.yt, p.maxZ);
    const r = slab(o, d, _mn, _mx); if (r) hits.push([r[0], r[1], p]);
  }
  hits.sort((a, b) => a[0] - b[0]);
  const tGround = pickTerrain(origin, dir, true);
  for (const [t0, t1, p] of hits) {
    if (tGround !== null && t0 > tGround + 1e-6) break;
    const N = 28;
    for (let i = 0; i <= N; i++) {
      const t = t0 + (t1 - t0) * i / N;
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      if (y < p.yb || y > p.yt) continue;
      if (pointInRing(x, z, p.ring) && !p.holes.some(h => pointInRing(x, z, h))) return { pick: p, t };
    }
  }
  return null;
}
function pickTerrain(origin, dir, onlyT = false) {
  if (!hf) return null;
  const { o, d } = toLocalRay(origin, dir);
  const r = slab(o, d, new THREE.Vector3(proj.minX, -CONFIG.plinthDepth, proj.minZ), new THREE.Vector3(proj.maxX, hf.maxH + 1, proj.maxZ));
  if (!r) return null;
  const N = 300; let prev = r[0];
  for (let i = 1; i <= N; i++) {
    const t = r[0] + (r[1] - r[0]) * i / N;
    const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
    if (y <= hf.at(x, z)) {
      let a = prev, b = t;
      for (let k = 0; k < 12; k++) { const m = (a + b) / 2; if (o.y + d.y * m <= hf.at(o.x + d.x * m, o.z + d.z * m)) b = m; else a = m; }
      if (onlyT) return b;
      return new THREE.Vector3(o.x + d.x * b, hf.at(o.x + d.x * b, o.z + d.z * b), o.z + d.z * b);
    }
    prev = t;
  }
  return null;
}

/** Kijelölés + útvonal-végpont beállítása egy sugárral. which: 'dest' | 'start' */
function pickAndRoute(origin, dir, which) {
  const h = pickBuilding(origin, dir);
  if (h) { setSelected(h.pick); setRouteEnd(which, h.pick.cx, h.pick.cz, pointName(h.pick)); return; }
  const P = pickTerrain(origin, dir);
  if (P) { setSelected(null); setRouteEnd(which, P.x, P.z, pointName(null, P.x, P.z)); }
}

const HUN = {
  house: 'családi ház', detached: 'családi ház', semidetached_house: 'ikerház', terrace: 'sorház', apartments: 'társasház',
  residential: 'lakóépület', church: 'templom', cathedral: 'székesegyház', chapel: 'kápolna', commercial: 'kereskedelmi épület',
  retail: 'üzlet', supermarket: 'áruház', office: 'irodaház', school: 'iskola', kindergarten: 'óvoda', university: 'egyetem',
  college: 'főiskola', hospital: 'kórház', hotel: 'szálloda', industrial: 'ipari épület', warehouse: 'raktár', garage: 'garázs',
  garages: 'garázssor', shed: 'fészer', public: 'középület', civic: 'középület', government: 'kormányzati épület',
  townhall: 'városháza', train_station: 'vasútállomás', roof: 'tető/előtető', service: 'kiszolgáló épület', yes: 'épület',
  theatre: 'színház', museum: 'múzeum', synagogue: 'zsinagóga', transportation: 'közlekedési épület', sports_hall: 'sportcsarnok'
};
const ROOF_HU = { flat: 'lapostető', gabled: 'nyeregtető', hipped: 'kontyolt tető', pyramidal: 'sátortető', skillion: 'félnyereg', mansard: 'tört/manzárd jellegű', dome: 'kupola', cone: 'kúp', onion: 'hagymakupola' };

function describe(p) {
  const t = p.tags, pt = p.parentTags || {};
  const street = t['addr:street'] || pt['addr:street'], hn = t['addr:housenumber'] || pt['addr:housenumber'];
  const isHome = home && home.pick === p;
  const name = isHome ? home.label : (t.name || pt.name || (street ? `${street} ${hn || ''}`.trim() : 'Névtelen épület'));
  const lines = [];
  lines.push(`Típus: ${HUN[p.type] || p.type}${t['building:part'] ? ' (épületrész)' : ''}`);
  if (street && (t.name || pt.name || isHome)) lines.push(`Cím: ${street} ${hn || ''}`.trim());
  lines.push(`Magasság: ${p.height.toFixed(1)} m ${p.estimated ? '(becsült)' : '(OSM)'} · szintek: ${p.levels} · tető: ${ROOF_HU[p.shape] || p.shape}`);
  lines.push(`Alapterület: ${Math.round(p.area).toLocaleString('hu')} m²${home ? ` · ${fmtDist(Math.hypot(p.cx - home.x, p.cz - home.z))} légvonalban otthonról` : ''}`);
  const sd = t.start_date || pt.start_date; if (sd) lines.push(`Építés: ${sd}`);
  lines.push(`OSM: ${p.osmType}/${p.id}`);
  return { title: name, lines };
}

function setSelected(p) {
  if (highlight) { model.remove(highlight); highlight.geometry.dispose(); highlight = null; }
  if (!p) { board.info = null; board.dirty = true; $('info').innerHTML = ''; return; }
  const shape = new THREE.Shape(p.ring.map(([x, z]) => new THREE.Vector2(x, -z)));
  for (const h of p.holes) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
  const g = new THREE.ExtrudeGeometry(shape, { depth: (p.yt - p.yb) + 1.0, bevelEnabled: false });
  g.rotateX(-Math.PI / 2); g.translate(-p.cx, p.yb, -p.cz); g.scale(1.02, 1, 1.02); g.translate(p.cx, 0, p.cz);
  highlight = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#ffd23f', transparent: true, opacity: 0.4, depthWrite: false }));
  highlight.renderOrder = 5; model.add(highlight);
  board.info = describe(p); board.dirty = true;
  $('info').innerHTML = `<b>${esc(board.info.title)}</b><br>${board.info.lines.map(esc).join('<br>')}`;
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ------------------------------------------------------------------ */
/*  Nézetváltások                                                      */
/* ------------------------------------------------------------------ */
let street = false, savedRig = null, aerialLoading = false, labelsOn = true, zoomedHome = false;
function modeName() {
  const aer = terrain && aerialTex && terrain.material.map === aerialTex;
  return (street ? 'Utcaszint' : zoomedHome ? 'Otthon környéke (nagyítva)' : 'Makett') + (aer ? ' · légifotó' : '');
}
async function toggleMapStyle() {
  if (!terrain) return;
  if (terrain.material.map === mapTex) {
    if (!aerialTex) {
      if (aerialLoading) return; aerialLoading = true;
      toast('Légifotó betöltése…');
      try {
        const cv = await loadAerialCanvas(CONFIG, CONFIG.bbox, () => {});
        aerialTex = new THREE.CanvasTexture(cv); aerialTex.colorSpace = THREE.SRGBColorSpace; aerialTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      } catch (e) { toast('A légifotó nem érhető el'); aerialLoading = false; return; }
      aerialLoading = false;
    }
    terrain.material.map = aerialTex; if (detail) detail.patch.visible = false;
  } else { terrain.material.map = mapTex; if (detail) detail.patch.visible = true; }
  terrain.material.needsUpdate = true; board.mode = modeName(); board.dirty = true;
}
function toggleLabels() { labelsOn = !labelsOn; if (labelsGroup) labelsGroup.visible = labelsOn; }
function resetView() {
  if (street) leaveStreet();
  zoomedHome = false; placeOnTable(); rig.position.set(0, 0, 0); rig.rotation.set(0, 0, 0);
  board.mode = modeName(); board.dirty = true;
}
/** Ugrás haza: az otthon az asztal közepére kerül, 1:250 nagyításban. Újra megnyomva vissza. */
function flyHome() {
  if (!home) return;
  if (street) leaveStreet();
  if (zoomedHome) { resetView(); return; }
  const s = 1 / 250;
  model.rotation.set(0, 0, 0); model.scale.setScalar(s);
  model.position.set(TABLE_CENTER.x - home.x * s, CONFIG.tableHeight + 0.01 - hf.at(home.x, home.z) * s, TABLE_CENTER.z - home.z * s);
  zoomedHome = true; board.mode = modeName(); board.dirty = true; shadowState.dirty = true;
  if (route.start && !route.start.isHome) { route.start = { x: home.x, z: home.z, name: home.label, isHome: true }; computeRoutes(); }
  toast('Otthon környéke – az indulási pont visszaállt az otthonra');
}
function headPos() {
  const v = new THREE.Vector3();
  if (renderer.xr.isPresenting) renderer.xr.getCamera().getWorldPosition(v); else camera.getWorldPosition(v);
  return v;
}
function enterStreet(localPoint) {
  savedRig = { pos: rig.position.clone(), rot: rig.rotation.y, mpos: model.position.clone(), mrot: model.rotation.y, ms: model.scale.x };
  const P = localPoint || new THREE.Vector3(home ? home.x : 0, 0, home ? home.z : 0);
  P.y = hf.at(P.x, P.z);
  const cam = headPos();
  model.scale.setScalar(1);
  const rp = P.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), model.rotation.y);
  model.position.set(cam.x - rp.x, -P.y, cam.z - rp.z);
  rig.position.y = 0;
  room.visible = false; scene.background.copy(SKY_BG); scene.fog = new THREE.Fog(SKY_BG, 400, 2600);
  street = true; board.mode = modeName(); board.dirty = true; shadowState.dirty = true;
}
function leaveStreet() {
  if (!savedRig) return;
  model.scale.setScalar(savedRig.ms); model.position.copy(savedRig.mpos); model.rotation.y = savedRig.mrot;
  rig.position.copy(savedRig.pos); rig.rotation.y = savedRig.rot;
  room.visible = true; scene.background.copy(ROOM_BG); scene.fog = null;
  street = false; board.mode = modeName(); board.dirty = true; shadowState.dirty = true;
}

/* ------------------------------------------------------------------ */
/*  Árnyék                                                             */
/* ------------------------------------------------------------------ */
const _c = new THREE.Vector3();
function updateShadow() {
  if (!CONFIG.shadows) return;
  let half;
  if (street) { _c.copy(headPos()); _c.y = 0; half = 320; }
  else { _c.set(0, 0, 0); model.localToWorld(_c); half = Math.min(4, Math.hypot(proj.width, proj.depth) / 2 * model.scale.x * 1.05); if (zoomedHome) _c.copy(TABLE_CENTER); }
  const dist = half * 2;
  sun.position.copy(_c).addScaledVector(SUN_DIR, dist); sun.target.position.copy(_c);
  const cam = sun.shadow.camera;
  cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half; cam.near = 0.01; cam.far = dist * 2.5;
  cam.updateProjectionMatrix();
  sun.shadow.normalBias = half * 0.0012;
  sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
  renderer.shadowMap.needsUpdate = true;
}

/* ------------------------------------------------------------------ */
/*  VR kontrollerek                                                    */
/* ------------------------------------------------------------------ */
const factory = new XRControllerModelFactory();
const hands = {};
const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
const cursor = new THREE.Mesh(new THREE.SphereGeometry(0.006, 12, 8), new THREE.MeshBasicMaterial({ color: '#ffd23f', depthTest: false }));
cursor.renderOrder = 20; cursor.visible = false; scene.add(cursor);
for (let i = 0; i < 2; i++) {
  const ctrl = renderer.xr.getController(i);
  const grip = renderer.xr.getControllerGrip(i);
  grip.add(factory.createControllerModel(grip));
  const ray = new THREE.Line(rayGeo, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6 }));
  ray.scale.z = 4; ctrl.add(ray);
  rig.add(ctrl, grip);
  const st = { ctrl, grip, ray, source: null, prev: [], grabbing: false, prevPos: new THREE.Vector3(), prevYaw: 0 };
  ctrl.addEventListener('connected', (e) => {
    st.source = e.data; const h = e.data.handedness; hands[h] = st;
    ray.material.color.set(h === 'left' ? '#2ecc71' : '#ff6b5a');
    if (h === 'left') grip.add(wristBoard);
  });
  ctrl.addEventListener('disconnected', () => { if (st.source) delete hands[st.source.handedness]; st.source = null; });
}
renderer.xr.addEventListener('sessionstart', () => { controls.enabled = false; shadowState.dirty = true; });
renderer.xr.addEventListener('sessionend', () => { controls.enabled = true; camera.position.set(0, 1.75, 0.55); controls.target.copy(TABLE_CENTER); controls.update(); });

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _dir = new THREE.Vector3(), _eul = new THREE.Euler(0, 0, 0, 'YXZ');
const UPV = new THREE.Vector3(0, 1, 0);
function ctrlRay(st) {
  st.ctrl.getWorldPosition(_p); st.ctrl.getWorldQuaternion(_q);
  _dir.set(0, 0, -1).applyQuaternion(_q).normalize();
  return { origin: _p.clone(), dir: _dir.clone() };
}
function ctrlYaw(st) { st.ctrl.getWorldQuaternion(_q); _eul.setFromQuaternion(_q, 'YXZ'); return _eul.y; }
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
let snapReady = true, twoPrev = null;

function handleXR(dt) {
  const L = hands.left, Rr = hands.right;
  const pressed = (st, i) => !!(st && st.source && st.source.gamepad && st.source.gamepad.buttons[i] && st.source.gamepad.buttons[i].pressed);
  const down = (st, i) => { if (!st) return false; return pressed(st, i) && !st.prev[i]; };
  const axes = st => (st && st.source && st.source.gamepad) ? st.source.gamepad.axes : [0, 0, 0, 0];

  if (down(Rr, 4)) toggleMapStyle();
  if (down(Rr, 5)) resetView();
  if (down(L, 4)) { // X: feliratok ki/be + útleírás váltás
    if (route.foot || route.car) { route.show = route.show === 'foot' ? 'car' : 'foot'; board.dirty = true; toast(route.show === 'car' ? 'Autós útleírás' : 'Gyalogos útleírás'); }
    else toggleLabels();
  }
  if (down(L, 5)) {
    if (street) leaveStreet();
    else if (hf) { let P = null; if (Rr) { const r = ctrlRay(Rr); P = pickTerrain(r.origin, r.dir); } enterStreet(P); }
  }
  if (down(Rr, 3)) nextDestination(1);
  if (down(L, 3)) flyHome();
  if (Rr && down(Rr, 0)) { const r = ctrlRay(Rr); pickAndRoute(r.origin, r.dir, 'dest'); }
  if (L && down(L, 0)) { const r = ctrlRay(L); pickAndRoute(r.origin, r.dir, 'start'); }

  // kurzor
  const hoverSt = Rr || L;
  if (hoverSt && picks.length) {
    const r = ctrlRay(hoverSt); const h = pickBuilding(r.origin, r.dir);
    let t = h ? h.t : null;
    if (t === null) t = pickTerrain(r.origin, r.dir, true);
    if (t !== null) { cursor.visible = true; cursor.position.copy(r.origin).addScaledVector(r.dir, t); cursor.scale.setScalar(street ? Math.max(1, t * 0.4) : 1); hoverSt.ray.scale.z = t; }
    else { cursor.visible = false; hoverSt.ray.scale.z = street ? 200 : 4; }
  }

  // markolás
  const gl = pressed(L, 1), gr = pressed(Rr, 1);
  if (gl && gr) {
    L.ctrl.getWorldPosition(_p); const a = _p.clone(); Rr.ctrl.getWorldPosition(_p); const b = _p.clone();
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const dist = Math.max(0.01, a.distanceTo(b));
    const ang = Math.atan2(b.x - a.x, b.z - a.z);
    if (twoPrev) {
      const s = dist / twoPrev.dist, da = wrap(ang - twoPrev.ang);
      const ns = THREE.MathUtils.clamp(model.scale.x * s, 1 / 20000, 1);
      const sf = ns / model.scale.x;
      const off = model.position.clone().sub(twoPrev.mid).multiplyScalar(sf).applyAxisAngle(UPV, da);
      model.position.copy(mid).add(off); model.rotation.y += da; model.scale.setScalar(ns);
      shadowState.dirty = true;
    }
    twoPrev = { mid, dist, ang };
    L.grabbing = Rr.grabbing = false;
  } else {
    twoPrev = null;
    for (const st of [L, Rr]) {
      if (!st) continue;
      const g = pressed(st, 1);
      st.ctrl.getWorldPosition(_p); const yaw = ctrlYaw(st);
      if (g && st.grabbing) {
        const dyaw = wrap(yaw - st.prevYaw);
        const off = model.position.clone().sub(st.prevPos).applyAxisAngle(UPV, dyaw);
        model.position.copy(_p).add(off); model.rotation.y += dyaw;
        shadowState.dirty = true;
      }
      st.grabbing = g; st.prevPos.copy(_p); st.prevYaw = yaw;
    }
  }

  // mozgás
  const la = axes(L), ra = axes(Rr);
  const mx = la[2] || 0, my = la[3] || 0;
  const mag = Math.hypot(mx, my);
  if (mag > 0.15) {
    const xrCam = renderer.xr.getCamera(); xrCam.getWorldDirection(_dir); _dir.y = 0; _dir.normalize();
    const right = new THREE.Vector3(-_dir.z, 0, _dir.x);
    const speed = (street ? 6 : 1.2) * (mag > 0.95 ? 2.5 : 1) * dt;
    rig.position.addScaledVector(_dir, -my * speed).addScaledVector(right, mx * speed);
    if (street) shadowState.dirty = true;
  }
  const tx = ra[2] || 0, ty = ra[3] || 0;
  if (Math.abs(tx) > 0.7 && snapReady) {
    const ang = -Math.sign(tx) * Math.PI / 6;
    const xrCam = renderer.xr.getCamera(); xrCam.getWorldPosition(_p);
    rig.position.sub(_p).applyAxisAngle(UPV, ang).add(_p); rig.rotation.y += ang; snapReady = false;
  } else if (Math.abs(tx) < 0.3) snapReady = true;
  if (Math.abs(ty) > 0.25 && Math.abs(tx) < 0.5) {
    rig.position.y = THREE.MathUtils.clamp(rig.position.y - ty * dt * (street ? 15 : 0.6), street ? -1 : -1.2, street ? 400 : 1.5);
  }
  for (const st of [L, Rr]) if (st && st.source && st.source.gamepad) st.prev = st.source.gamepad.buttons.map(b => b.pressed);
}

/* ------------------------------------------------------------------ */
/*  Asztali vezérlés                                                   */
/* ------------------------------------------------------------------ */
const raycaster = new THREE.Raycaster(), mouse = new THREE.Vector2();
let downAt = null;
renderer.domElement.addEventListener('pointerdown', e => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5 || e.button !== 0) return;
  mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(mouse, camera);
  pickAndRoute(raycaster.ray.origin, raycaster.ray.direction, e.shiftKey ? 'start' : 'dest');
});
window.addEventListener('keydown', e => {
  if (e.target && (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT')) return;
  const k = e.key.toLowerCase();
  if (k === 'm') toggleMapStyle();
  if (k === 'l') toggleLabels();
  if (k === 'r') resetView();
  if (k === 'h') { flyHome(); if (zoomedHome) { controls.target.copy(TABLE_CENTER); camera.position.set(TABLE_CENTER.x, TABLE_CENTER.y + 0.9, TABLE_CENTER.z + 0.9); } }
  if (k === 'n') nextDestination(1);
});
$('mapBtn').addEventListener('click', toggleMapStyle);
$('lblBtn').addEventListener('click', toggleLabels);
$('homeBtn').addEventListener('click', () => { flyHome(); if (zoomedHome) { controls.target.copy(TABLE_CENTER); camera.position.set(TABLE_CENTER.x, TABLE_CENTER.y + 0.9, TABLE_CENTER.z + 0.9); } });
$('destSel').addEventListener('change', e => { const v = e.target.value; if (v === '') return; destIdx = parseInt(v, 10) - 1; nextDestination(1); });
$('startHomeBtn').addEventListener('click', () => { if (home) setRouteEnd('start', home.x, home.z, home.label); });
$('swapBtn').addEventListener('click', () => { if (route.start && route.dest) { const s = route.start; route.start = route.dest; route.dest = s; route.start.isHome = false; computeRoutes(); } });
$('saveBtn').addEventListener('click', () => {
  if (!osmRaw) return;
  const blob = new Blob([JSON.stringify(osmRaw)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'kaposvar-osm.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
window.addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
controls.target.copy(TABLE_CENTER); controls.update();

/* ------------------------------------------------------------------ */
/*  Fő ciklus                                                          */
/* ------------------------------------------------------------------ */
const clock = new THREE.Clock();
const lastStreetShadowPos = new THREE.Vector3();
let boardTimer = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta());
  if (renderer.xr.isPresenting) handleXR(dt); else controls.update();
  updateLabels();
  arrowTex.foot.offset.x -= dt * 0.8; arrowTex.car.offset.x -= dt * 1.6; // mozgó nyilak
  for (const p of pins) p.children[2] && (p.children[2].scale.setScalar(1 + 0.25 * Math.sin(clock.elapsedTime * 3)));
  boardTimer += dt;
  if (board.dirty && boardTimer > 0.1) { drawBoard(); boardTimer = 0; }
  if (street) { _c.copy(headPos()); if (_c.distanceTo(lastStreetShadowPos) > 60) { lastStreetShadowPos.copy(_c); shadowState.dirty = true; } }
  if (shadowState.dirty && (shadowState.frame++ % 2 === 0)) { model.updateMatrixWorld(true); updateShadow(); shadowState.dirty = false; }
  renderer.render(scene, camera);
});

drawBoard();
build();
