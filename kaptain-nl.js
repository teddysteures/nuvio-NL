// NL-versies van Kaptain's Nuvio-collections (github.com/imkaptain/nuvio-assets).
//
// Regels:
//  - TMDB-bronnen die via "Discover" lopen (genres, decennia, zenders, studio's,
//    trending) krijgen het filter "te streamen in Nederland": watch_region=NL en
//    alleen de streamingdiensten die hier bestaan. Waar Kaptain alleen Engelstalige
//    titels toont (en), mogen nu ook Nederlandstalige titels meedoen (en|nl).
//    Dat geldt ook voor acteurs (PERSON): Nuvio haalt die via dezelfde Discover op.
//  - Filmreeksen (COLLECTION), Trakt-lijsten en AIOMetadata-
//    catalogi zijn niet op land te filteren en blijven zoals ze zijn.
//  - Streaming Services wordt opnieuw opgebouwd: alleen diensten die in NL bestaan,
//    met Kaptain's tegels, plus SkyShowtime, Videoland en NPO Start. Per dienst eerst
//    de catalogus van de addon "Streaming Catalogs" (land NL), dan TMDB-rijen voor NL.
//  - De ID's blijven die van Kaptain, zodat een NL-versie het origineel vervangt
//    bij het samenvoegen.

const KAPTAIN_RAW = "https://raw.githubusercontent.com/imkaptain/nuvio-assets/main/nuvio-share-hub/collections";
const PRISM = "https://raw.githubusercontent.com/bramst0ne/prism-wallpapers/main/collections";

const KAPTAIN_FILES = {
  streaming_services: "Streaming Services",
  for_you_trending_new: "For You / Trending / New",
  networks: "Networks",
  genres: "Genres",
  studios: "Studios",
  by_decade: "By Decade",
  film_collections: "Film Collections",
  actors: "Actors",
  legendary_directors: "Legendary Directors",
  anime: "Anime",
  awards: "Awards",
};

// TMDB watch-provider-ID's in Nederland (abonnementsdiensten).
const NL = {
  netflix: "8",
  prime: "119",
  apple: "350",
  disney: "337",
  hbo: "1899",
  videoland: "72",
  skyshowtime: "1773",
  npo: "360|1986",
  nlziet: "472",
  crunchyroll: "283",
  mubi: "11",
  curiosity: "190",
  hayu: "223",
};
const NL_ALL = [...new Set(Object.values(NL).join("|").split("|"))].join("|");

// Streaming Catalogs-addon, ingesteld op Nederland met de diensten die hier bestaan.
const SC_ID = "pw.ers.netflix-catalog";
const SC_PROVIDERS = ["nfx", "amp", "hbm", "dnp", "atp", "sst", "vil", "nlz", "cru", "cts", "mbi"];
const SC_URL = `https://7a82163c306e-stremio-netflix-catalog-addon.baby-beamup.club/${encodeURIComponent(
  Buffer.from([SC_PROVIDERS.join(","), "", "NL", "1796978000000", "0", "0", ""].join(":")).toString("base64")
)}/manifest.json`;

// Diensten van Kaptain die in NL bestaan: map titel → TMDB-provider + SC-code.
const KEEP_SERVICES = {
  Netflix: { tmdb: NL.netflix, sc: "nfx" },
  "Prime Video": { tmdb: NL.prime, sc: "amp" },
  "HBO Max": { tmdb: NL.hbo, sc: "hbm" },
  "Disney+": { tmdb: NL.disney, sc: "dnp" },
  "Apple TV+": { tmdb: NL.apple, sc: "atp" },
  Crunchyroll: { tmdb: NL.crunchyroll, sc: "cru" },
  "Curiosity Stream": { tmdb: NL.curiosity, sc: "cts" },
  Mubi: { tmdb: NL.mubi, sc: "mbi", moviesOnly: true },
};

const clone = (o) => JSON.parse(JSON.stringify(o));

function nlFilters(filters = {}) {
  const f = { ...filters, watchRegion: "NL" };
  if (!f.withWatchProviders) f.withWatchProviders = NL_ALL;
  if (f.withOriginalLanguage === "en") f.withOriginalLanguage = "en|nl";
  return f;
}

function nlSource(s) {
  const isDiscover =
    s.provider === "tmdb" &&
    ["DISCOVER", "COMPANY", "NETWORK", "PERSON"].includes(String(s.tmdbSourceType).toUpperCase());
  return isDiscover ? { ...s, filters: nlFilters(s.filters) } : s;
}

function tmdbRows(provider, label, moviesOnly) {
  const row = (title, mediaType, sortBy) => ({
    provider: "tmdb",
    tmdbSourceType: "DISCOVER",
    title,
    mediaType,
    sortBy,
    filters: { withWatchProviders: provider, watchRegion: "NL" },
  });
  const rows = [
    row(`Populaire films op ${label}`, "MOVIE", "popularity.desc"),
    row(`Nieuwe films op ${label}`, "MOVIE", "primary_release_date.desc"),
  ];
  if (!moviesOnly)
    rows.unshift(
      row(`Populaire series op ${label}`, "TV", "popularity.desc"),
      row(`Nieuwe series op ${label}`, "TV", "first_air_date.desc")
    );
  return rows;
}

