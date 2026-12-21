# Handover: nytt öppen värld-spel (efterföljare till Highway Rush)

Skriven 2026-12-21 av Claude i chatten där Highway Rush byggdes. Läs hela innan du börjar.

## 1. Uppdraget

Martins beställning, ordagrant:

> Kan du göra en värld man kan köra runt i, lite mer exploring, hitta olika enkla uppdrag, tjäna poäng, och ibland blir det road rage och bilen kan bli krockad så den blir bucklig å funkar sämre.

Det är ett **nytt, fristående spel**. Highway Rush ska ligga kvar orört.

Krav som följer av beställningen:

- Fri körning i en värld (inte en ändlös väg rakt fram).
- Utforskning: saker att hitta.
- Enkla uppdrag som ger poäng.
- Road rage ibland: andra bilar blir aggressiva och krockar med spelaren.
- Skademodell: bilen blir synligt bucklig och fungerar sämre.

Inget av följande är bestämt. Fråga Martin innan du bygger, helst med ett par korta flervalsfrågor:

- Tema och storlek på världen (stad, kust, landsbygd, ö?).
- Vilka uppdragstyper (leverans, tidslopp, jakt, hitta föremål?).
- Ska flygläge, vapen, nitro och namnutropet från Highway Rush följa med?
- Hur lagar man bilen (verkstad, pengar, tid)?
- Finns det ett slut (liv, totalhaveri) eller kör man tills man slutar?
- Vad ska spelet och mappen heta?

## 2. Hosting

- Repo: `hansmartinolof/ai` (publikt), gren `main`.
- GitHub Pages är påslaget, källa `main` och `/ (root)`. Filen `.nojekyll` i roten ska ligga kvar.
- Highway Rush ligger i `highwayrush/` och nås på `https://hansmartinolof.github.io/ai/highwayrush/`.
- **Det nya spelet ska ligga i en egen mapp** i samma repo, till exempel `openroad/`, och nås då på `https://hansmartinolof.github.io/ai/<mapp>/`.
- Claude GitHub-appen har skrivrätt till repot. I förra chatten fungerade `add_repo` med `access: push`, klon till `/home/claude/ai` och `git -c push.negotiate=true push origin main`. Varningen `push negotiation failed` är ofarlig.
- GitHub-API:t för Pages gick inte att nå via proxyn. Inställningar i repot får Martin göra själv.
- Pages behöver någon minut efter en push. Kontrollera med WebFetch att sidan levereras.

Varför GitHub och inte en Claude-artifact: sidor som visas inne i Claude får inte läsa telefonens rörelsesensorer, och Martin styr med gyro. Highway Rush finns också som Claude-artifact (`https://claude.ai/artifact/UMhjNEdqzmrE4YXAoNFEQq`, publik), men den versionen har ingen gyrostyrning. Fråga om det nya spelet också ska finnas som artifact eller bara på GitHub.

## 3. Vad som går att återanvända

Allt ligger i `highwayrush/` i repot. Ingen byggkedja: rena ES-moduler, Three.js 0.160 ligger med som `js/three.module.min.js` (671 kB). Hela spelet är 883 kB och innehåller inga bild-, modell- eller ljudfiler.

| Fil | Innehåll | Återanvändbar? |
|---|---|---|
| `js/util.js` | Matte, seedad slump, brus, `curve()`, `mergeGeoms()`, canvas-texturer | Ja, rakt av |
| `js/post.js` | HDR-pipeline: MSAA-mål, bloom-pyramid, radiell rörelseoskärpa, ACES, färggradering | Ja, rakt av |
| `js/sky.js` | Himmel, hav, sol och måne, övergång gyllene timme till natt, miljökub för reflektioner | Ja, nästan rakt av |
| `js/cars.js` | Procedurella bilar: loftad kaross med utskurna hjulhus, kupé, hjul, lyktor. Fem spelarbilar, sju trafiktyper | Ja. Bucklor kan göras genom att flytta karossens hörn |
| `js/audio.js` | Syntetiserat ljud: motor, turbo, vind, däck, doppler, tunnelreverb, krasch, musik | Ja |
| `js/flight.js` | Flygläge, rivaler, spårljus | Bara om flyg ska med |
| `js/world.js` | Väg, terräng, tunnlar, broar, stad, instansade rekvisita | **Nej som helhet.** Byggd för en väg. Delar går att låna: texturer, träd, hus, `InstPool`, `Glow` |
| `js/track.js` | Vägens mittlinje och zoner | **Nej** |
| `js/traffic.js` | Trafik-AI med filföljning och filbyten | **Nej som helhet**, se nedan |
| `js/main.js` | Spelloop, körmodell, poäng, kamera, HUD, menyer, inmatning | Delvis: inmatning, HUD, menyer, sparning, kvalitetsanpassning |
| `index.html` | Gränssnitt och stil | Ja som mall |

### Den avgörande skillnaden

Highway Rush räknar allt i **vägkoordinater**: `s` (sträcka längs vägen) och `u` (sidled). Bilen kan aldrig vända, svänga av eller köra åt ett annat håll. Körmodellen, trafiken, kollisionerna, kameran och hela världsbygget vilar på det.

Ett spel med fri körning behöver därför byggas om i grunden på de punkterna:

- Riktig fordonsfysik i världskoordinater (position, riktning, hastighetsvektor, sladd).
- En värld i två dimensioner med vägnät, korsningar och terräng, strömmad i ett rutnät runt spelaren.
- Kollision mot terräng, hus och andra bilar i världskoordinater.
- Trafik som följer ett vägnät, plus aggressiva förare som jagar spelaren.
- Uppdragssystem och något att navigera efter (karta eller kompass).
- Skademodell: bucklor i karossen och försämrade värden (toppfart, styrning som drar, sämre broms).

