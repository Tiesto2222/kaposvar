// ============================================================
//  OpenStreetMap adatok letöltése (Overpass) és feldolgozása
// ============================================================

export function buildQuery(b) {
  const bb = `${b.south},${b.west},${b.north},${b.east}`;
  return `[out:json][timeout:180];
(
  way["building"](${bb});
  relation["building"](${bb});
  way["building:part"](${bb});
  relation["building:part"](${bb});
  way["highway"](${bb});
  way["railway"](${bb});
  way["waterway"](${bb});
  way["natural"](${bb});
  relation["natural"](${bb});
  way["landuse"](${bb});
  relation["landuse"](${bb});
  way["leisure"](${bb});
  relation["leisure"](${bb});
  way["amenity"](${bb});
  way["place"](${bb});
  way["barrier"](${bb});
  node["natural"="tree"](${bb});
  node["highway"](${bb});
  node["addr:housenumber"](${bb});
  node["amenity"](${bb});
  node["shop"](${bb});
  node["tourism"](${bb});
  node["railway"="station"](${bb});
);
out body;
>;
out skel qt;`;
}

async function fetchWithTimeout(url, opts = {}, ms = 200000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); }
  finally { clearTimeout(t); }
}

/** Először a helyi (előre letöltött) fájl, utána az Overpass tükrök. */
export async function fetchOSM(cfg, status) {
  try {
    status('Helyi OSM-adat keresése…');
    const r = await fetchWithTimeout(cfg.localDataUrl, {}, 60000);
    if (r.ok) {
      const j = await r.json();
      if (j && Array.isArray(j.elements) && j.elements.length) {
        // régi (útvonal-csomópontok nélküli) fájl felismerése
        const hasNodeTags = j.elements.some(e => e.type === 'node' && e.tags && e.tags.highway);
        return { json: j, source: 'helyi fájl', outdated: !hasNodeTags };
      }
    }
  } catch (e) { /* nincs helyi fájl */ }

  const q = buildQuery(cfg.bbox);
  for (const ep of cfg.overpassEndpoints) {
    try {
      status(`OSM-adat letöltése: ${new URL(ep).host} … (akár 1–2 perc)`);
      const r = await fetchWithTimeout(ep, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(q)
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (!j.elements || !j.elements.length) throw new Error('üres válasz');
      return { json: j, source: new URL(ep).host };
    } catch (e) { console.warn('Overpass hiba', ep, e); }
  }
  throw new Error('Az OSM-adatot nem sikerült letölteni (Overpass nem érhető el). Tölts le egy helyi adatfájlt – lásd README.');
}

export function parseLength(v) {
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim().replace(',', '.');
  let m = s.match(/^(-?\d+(?:\.\d+)?)\s*(m|meter|metres|meters)?$/i);
  if (m) return parseFloat(m[1]);
  m = s.match(/^(\d+(?:\.\d+)?)\s*(ft|')$/i);
  if (m) return parseFloat(m[1]) * 0.3048;
  const f = parseFloat(s);
  return Number.isFinite(f) ? f : undefined;
}

export function signedArea(r) {
  let a = 0;
  for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}

export function pointInRing(x, z, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const xi = r[i][0], zi = r[i][1], xj = r[j][0], zj = r[j][1];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}

export function ringCentroid(r) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, n = r.length; i < n; i++) {
    const p = r[i], q = r[(i + 1) % n];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cz += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < 1e-9) { let sx = 0, sz = 0; for (const p of r) { sx += p[0]; sz += p[1]; } return [sx / r.length, sz / r.length]; }
  return [cx / (3 * a), cz / (3 * a)];
}

function joinRings(lists) {
  const pool = lists.filter(l => l && l.length >= 2).map(l => l.slice());
  const rings = [];
  while (pool.length) {
    let cur = pool.pop(), guard = 0;
    while (cur[0] !== cur[cur.length - 1] && guard++ < 1000) {
      const last = cur[cur.length - 1];
      let found = -1, rev = false;
      for (let i = 0; i < pool.length; i++) {
        if (pool[i][0] === last) { found = i; break; }
        if (pool[i][pool[i].length - 1] === last) { found = i; rev = true; break; }
      }
      if (found < 0) break;
      let nxt = pool.splice(found, 1)[0];
      if (rev) nxt = nxt.slice().reverse();
      cur = cur.concat(nxt.slice(1));
    }
    if (cur.length >= 4 && cur[0] === cur[cur.length - 1]) rings.push(cur);
  }
  return rings;
}

function cleanRing(r) {
  const out = [];
  for (const p of r) { const l = out[out.length - 1]; if (!l || Math.hypot(p[0] - l[0], p[1] - l[1]) > 0.05) out.push(p); }
  while (out.length > 2) { const a = out[0], b = out[out.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.05) out.pop(); else break; }
  return out.length >= 3 ? out : null;
}

/** Nyers Overpass JSON → { buildings, areas, lines, trees, points, nodes } helyi koordinátákban. */
export function parseOSM(json, proj) {
  const nodes = new Map(), ways = new Map(), rels = [];
  for (const el of json.elements) {
    if (el.type === 'node') {
      const ex = nodes.get(el.id);
      nodes.set(el.id, { p: proj.project(el.lat, el.lon), tags: el.tags || (ex && ex.tags) });
    }
  }
  for (const el of json.elements) {
    if (el.type === 'way') {
      const ex = ways.get(el.id);
      ways.set(el.id, { id: el.id, nodes: el.nodes, tags: el.tags || (ex && ex.tags) || null });
    } else if (el.type === 'relation') rels.push(el);
  }
  const coords = ids => { const out = []; for (const id of ids) { const n = nodes.get(id); if (!n) return null; out.push(n.p); } return out; };

  const buildings = [], areas = [], lines = [], trees = [], points = [];
  const usedAsMember = new Set();
  const pushPolys = (outerIdLists, innerIdLists, tags, id, type) => {
    const outers = joinRings(outerIdLists).map(coords).filter(Boolean).map(cleanRing).filter(Boolean);
    const inners = joinRings(innerIdLists).map(coords).filter(Boolean).map(cleanRing).filter(Boolean);
    return outers.map(o => ({ id, type, tags, outer: o, holes: inners.filter(h => pointInRing(h[0][0], h[0][1], o)) }));
  };
  const isBuilding = t => t && ((t.building && t.building !== 'no') || (t['building:part'] && t['building:part'] !== 'no'));
  const isArea = t => t && (t.landuse || t.leisure || (t.natural && t.natural !== 'tree' && t.natural !== 'tree_row' && t.natural !== 'coastline') ||
    (t.amenity && ['parking', 'school', 'university', 'college', 'kindergarten', 'hospital', 'grave_yard', 'marketplace'].includes(t.amenity)) ||
    t.place === 'square' || (t.highway && t.area === 'yes') || t.waterway === 'riverbank');

  for (const r of rels) {
    const t = r.tags || {};
    if (t.type !== 'multipolygon' && t.type !== 'building') continue;
    const outer = [], inner = [];
    for (const m of r.members || []) {
      if (m.type !== 'way') continue;
      const w = ways.get(m.ref); if (!w) continue;
      if (m.role === 'inner') inner.push(w.nodes); else if (m.role === 'outer' || m.role === '' || m.role === 'outline') outer.push(w.nodes);
      if (isBuilding(t)) usedAsMember.add(m.ref);
    }
    if (isBuilding(t)) buildings.push(...pushPolys(outer, inner, t, r.id, 'relation'));
    else if (isArea(t)) areas.push(...pushPolys(outer, inner, t, r.id, 'relation'));
  }

  for (const w of ways.values()) {
    const t = w.tags;
    if (!t || !w.nodes || w.nodes.length < 2) continue;
    const closed = w.nodes[0] === w.nodes[w.nodes.length - 1] && w.nodes.length >= 4;
    if (isBuilding(t)) {
      if (!closed || usedAsMember.has(w.id)) continue;
      const c = coords(w.nodes); if (!c) continue;
      const r = cleanRing(c); if (!r) continue;
      buildings.push({ id: w.id, type: 'way', tags: t, outer: r, holes: [] });
      continue;
    }
    const lineLike = t.highway || t.railway || t.waterway || t.natural === 'tree_row' || t.barrier;
    if (closed && isArea(t) && !(t.highway && t.area !== 'yes') && !(t.waterway && t.waterway !== 'riverbank')) {
      const c = coords(w.nodes); if (!c) continue;
      const r = cleanRing(c); if (r) areas.push({ id: w.id, type: 'way', tags: t, outer: r, holes: [] });
      // gyalogos tér kerülete bekerül az úthálózatba
      if (t.highway && t.area === 'yes') lines.push({ id: w.id, tags: t, pts: c, ids: w.nodes, areaEdge: true });
    } else if (lineLike) {
      const c = coords(w.nodes); if (c) lines.push({ id: w.id, tags: t, pts: c, ids: w.nodes });
    }
  }

  for (const [id, n] of nodes) {
    if (!n.tags) continue;
    if (n.tags.natural === 'tree') trees.push({ id, p: n.p, tags: n.tags });
    else points.push({ id, p: n.p, tags: n.tags });
  }
  return { buildings, areas, lines, trees, points, nodes };
}
