// ============================================================
//  Kaposvár VR terepasztal – beállítások
// ============================================================
export const CONFIG = {
  title: 'KAPOSVÁR',
  subtitle: 'Belváros és Irinyi J. utca környéke',

  // A modellezett terület (WGS84 fok), kb. 2,9 km × 2,4 km.
  // Nagyobb terület = több épület = lassabb betöltés a Questen.
  bbox: { south: 46.3490, west: 17.7780, north: 46.3705, east: 17.8150 },

  // Otthon – ezt a címet keresi az OSM-adatokban, ha ott nincs: Nominatim geokódoló
  home: { street: 'Irinyi János utca', housenumber: '23', city: 'Kaposvár', label: 'Otthon' },
  // Végső tartalék (az Irinyi J. utca környéke), ha a cím sehol nem található
  homeFallback: { lat: 46.3645, lon: 17.8030 },
  detailRadius: 450,          // részletesen kidolgozott zóna sugara az otthon körül (m)
  detailTextureSize: 4096,    // a részletes zóna térkép-felbontása (px) → kb. 0,22 m/pixel

  // Útvonaltervezés
  routing: {
    walkSpeedKmh: 5.0,        // sík terepen; emelkedőn/lejtőn a Tobler-féle túrafüggvény módosít
    carUrbanFactor: 0.75,     // a megengedett sebesség ekkora része az átlagos városi haladás
    carJunctionSec: 3,        // kereszteződésenkénti időveszteség (autó)
    carSignalSec: 18,         // jelzőlámpánkénti átlagos várakozás (autó)
    carParkingSec: 120        // parkolóhely-keresés + kiszállás (autós időhöz adva)
  },

  scale: 1 / 1000,            // makett lépték (1:1000 → 1 km = 1 m)
  verticalExaggeration: 1.0,  // domborzat függőleges túlzása
  tableHeight: 0.78,
  plinthDepth: 25,            // talapzat vastagsága (valós méterben)

  localDataUrl: 'data/kaposvar-osm.json',
  overpassEndpoints: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter'
  ],
  nominatimUrl: 'https://nominatim.openstreetmap.org/search',

  dem: { zoom: 15, url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png' },
  aerial: { zoom: 17, url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}' },

  mapTextureSize: 4096,
  maxTrees: 14000,
  labelCount: 22,
  houseNumberLabels: 450,     // házszám-feliratok max. száma a részletes zónában
  shadows: true
};
