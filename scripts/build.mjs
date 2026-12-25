// ── .oConstellations: draw this week's constellations ─────────────────────
// 1. Copy the drawing code (js/sky.js) and the section files it reads from the
//    public site repo, so the stars always sit where the live wheel puts them.
// 2. Read every trail from the collector (collector/worker.js, a Cloudflare
//    Worker the site sends trails to).
// 3. Draw each walk as a picture (sky/<name>.svg and .png) and list it in
//    data/constellations.json, which the gallery page reads. Every walk goes up,
//    one piece or two hundred. Each trail has its own random id from the
//    visitor's browser, so two walks that happen to match stay two walks, and a
//    walk is only ever replaced by a longer one with the same id (its picture
//    is redrawn in place). Each walk keeps the season it ended in; trails from
//    before seasons were sent get theirs from the date. Its picture is drawn
//    in that season, and sky/<name>.json holds the walk drawn all four ways
//    (with where each star lands), so the gallery can redraw an opened walk
//    in any season on the same night sky.
//    Old walks, sent before trails had ids, were saved once per page load, so
//    one visitor's walk can be on file several times, each a little longer.
//    For those alone the old rule stays: an old walk that is the start of a
//    longer walk isn't drawn, and if it was drawn already it's hidden.
//
// Run it yourself with: COLLECTOR_URL=... COLLECTOR_KEY=... npm run build

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE_REPO = process.env.SITE_REPO || "kritiquekapital/kritiquekapital";
const SITE_BRANCH = process.env.SITE_BRANCH || "main";
const COLLECTOR = (process.env.COLLECTOR_URL || "").replace(/\/+$/, "");
const KEY = process.env.COLLECTOR_KEY;

// Bump this when the pictures' look changes, and every picture is redrawn once.
const DRAW_VERSION = 3;

const SEASONS = new Set(["winter", "spring", "summer", "autumn"]);
const SEASON_LIST = [...SEASONS];

// the season by the time of year, in Boston (the same months as the site's js/season.js)
function seasonOf(time) {
  const m = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric" }).format(new Date(time))) - 1;
  if (m === 11 || m <= 1) return "winter";
  if (m <= 4) return "spring";
  if (m <= 7) return "summer";
  return "autumn";
}

// the public name for a trail: a short hash of its id, so the id itself (which
// lets the site grow that walk) never goes into this public repo
const keyOf = id => createHash("sha256").update(String(id)).digest("hex").slice(0, 10);

// ── 1. the site's drawing code ──────────────────────────────────────────────

const RAW = `https://raw.githubusercontent.com/${SITE_REPO}/${SITE_BRANCH}/`;
const SITE = join(ROOT, ".site");

async function copyFromSite(file, seen = new Set()) {
  if (seen.has(file)) return;
  seen.add(file);
  let text;
  if (process.env.SITE_LOCAL) {
    text = await readFile(join(process.env.SITE_LOCAL, file), "utf8");   // for testing against a local copy
  } else {
    const res = await fetch(RAW + file);
    if (!res.ok) throw new Error(`couldn't read ${file} from ${SITE_REPO} (${res.status})`);
    text = await res.text();
  }
  await mkdir(dirname(join(SITE, file)), { recursive: true });
  await writeFile(join(SITE, file), text);
  // follow the file's own imports, so a new data file comes along by itself
  for (const [, spec] of text.matchAll(/^\s*import\s[^;]*?from\s+["'](\.[^"']+)["']/gm)) {
    await copyFromSite(posix.normalize(posix.join(posix.dirname(file), spec)), seen);
  }
}

// each piece's own name, from the section data, for the stars on the gallery
async function pieceNames() {
  const load = async file => import(pathToFileURL(join(SITE, file)).href);
  const names = new Map();
  try {
    const { writingSection } = await load("js/sections/writing-section.js");
    const walk = list => (list ?? []).forEach(e => {
      if (!e) return;
      if (e.id) names.set(`writing/${e.id}`, e.title ?? e.id);
      walk(e.entries);
    });
    (writingSection.modules ?? []).forEach(m => walk(m.entries));
    const { filmSection } = await load("js/sections/film-section.js");
    (filmSection.modules ?? []).forEach(m => (m.groups ?? []).forEach(g =>
      (g.pieces ?? []).forEach(p => names.set(`film/${g.id}/${p.id}`, p.title ?? p.id))));
    const { systemsSection } = await load("js/sections/systems-section.js");
    (systemsSection.modules ?? []).forEach(m => (m.entries ?? []).forEach(e => names.set(`systems/${e.id}`, e.title ?? e.id)));
    const { creativeSection } = await load("js/sections/creative-section.js");
    (creativeSection.modules ?? []).forEach(m => (m.series ?? []).forEach(s => names.set(`creative/${s.id}`, s.label ?? s.id)));
  } catch (error) {
    console.warn("couldn't read piece names:", error.message);
  }
  return names;
}

