// ============================================================
//  Vetület, csempe-matematika, domborzat (DEM) és légifotó-mozaik
// ============================================================
const R = 6378137;
const D2R = Math.PI / 180;

/** Helyi, kelet–dél tengelyű sík vetület méterben (x = kelet, z = dél). */
export class Projection {
  constructor(bbox) {
    this.lat0 = (bbox.south + bbox.north) / 2;
    this.lon0 = (bbox.west + bbox.east) / 2;
    this.kx = D2R * R * Math.cos(this.lat0 * D2R);
    this.kz = D2R * R;
    const a = this.project(bbox.north, bbox.west);
    const b = this.project(bbox.south, bbox.east);
    this.minX = a[0]; this.minZ = a[1];
    this.maxX = b[0]; this.maxZ = b[1];
    this.width = this.maxX - this.minX;
    this.depth = this.maxZ - this.minZ;
  }
  project(lat, lon) { return [(lon - this.lon0) * this.kx, -(lat - this.lat0) * this.kz]; }
  unproject(x, z) { return [this.lat0 - z / this.kz, this.lon0 + x / this.kx]; }
  inside(x, z, margin = 0) {
    return x >= this.minX - margin && x <= this.maxX + margin && z >= this.minZ - margin && z <= this.maxZ + margin;
  }
}

export const lon2tx = (lon, z) => (lon + 180) / 360 * Math.pow(2, z);
export const lat2ty = (lat, z) => {
  const r = lat * D2R;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z);
};

export function loadImage(url, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const t = setTimeout(() => { img.src = ''; reject(new Error('timeout ' + url)); }, timeoutMs);
    img.onload = () => { clearTimeout(t); resolve(img); };
    img.onerror = () => { clearTimeout(t); reject(new Error('load error ' + url)); };
    img.src = url;
  });
}

/** Csempék letöltése és összefűzése egy vászonra (párhuzamos letöltés). */
export async function loadTileMosaic(urlTpl, zoom, bbox, onProgress, concurrency = 8) {
  const x0 = Math.floor(lon2tx(bbox.west, zoom)), x1 = Math.floor(lon2tx(bbox.east, zoom));
  const y0 = Math.floor(lat2ty(bbox.north, zoom)), y1 = Math.floor(lat2ty(bbox.south, zoom));
  const nx = x1 - x0 + 1, ny = y1 - y0 + 1;
  const canvas = document.createElement('canvas');
  canvas.width = nx * 256; canvas.height = ny * 256;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const jobs = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) jobs.push([x, y]);
  let done = 0, failed = 0, idx = 0;
  const failedTiles = [];
  async function worker() {
    while (idx < jobs.length) {
      const [x, y] = jobs[idx++];
      const url = urlTpl.replace('{z}', zoom).replace('{x}', x).replace('{y}', y);
      try {
        const img = await loadImage(url);
        ctx.drawImage(img, (x - x0) * 256, (y - y0) * 256);
      } catch (e) { failed++; failedTiles.push([x - x0, y - y0]); }
      done++;
      onProgress && onProgress(done, jobs.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
  return { canvas, ctx, zoom, txMin: x0, tyMin: y0, nx, ny, failed, total: jobs.length, failedTiles };
}

/** Domborzati modell: Terrarium csempékből magasság-mintavételező. */
export class DEM {
  constructor() { this.flat = true; this.minElev = 0; this.maxElev = 0; }

  static async load(cfg, bbox, onProgress) {
    const dem = new DEM();
    try {
      const m = await loadTileMosaic(cfg.dem.url, cfg.dem.zoom, bbox, onProgress, 6);
      if (m.failed === m.total) throw new Error('Egyetlen DEM-csempe sem töltődött le');
      const { width, height } = m.canvas;
      let data;
      try { data = m.ctx.getImageData(0, 0, width, height).data; }
      catch (e) { throw new Error('DEM: CORS hiba'); }
      const elev = new Float32Array(width * height);
      const bad = new Uint8Array(width * height);
      for (const [tx, ty] of m.failedTiles)
        for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) bad[(ty * 256 + y) * width + tx * 256 + x] = 1;
      let sum = 0, n = 0;
      for (let i = 0; i < elev.length; i++) {
        const v = data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256 - 32768;
        if (bad[i] || v < -500 || v > 9000) { elev[i] = NaN; continue; }
        elev[i] = v; sum += v; n++;
      }
      const mean = n ? sum / n : 0;
      for (let i = 0; i < elev.length; i++) if (Number.isNaN(elev[i])) elev[i] = mean;
      Object.assign(dem, { elev, w: width, h: height, zoom: m.zoom, txMin: m.txMin, tyMin: m.tyMin, flat: false });
      // min/max a bbox-on belül
      let mn = Infinity, mx = -Infinity;
      for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) {
        const lat = bbox.south + (bbox.north - bbox.south) * i / 40;
        const lon = bbox.west + (bbox.east - bbox.west) * j / 40;
        const e = dem.sample(lat, lon); mn = Math.min(mn, e); mx = Math.max(mx, e);
      }
      dem.minElev = mn; dem.maxElev = mx;
    } catch (e) {
      console.warn('DEM nem elérhető, sík terep:', e);
      dem.flat = true; dem.error = e.message;
    }
    return dem;
  }

  /** Tengerszint feletti magasság (m) bilineáris interpolációval. */
  sample(lat, lon) {
    if (this.flat) return 0;
    const px = (lon2tx(lon, this.zoom) - this.txMin) * 256 - 0.5;
    const py = (lat2ty(lat, this.zoom) - this.tyMin) * 256 - 0.5;
    const x0 = Math.max(0, Math.min(this.w - 2, Math.floor(px)));
    const y0 = Math.max(0, Math.min(this.h - 2, Math.floor(py)));
    const fx = Math.max(0, Math.min(1, px - x0)), fy = Math.max(0, Math.min(1, py - y0));
    const e = this.elev, w = this.w;
    const a = e[y0 * w + x0], b = e[y0 * w + x0 + 1], c = e[(y0 + 1) * w + x0], d = e[(y0 + 1) * w + x0 + 1];
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  }
}

