// NL Streaming Catalogus — Stremio-compatibele addon voor Nuvio.
// Haalt titels (series, films, programma's, documentaires, kids) op van NPO Start
// en de openbare titeloverzichten van Videoland. Alleen catalogus + metadata;
// "afspelen" opent de titel op de site van de aanbieder zelf.
// Geen dependencies nodig: Node 18+ (ingebouwde fetch).

const http = require("http");
const crypto = require("crypto");

const PORT = Number(process.env.PORT) || 7000;
// Vast publiek adres (bijv. https://naam.github.io/repo). Leeg = adres waarmee de pagina geopend wordt.
const BASE_URL = (process.env.BASE_URL || "").replace(/\/+$/, "");
// STATIC=1: manifest zonder zoekfunctie (statische hosting kan niet zoeken).
const STATIC = process.env.STATIC === "1";
const PAGE_SIZE = 100;
const ADDON_ID = "community.nl.streaming.catalog";
const UA = { "User-Agent": "Mozilla/5.0 (compatible; nl-streaming-catalog/1.0)" };

// ---------------------------------------------------------------- helpers

const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && hit.exp > Date.now()) return hit.val;
  if (hit && hit.pending) return hit.pending;
  const pending = fn()
    .then((val) => {
      cache.set(key, { val, exp: Date.now() + ttlMs });
      return val;
    })
    .catch((err) => {
      cache.delete(key);
      throw err;
    });
  cache.set(key, { pending, exp: 0 });
  return pending;
}

