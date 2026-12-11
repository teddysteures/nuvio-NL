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
  Buffer.from([SC_PROVIDERS.join(","), "", "NL", "1796978000000", "0", "1", "NL"].join(":")).toString("base64")
)}/manifest.json`;

// Diensten van Kaptain die in NL bestaan: map titel → TMDB-provider + SC-code.
const KEEP_SERVICES = {
  Netflix: { tmdb: NL.netflix, sc: "nfx" },
  "Prime Video": { tmdb: NL.prime, sc: "amp" },
  "HBO Max": { tmdb: NL.hbo, sc: "hbm" },
  "Disney+": { tmdb: NL.disney, sc: "dnp" },
  "Apple TV+": { tmdb: NL.apple, sc: "atp" },
  Crunchyroll: { tmdb: NL.crunchyroll, sc: "cru", small: true },
  "Curiosity Stream": { tmdb: NL.curiosity, sc: "cts", small: true },
  Mubi: { tmdb: NL.mubi, sc: "mbi", moviesOnly: true, small: true },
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

// Rijen per dienst, opgebouwd zoals de startpagina van een streamingdienst.
// Bewust zonder datums in de filters: een collection wordt eenmalig geïmporteerd,
// een datum zou dan vastliggen en de rij na een tijdje verouderen.
// level "full" = grote diensten, "small" = kleine/nichediensten.
function tmdbRows(provider, label, moviesOnly, level = "full") {
  const row = (title, mediaType, sortBy, extra = {}) => ({
    provider: "tmdb",
    tmdbSourceType: "DISCOVER",
    title: `${title} op ${label}`,
    mediaType,
    sortBy,
    filters: { withWatchProviders: provider, watchRegion: "NL", ...extra },
  });
  const TV = (t, x) => row(t, "TV", "popularity.desc", x);
  const MV = (t, x) => row(t, "MOVIE", "popularity.desc", x);
  const rows = [];
  if (!moviesOnly) rows.push(TV("Populaire series"));
  rows.push(MV("Populaire films"));
  if (!moviesOnly) rows.push(row("Nieuwe series", "TV", "first_air_date.desc", { voteCountGte: 20 }));
  rows.push(row("Nieuwe films", "MOVIE", "primary_release_date.desc", { voteCountGte: 20 }));
  if (!moviesOnly) rows.push(row("Best beoordeelde series", "TV", "vote_average.desc", { voteCountGte: 300 }));
  rows.push(row("Best beoordeelde films", "MOVIE", "vote_average.desc", { voteCountGte: 500 }));
  if (level !== "full") return rows;
  rows.push(
    TV("Nederlandse en Vlaamse series", { withOriginalLanguage: "nl" }),
    MV("Nederlandse en Vlaamse films", { withOriginalLanguage: "nl" }),
    TV("Actie en avontuur: series", { withGenres: "10759" }),
    MV("Actiefilms", { withGenres: "28|12" }),
    TV("Comedyseries", { withGenres: "35", withoutGenres: "16,10762" }),
    MV("Comedyfilms", { withGenres: "35", withoutGenres: "16" }),
    TV("Misdaadseries", { withGenres: "80" }),
    MV("Thrillers en misdaad", { withGenres: "53|80" }),
    TV("Dramaseries", { withGenres: "18" }),
    MV("Dramafilms", { withGenres: "18" }),
    TV("Sci-fi en fantasy: series", { withGenres: "10765" }),
    MV("Sci-fi en fantasy: films", { withGenres: "878|14" }),
    MV("Horror", { withGenres: "27" }),
    MV("Romantische films", { withGenres: "10749" }),
    TV("Documentaireseries", { withGenres: "99" }),
    MV("Documentaires", { withGenres: "99" }),
    TV("Reality", { withGenres: "10764" }),
    TV("Kids en animatie: series", { withGenres: "10762|16" }),
    MV("Familie- en animatiefilms", { withGenres: "10751|16" }),
    TV("Koreaanse series", { withOriginalLanguage: "ko" }),
    TV("Anime", { withGenres: "16", withOriginalLanguage: "ja" })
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
    // Netflix: de officiële Top 10 van Nederland bovenaan (optie "Country Top 10" van Streaming Catalogs).
    const top10 =
      svc.sc === "nfx"
        ? ["series", "movie"].map((type) => ({ provider: "addon", addonId: SC_ID, type, catalogId: "netflix-top10-NL", genre: "" }))
        : [];
    f.sources = [...top10, ...scRows(svc.sc, svc.moviesOnly), ...tmdbRows(svc.tmdb, f.title, svc.moviesOnly, svc.small ? "small" : "full")];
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
  const own = ownFolders.map((f) => {
    if (f.id !== "folder-videoland") return f;
    const g = clone(f);
    g.sources = [...g.sources, ...tmdbRows(NL.videoland, "Videoland")];
    return withCatalogSources(g);
  });
  c.folders = [...big, sky, ...own, ...rest];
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
// bijgewerkt door TMDB) komt daar het dichtst bij. Geen vaste datums in de filters.
function forYouNL(original) {
  const c = collectionNL(original);
  const row = (title, mediaType, sortBy = "popularity.desc", minVotes = 20) => ({
    provider: "tmdb",
    tmdbSourceType: "DISCOVER",
    title,
    mediaType,
    sortBy,
    filters: { withWatchProviders: NL_ALL, watchRegion: "NL", voteCountGte: minVotes },
  });
  const fy = (c.folders || []).find((f) => /for you/i.test(f.title));
  if (fy) {
    fy.sources = [
      row("Populaire series in Nederland", "TV"),
      row("Populaire films in Nederland", "MOVIE"),
      row("Nieuw in Nederland: series", "TV", "first_air_date.desc"),
      row("Nieuw in Nederland: films", "MOVIE", "primary_release_date.desc"),
      row("Meest bekeken series aller tijden", "TV", "vote_count.desc", 0),
      row("Meest bekeken films aller tijden", "MOVIE", "vote_count.desc", 0),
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