/** Helyi magasság-mező a modellhez: rácsra mintavételezve, gyors lekérdezéssel. */
export class HeightField {
  constructor(proj, dem, exaggeration, res = 256) {
    this.proj = proj; this.res = res;
    const n = res + 1;
    this.h = new Float32Array(n * n);
    let mn = Infinity;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = proj.minX + proj.width * i / res, z = proj.minZ + proj.depth * j / res;
      const [lat, lon] = proj.unproject(x, z);
      const v = dem.sample(lat, lon);
      this.h[j * n + i] = v; mn = Math.min(mn, v);
    }
    this.baseElev = mn;
    let mx = -Infinity;
    for (let k = 0; k < this.h.length; k++) { this.h[k] = (this.h[k] - mn) * exaggeration; mx = Math.max(mx, this.h[k]); }
    this.maxH = mx;
  }
  /** Magasság (helyi méter) az x,z pontban. */
  at(x, z) {
    const r = this.res, n = r + 1;
    let fx = (x - this.proj.minX) / this.proj.width * r, fz = (z - this.proj.minZ) / this.proj.depth * r;
    fx = Math.max(0, Math.min(r - 1e-6, fx)); fz = Math.max(0, Math.min(r - 1e-6, fz));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const a = this.h[j * n + i], b = this.h[j * n + i + 1], c = this.h[(j + 1) * n + i], d = this.h[(j + 1) * n + i + 1];
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  }
}

/** Légifotó vászon pontosan a bbox-ra vágva. */
export async function loadAerialCanvas(cfg, bbox, onProgress) {
  const m = await loadTileMosaic(cfg.aerial.url, cfg.aerial.zoom, bbox, onProgress, 8);
  if (m.failed === m.total) throw new Error('A légifotó nem érhető el');
  const z = m.zoom;
  const sx = (lon2tx(bbox.west, z) - m.txMin) * 256, ex = (lon2tx(bbox.east, z) - m.txMin) * 256;
  const sy = (lat2ty(bbox.north, z) - m.tyMin) * 256, ey = (lat2ty(bbox.south, z) - m.tyMin) * 256;
  const sw = ex - sx, sh = ey - sy;
  const k = Math.min(1, 4096 / Math.max(sw, sh));
  const out = document.createElement('canvas');
  out.width = Math.round(sw * k); out.height = Math.round(sh * k);
  out.getContext('2d').drawImage(m.canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
  return out;
}
