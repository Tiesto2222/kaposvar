// ============================================================
//  Procedurális textúrák (homlokzat-ablak, asztal-fa, tábla)
// ============================================================
import * as THREE from 'three';

/** Egy „homlokzat-cella”: 3,3 m széles × 1 szint magas, egy ablakkal. Ismétlődik. */
export function makeWindowTexture(renderer) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256);
  // finom vakolat-zaj
  const id = g.getImageData(0, 0, 256, 256);
  for (let i = 0; i < id.data.length; i += 4) { const n = (Math.random() - 0.5) * 10; id.data[i] += n; id.data[i + 1] += n; id.data[i + 2] += n; }
  g.putImageData(id, 0, 0);
  // emeleti párkány (szint teteje)
  g.fillStyle = 'rgba(0,0,0,0.10)'; g.fillRect(0, 0, 256, 6);
  g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillRect(0, 6, 256, 3);
  // ablakkeret
  const x0 = 78, x1 = 178, y0 = 58, y1 = 184;
  g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x0 - 8, y0 - 8, x1 - x0 + 16, y1 - y0 + 16);
  g.fillStyle = '#f4f2ee'; g.fillRect(x0 - 5, y0 - 5, x1 - x0 + 10, y1 - y0 + 10);
  // üveg
  const gr = g.createLinearGradient(0, y0, 0, y1);
  gr.addColorStop(0, '#4c6378'); gr.addColorStop(0.55, '#2f3e4d'); gr.addColorStop(1, '#3c4f61');
  g.fillStyle = gr; g.fillRect(x0, y0, x1 - x0, y1 - y0);
  // osztás
  g.fillStyle = '#eeeae4';
  g.fillRect((x0 + x1) / 2 - 3, y0, 6, y1 - y0);
  g.fillRect(x0, y0 + (y1 - y0) * 0.32, x1 - x0, 5);
  // tükröződés
  g.fillStyle = 'rgba(255,255,255,0.12)';
  g.beginPath(); g.moveTo(x0, y1); g.lineTo(x0 + 30, y0); g.lineTo(x0 + 48, y0); g.lineTo(x0 + 18, y1); g.fill();
  // ablakpárkány
  g.fillStyle = '#d8d4cc'; g.fillRect(x0 - 10, y1 + 5, x1 - x0 + 20, 7);
  g.fillStyle = 'rgba(0,0,0,0.15)'; g.fillRect(x0 - 10, y1 + 12, x1 - x0 + 20, 4);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return t;
}

/** Diófa erezetű asztallap. */
export function makeWoodTexture(renderer, dark = false) {
  const W = 1024, H = 512;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = dark ? '#3b2618' : '#6b4527'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 260; i++) {
    const y = Math.random() * H, a = 0.04 + Math.random() * 0.08;
    g.strokeStyle = Math.random() < 0.5 ? `rgba(30,15,5,${a})` : `rgba(160,110,70,${a * 0.7})`;
    g.lineWidth = 0.6 + Math.random() * 2.5;
    g.beginPath(); g.moveTo(0, y);
    for (let x = 0; x <= W; x += 32) g.lineTo(x, y + Math.sin(x * 0.01 + i) * 4 + Math.sin(x * 0.003 + i * 2) * 9);
    g.stroke();
  }
  // deszkák
  g.fillStyle = 'rgba(0,0,0,0.25)';
  for (let y = 0; y < H; y += 128) g.fillRect(0, y, W, 2);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return t;
}

/** Szöveges sprite-felirat. */
export function makeLabel(text, opts = {}) {
  const font = opts.font || '600 52px "Segoe UI", system-ui, sans-serif';
  const c = document.createElement('canvas');
  const g = c.getContext('2d'); g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 48, h = 84;
  c.width = w; c.height = h;
  g.font = font;
  g.fillStyle = opts.bg || 'rgba(25,28,34,0.82)';
  const r = 30; g.beginPath(); g.moveTo(r, 0); g.arcTo(w, 0, w, h, r); g.arcTo(w, h, 0, h, r); g.arcTo(0, h, 0, 0, r); g.arcTo(0, 0, w, 0, r); g.fill();
  g.fillStyle = opts.color || '#ffffff'; g.textBaseline = 'middle'; g.fillText(text, 24, h / 2 + 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true });
  const s = new THREE.Sprite(m);
  s.userData.aspect = w / h; s.renderOrder = 10;
  return s;
}
