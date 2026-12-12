# Kaposvár VR terepasztal (Meta Quest 3 / WebXR)

A projekt Kaposvár belvárosáról készít interaktív VR-makettet, amely egy asztalon áll, **1:1000** léptékben. Az épületek, az utak, a vizek, a parkok és a fák **valós OpenStreetMap-adatokból** készülnek. A domborzat az **AWS Terrain Tiles** nyílt magassági modelljéből származik. A programhoz nem kell telepítés: a böngésző futtatja Three.js és WebXR segítségével.

## Mit tud?

| Funkció | Részletek |
|---|---|
| **Valós épületek** | Az OSM alaprajzai alapján készülnek, belső udvarokkal (multipolygon) és `building:part` épületrészekkel, például tornyokkal. |
| **Magasság** | Az OSM `height`, `building:levels`, `min_height` és `roof:height` címkéit használja. Ha ezek hiányoznak, az épület típusából becsül. Az infópanel jelzi, hogy az adat OSM-ből származik vagy becsült. |
| **Tetőformák** | Nyereg-, konty-, sátor- és félnyeregtető, kupola, hagymakupola, kúp és tört (manzárd jellegű) tető. Ha az OSM-ben szerepel a `roof:shape`, azt használja. Ha nem, a tetőformát az alaprajz alakjából becsli. |
| **Homlokzat** | Szintenkénti ablakkiosztás, valamint az OSM `building:colour` és `roof:colour` színei, ha vannak. |
| **Terep** | Valós domborzat, rajzolt makett-térkép textúrával (területhasználat, utak, vasút, Kapos-csatornák), vagy légifotóval. |
| **Fák** | Az OSM-ben felmért egyedi fák és fasorok, valamint parkokba és erdőkbe ültetett fák. |
| **Interakció** | Épület kijelölése és adatlapja, a makett megfogása, forgatása és nagyítása, valamint **utcaszintű séta 1:1 léptékben**. |

## Fájlok

```
index.html              – belépési pont
js/config.js            – BEÁLLÍTÁSOK (terület, lépték, domborzat-túlzás…)
js/main.js              – jelenet, VR-vezérlés, betöltés
js/osm.js               – Overpass-lekérdezés, OSM-feldolgozás
js/buildgeom.js         – épület- és tetőgeometria
js/geo.js               – vetület, domborzat, csempék
js/mapTexture.js        – makett-térkép rajzolása
js/textures.js          – procedurális textúrák
tools/osm-letoltes.ps1  – OSM-adat előzetes letöltése (Windows)
tools/osm-letoltes.sh   – ugyanez Linux/macOS rendszeren
data/                   – ide kerül a kaposvar-osm.json (ajánlott)
```

## 1. Feltöltés GitHub Pagesre

1. A GitHubon hozz létre egy új, **Public** repót, például `kaposvar-vr` néven.
2. Csomagold ki a ZIP-et, majd a repó oldalán válaszd az **Add file → Upload files** lehetőséget, és húzd be a **mappa tartalmát**, ne magát a mappát. Az `index.html` fájlnak a repó gyökerében kell lennie. Végül nyomd meg a **Commit changes** gombot.
3. Nyisd meg a **Settings → Pages** oldalt, majd állítsd be: *Source: Deploy from a branch*, *Branch: `main` / `(root)`* → **Save**.
4. 1–2 perc múlva a makett elérhető lesz itt: `https://<felhasználónév>.github.io/kaposvar-vr/`

> A GitHub Pages HTTPS-t használ, és a WebXR csak HTTPS-en működik.

## 2. OSM-adat előzetes letöltése (erősen ajánlott)

Ha nincs helyi adatfájl, a program **minden indításkor** élőben lekéri a területet az Overpass API-tól. Ez 1–2 percig is eltarthat, és a szerver időnként túlterhelt. Ezért érdemes **egyszer letölteni az adatot és a repóba tenni**. Ezt háromféleképpen teheted meg:

- **A) Böngészőből (legegyszerűbb):** nyisd meg az oldalt számítógépen, és várd meg a betöltést. Ezután kattints az **„OSM-adat mentése”** gombra. A letöltött `kaposvar-osm.json` fájlt töltsd fel a repó `data/` mappájába.
- **B) Windows:** a projekt mappájában futtasd ezt a parancsot:
  `powershell -ExecutionPolicy Bypass -File tools\osm-letoltes.ps1`
  Utána töltsd fel a létrejött `data\kaposvar-osm.json` fájlt.