async function getText(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${res.status} bij ${url}`);
  return res.text();
}
async function getJson(url) {
  return JSON.parse(await getText(url));
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try {
        out[idx] = await fn(items[idx], idx);
      } catch (e) {
        console.warn("[warn]", e.message);
        out[idx] = null;
      }
    }
  });
  await Promise.all(workers);
  return out;
}

// Next.js App Router stuurt de paginadata mee als self.__next_f.push([1,"..."]) chunks.
function nextFlight(html) {
  let s = "";
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) {
    try {
      s += JSON.parse('"' + m[1] + '"');
    } catch {}
  }
  return s;
}

// Leest een JSON-object/array dat op positie `start` begint (gebalanceerde haakjes).
function readJsonAt(s, start) {
  const open = s[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inStr = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === open || c === "{" || c === "[") depth++;
    else if (c === close || c === "}" || c === "]") {
      depth--;
      if (depth === 0) return JSON.parse(s.slice(start, i + 1));
    }
  }
  throw new Error("Onvolledige JSON");
}

const toDate = (unix) => (unix ? new Date(unix * 1000).toISOString() : undefined);
const year = (unix) => (unix ? String(new Date(unix * 1000).getFullYear()) : undefined);

function paginate(list, extra) {
  const skip = Number(extra.skip) || 0;
  return list.slice(skip, skip + PAGE_SIZE);
}

// ---------------------------------------------------------------- NPO Start

const NPO = "https://npo.nl/start";
const NPO_API = `${NPO}/api/domain`;
// Anoniem bezoekers-ID in hetzelfde formaat als de website zelf aanmaakt.
const PARTY_ID = `1:${Date.now().toString(36)}:${crypto.randomBytes(16).toString("hex")}`;

const NPO_CATALOGS = [
  { id: "npo-series", name: "NPO Start · Series", category: "series", type: "series" },
  { id: "npo-films", name: "NPO Start · Films", category: "films", type: "movie" },
  { id: "npo-programmas", name: "NPO Start · Programma's", category: "programmas", type: "series" },
  { id: "npo-documentaires", name: "NPO Start · Documentaires", category: "documentaires", type: "series" },
  { id: "npo-kids", name: "NPO Start · Kids", category: "jeugd", type: "series" },
];

function npoImage(images, roles) {
  if (!Array.isArray(images)) return undefined;
  for (const r of roles) {
    const img = images.find((i) => i.role === r);
    if (img) return img.url;
  }
  return images[0]?.url;
}

function npoSynopsis(s) {
  if (!s) return undefined;
  if (typeof s === "string") return s;
  return s.long || s.short || s.brief || undefined;
}

function npoGenres(genres) {
  if (!Array.isArray(genres)) return undefined;
  const names = new Set();
  for (const g of genres) {
    if (g.name) names.add(g.name);
    for (const s of g.secondaries || []) if (s.name) names.add(s.name);
  }
  return [...names];
}

// SERIES-items → serie, PROGRAM-items (films, losse docs) → movie.
function npoItemToMeta(item, kind) {
  const isProgram = kind === "PROGRAM";
  return {
    website: isProgram ? npoProgramUrl(item) : `${NPO}/serie/${item.slug}`,
    id: isProgram ? `npo:p:${item.slug}` : `npo:s:${item.slug}`,
    type: isProgram ? "movie" : "series",
    name: item.title,
    poster: npoImage(item.images, ["portrait", "collection_item", "default"]),
    posterShape: "poster",
    background: npoImage(item.images, ["default", "header", "collection_item"]),
    description: npoSynopsis(item.synopsis),
    genres: npoGenres(item.genres),
    releaseInfo: year(item.firstBroadcastDate),
  };
}

// category "" = de NPO Start-homepage zelf.
async function npoCategoryCollections(category) {
  return cached(`npo-cat:${category}`, 6 * 3600e3, async () => {
    const flight = nextFlight(await getText(category ? `${NPO}/categorie/${category}` : NPO));
    const i = flight.indexOf('"collections":[');
    if (i < 0) return [];
    return readJsonAt(flight, i + '"collections":'.length).filter(
      (c) => c.type === "SERIES" || c.type === "PROGRAM"
    );
  });
}

async function npoCollection(col) {
  return cached(`npo-col:${col.collectionId}`, 3600e3, async () => {
    const u = new URL(`${NPO_API}/page-collection`);
    u.search = new URLSearchParams({
      collectionId: col.collectionId,
      collectionType: col.type,
      includePremiumContent: "true",
      layoutType: "PAGE",
      partyId: PARTY_ID,
    });
    const j = await getJson(u);
    return {
      collectionId: col.collectionId,
      kind: col.type,
      title: (j.title || "").trim(),
      metas: (j.items || []).filter((x) => x.slug).map((x) => npoItemToMeta(x, col.type)),
    };
  });
}

// Alle rijen van een categoriepagina, met de rijtitels als "genre"-filter.
async function npoCategory(category) {
  return cached(`npo-full:${category}`, 3600e3, async () => {
    const cols = await npoCategoryCollections(category);
    const rows = (await mapLimit(cols, 6, npoCollection)).filter(Boolean);
    return rows.filter((r) => r.metas.length);
  });
}

function dedupe(metas) {
  const seen = new Set();
  return metas.filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)));
}

async function npoSearch(query, type) {
  // "broadcasts" = losse uitzendingen/films, "series" = series en programma's.
  const searchType = type === "movie" ? "broadcasts" : "series";
  const u = new URL(`${NPO_API}/search-collection-items`);
  u.search = new URLSearchParams({
    searchType,
    searchQuery: query,
    subscriptionType: "anonymous",
    includePremiumContent: "true",
    partyId: PARTY_ID,
  });
  const j = await getJson(u);
  return (j.items || [])
    .filter((x) => x.slug)
    .map((x) => npoItemToMeta(x, searchType === "broadcasts" ? "PROGRAM" : "SERIES"));
}

async function npoCatalog(def, extra) {
  if (extra.search) return npoSearch(extra.search, def.type);
  const rows = await npoCategory(def.category);
  const picked = extra.genre ? rows.filter((r) => r.title === extra.genre) : rows;
  return paginate(dedupe(picked.flatMap((r) => r.metas)), extra);
}

async function npoSeriesMeta(slug) {
  return cached(`npo-meta-s:${slug}`, 3600e3, async () => {
    const [detail, seasons] = await Promise.all([
      getJson(`${NPO_API}/series-detail?slug=${encodeURIComponent(slug)}`),
      getJson(`${NPO_API}/series-seasons?slug=${encodeURIComponent(slug)}`).catch(() => []),
    ]);
    const list = Array.isArray(seasons) ? seasons.slice(0, 15) : [];
    const perSeason = await mapLimit(list, 4, (s) =>
      getJson(`${NPO_API}/programs-by-season?guid=${s.guid}`)
    );
    const videos = [];
    list.forEach((season, si) => {
      const seasonNr = parseInt(season.seasonKey, 10) || list.length - si;
      (perSeason[si] || []).forEach((ep, ei) => {
        videos.push({
          id: `npo:e:${slug}:${season.slug}:${ep.slug}`,
          title: ep.title,
          season: seasonNr,
          episode: parseInt(ep.programKey, 10) || ei + 1,
          released: toDate(ep.firstBroadcastDate) || new Date(0).toISOString(),
          thumbnail: npoImage(ep.images, ["default", "header", "collection_item"]),
          overview: npoSynopsis(ep.synopsis),
        });
      });
    });
    const meta = npoItemToMeta(detail, "SERIES");
    return {
      ...meta,
      description: npoSynopsis(detail.synopsis) || meta.description,
      videos,
      website: `${NPO}/serie/${slug}`,
      links: [{ name: "NPO Start", category: "Bekijk op", url: `${NPO}/serie/${slug}` }],
    };
  });
}

async function npoProgramDetail(slug) {
  return cached(`npo-meta-p:${slug}`, 3600e3, () =>
    getJson(`${NPO_API}/program-detail?slug=${encodeURIComponent(slug)}`)
  );
}

function npoProgramUrl(p) {
  if (p.series?.slug && p.season?.slug)
    return `${NPO}/serie/${p.series.slug}/${p.season.slug}/${p.slug}/afspelen`;
  return `${NPO}/zoeken?zoekTerm=${encodeURIComponent(p.title || p.slug)}`;
}

async function npoProgramMeta(slug) {
  const p = await npoProgramDetail(slug);
  const url = npoProgramUrl(p);
  return {
    ...npoItemToMeta(p, "PROGRAM"),
    runtime: p.durationInSeconds ? `${Math.round(p.durationInSeconds / 60)} min` : undefined,
    website: url,
    links: [{ name: "NPO Start", category: "Bekijk op", url }],
  };
}

// ---------------------------------------------------------------- Videoland

const VL_SITE = "https://www.videoland.com";
const VL_APP = "https://v2.videoland.com";
// Openbare overzichtspagina's met titelrijen (Top 10, nieuw, enz.).
const VL_PAGES = [`${VL_SITE}/nl/ons-aanbod/`, `${VL_SITE}/nl/`];

function vlIdFromUrl(url) {
  const m = /\/([a-z0-9-]+)-p_(\d+)/.exec(url || "");
  return m ? { slug: m[1], pid: m[2] } : null;
}

async function vlRows() {
  return cached("vl-rows", 3 * 3600e3, async () => {
    const rows = new Map();
    for (const page of VL_PAGES) {
      let flight;
      try {
        flight = nextFlight(await getText(page));
      } catch (e) {
        console.warn("[warn] Videoland:", e.message);
        continue;
      }
      for (const m of flight.matchAll(/"content-block-\d+",\{/g)) {
        let props;
        try {
          props = readJsonAt(flight, m.index + m[0].length - 1);
        } catch {
          continue;
        }
        if (!Array.isArray(props.collection)) continue;
        const title = (props.title || "Videoland").trim();
        const metas = props.collection
          .map((c) => {
            const ids = vlIdFromUrl(c.url);
            if (!ids) return null;
            return {
              id: `vl:${ids.pid}:${ids.slug}`,
              type: "series",
              website: `${VL_APP}/${ids.slug}-p_${ids.pid}`,
              name: c.name || c.image?.alt,
              poster: c.image?.src?.replace(/f=\d+x\d+/, "f=710x1060"),
              posterShape: "poster",
              genres: [title],
            };
          })
          .filter(Boolean);
        if (!metas.length) continue;
        const existing = rows.get(title) || [];
        rows.set(title, dedupe([...existing, ...metas]));
      }
    }
    return [...rows.entries()].map(([title, metas]) => ({ title, metas }));
  });
}

async function vlCatalog(extra) {
  const rows = await vlRows();
  let all = dedupe(
    (extra.genre ? rows.filter((r) => r.title === extra.genre) : rows).flatMap((r) => r.metas)
  );
  if (extra.search) {
    const q = extra.search.toLowerCase();
    all = dedupe(rows.flatMap((r) => r.metas)).filter((m) => m.name?.toLowerCase().includes(q));
  }
  return paginate(all, extra);
}

function htmlMeta(html, key) {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)="${key}"[^>]+content="([^"]*)"|<meta[^>]+content="([^"]*)"[^>]+(?:property|name)="${key}"`,
    "i"
  );
  const m = re.exec(html);
  const v = m && (m[1] ?? m[2]);
  return v
    ? v.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'")
    : undefined;
}

