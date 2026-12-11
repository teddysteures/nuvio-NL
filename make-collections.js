// Genereert Nuvio-collections (JSON) voor NPO Start en Videoland.
//   node make-collections.js
// Schrijft:
//   collections/nuvio-collections-tmdb.json   → TMDB-titels per dienst (beste voor AIOStreams/TorBox)
//   collections/nuvio-collections-addon.json  → de catalogi van de eigen addon (alle NPO-titels)
// Formaat volgens NuvioMobile CollectionModels.kt (lijst van Collection-objecten).

const fs = require("fs");
const path = require("path");

// TMDB watch-provider-ID's voor Nederland (bron: JustWatch via TMDB).
const PROVIDERS = { npo: "360|1986", videoland: "72" }; // NPO Start | NPO Plus, Videoland
const ADDON_ID = "community.nl.streaming.catalog";

// TMDB-genres
const TV = { docu: 99, kids: 10762, reality: 10764, talk: 10767, news: 10763 };
const MOVIE = { docu: 99, family: 10751 };

function tmdb(title, mediaType, provider, filters = {}) {
  return {
    provider: "tmdb",
    tmdbSourceType: "DISCOVER",
    title,
    mediaType, // "TV" of "MOVIE"
    sortBy: "popularity.desc",
    filters: { withWatchProviders: provider, watchRegion: "NL", ...filters },
  };
}

function addon(catalogId, type, genre) {
  return { provider: "addon", addonId: ADDON_ID, type, catalogId, ...(genre ? { genre } : {}) };
}

function folder(id, title, emoji, sources) {
  return { id, title, coverEmoji: emoji, tileShape: "poster", hideTitle: false, sources };
}

function collection(id, title, folders) {
  return { id, title, pinToTop: false, viewMode: "TABBED_GRID", showAllTab: true, folders };
}

const notProgrammes = [TV.docu, TV.kids, TV.reality, TV.talk, TV.news].join(",");
const programmes = [TV.reality, TV.talk, TV.news].join("|");

function serviceCollection(key, name, { kids }) {
  const p = PROVIDERS[key];
  const folders = [
    folder(`${key}-series`, "Series", "📺", [
      tmdb(`${name} series`, "TV", p, { withoutGenres: notProgrammes }),
    ]),
    folder(`${key}-films`, "Films", "🎬", [
      tmdb(`${name} films`, "MOVIE", p, { withoutGenres: String(MOVIE.docu) }),
    ]),
    folder(`${key}-programmas`, "Programma's", "🎤", [
      tmdb(`${name} programma's`, "TV", p, { withGenres: programmes }),
    ]),
    folder(`${key}-docs`, "Documentaires", "🎞️", [
      tmdb(`${name} docuseries`, "TV", p, { withGenres: String(TV.docu) }),
      tmdb(`${name} documentaires`, "MOVIE", p, { withGenres: String(MOVIE.docu) }),
    ]),
  ];
  if (kids)
    folders.push(
      folder(`${key}-kids`, "Kids", "🧸", [
        tmdb(`${name} kids`, "TV", p, { withGenres: String(TV.kids) }),
        tmdb(`${name} familiefilms`, "MOVIE", p, { withGenres: String(MOVIE.family) }),
      ])
    );
  return collection(`nl-${key}`, name, folders);
}

const tmdbCollections = [
  serviceCollection("npo", "NPO Start", { kids: true }),
  serviceCollection("videoland", "Videoland", { kids: true }),
];

const addonCollections = [
  collection("nl-npo-addon", "NPO Start (alle titels)", [
    folder("npo-addon-series", "Series", "📺", [addon("npo-series", "series")]),
    folder("npo-addon-films", "Films", "🎬", [addon("npo-films", "movie")]),
    folder("npo-addon-programmas", "Programma's", "🎤", [addon("npo-programmas", "series")]),
    folder("npo-addon-docs", "Documentaires", "🎞️", [addon("npo-documentaires", "series")]),
    folder("npo-addon-kids", "Kids", "🧸", [addon("npo-kids", "series")]),
  ]),
  collection("nl-videoland-addon", "Videoland (uitgelicht)", [
    folder("vl-addon-all", "Alles", "⭐", [addon("videoland", "series")]),
  ]),
];

const out = path.join(__dirname, "collections");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "nuvio-collections-tmdb.json"), JSON.stringify(tmdbCollections, null, 2));
fs.writeFileSync(path.join(out, "nuvio-collections-addon.json"), JSON.stringify(addonCollections, null, 2));
fs.writeFileSync(
  path.join(out, "nuvio-collections-alles.json"),
  JSON.stringify([...tmdbCollections, ...addonCollections], null, 2)
);
console.log("Collections geschreven naar", out);
