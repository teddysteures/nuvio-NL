# NL Streaming Catalogus (addon voor Nuvio)

Een Stremio-compatibele addon die Nuvio kan laden. Hij haalt titels op van:

| Catalogus | Bron | Inhoud |
|---|---|---|
| NPO Start · Series | npo.nl/start/categorie/series | alle rijen (drama, crime, nieuw, …) |
| NPO Start · Films | npo.nl/start/categorie/films | alle filmrijen |
| NPO Start · Programma's | npo.nl/start/categorie/programmas | real life, nieuws, reizen, … |
| NPO Start · Documentaires | npo.nl/start/categorie/documentaires | docuseries en losse docs |
| NPO Start · Kids | npo.nl/start/categorie/jeugd | jeugdprogramma's |
| Videoland | videoland.com (openbare overzichtspagina's) | Top 10, Originals, NL/internationale series en films, … |

Je kunt **filteren op genre** (dat zijn de rijen van de site), **zoeken** (NPO via de eigen zoekfunctie, Videoland binnen de opgehaalde titels) en **doorbladeren**.
NPO-series tonen alle seizoenen en afleveringen. Bij **afspelen** opent de titel in NPO Start of Videoland zelf. De addon levert geen videostreams.

## Collection "Streamingdiensten" (logo-tegels)

`http://<pc-ip>:7000/collections/streamingdiensten.json` bouwt een collection met twee landscape-tegels:

- **De tegels:** NPO Start en Videoland, elk met hun logo. Bij selectie speelt een bewegende versie, met gloed en een lichtstreep over het logo.
- **Na openen:** je ziet de rijen van de dienst zelf, onder elkaar. Ze hebben dezelfde titels en dezelfde volgorde als op npo.nl/start (Trending, Series, Nieuw op NPO Start, Crime, …) en Videoland (Onze top 10, Videoland Originals, …).
- **Bijwerken:** de rijen worden elk uur opnieuw van de sites gehaald. Elke rij is een aparte catalogus van de addon. Die rijen verschijnen niet los op je startscherm.
- **De tegels opnieuw maken:** open `http://localhost:7000/tools/make-art.html` op de pc waarop de server draait. Die pagina tekent `assets/*.png` en `assets/*.gif` en slaat ze op.

## Nuvio-collections (overige)

`node make-collections.js` maakt drie bestanden in [collections/](collections/):

| Bestand | Inhoud |
|---|---|
| `nuvio-collections-tmdb.json` | Collections **NPO Start** en **Videoland** met de mappen Series, Films, Programma's, Documentaires en Kids. De titels komen van TMDB, gefilterd op streamingdienst in Nederland (NPO Start 360, NPO Plus 1986, Videoland 72). Hiervoor is de addon niet nodig, en elke titel heeft een TMDB-ID, dus AIOStreams en TorBox kunnen ermee werken. |
| `nuvio-collections-addon.json` | Dezelfde indeling, maar met de catalogi van deze addon. Die bevatten alle NPO-titels, ook kleine programma's die niet op TMDB staan. |
| `nuvio-collections-alles.json` | Beide bestanden samen. |

**Importeren:** open `http://<pc-ip>:7000/` op je telefoon en tik op een collection. Kopieer de hele tekst en ga in Nuvio naar **Collections → Importeren (plakken)**. Collections importeren kan ook op de Nuvio-website, onder Account → Collections → Import.

## Koppeling met AIOStreams / TorBox (IMDb-ID's)

Stream-addons zoals AIOStreams zoeken op **IMDb-ID** (`tt…`). Daarom zoekt de addon elke titel op bij IMDb, met Cinemeta als reserve:

- **Gevonden:** de catalogus geeft het IMDb-ID terug. Nuvio haalt dan zelf de metadata op (Cinemeta/TMDB), en AIOStreams levert de streams. Daarnaast blijft er een knop "Openen in NPO Start/Videoland".
- **Niet gevonden:** de titel houdt zijn eigen ID (`npo:…` / `vl:…`). Je kunt hem dan alleen bij de aanbieder openen. Het gaat meestal om kleine Nederlandse programma's die niet op IMDb staan.

Zo wordt een titel gekoppeld:

1. Is de titel precies gelijk aan die op IMDb, of lijkt hij er duidelijk op, dan wordt hij gekoppeld.
2. Nederlandse titels die IMDb onder een Engelse naam kent ("Het Gouden Uur" → "The Golden Hour"), worden alleen gekoppeld als het volgens Cinemeta een Nederlandse of Belgische productie is.
3. Titels van één woord (zoals "Jason") worden alleen gekoppeld als het een Nederlandse of Belgische productie is.

**Een koppeling corrigeren** doe je in `imdb-overrides.json`. Herstarten is niet nodig:

```json
{
  "npo:s:wie-is-de-mol": "tt0457544",
  "npo:p:een-film-slug": null
}
```

`null` betekent: nooit koppelen. Het ID van een titel vind je in `imdb-cache.json`. Uitzetten kan met `$env:MAP_IMDB="0"`.

## Starten

Je hebt Node.js 18 of nieuwer nodig. Er zijn geen npm-packages nodig.

```powershell
node server.js
```

Daarna draait hij op `http://localhost:7000/manifest.json`. Een andere poort kies je met `$env:PORT=8080; node server.js`.

## Toevoegen in Nuvio

1. Je telefoon of tv moet de server kunnen bereiken. `localhost` werkt daarom niet. Gebruik het LAN-IP van je pc (zoek het op met `ipconfig`), bijvoorbeeld `http://192.168.1.20:7000/manifest.json`, of host de addon online (zie hieronder).
2. Ga in Nuvio naar **Instellingen → Addons → Addon toevoegen** en plak de manifest-URL.
3. De catalogi verschijnen op Home en in Ontdekken.

> Windows Firewall vraagt de eerste keer of Node verbindingen mag ontvangen. Sta dat toe voor *privé-netwerken*.

## Online hosten (optioneel)

Elke Node-host werkt, bijvoorbeeld Render, Railway, Fly.io of een VPS. Gebruik `npm start` als startcommando. De host geeft de poort door via `PORT`. Nuvio wil voor externe addons meestal **https**. Dat leveren deze hosts standaard.

## Goed om te weten

- Videoland zet alleen een selectie titels openbaar op de site (≈50). De volledige Videoland-catalogus zit achter een login, en die gebruikt deze addon bewust niet.
- Resultaten worden 1 tot 6 uur in het geheugen bewaard. De eerste keer laden duurt daarom een paar seconden.
- De addon leest de websites uit. Verandert NPO of Videoland hun site, dan kan een catalogus leeg raken en moet de code worden aangepast.

## Kaptain's collections in NL-versie

Open `http://<pc-ip>:7000/samenvoegen` op je telefoon. Daar plak je je huidige collections (Nuvio → Collections → kopieer-icoon) en vink je aan welke collections je wilt hebben. Je kopieert het resultaat en importeert het in Nuvio. Je eigen collections blijven daarbij staan. Een origineel van Kaptain wordt vervangen door de NL-versie, op dezelfde plek.

Wat "NL-versie" betekent (zie `kaptain-nl.js`):
- **Filter op Nederland:** TMDB-rijen (genres, decennia, zenders, studio's, acteurs, trending) krijgen `watchRegion: NL` en alleen streamingdiensten die in Nederland bestaan. Nederlandstalige titels mogen ook meedoen (`en|nl`).
- **Streaming Services:** alleen diensten die in Nederland bestaan, plus SkyShowtime, NPO Start en Videoland. Per dienst eerst de Streaming Catalogs-catalogus (land NL), daarna TMDB-rijen voor Nederland.
- **Ongewijzigd:** filmreeksen, Trakt-lijsten en AIOMetadata-lijsten zijn niet op land te filteren.

Losse JSON per collection: `/collections/kaptain-nl/<naam>.json` (bijvoorbeeld `genres`, of `alles`). De bron is de openbare repo github.com/imkaptain/nuvio-assets; die wordt 12 uur gecachet.

## Gratis online via GitHub Pages

De addon kan ook zonder eigen server draaien. `build.js` start de server in het geheugen, vraagt alle adressen op en schrijft de antwoorden als bestanden naar `dist/`. De workflow `.github/workflows/publiceren.yml` doet dat elke nacht en zet het resultaat op GitHub Pages.

1. Maak op github.com een **openbare** repository aan, bijvoorbeeld `nuvio-nl`, en zet deze map erin.
2. Kies in de repository **Settings → Pages → Source: GitHub Actions**.
3. Start in het tabblad **Actions** de workflow "Addon bouwen en publiceren" (*Run workflow*). Daarna draait hij elke nacht vanzelf.
4. Je adres wordt `https://<gebruikersnaam>.github.io/nuvio-nl/manifest.json`. De samenvoegpagina staat op `…/samenvoegen/`.

Verschillen met de live server:
- **Verversen:** de rijen worden één keer per nacht ververst in plaats van live.
- **Zoeken:** zoeken binnen deze addon werkt niet. Zoeken via andere addons blijft werken.
- **Openen in NPO Start/Videoland:** deze knop staat bij titels zonder IMDb-ID en bij films. Bij series met een IMDb-ID ontbreekt hij.
- **Mislukte bouw:** als NPO of Videoland vanaf de servers van GitHub niets teruggeeft, breekt de bouw af en blijft de vorige versie online.

Lokaal testen: `BASE_URL=http://localhost:8080 node build.js`. Serveer daarna `dist/` met een willekeurige webserver. Let op: onder Windows worden `:` in bestandsnamen vervangen door `_`.