- **C) Linux/macOS:** `bash tools/osm-letoltes.sh`

Ezt követően a betöltés néhány másodpercre rövidül, és az adat nem függ az Overpasstól. Frissítéshez egyszerűen töltsd le újra.

## 3. Megnyitás a Meta Quest 3-on

1. A Questen nyisd meg a **Meta Quest Browser** alkalmazást, és írd be a GitHub Pages-címet.
2. Várd meg, amíg a bal felső panelen megjelenik a **„Kész!”** felirat. A folyamat VR-ban, a tábla falán is látszik.
3. Nyomd meg alul az **ENTER VR** gombot, és engedélyezd a hozzáférést.
4. Az asztal előtted lesz. Ha nem ott van, a **B** gomb visszaállítja a nézetet, vagy hosszan nyomd meg a Meta gombot a nézet középre igazításához.

## Vezérlés (VR)

| Gomb | Funkció |
|---|---|
| **Ravasz** (bármelyik kéz) | Épület kijelölése. Az adatlap a bal kézen és a falon lévő táblán jelenik meg. |
| **Markolat** (egy kéz) | A makett megfogása, mozgatása és forgatása a csukló elfordításával |
| **Markolat két kézzel** | Nagyítás vagy kicsinyítés (a kezek távolságával) és forgatás |
| **Bal kar** | Séta, a kar lenyomásával gyorsabban |
| **Jobb kar ↔ / ↕** | Fordulás 30°-onként, illetve emelkedés vagy süllyedés |
| **A** | Rajzolt makett-térkép ⇄ légifotó |
| **B** | Visszaállítás az asztalra |
| **X** | Feliratok be/ki |
| **Y** | **Utcaszint**: átvált valós léptékre azon a ponton, ahová a jobb kéz mutat. Újbóli megnyomással visszavisz az asztalhoz. |

Számítógépen az egérrel forgathatod és nagyíthatod a nézetet, kattintással megjelenik az épület adatlapja. A billentyűparancsok: **M** térkép/légifotó, **L** feliratok, **R** visszaállítás.

## Beállítások (`js/config.js`)

- `bbox` – a modellezett terület határai. Alapból a belváros a Kossuth tér körül, kb. 2,6 × 1,95 km. Nagyobb terület több épületet és lassabb futást jelent a Questen. Ha módosítod, az OSM-adatot is töltsd le újra, a böngészős **A)** módszer automatikusan az új területet kéri le. A `tools/kaposvar.overpassql` lekérdezésben a koordinátákat kézzel kell átírni.
- `scale` – a makett léptéke, például `1/500` vagy `1/2000`.
- `verticalExaggeration` – a domborzat függőleges túlzása. A `1.5–2` érték látványosabb dombokat ad.
- `maxTrees`, `mapTextureSize`, `shadows` – teljesítménybeállítások. Akadozásnál csökkentsd őket.

## Adatforrások és licencek

- **Épületek, utak, területhasználat:** © OpenStreetMap közreműködők, [ODbL](https://www.openstreetmap.org/copyright) licenc alatt. A forrásmegjelölés a makett tábláján és a képernyőn is látható.
- **Domborzat:** AWS Terrain Tiles (Mapzen, a forrásokat SRTM, EU-DEM stb. adják) – nyílt adat.
- **Légifotó (opcionális):** Esri World Imagery – csak magáncélú, nem kereskedelmi megtekintésre.
- **3D motor:** Three.js (MIT), CDN-ről töltődik.

## Korlátok – mi valós és mi becsült?

- Az **alaprajzok és az elhelyezkedés** valós, OSM-ből származó adatok.
- A **magasság** csak ott pontos, ahol az OSM-ben szerepel `height` vagy `building:levels` címke. A többi épületnél a magasság típus szerinti becslés, ezt az adatlap jelzi.
- Ha nincs `roof:shape` címke, a **tetőforma heurisztikus**: a téglalap alaprajzú, kisebb épületek nyereg- vagy kontyolt tetőt kapnak, a tagolt alaprajzúak tört tetőt, a nagy ipari és panelépületek lapostetőt.
- A **homlokzat** stilizált ismétlődő ablakmintát kap, nem fotórealisztikus, egyedi homlokzatot.
- Az OSM-adat minőségétől függ a részletesség. Ha valamit kijavítasz az [openstreetmap.org](https://www.openstreetmap.org) oldalon, az újratöltés után a makettben is megjelenik.