function scRows(code, moviesOnly) {
  const r = (type) => ({ provider: "addon", addonId: SC_ID, type, catalogId: code, genre: "" });
  return moviesOnly ? [r("movie")] : [r("series"), r("movie")];
}

function withCatalogSources(folder) {
  folder.catalogSources = folder.sources
    .filter((s) => s.provider === "addon")
    .map(({ addonId, type, catalogId }) => ({ addonId, type, catalogId }));
  return folder;
}

// ownFolders: de NPO Start- en Videoland-mappen uit de eigen addon.
function streamingServicesNL(original, ownFolders) {
  const c = clone(original);
  const kept = [];
  for (const f of c.folders) {
    const svc = KEEP_SERVICES[f.title];
    if (!svc) continue; // Hulu, Peacock, Paramount+, Starz … bestaan niet in NL
    f.sources = [...scRows(svc.sc, svc.moviesOnly), ...tmdbRows(svc.tmdb, f.title, svc.moviesOnly)];
    kept.push(withCatalogSources(f));
  }
  const sky = withCatalogSources({
    id: "folder-skyshowtime-nl",
    title: "SkyShowtime",
    hideTitle: true,
    tileShape: "LANDSCAPE",
    coverImageUrl: `${PRISM}/networks/5944-skyshowtime/cards/linear_151515_282828_45/card_5944_color_1.png`,
    focusGifEnabled: false,
    titleLogoUrl: `${PRISM}/networks/5944-skyshowtime/logos/color/5944_color_1.png`,
    heroBackdropUrl: `${PRISM}/networks/5944-skyshowtime/backdrops/t2_flat_1080p.jpg`,
    sources: [...scRows("sst"), ...tmdbRows(NL.skyshowtime, "SkyShowtime")],
  });
  // Volgorde: de grote diensten, dan de Nederlandse, dan de rest.
  const big = kept.filter((f) => ["Netflix", "Prime Video", "HBO Max", "Disney+", "Apple TV+"].includes(f.title));
  const rest = kept.filter((f) => !big.includes(f));
  c.folders = [...big, sky, ...ownFolders, ...rest];
  return c;
}

function collectionNL(original) {
  const c = clone(original);
  for (const f of c.folders || []) {
    if (Array.isArray(f.sources)) f.sources = f.sources.map(nlSource);
  }
  return c;
}

// "For You" bestaat bij Kaptain alleen uit persoonlijke Trakt-rijen (via AIOMetadata).
// Vooraan komen rijen die zonder account werken: wat nu populair is in NL.
// Nuvio heeft geen TMDB-"trending"-bron; Discover op popularity.desc (dagelijks
// bijgewerkt door TMDB) beperkt tot de laatste maanden komt daar het dichtst bij.
function forYouNL(original) {
  const c = collectionNL(original);
  const since = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10);
  const row = (title, mediaType) => ({
    provider: "tmdb",
    tmdbSourceType: "DISCOVER",
    title,
    mediaType,
    sortBy: "popularity.desc",
    filters: { withWatchProviders: NL_ALL, watchRegion: "NL", releaseDateGte: since, voteCountGte: 5 },
  });
  const row2 = (title, mediaType) => ({
    ...row(title, mediaType),
    filters: { withWatchProviders: NL_ALL, watchRegion: "NL", voteCountGte: 50 },
  });
  const fy = (c.folders || []).find((f) => /for you/i.test(f.title));
  if (fy) {
    fy.sources = [
      row("Populaire series in Nederland", "TV"),
      row("Populaire films in Nederland", "MOVIE"),
      row2("Altijd populair in Nederland: series", "TV"),
      row2("Altijd populair in Nederland: films", "MOVIE"),
      ...fy.sources,
    ];
    withCatalogSources(fy);
  }
  return c;
}

const cache = new Map();
async function fetchKaptain(name) {
  const hit = cache.get(name);
  if (hit && hit.exp > Date.now()) return hit.val;
  const res = await fetch(`${KAPTAIN_RAW}/${name}.json`);
  if (!res.ok) throw new Error(`Kaptain ${name}: ${res.status}`);
  const val = await res.json();
  cache.set(name, { val, exp: Date.now() + 12 * 3600e3 });
  return val;
}

// Geeft een lijst met collections (Nuvio-importformaat) terug.
async function kaptainNL(name, ownFolders) {
  if (name === "alles") {
    const all = [];
    for (const n of Object.keys(KAPTAIN_FILES)) all.push(...(await kaptainNL(n, ownFolders)));
    return all;
  }
  if (!KAPTAIN_FILES[name]) throw new Error("Onbekende collection: " + name);
  const list = await fetchKaptain(name);
  return list.map((c) =>
    name === "streaming_services"
      ? streamingServicesNL(c, ownFolders)
      : name === "for_you_trending_new"
        ? forYouNL(c)
        : collectionNL(c)
  );
}

module.exports = { kaptainNL, KAPTAIN_FILES, SC_URL, NL_ALL };
