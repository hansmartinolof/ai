# Road Rage Island

Fristående webbläsarspel, spelas på https://hansmartinolof.github.io/ai/roadrage/. Ingen byggkedja, inga externa filer utom typsnitt.

| Fil | Innehåll |
|---|---|
| `js/island.js` | Ön som data: höjdkarta, vägnät, platser, verkstäder, guldmuttrar, ramper, fasta kollisioner |
| `js/world.js` | Allt som ritas av ön: terräng, vägar, stad, landmärken, träd, krossbara saker |
| `js/vehicle.js` | Spelarens bil: fysik, skador och bucklor, flygläge, boxhandske |
| `js/traffic.js` | Trafik, road rage, biltjuven, krockar mellan bilar |
| `js/missions.js` | Sex uppdragstyper, ljuspelare, ringar |
| `js/main.js` | Spelloop, poäng, kamera, inmatning, karta, menyer |
| `util, post, sky, cars, audio` | Lånade från `highwayrush/`, delvis ändrade |

Test: öppna `index.html?rrtest` via en lokal server. Då stannar loopen, och `window.__rr` har `sim(sekunder)`, `frame(dt)` och `put(x, z, yaw)`.
