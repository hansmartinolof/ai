# Road Rage Island

Fristående webbläsarspel, spelas på https://hansmartinolof.github.io/ai/roadrage/. Ingen byggkedja, inga externa filer utom typsnitt.

| Fil | Innehåll |
|---|---|
| `js/island.js` | Ön som data: höjdkarta, vägnät, platser, verkstäder, guldmuttrar, ramper, fasta kollisioner |
| `js/world.js` | Allt som ritas av ön: terräng, vägar, stad, landmärken, träd, krossbara saker |
| `js/vehicle.js` | Spelarens bil: fysik, skador och bucklor, flygläge, boxhandske |
| `js/traffic.js` | Trafik, road rage, biltjuven, krockar mellan bilar |
| `js/missions.js` | Uppdrag: ljuspelare på marken och ringar i luften |
| `js/skyops.js` | Flyguppdragen: ballonger, tårtbomber, drönare, paket, lågflygning, landning |
| `js/net.js` | Ihopkoppling via PeerJS (WebRTC). En spelare är värd, en annan tar över om värden lämnar |
| `js/voice.js` | Röstchatt med avstånd: inspelning, packning, uppspelning |
| `js/remote.js` | De andra spelarnas bilar, namnskyltar och pilar |
| `js/coop.js` | Uppdrag för två eller fler |
| `js/combat.js` | Missiler, stora explosioner, saker att fånga i luften |
| `js/main.js` | Spelloop, poäng, kamera, inmatning, karta, menyer |
| `util, post, sky, cars, audio` | Lånade från `highwayrush/`, delvis ändrade |

Flerspelarläge: varje spelare kör trafiken runt sin egen bil och visar den för de andra. Skador på någon annans bil skickas till ägaren. Ändras meddelandena eller ön, höj `VER` i `net.js` så att gamla och nya versioner inte blandas.

Test: öppna `index.html?rrtest` via en lokal server. Då stannar loopen, och `window.__rr` har `sim(sekunder)`, `frame(dt)` och `put(x, z, yaw)`.
