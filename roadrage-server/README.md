# Server för Road Rage Island

Liten Cloudflare Worker som kopplar ihop spelarna. Ryms i gratisplanen vid normalt spelande.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hansmartinolof/ai/tree/main/roadrage-server)

1. Skapa ett konto på cloudflare.com (gratisplanen räcker) och logga in.
2. Tryck på knappen ovan. Godkänn kopplingen till GitHub. Cloudflare lägger en kopia av den här mappen som ett eget repo.
3. Behåll förslagen på namn och tryck på knappen för att skapa och driftsätta.
4. Öppna adressen som slutar på `workers.dev`. Där ska det stå "Servern är igång".
5. Tryck på "Spela via servern" för att prova direkt.

För att alla ska använda servern: skriv adressen i `roadrage/js/config.js`.

Ändras spelets adress måste den nya läggas till i `ALLOWED_ORIGINS` i `wrangler.jsonc`.