Räkna inte med att kunna bygga vidare på `main.js`. Låna delar, skriv kärnan ny.

## 4. Telefonstyrning som Martin vill ha

Han spelar på telefon, så detta är huvudfallet:

- Alltid liggande läge. Hålls telefonen stående vrids hela sidan ett kvarts varv med CSS (`body.rot` i `index.html`, `resize()` i `main.js`).
- Gyro styr: telefonen vrids som en ratt.
- Höger tumme gas, vänster tumme broms, båda samtidigt nitro. Hela skärmhalvorna är tryckytor.
- Vibration: kraftig vid krasch, diskret vid flygning.
- Helskärm: på Android via Fullscreen API vid start, på iPhone bara via "Lägg till på hemskärmen" (manifest och meta-taggar finns i `index.html`).

Så fungerar gyrot (`onTilt` i `main.js`):

- Uppvektorn i telefonens koordinater räknas ur `beta` och `gamma`: `(-cosβ·sinγ, sinβ, cosβ·cosγ)`.
- Styrning är vridningen i skärmens plan, `atan2(-ux, uy)`, minus ett nolläge som beror på skärmens orientering. Dödzon 1,5°, fullt utslag vid cirka 25°.
- Pitch är hur mycket skärmen lutar bakåt, `atan2(uz, hypot(ux, uy))`, mätt från vinkeln vid start. Dödzon 5°, fullt utslag vid 20°.
- **Tecknet på pitch blev fel första gången.** Martin testade på riktig telefon och rapporterade att det var inverterat. Det är vänt i den här versionen (`dp = gyro.p0 - lean`), men den rättningen är inte bekräftad på telefon än. Fråga hur det känns innan du kopierar logiken.
- På iPhone krävs `DeviceOrientationEvent.requestPermission()` från ett tryck. Det görs när man trycker på Spela.

Kända begränsningar: Safari på iPhone har ingen Fullscreen API och, så vitt känt, ingen vibration för webbsidor. Styrriktningen i sidled är aldrig bekräftad på riktig telefon heller, bara pitch har fått återkoppling.

## 5. Saker Martin har bett om längs vägen

Bra att känna till som smak, även om inte allt ska med:

- Spelet ska fråga efter namn vid start.
- "NAMN KICKING-ASS" ska visas ofta (minst var 30:e sekund), stort, med raketer och explosioner, men **får inte skymma trafiken**. Lösningen blev en rad högst upp på skärmen.
- En krock ska inte döda direkt. Bilen kastas iväg, voltar, landar på vägen och man kör vidare med 30 procent av poängen avdragna. Tre liv, sedan är det slut.
- Han tyckte spelet var för lätt och ville ha det svårare.
- Han ville att bättre bilar skulle gå snabbare att låsa upp.
- Flygläget ska vara begränsat i tid (bränsle).

## 6. Arbetsmiljö och fallgropar

Testning i förra chatten:

- Headless Chrome via Playwright (`NODE_PATH=/opt/npm-tools/node_modules`, `executablePath: '/usr/bin/google-chrome'`, flaggor `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist --no-sandbox`).
- Renderingen är mjukvara, cirka en halv sekund per bildruta. Rendera därför bara de rutor du ska titta på. Spelet har ett testläge (`?hrtest`) utan egen loop och ett `window.__hr`-objekt med `sim()` som kör simuleringen utan att rita.
- Blockera Google Fonts i testet, annars hänger skärmbilder.
- Lokal server: `python3 -m http.server` i spelmappen. Den dör mellan turerna, starta om vid behov.

Fel som redan har gjorts en gång:

- `patch` är ett reserverat ord i GLSL.
- `sqrt` av ett tal som blev knappt negativt gav NaN-geometri. Klampa.
- Additiva ljuspölar under gatlyktor tvättade ur hela vägen på natten. Håll dem små och svaga.
- Blanka dekaler på asfalt blev lysande rektanglar i lågt solljus. Ge dem samma råhet som vägen.
- Vägmarkeringar behöver `polygonOffset`, annars flimrar de på avstånd.
- Sätt inte `scene.environment`. Då lyser himlen upp allt, även inne i tunnlar. Miljökartan sätts bara på bilmaterial.
- `toast()` skriver med `innerHTML`. Spelarnamn måste escapas.
- `backdrop-filter` över WebGL-ytan var mycket långsamt.
- Ljudet har aldrig kunnat avlyssnas i testmiljön. Säg det, påstå inte att det låter bra.

## 7. Hur Martin vill ha det

- Skriver svenska, vill ha korta och precisa svar.
- Reagerar på påståenden som inte är verifierade. Säg tydligt vad som är testat och hur, och vad som inte är det.
- Ger korta, täta ändringsönskemål och förväntar sig att de byggs direkt och laddas upp.
- Vill att ändringar hamnar på GitHub-adressen, eftersom det är där han spelar.

## 8. Förslag på första steg

1. Lägg till repot (`add_repo`, `hansmartinolof/ai`, push) och klona.
2. Läs `highwayrush/js/cars.js`, `sky.js`, `post.js`, `audio.js` och inmatningsdelen i `main.js`.
3. Ställ frågorna i avsnitt 1.
4. Bygg en liten spelbar kärna först: en bil med riktig fysik på en plan yta med några vägar, gyro och tumzoner. Ladda upp och låt Martin känna på styrningen innan världen byggs ut.
5. Lägg sedan till värld, trafik, uppdrag, road rage och skador i den ordningen.
