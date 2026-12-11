// Maakt een statische versie van de addon in ./dist voor GitHub Pages.
//
// Werkwijze: start de gewone server in dit proces, vraagt alle adressen op die
// Nuvio nodig heeft en schrijft de antwoorden weg als bestanden. GitHub Actions
// draait dit elke dag, zodat de rijen van NPO en Videoland actueel blijven.
//
//   BASE_URL=https://naam.github.io/repo node build.js
//
// Opties (omgevingsvariabelen):
//   BASE_URL     publiek adres van de site (verplicht voor werkende plaatjes)
//   MAX_SKIP     hoeveel titels per catalogus (standaard 500, per 100)
//   MAX_METAS    hoeveel losse titels zonder IMDb-ID een eigen pagina krijgen (standaard 600)

process.env.STATIC = "1";
const fs = require("fs");
const path = require("path");
const { server, flushImdbCache } = require("./server.js");
const { KAPTAIN_FILES } = require("./kaptain-nl");

const OUT = path.join(__dirname, "dist");
const MAX_SKIP = Number(process.env.MAX_SKIP) || 500;
const MAX_METAS = Number(process.env.MAX_METAS) || 600;
// Windows staat geen ":" in bestandsnamen toe; alleen voor lokaal testen.
const SAFE = process.platform === "win32" ? (p) => p.replace(/:/g, "_") : (p) => p;

let base;
let written = 0;

async function get(urlPath, { json = true } = {}) {
  const res = await fetch(base + urlPath.split("/").map(encodeURIComponent).join("/"));
  if (!res.ok) throw new Error(`${res.status} ${urlPath}`);
  return json ? res.json() : Buffer.from(await res.arrayBuffer());
}

function write(urlPath, body) {
  const file = path.join(OUT, SAFE(urlPath));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  written++;
}

async function save(urlPath, opts) {
  const body = await get(urlPath, opts);
  write(urlPath, body);
  return body;
}

async function pool(items, limit, fn) {
  let i = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (i < items.length) {
        const item = items[i++];
        try {
          await fn(item);
        } catch (e) {
          console.warn("  [overgeslagen]", e.message);
        }
      }
    })
  );
}

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  console.log("Basisadres:", process.env.BASE_URL || "(niet ingesteld)");

  // 1. Manifest
  const manifest = await save("/manifest.json");
  console.log(`Manifest: ${manifest.catalogs.length} catalogi`);

  // 2. Catalogi, met genre- en pagina-varianten
  const allMetas = new Map();
  let rowsWithItems = 0;
  for (const cat of manifest.catalogs) {
    const extraNames = (cat.extra || []).map((e) => e.name);
    const required = (cat.extra || []).filter((e) => e.isRequired);
    const genres = (cat.extra || []).find((e) => e.name === "genre")?.options || [];
    // Varianten van de "extra"-tekst in het adres, zoals Stremio/Nuvio ze opbouwen.
    const prefixes = [""];
    if (required.length) prefixes.push(required.map((e) => `${e.name}=${e.options[0]}`).join("&"));
    const variants = [];
    for (const p of prefixes) variants.push({ p, genre: null });
    for (const g of genres) variants.push({ p: `genre=${g}`, genre: g });

    let count = 0;
    for (const v of variants) {
      for (let skip = 0; skip < MAX_SKIP; skip += 100) {
        const parts = [v.p, skip ? `skip=${skip}` : ""].filter(Boolean).join("&");
        const urlPath = `/catalog/${cat.type}/${cat.id}${parts ? "/" + parts : ""}.json`;
        let body;
        try {
          body = await save(urlPath);
        } catch (e) {
          console.warn("  [fout]", e.message);
          break;
        }
        if (skip && extraNames.includes("skip") && v.p.startsWith("rij")) {
          // ook de volgorde skip&rij aanbieden
          write(`/catalog/${cat.type}/${cat.id}/skip=${skip}&${v.p}.json`, body);
        }
        for (const m of body.metas || []) if (!allMetas.has(m.id)) allMetas.set(m.id, m);
        if (!v.genre && !v.p) count += (body.metas || []).length;
        if ((body.metas || []).length < 100) break;
      }
    }
    if (count && cat.id.match(/^(npo|vl)-row-/)) rowsWithItems++;
    console.log(`  ${cat.id.padEnd(48)} ${count} titels`);
  }
  if (!rowsWithItems) throw new Error("Geen enkele NPO/Videoland-rij met titels: site onbereikbaar? Publicatie afgebroken.");

  // 3. Pagina's en "Openen in …"-knoppen voor titels zonder IMDb-ID
  const own = [...allMetas.values()].filter((m) => !m.id.startsWith("tt")).slice(0, MAX_METAS);
  console.log(`Titelpagina's: ${own.length} (van ${allMetas.size} titels; de rest via IMDb/Cinemeta)`);
  await pool(own, 4, async (m) => {
    const { meta } = await save(`/meta/${m.type}/${m.id}.json`);
    if (meta && Array.isArray(meta.videos) && meta.videos.length) {
      for (const v of meta.videos) await save(`/stream/${m.type}/${v.id}.json`);
    } else {
      await save(`/stream/${m.type}/${m.id}.json`);
    }
  });
  // Films met IMDb-ID: knop "Openen in NPO Start/Videoland" (series hebben per aflevering een ID, die kennen we niet).
  const ttMovies = [...allMetas.values()].filter((m) => m.id.startsWith("tt") && m.type === "movie");
  await pool(ttMovies, 6, (m) => save(`/stream/movie/${m.id}.json`));

  // 4. Collections, samenvoegpagina, startpagina, plaatjes
  await save("/collections/streamingdiensten.json", { json: false });
  await save("/collections/voetbal.json", { json: false });
  for (const name of [...Object.keys(KAPTAIN_FILES), "alles"])
    await save(`/collections/kaptain-nl/${name}.json`, { json: false });
  for (const f of fs.readdirSync(path.join(__dirname, "collections")))
    write(`/collections/${f}`, fs.readFileSync(path.join(__dirname, "collections", f)));
  const merge = await get("/samenvoegen", { json: false });
  write("/samenvoegen/index.html", merge);
  write("/samenvoegen.html", merge);
  write("/index.html", await get("/", { json: false }));
  for (const f of fs.readdirSync(path.join(__dirname, "assets")))
    if (/\.(png|gif)$/.test(f)) write(`/img/${f}`, fs.readFileSync(path.join(__dirname, "assets", f)));
  write("/.nojekyll", "");

  flushImdbCache();
  server.close();
  console.log(`Klaar: ${written} bestanden in dist/`);
  process.exit(0);
}

main().catch((e) => {
  console.error("MISLUKT:", e.message);
  process.exit(1);
});
