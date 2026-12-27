# Pudersnö

3D-snöskoterspel för webbläsaren: friåkning i lössnö i en fjälldal. Three.js r160, inget byggsteg, inga bild-, modell- eller ljudfiler. Allt genereras i kod.

Spelas på `https://hansmartinolof.github.io/ai/pudersno/`.

## Styrning

| | Tangentbord | Telefon | Handkontroll |
|---|---|---|---|
| Gas | W / ↑ | höger tumme | RT |
| Broms, back | S / ↓ | vänster tumme | LT |
| Styr | A D / ← → | luta telefonen | vänster spak |
| Luta hårt (carva, sidehill, gunga loss) | Q E | luta långt | LB RB / höger spak |
| Tryck ifrån (hopp) | Mellanslag | snabbt tryck vänster under gas | A |
| Vikt bak (lyft fronten, nos upp i luften) | Shift | båda tummarna | spak bakåt |
| Vikt fram | X | | spak framåt |
| Hjälp, kamera, spola tiden, ställ upp, ljud, paus | H, C, T, R, M, P | knapparna uppe till höger | Y, –, X, –, Start |

## Filer

| Fil | Innehåll |
|---|---|
| `js/heightfn.js` | Dalens höjdfunktion, snödjup, skog. Ren matte, används även av `terrain-worker.js` |
| `js/terrain.js` | Höjdfält (CPU + flyttalstextur), bakad normal/klippa/himmelssikt, bergsskuggkarta, clipmap och snöshader |
| `js/gfx.js` | Delade uniforms och GLSL: ljus, kaskadskuggor, dis, strålkastare, AO |
| `js/sky.js` | Atmosfärsspridning bakad till miljökarta, himmelskupol (sol, måne, stjärnor, cirrus, norrsken), dygnscykel, exponering |
| `js/shadows.js` | Tre skuggkaskader och strålkastarens skuggkarta |
| `js/trees.js` | Granar: placering, instansning i celler med två detaljnivåer, kollisionsrutnät |
| `js/physics.js` | Skoterns fysik i 120 Hz: stel kropp, fjädring, snömodell, drivlina, fastkörning |
| `js/sledmodel.js` | Skoter- och förarmodell, IK för armar och ben |
| `js/fx.js` | Spårens höjdfält, partiklar, fallande snö |
| `js/post.js` | HDR-kedja: GTAO, bloom, ljusstrålar, ACES, färggradering, FXAA |
| `js/audio.js` | Syntetiserat ljud: tvåtaktsmotor i AudioWorklet, matta, vind, dunsar, eko |
| `js/main.js` | Spelloop, inmatning, kamera, HUD, kvalitetsnivåer |

## Testa utan skärm

`index.html?test` startar utan egen loop. `window.__ps` har `step(dt)`, `render()`, `sim(sekunder, {KeyW:true})`, `setTime(0..1)`, `setCam(0..2)` samt `sled`, `sky`, `camera` med flera. `?q=low|med|high` väljer grafiknivå.
Fysiken går att köra i Node: `node --experimental-default-type=module` och importera `terrain.js` och `physics.js`.

## Kvalitetsnivåer

Med Grafik: Auto mäts bildfrekvensen under körning. Först sänks upplösningen, sedan nivån: Hög (allt) → Medel (utan FXAA, glesare skugguppdatering, färre partiklar) → Låg (två kaskader i stället för tre, ingen GTAO, ännu färre partiklar). Går det fort höjs nivån igen. Ljus, färger och snöshader är samma på alla nivåer.

## Vatten och is

`heightfn.js` lägger en bäck längs dalbotten och fyra sjöar. `waterField` ger två fält: vattenyta och öppet vatten. Is bär alltid. Tunn is (zonen närmast öppet vatten) brister under 34 km/h, öppet vatten bär över 41 km/h. Sjunker skotern ställs den tillbaka på senaste säkra plats på snö.

## Kameror

C växlar: nära, låg, bred, förare, sida och scenic (klipper mellan förbiåkning, kretsande, låg frontbild och hög översikt).
