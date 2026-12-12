# Kaposvár VR terepasztal – otthon környéke + útvonaltervező (Meta Quest 3 / WebXR)

A projekt Kaposvár belvárosát és az **Irinyi János utca 23.** környékét mutatja be VR-makettként, egy asztalon, 1:1000 léptékben. Minden adat valós forrásból származik: az épületek, az utak és a fák az OpenStreetMapből, a domborzat az AWS Terrain Tilesból.

## Újdonságok

### 1. Otthon és részletesen kidolgozott környéke
- **Az otthon helyének meghatározása:** a program először az OSM címadatai között keresi az *Irinyi János utca 23.* címet. Ha ott nem találja, a Nominatim geokódolót kérdezi le, végső esetben az utca középpontját használja. A tábla mindig kiírja, melyik módszer adta az eredményt.
- **Arany jelölő** mutatja az otthont, az épület körvonala is ki van emelve.
- **Részletes zóna** 450 m sugarú körben (a `detailRadius` értékkel állítható):
  - nagy felbontású térkép, kb. 0,22 m/pixel (zebrák, felfestések, kerítések felülnézetben);
  - **3D kerítések, falak és sövények** az OSM `barrier` adataiból;
  - **közvilágítási lámpák, buszmegállók és padok** OSM-pontokból;
  - **házszámok** az épületek felett, ezek nagyításkor vagy utcaszinten jelennek meg;
  - lábazat az épületek alján, attika a lapostetőkön, **kémények** a lakóházakon. A kémények elhelyezése illusztratív, nem felmért adat.
- **Ugrás haza:** a bal kar lenyomásával (vagy számítógépen a **H** billentyűvel) a modell 1:250 nagyításra vált, és az otthon az asztal közepére kerül.

### 2. Útvonaltervező (gyalog és autóval)
- A program a **valós OSM-úthálózatból** gráfot épít, és **A\*** algoritmussal keresi a leggyorsabb utat.
- A **gyalogos útvonal** használja a járdákat, gyalogutakat, lépcsőket és tereket. A sebesség sík terepen 5 km/h, emelkedőn és lejtőn a **Tobler-féle túrafüggvény** szerint változik, ehhez a valós domborzatot használja.
- Az **autós útvonal** figyelembe veszi az **egyirányú utcákat** és a körforgalmakat. Kizárja a behajtani tilos és a magánutakat, sebességként az OSM `maxspeed` értékét vagy az úttípus szerinti átlagot használja. Kereszteződésenként +3 s, jelzőlámpánként +18 s, valamint parkolásra és gyaloglásra +2 perc kerül hozzá.
- **A térképen megjelenik az ideális útvonal:** a kék szalag a gyalogos, a narancsvörös az autós útvonal. Mindkettőn mozgó nyilak jelzik az irányt, a kezdő- és a célpontot zöld, illetve piros jelölő mutatja.
- **Útleírás:** utcanevek, kanyarodási irányok (balra/jobbra), távolságok, menetidő és a gyalogos útvonal szintkülönbsége.

## Vezérlés

### Meta Quest 3

| Gomb | Funkció |
|---|---|
| **Jobb ravasz** | **Cél** kijelölése (épület vagy bármely pont a terepen) – az útvonal azonnal elkészül |
| **Bal ravasz** | **Indulási pont** kijelölése (alapértelmezés: otthon) |
| **Jobb kar lenyomása** | Következő nevezetes célpont (városháza, állomás, kórház, iskolák, piac, parkok…) |
| **Bal kar lenyomása** | Ugrás haza (nagyítás); újra megnyomva vissza az asztalnézetbe. Az indulási pont is visszaáll az otthonra. |
| **X** | Váltás a gyalogos és az autós útleírás között (ha nincs útvonal: feliratok be/ki) |
| **A** | Rajzolt térkép ⇄ légifotó |
| **B** | Visszaállítás |
| **Y** | Utcaszint 1:1 léptékben ott, ahová a jobb kéz mutat (újra megnyomva vissza) |
| **Markolat** | Makett mozgatása és forgatása; két kézzel nagyítás |
| **Bal kar / jobb kar** | Séta (teljesen kitolva gyorsabb) / fordulás és emelkedés |