// Archivo for the pictures' captions, the same font as the site. Google Fonts
// hands plain TrueType files to tools like this one. If it can't be reached,
// the captions fall back to a standard font and the run carries on.
async function archivo() {
  const dir = join(ROOT, ".fonts");
  const file = join(dir, "Archivo-400.ttf");
  if (existsSync(file)) return [file];
  try {
    const css = await (await fetch("https://fonts.googleapis.com/css2?family=Archivo:wght@400")).text();
    const url = css.match(/url\((https:[^)]+)\)/)?.[1];
    if (!url) throw new Error("no font address in the stylesheet");
    const res = await fetch(url);
    if (!res.ok) throw new Error(`font download said ${res.status}`);
    await mkdir(dir, { recursive: true });
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
    return [file];
  } catch (error) {
    console.warn("couldn't load Archivo, using a standard font:", error.message);
    return [];
  }
}

// ── 2. the recorded trails ──────────────────────────────────────────────────

// one row per walk, each with its own id, never merged
async function recordedWalks() {
  if (!COLLECTOR || !KEY) throw new Error("COLLECTOR_URL and COLLECTOR_KEY need to be set");
  const res = await fetch(`${COLLECTOR}/trails`, { headers: { Authorization: `Bearer ${KEY}`, Accept: "application/json" } });
  if (!res.ok) throw new Error(`the collector said ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const rows = await res.json();
  const walks = [];
  (Array.isArray(rows) ? rows : []).forEach(row => {
    const path = String(row?.path ?? "").trim();
    const id = String(row?.id ?? row?.visit ?? "").trim();   // older collectors call it visit
    if (!path || !id) return;
    const at = Number(row.at) || Date.now();
    const first = Number(row.first) || at;
    // the season it ended in, sent by the site; older trails get it from the date
    const season = SEASONS.has(row.season) ? row.season : seasonOf(at);
    // a walk saved before ids existed never got a season from the collector
    const old = !SEASONS.has(row.season);
    walks.push({ key: keyOf(id), path, at, first, season, old });
  });
  return walks;
}

const stopsIn = text => String(text).split(".").filter(Boolean).length;
const isStartOf = (short, long) => long !== short && long.startsWith(short + ".");

// ── 3. drawing and listing ──────────────────────────────────────────────────

async function main() {
  await copyFromSite("js/sky.js");
  const sky = await import(pathToFileURL(join(SITE, "js/sky.js")).href);
  const names = await pieceNames();
  const fontFiles = await archivo();

  const listFile = join(ROOT, "data/constellations.json");
  const list = existsSync(listFile) ? JSON.parse(await readFile(listFile, "utf8")) : [];
  const byKey = new Map(list.filter(item => item.key).map(item => [item.key, item]));

  const rows = await recordedWalks();
  await mkdir(join(ROOT, "sky"), { recursive: true });
  let added = 0, grown = 0, skipped = 0, redrawn = 0;

  const seasonsFile = item => join(ROOT, item.file.replace(/\.png$/, ".json"));

  const draw = async (item, path) => {
    // the picture: the walk in the season it ended in. The seed is the walk's
    // own name, so its far-off stars are the same whatever the season.
    const seed = item.key;
    const svg = sky.skySVG(path, { season: item.season, seed, date: new Date(item.first + "T12:00:00") });
    await writeFile(join(ROOT, item.file.replace(/\.png$/, ".svg")), svg);
    // the same walk in all four seasons, for the gallery's redraw (drawn the
    // way skySVG draws it, at the middle of the night sky)
    const seasons = {};
    for (const season of SEASON_LIST) {
      const stars = [];
      const g = sky.trailSVG(path, { season, cx: 50, cy: 50, inner: 0, outer: 46, seed, motion: true, stars });
      seasons[season] = { g, stars: stars.map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]) };
    }
    await writeFile(seasonsFile(item), JSON.stringify(seasons) + "\n");
    const png = new Resvg(svg, {
      fitTo: { mode: "width", value: 1240 },
      font: { fontFiles, loadSystemFonts: true, defaultFontFamily: fontFiles.length ? "Archivo" : "DejaVu Sans" }
    }).render().asPng();
    await writeFile(join(ROOT, item.file), png);
    item.v = DRAW_VERSION;
    item.drawn = item.season;
  };

  // pictures drawn before ids existed are listed by path alone: the first
  // trail with that same path takes it over, so it isn't drawn twice
  const unclaimed = list.filter(item => !item.key);

  for (const { key, path: text, at, first, season, old: isOld } of rows) {
    // an old walk that a longer walk carried further: the longer one stands for it
    if (isOld && rows.some(other => isStartOf(text, other.path))) continue;
    const { path, missing } = sky.readPath(text);
    if (path.length < 1) { skipped++; continue; }   // none of its pieces are on the site now

    let item = byKey.get(key);
    if (!item) {
      const old = unclaimed.find(o => o.path === text);
      if (old) {
        unclaimed.splice(unclaimed.indexOf(old), 1);
        old.key = key;
        old.old = true;
        byKey.set(key, old);
        item = old;
      }
    }

    if (item) {
      item.season = season;
      // the same walk, carried further: replace it only with a longer one
      if (item.path !== text && stopsIn(text) > stopsIn(item.path)) {
        item.path = text;
        item.stars = path.length;
        if (missing) item.missing = missing; else delete item.missing;
        await draw(item, path);
        grown++;
      }
      continue;
    }

    // a new walk, named after its key, so it keeps its file as it grows
    item = { key, path: text, stars: path.length, first: new Date(first).toISOString().slice(0, 10), season, file: `sky/${key}.png` };
    if (isOld) item.old = true;
    if (missing) item.missing = missing;
    await draw(item, path);
    list.push(item);
    byKey.set(key, item);
    added++;
  }

  // every trail on file: redraw pictures from an older look, and save where
  // each star sits and which piece it is, for the gallery's live sky
  for (const item of list) {
    if (!SEASONS.has(item.season)) item.season = seasonOf(item.first + "T12:00:00-05:00");
    if (!item.key) item.old = true;   // listed before ids existed
    const { path } = sky.readPath(item.path);
    if (path.length < 1) continue;
    // an older look, a new season, or a picture that's gone from sky/
    const stale = item.v !== DRAW_VERSION || item.drawn !== item.season
      || !existsSync(join(ROOT, item.file)) || !existsSync(seasonsFile(item));
    if (stale) { await draw(item, path); redrawn++; }
    item.points = path.map(c => { const p = sky.pointOf(c); return p ? [+p.x.toFixed(2), +p.y.toFixed(2)] : null; }).filter(Boolean);
    item.names = path.map(c => names.get(c) ?? c.split("/").pop().replace(/-/g, " "));
  }

  // only old walks can hide, and only behind a longer walk
  list.forEach(item => {
    if (item.old && list.some(other => isStartOf(item.path, other.path))) item.hidden = true;
    else delete item.hidden;
  });

  // the ring of every piece, as faint stars behind each constellation
  const ring = [...sky.known].map(c => sky.pointOf(c)).filter(Boolean).map(p => [+p.x.toFixed(2), +p.y.toFixed(2)]);
  await mkdir(join(ROOT, "data"), { recursive: true });
  await writeFile(join(ROOT, "data/ring.json"), JSON.stringify(ring) + "\n");

  list.sort((a, b) => (b.first.localeCompare(a.first)) || (b.stars - a.stars));
  await writeFile(listFile, JSON.stringify(list, null, 2) + "\n");
  console.log(`${rows.length} walks collected, ${added} new drawn, ${grown} grown, ${redrawn} redrawn, ${skipped} with no pieces left on the site, ${list.filter(i => !i.hidden).length} showing in the gallery.`);
}

main().catch(error => { console.error(error.message || error); process.exit(1); });
