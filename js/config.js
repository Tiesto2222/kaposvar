// ============================================================
//  Kaposvár VR terepasztal – beállítások
//  Itt módosíthatod a kivágott területet, a léptéket stb.
// ============================================================
export const CONFIG = {
  title: 'KAPOSVÁR',
  subtitle: 'Belváros – terepasztal',

  // A modellezett terület (WGS84 fok). Alapértelmezés: belváros a Kossuth tér körül
  // kb. 2,6 km × 1,95 km. Nagyobb terület = több épület = lassabb betöltés a Questen.
  bbox: { south: 46.3500, west: 17.7790, north: 46.3675, east: 17.8130 },

  // Makett lépték (1:1000 → 1 km = 1 m az asztalon)
  scale: 1 / 1000,

  // Domborzat függőleges túlzása (1.0 = valós). Kaposvár dombos, 1.5–2 látványosabb.
  verticalExaggeration: 1.0,

  tableHeight: 0.78,          // asztallap magassága (m)
  plinthDepth: 25,            // makett talapzat vastagsága (valós méterben)

  // Előre letöltött OSM-adat (ajánlott – lásd README). Ha nincs, élőben tölt az Overpassról.
  localDataUrl: 'data/kaposvar-osm.json',
  overpassEndpoints: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
  ],

  // Domborzat: AWS Terrain Tiles (Terrarium kódolás, nyílt adat)
  dem: { zoom: 15, url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png' },

  // Légifotó (opcionális nézet, az A gombbal váltható)
  aerial: { zoom: 17, url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}' },

  mapTextureSize: 4096,       // a rajzolt térkép-textúra szélessége (px)
  maxTrees: 14000,            // fák maximális száma (teljesítmény!)
  labelCount: 22,             // ennyi nevezetes épület kap feliratot
  shadows: true
};