async function vlMeta(pid, slug) {
  return cached(`vl-meta:${pid}`, 6 * 3600e3, async () => {
    const url = `${VL_APP}/${slug}-p_${pid}`;
    const fromCatalog = (await vlRows().catch(() => []))
      .flatMap((r) => r.metas)
      .find((m) => m.id === `vl:${pid}:${slug}`);
    let html = "";
    try {
      html = await getText(url);
    } catch (e) {
      console.warn("[warn] Videoland meta:", e.message);
    }
    let ld = {};
    for (const m of html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)) {
      try {
        const j = JSON.parse(m[1]);
        if (j["@type"] !== "BreadcrumbList") ld = { ...j, ...ld };
      } catch {}
    }
    const ldImage = typeof ld.image === "string" ? ld.image : ld.image?.url;
    const title = (htmlMeta(html, "og:title") || ld.name || "").replace(/\s*\|\s*Videoland\s*$/i, "");
    return {
      id: `vl:${pid}:${slug}`,
      type: "series",
      name: title || fromCatalog?.name || slug.replace(/-/g, " "),
      poster: fromCatalog?.poster,
      posterShape: "poster",
      background: htmlMeta(html, "og:image") || ldImage,
      // Neem de uitgebreidste beschrijving die de pagina aanbiedt.
      description: [htmlMeta(html, "og:description"), htmlMeta(html, "description"), ld.description]
        .filter(Boolean)
        .sort((a, b) => b.length - a.length)[0],
      genres: fromCatalog?.genres,
      website: url,
      links: [{ name: "Videoland", category: "Bekijk op", url }],
    };
  });
}

// ---------------------------------------------------------------- IMDb-koppeling
// Stream-addons zoals AIOStreams (met TorBox e.d.) werken met IMDb-ID's (tt…).
// Daarom zoeken we elke titel op bij IMDb en geven we in de catalogus het IMDb-ID
// terug als dat gevonden is. Nuvio haalt dan zelf de metadata op (Cinemeta/TMDB)
// en vraagt streams op bij AIOStreams. Zonder match blijft het eigen ID staan.

const fs = require("fs");
const pathMod = require("path");

const MAP_IMDB = process.env.MAP_IMDB !== "0";
const OVERRIDES_FILE = pathMod.join(__dirname, "imdb-overrides.json");
const IMDB_CACHE_FILE = pathMod.join(__dirname, "imdb-cache.json");
const IMDB_TTL = 7 * 24 * 3600e3;