Az eredmény a **bal csuklón** és a **falon lévő táblán** is megjelenik.

### Számítógépen
Kattintás: cél · **Shift+kattintás**: indulási pont · lenyíló lista: nevezetes célok · **H** otthon · **N** következő cél · **M** légifotó · **L** feliratok · **R** visszaállítás.

## Telepítés GitHub Pagesre
1. Hozz létre egy új, **Public** repót, majd az *Add file → Upload files* menüben töltsd fel a ZIP **tartalmát**. Az `index.html` fájlnak a repó gyökerében kell lennie.
2. Állítsd be: *Settings → Pages → Deploy from a branch → main / (root)*.
3. A Questen nyisd meg ezt a címet: `https://<felhasználónév>.github.io/<repó>/`, majd nyomd meg az **ENTER VR** gombot.

## OSM-adat előzetes letöltése (erősen ajánlott)
Helyi adatfájl nélkül a program minden indításkor lekéri az adatot az Overpass API-tól, ami 1–2 percig is tarthat. A letöltés módjai:
- **Böngészőből:** az első betöltés után kattints az **„OSM-adat mentése”** gombra, majd a kapott `kaposvar-osm.json` fájlt töltsd fel a repó `data/` mappájába.
- **Windows:** `powershell -ExecutionPolicy Bypass -File tools\osm-letoltes.ps1`
- **Linux/macOS:** `bash tools/osm-letoltes.sh`

> **Ha az előző verzióból már van `data/kaposvar-osm.json` fájlod, töltsd le újra!** Az új verzió nagyobb területet és több adatot kér le: jelzőlámpákat, lámpákat, házszámokat, kerítéseket és nevezetes helyeket. A program figyelmeztet, ha a fájl elavult.

## Beállítások (`js/config.js`)
- `home` – a cím, amelyet a program otthonként keres. `homeFallback` – tartalék koordináta, ha a cím sehol nem található.
- `detailRadius` – a részletes zóna sugara.
- `routing` – gyaloglási sebesség, autós sebességszorzó, a jelzőlámpák és kereszteződések időbüntetése, a parkolási idő.
- `bbox`, `scale`, `verticalExaggeration`, `maxTrees`, `shadows` – a terület és a teljesítmény beállításai.

## Korlátok – mennyire pontos?
- **Menetidő:** becslés, **élő forgalmi adatot nem használ**. Csúcsidőben az autós idő ennél hosszabb lehet. A gyalogos idő átlagos tempóra vonatkozik.
- **Kanyarodási tilalmakat** (például „balra kanyarodni tilos”) a program nem vesz figyelembe, csak az egyirányúságot és a behajtási tilalmakat. Ezért ritkán olyan autós utat is javasolhat, amely a valóságban nem járható. Indulás előtt hivatalos navigációval ellenőrizd.
- **Útvonal csak a modell területén belül** tervezhető (kb. 2,9 × 2,4 km).
- A **pontosság az OSM-adat teljességétől függ**. A hiányzó járdák, egyirányúságok és házszámok az OpenStreetMapben pótolhatók, a változás a következő adatletöltés után a makettben is megjelenik.
- **Épületmagasság és tetőforma:** ahol az OSM nem tartalmazza, a program becsli. Az épület adatlapja jelzi, melyik eset áll fenn.

## Adatforrások
© OpenStreetMap közreműködők (ODbL) · AWS Terrain Tiles · Nominatim (geokódolás, egyszeri lekérdezés) · Esri World Imagery (opcionális légifotó, magáncélú megtekintésre) · Three.js (MIT)