function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

// Handmatige correcties: { "npo:s:wie-is-de-mol": "tt0457544", "npo:p:iets": null }
// (null = nooit koppelen). Wordt bij elke aanvraag opnieuw gelezen als het bestand wijzigt.
let overrides = {};
let overridesMtime = 0;
function getOverrides() {
  try {
    const m = fs.statSync(OVERRIDES_FILE).mtimeMs;
    if (m !== overridesMtime) {
      overrides = readJsonFile(OVERRIDES_FILE);
      overridesMtime = m;
    }
  } catch {
    overrides = {};
  }
  return overrides;
}

const imdbCache = readJsonFile(IMDB_CACHE_FILE); // key -> { id: "tt…"|null, t: timestamp }
let saveTimer = null;
function flushImdbCache() {
  clearTimeout(saveTimer);
  fs.writeFileSync(IMDB_CACHE_FILE, JSON.stringify(imdbCache));
}
function saveImdbCache() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFile(IMDB_CACHE_FILE, JSON.stringify(imdbCache), () => {});
  }, 2000);
}

// IMDb-ID → pagina bij NPO/Videoland, voor de knop "Openen in NPO Start/Videoland".
const imdbToSite = new Map();

function norm(s) {
  return (s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " en ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const SERIES_KINDS = new Set(["tvSeries", "tvMiniSeries"]);
const MOVIE_KINDS = new Set(["movie", "tvMovie", "tvSpecial", "video", "short"]);

async function imdbCandidates(name, type) {
  const q = norm(name);
  const kinds = type === "movie" ? MOVIE_KINDS : SERIES_KINDS;
  try {
    const key = q.replace(/ /g, "_");
    const url = `https://v2.sg.media-imdb.com/suggestion/${encodeURIComponent(key[0])}/${encodeURIComponent(key)}.json`;
    // Bij "te veel verzoeken" (429) even wachten en opnieuw proberen; lukt het niet,
    // dan niets onthouden (fout doorgeven) zodat het de volgende keer opnieuw geprobeerd wordt.
    let j;
    for (let attempt = 0; ; attempt++) {
      try {
        j = await getJson(url);
        break;
      } catch (e) {
        if (!/429/.test(e.message)) throw e;
        if (attempt >= 4) throw Object.assign(e, { retryLater: true });
        await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
      }
    }
    const list = (j.d || [])
      .filter((x) => /^tt\d+$/.test(x.id) && kinds.has(x.qid))
      .map((x) => ({ id: x.id, name: x.l, year: x.y }));
    if (list.length) return list;
  } catch (e) {
    if (e.retryLater) throw e;
    console.warn("[warn] IMDb-zoeken:", e.message);
  }
  // Reserve: Cinemeta (de standaard metadata-addon van Stremio).
  try {
    const j = await getJson(
      `https://v3-cinemeta.strem.io/catalog/${type === "movie" ? "movie" : "series"}/top/search=${encodeURIComponent(q)}.json`
    );
    return (j.metas || []).map((m) => ({
      id: m.imdb_id || m.id,
      name: m.name,
      year: parseInt(m.releaseInfo || m.year, 10) || undefined,
    }));
  } catch {
    return [];
  }
}

// Hoe goed lijkt de IMDb-titel op onze titel? (0..1, op basis van woorden)
function similarity(a, b) {
  const A = new Set(norm(a).split(" ").filter(Boolean));
  const B = new Set(norm(b).split(" ").filter(Boolean));
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common / Math.min(A.size, B.size); // 1 = de ene titel zit helemaal in de andere
}

// Productieland volgens Cinemeta (gebruikt als controle bij twijfelgevallen).
async function imdbCountry(tt, type) {
  try {
    const j = await getJson(`https://v3-cinemeta.strem.io/meta/${type === "movie" ? "movie" : "series"}/${tt}.json`);
    return j.meta?.country || "";
  } catch {
    return "";
  }
}
const isLowlands = (country) => /netherlands|nederland|belgium|belgi/i.test(country);

// Regels (het jaar bij NPO is het UITZENDjaar, niet het productiejaar):
//  1. IMDb-titels die pas ná de uitzending uitkomen vallen af.
//  2. Exact dezelfde titel → die (bij één los woord, zoals "Jason", alleen als het
//     een Nederlandse/Belgische productie is: zulke titels zijn te algemeen).
//  3. Titel lijkt er duidelijk op ("Flikken Rotterdam" ↔ "Flikken Rotterdam") → die.
//  4. Anders de beste IMDb-hit, maar alleen als het een NL/BE-productie is. IMDb vindt
//     Nederlandse titels namelijk via hun alternatieve titel ("Het Gouden Uur" →
//     "The Golden Hour"), terwijl losse woordtreffers meestal buitenlands zijn.
async function pickMatch(cands, name, year, type) {
  if (year) cands = cands.filter((c) => !c.year || c.year <= year + 1);
  if (!cands.length) return null;
  const q = norm(name);
  const oneWord = !q.includes(" ");
  const exact = cands.find((c) => norm(c.name) === q);
  if (exact && (!oneWord || isLowlands(await imdbCountry(exact.id, type)))) return exact;
  const similar = cands
    .slice(0, 3)
    .find(
      (c) =>
        similarity(c.name, name) >= 0.75 &&
        Math.abs(norm(c.name).split(" ").length - q.split(" ").length) <= 2
    );
  if (similar && !oneWord) return similar;
  const top = cands[0];
  if (top !== exact && isLowlands(await imdbCountry(top.id, type))) return top;
  return null;
}

async function resolveImdb(meta) {
  const ov = getOverrides();
  if (meta.id in ov) return ov[meta.id];
  const hit = imdbCache[meta.id];
  if (hit && Date.now() - hit.t < IMDB_TTL) return hit.id;
  const year = parseInt(meta.releaseInfo, 10) || undefined;
  const match = await pickMatch(await imdbCandidates(meta.name, meta.type), meta.name, year, meta.type);
  imdbCache[meta.id] = { id: match ? match.id : null, t: Date.now() };
  saveImdbCache();
  return match ? match.id : null;
}

async function withImdbIds(metas) {
  if (!MAP_IMDB) return metas;
  return mapLimit(metas, STATIC ? 3 : 8, async (m) => {
    const tt = await resolveImdb(m).catch(() => null);
    if (!tt) return m;
    const site = m.id.startsWith("vl:") ? "Videoland" : "NPO Start";
    if (m.website) imdbToSite.set(tt, { name: site, url: m.website });
    return { ...m, id: tt, imdb_id: tt };
  }).then((list) => list.filter(Boolean));
}

// ---------------------------------------------------------------- rijen per dienst
// Elke rij van de NPO Start-homepage en van Videoland wordt een eigen catalogus,
// in dezelfde volgorde en met dezelfde titel als op de site. Ze hebben een
// verplichte extra ("rij"), zodat Nuvio ze niet los op het startscherm zet:
// ze zijn bedoeld voor de collection-mappen NPO Start en Videoland.

const slug = (s) => norm(s).replace(/ /g, "-").slice(0, 60) || "rij";

// De NPO Start-homepage haalt zijn rijen op via de "recommendation"-API.
async function npoHomeRows() {
  const rows = await cached("npo-home", 3600e3, async () => {
    const q = (o) => new URLSearchParams({ includePremiumContent: "true", partyId: PARTY_ID, ...o });
    const layout = await getJson(
      `${NPO_API}/recommendation-layout?${q({ layoutId: "home", layoutType: "RECOMMENDATION" })}`
    );
    const cols = (layout.collections || []).filter((c) => c.type === "SERIES" || c.type === "PROGRAM");
    const list = await mapLimit(cols, 6, async (c, i) => {
      const j = await getJson(
        `${NPO_API}/recommendation-collection?${q({
          collectionId: c.collectionId,
          collectionIndex: String(i + 1),
          collectionType: c.type,
          layoutType: "RECOMMENDATION",
        })}`
      );
      return {
        collectionId: c.collectionId,
        kind: c.type,
        title: (j.title || "").trim(),
        metas: (j.items || []).filter((x) => x.slug).map((x) => npoItemToMeta(x, c.type)),
      };
    });
    return list.filter((r) => r && r.metas.length);
  });
  const seen = new Set();
  return rows
    .filter((r) => r.title && !seen.has(r.title) && seen.add(r.title))
    .map((r) => ({
      id: `npo-row-${r.collectionId}`,
      type: r.kind === "PROGRAM" ? "movie" : "series",
      name: r.title,
      metas: r.metas,
    }));
}

async function vlHomeRows() {
  const rows = await vlRows();
  return rows.filter((r) => !/podcast/i.test(r.title)).map((r) => ({ id: `vl-row-${slug(r.title)}`, type: "series", name: r.title, metas: r.metas }));
}

async function serviceRows() {
  const [npo, vl] = await Promise.all([
    npoHomeRows().catch(() => []),
    vlHomeRows().catch(() => []),
  ]);
  return { npo, vl };
}

// ---------------------------------------------------------------- Nuvio-collection
// Bouwt de collection "Streamingdiensten" met landscape-tegels voor NPO Start en
// Videoland. Bij selectie speelt een bewegend logo, en bij openen zie je de rijen
// van de dienst zelf, onder elkaar zoals op de site.

// Opzet zoals Kaptain's "Streaming Services"-collection:
//  - landscape-tegel zonder titel, met kaart (coverImageUrl) en bewegende focus (focusGifUrl)
//  - in de map: merklogo (titleLogoUrl) over een achtergrond (heroBackdropUrl)
//  - bronnen: eerst de rijen zoals op de site zelf, daarna de volledige catalogus met
//    IMDb/TMDB-ID's (Videoland via de addon "Streaming Catalogs", NPO via TMDB),
//    zodat AIOStreams/TorBox overal streams voor kan zoeken.
const STREAMING_CATALOGS_ID = "pw.ers.netflix-catalog";
// Eén configuratie (land NL, alle diensten die hier bestaan) voor alle collections.
const { kaptainNL, KAPTAIN_FILES, SC_URL: STREAMING_CATALOGS_URL } = require("./kaptain-nl");

async function nlCollections(baseUrl, name) {
  const own = (await streamingCollection(baseUrl))[0].folders;
  return kaptainNL(name, own);
}

async function streamingCollection(baseUrl) {
  const { npo, vl } = await serviceRows();
  const ownRow = (r) => ({ provider: "addon", addonId: ADDON_ID, type: r.type, catalogId: r.id, genre: "" });
  const scRow = (type) => ({ provider: "addon", addonId: STREAMING_CATALOGS_ID, type, catalogId: "vil", genre: "" });
  const tmdbRow = (title, mediaType) => ({
    provider: "tmdb",
    tmdbSourceType: "DISCOVER",
    title,
    mediaType,
    sortBy: "popularity.desc",
    filters: { withWatchProviders: "360|1986", watchRegion: "NL" },
  });

  const folder = (id, title, sources) => ({
    id: `folder-${id}`,
    title,
    hideTitle: true,
    tileShape: "LANDSCAPE",
    coverImageUrl: `${baseUrl}/img/${id}.png`,
    focusGifUrl: `${baseUrl}/img/${id}.gif`,
    focusGifEnabled: true,
    titleLogoUrl: `${baseUrl}/img/${id}-logo.png`,
    heroBackdropUrl: `${baseUrl}/img/${id}-backdrop.png`,
    sources,
    // Oudere Nuvio-versies lezen alleen catalogSources (alleen addon-bronnen).
    catalogSources: sources
      .filter((s) => s.provider === "addon")
      .map(({ addonId, type, catalogId }) => ({ addonId, type, catalogId })),
  });

  return [
    {
      id: "collection-nl-streaming",
      title: "Nederlandse Streamingdiensten",
      pinToTop: true,
      viewMode: "FOLLOW_LAYOUT",
      showAllTab: true,
      focusGlowEnabled: true,
      folders: [
        folder("npo-start", "NPO Start", [
          ...npo.map(ownRow),
          tmdbRow("Alle series op NPO Start", "TV"),
          tmdbRow("Alle films op NPO Start", "MOVIE"),
        ]),
        folder("videoland", "Videoland", [
          ...vl.map(ownRow),
          scRow("series"),
          scRow("movie"),
        ]),
      ],
    },
  ];
}

// Collection "Europees voetbal": alleen tegels, de mappen vul je zelf in Nuvio.
const FOOTBALL = [
  ["ucl", "Champions League"],
  ["uel", "Europa League"],
  ["uecl", "Conference League"],
  ["ere", "Eredivisie"],
  ["epl", "Premier League"],
  ["laliga", "LaLiga"],
  ["bundesliga", "Bundesliga"],
  ["seriea", "Serie A"],
  ["ligue1", "Ligue 1"],
  ["liganos", "Liga Portugal"],
  ["belgie", "Jupiler Pro League"],
  ["schotland", "Scottish Premiership"],
  ["turkije", "Süper Lig"],
];

function footballCollection(baseUrl) {
  const have = (f) => fs.existsSync(pathMod.join(__dirname, "assets", f));
  return [
    {
      id: "collection-europees-voetbal",
      title: "Europees voetbal",
      pinToTop: false,
      viewMode: "FOLLOW_LAYOUT",
      showAllTab: false,
      focusGlowEnabled: true,
      folders: FOOTBALL.filter(([k]) => have(`lg-${k}.png`)).map(([k, title]) => ({
        id: `folder-voetbal-${k}`,
        title,
        hideTitle: true,
        tileShape: "LANDSCAPE",
        coverImageUrl: `${baseUrl}/img/lg-${k}.png`,
        focusGifUrl: `${baseUrl}/img/lg-${k}.gif`,
        focusGifEnabled: true,
        titleLogoUrl: `${baseUrl}/img/lg-${k}-logo.png`,
        heroBackdropUrl: `${baseUrl}/img/lg-${k}-backdrop.png`,
        sources: [],
        catalogSources: [],
      })),
    },
  ];
}

// ---------------------------------------------------------------- manifest

async function buildManifest() {
  return cached("manifest", 6 * 3600e3, async () => {
    const npoGenres = await Promise.all(
      NPO_CATALOGS.map((c) =>
        npoCategory(c.category)
          .then((rows) => [...new Set(rows.map((r) => r.title).filter(Boolean))])
          .catch(() => [])
      )
    );
    const vlGenres = await vlRows()
      .then((rows) => rows.map((r) => r.title))
      .catch(() => []);

    const { npo: npoRows, vl: vlRowsList } = await serviceRows();
    const rowCatalogs = [...npoRows, ...vlRowsList].map((r) => ({
      type: r.type,
      id: r.id,
      name: r.name,
      extra: [
        { name: "rij", isRequired: true, options: ["ja"] },
        { name: "skip", isRequired: false },
      ],
    }));

    const extra = (options) => [
      ...(STATIC ? [] : [{ name: "search", isRequired: false }]),
      { name: "genre", isRequired: false, ...(options.length ? { options } : {}) },
      { name: "skip", isRequired: false },
    ];

    return {
      id: ADDON_ID,
      version: "1.0.0",
      name: "NL Streaming Catalogus",
      description:
        "Series, films, programma's, documentaires en kids-titels van NPO Start en Videoland. " +
        "Afspelen opent de titel bij de aanbieder zelf.",
      logo: "https://upload.wikimedia.org/wikipedia/commons/thumb/2/20/Flag_of_the_Netherlands.svg/320px-Flag_of_the_Netherlands.svg.png",
      resources: ["catalog", "meta", "stream"],
      types: ["series", "movie"],
      idPrefixes: ["npo:", "vl:", ...(MAP_IMDB ? ["tt"] : [])],
      catalogs: [
        ...NPO_CATALOGS.map((c, i) => ({
          type: c.type,
          id: c.id,
          name: c.name,
          extra: extra(npoGenres[i]),
        })),
        { type: "series", id: "videoland", name: "Videoland", extra: extra(vlGenres) },
        ...rowCatalogs,
      ],
      behaviorHints: { configurable: false },
    };
  });
}

// ---------------------------------------------------------------- handlers

async function handleCatalog(type, id, extra) {
  const npoDef = NPO_CATALOGS.find((c) => c.id === id);
  if (npoDef) return { metas: await withImdbIds(await npoCatalog(npoDef, extra)) };
  if (id === "videoland") return { metas: await withImdbIds(await vlCatalog(extra)) };
  if (id.startsWith("npo-row-") || id.startsWith("vl-row-")) {
    const { npo, vl } = await serviceRows();
    const row = [...npo, ...vl].find((r) => r.id === id);
    return { metas: row ? await withImdbIds(paginate(row.metas, extra)) : [] };
  }
  return { metas: [] };
}

async function handleMeta(type, id) {
  const [src, kind, ...rest] = id.split(":");
  if (src === "npo" && kind === "s") return { meta: await npoSeriesMeta(rest.join(":")) };
  if (src === "npo" && kind === "p") return { meta: await npoProgramMeta(rest.join(":")) };
  if (src === "vl") return { meta: await vlMeta(kind, rest.join(":")) };
  return { meta: null };
}

async function handleStream(type, id) {
  const [src, kind, ...rest] = id.split(":");
  let url;
  let name;
  if (src.startsWith("tt")) {
    // Gekoppelde titel: de echte streams komen van AIOStreams; wij voegen alleen
    // een knop toe om de titel bij de aanbieder te openen (als we hem kennen).
    const site = imdbToSite.get(src);
    if (!site) return { streams: [] };
    name = site.name;
    url = site.url;
  } else if (src === "npo") {
    name = "NPO Start";
    if (kind === "e") {
      const [series, season, ep] = rest;
      url = `${NPO}/serie/${series}/${season}/${ep}/afspelen`;
    } else if (kind === "p") {
      url = npoProgramUrl(await npoProgramDetail(rest.join(":")));
    } else if (kind === "s") {
      url = `${NPO}/serie/${rest.join(":")}`;
    }
  } else if (src === "vl") {
    name = "Videoland";
    url = `${VL_APP}/${rest.join(":")}-p_${kind}`;
  }
  if (!url) return { streams: [] };
  return {
    streams: [{ name, title: `Openen in ${name}`, externalUrl: url }],
  };
}

// ---------------------------------------------------------------- HTTP

function parseExtra(str) {
  const out = {};
  if (!str) return out;
  for (const [k, v] of new URLSearchParams(str)) out[k] = v;
  return out;
}

function send(res, status, body, maxAge = 3600) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Cache-Control": `max-age=${maxAge}`,
  });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  try {
    if (req.method === "OPTIONS") return send(res, 204, {});
    if (path === "/" || path === "/manifest.json") {
      if (path === "/") {
        const host = (BASE_URL || `http://${req.headers.host}`).replace(/^https?:\/\//, "");
        const proto = BASE_URL.startsWith("https") ? "https" : "http";
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(
          `<h1>NL Streaming Catalogus</h1><p>Voeg deze URL toe in Nuvio (Instellingen → Addons):</p>` +
            `<pre>${proto}://${host}/manifest.json</pre><p><a href="stremio://${host}/manifest.json">Installeer in Stremio</a></p>` +
            `<h2>Nuvio-collections</h2><p>Open, kopieer alles en plak in Nuvio → Collections → Importeren:</p><ul>` +
            `<li><a href="/collections/streamingdiensten.json"><b>Nederlandse Streamingdiensten</b></a>: NPO Start en Videoland als logo-tegels (opzet zoals Kaptain's Streaming Services)</li>` +
            `</ul><p>Nodig voor de volledige Videoland-catalogus: de addon <b>Streaming Catalogs</b> met Videoland:</p>` +
            `<pre>${STREAMING_CATALOGS_URL}</pre>` +
            `<p><a href="/samenvoegen"><b>Samenvoegen</b></a>: Kaptain's collections in NL-versie toevoegen aan wat je al hebt.</p><ul>` +
            `<li><a href="/collections/nuvio-collections-tmdb.json">NPO Start + Videoland via TMDB</a> (aanbevolen voor AIOStreams/TorBox)</li>` +
            `<li><a href="/collections/nuvio-collections-addon.json">Catalogi van deze addon</a> (alle NPO-titels)</li>` +
            `<li><a href="/collections/nuvio-collections-alles.json">Beide</a></li></ul>`
        );
      }
      return send(res, 200, await buildManifest());
    }
    let m;
    const baseUrl = BASE_URL || `http://${req.headers.host}`;

    // Collection "Streamingdiensten" (live opgebouwd uit de rijen van NPO/Videoland).
    if (path === "/collections/streamingdiensten.json") {
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
      });
      return res.end(JSON.stringify(await streamingCollection(baseUrl), null, 2));
    }

    if (path === "/collections/voetbal.json") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Access-Control-Allow-Origin": "*" });
      return res.end(JSON.stringify(footballCollection(baseUrl), null, 2));
    }

    // NL-versies van Kaptain's collections (alleen aanbod dat in Nederland te streamen is).
    if ((m = /^\/collections\/kaptain-nl\/([a-z_]+)\.json$/.exec(path))) {
      if (m[1] !== "alles" && !KAPTAIN_FILES[m[1]]) return send(res, 404, { error: "Onbekend" }, 0);
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Access-Control-Allow-Origin": "*" });
      return res.end(JSON.stringify(await nlCollections(baseUrl, m[1])));
    }

    // Tegel-afbeeldingen (PNG/GIF) en de bron-logo's.
    if ((m = /^\/img\/((?:src\/)?[a-z0-9-]+\.(png|gif|svg))$/.exec(path))) {
      const types = { png: "image/png", gif: "image/gif", svg: "image/svg+xml" };
      try {
        const body = fs.readFileSync(pathMod.join(__dirname, "assets", m[1]));
        res.writeHead(200, {
          "Content-Type": types[m[2]],
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "max-age=86400",
        });
        return res.end(body);
      } catch {
        return send(res, 404, { error: "Afbeelding niet gevonden" }, 0);
      }
    }

    // Pagina om je bestaande Nuvio-collections samen te voegen met NPO Start/Videoland.
    if (path === "/samenvoegen") {
      const ours = JSON.stringify({
        own: await streamingCollection(baseUrl),
        nl: await nlCollections(baseUrl, "alles"),
        names: KAPTAIN_FILES,
        extra: { voetbal: footballCollection(baseUrl) },
        scUrl: STREAMING_CATALOGS_URL,
      }).replace(/</g, "\\u003c");
      const html = fs
        .readFileSync(pathMod.join(__dirname, "tools", "samenvoegen.html"), "utf8")
        .replace("/*__OURS__*/ null", ours);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(html);
    }

    // Hulppagina die de tegels tekent (alleen vanaf deze pc te gebruiken).
    const fromThisPc = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
    if (path === "/tools/make-art.html" && fromThisPc) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(fs.readFileSync(pathMod.join(__dirname, "tools", "make-art.html")));
    }
    if (path === "/tools/save" && req.method === "POST" && fromThisPc) {
      const name = new URL(req.url, "http://x").searchParams.get("name") || "";
      if (!/^[a-z0-9-]+\.(png|gif)$/.test(name)) return send(res, 400, { error: "Ongeldige naam" }, 0);
      const chunks = [];
      for await (const c of req) chunks.push(c);
      fs.writeFileSync(pathMod.join(__dirname, "assets", name), Buffer.concat(chunks));
      return send(res, 200, { ok: true, name, bytes: Buffer.concat(chunks).length }, 0);
    }

    // Nuvio-collections (JSON om te kopiëren en in Nuvio te plakken).
    if ((m = /^\/collections\/(nuvio-collections-[a-z]+\.json)$/.exec(path))) {
      try {
        const body = fs.readFileSync(pathMod.join(__dirname, "collections", m[1]), "utf8");
        res.writeHead(200, {
          "Content-Type": "text/plain; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
        });
        return res.end(body);
      } catch {
        return send(res, 404, { error: "Draai eerst: node make-collections.js" }, 0);
      }
    }
    if ((m = /^\/catalog\/([^/]+)\/([^/]+?)(?:\/(.+))?\.json$/.exec(path)))
      return send(res, 200, await handleCatalog(m[1], m[2], parseExtra(m[3])));
    if ((m = /^\/meta\/([^/]+)\/(.+)\.json$/.exec(path)))
      return send(res, 200, await handleMeta(m[1], m[2]));
    if ((m = /^\/stream\/([^/]+)\/(.+)\.json$/.exec(path)))
      return send(res, 200, await handleStream(m[1], m[2]));
    send(res, 404, { error: "Niet gevonden" }, 0);
  } catch (e) {
    console.error("[error]", path, e.message);
    send(res, 500, { error: e.message }, 0);
  }
});

module.exports = { server, buildManifest, flushImdbCache };
if (require.main === module) server.listen(PORT, () => {
  console.log(`NL Streaming Catalogus draait op http://localhost:${PORT}/manifest.json`);
  buildManifest().catch((e) => console.warn("[warn] manifest opwarmen mislukt:", e.message));
});
