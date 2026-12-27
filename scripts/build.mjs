// ── .oConstellations: draw this week's constellations ─────────────────────
// 1. Copy the drawing code (js/sky.js) and the section files it reads from the
//    public site repo, so the stars sit where the wheel had them that day.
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
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { ROOT, updateArchive, saveArchive, layoutFor, joinWalks } from "./archive.mjs";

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
  const { sky, archive } = await updateArchive();
  const { pieces, layouts } = archive;
  const fontFiles = await archivo();

  const listFile = join(ROOT, "data/constellations.json");
  const list = existsSync(listFile) ? JSON.parse(await readFile(listFile, "utf8")) : [];
  const byKey = new Map(list.filter(item => item.key).map(item => [item.key, item]));

  const rows = await recordedWalks();
  await mkdir(join(ROOT, "sky"), { recursive: true });
  let added = 0, grown = 0, skipped = 0, redrawn = 0;

  const seasonsFile = item => join(ROOT, item.file.replace(/\.png$/, ".json"));

  const codesOf = text => String(text).split(/[.\s,>/]+/).filter(code => pieces[code]);
  const placeOn = (order, coord) => {
    const section = coord.split("/")[0];
    const list = order.filter(c => c.split("/")[0] === section);
    const a = (-90 + 60 * (sky.SLOTS[section] - 1) + 60 * (list.indexOf(coord) + 0.5) / list.length) * Math.PI / 180;
    return [+(50 + 45.6 * Math.cos(a)).toFixed(2), +(50 + 45.6 * Math.sin(a)).toFixed(2)];
  };

  const settle = (item, time, before = null) => {
    const codes = codesOf(item.path);
    const kept = new Map();
    const old = before ? codesOf(before) : codes;
    if (item.names?.length === old.length) old.forEach((code, i) => kept.set(code, item.names[i]));
    item.layout = layoutFor(archive, codes, time);
    const path = codes.map(code => pieces[code].at);
    const order = layouts[item.layout].order.map(code => pieces[code].at);
    item.stars = codes.length;
    item.names = codes.map(code => kept.get(code) ?? pieces[code].title);
    item.points = path.map(coord => placeOn(order, coord));
    item.joins = sky.connectionsIn(path);
    const missing = stopsIn(item.path) - codes.length;
    if (missing) item.missing = missing; else delete item.missing;
  };

  const draw = async item => {
    const path = codesOf(item.path).map(code => pieces[code].at);
    const order = layouts[item.layout].order.map(code => pieces[code].at);
    const joins = item.joins;
    // the picture: the walk in the season it ended in. The seed is the walk's
    // own name, so its far-off stars are the same whatever the season.
    const seed = item.key;
    const svg = sky.skySVG(path, { season: item.season, seed, order, joins, date: new Date(item.first + "T12:00:00") });
    await writeFile(join(ROOT, item.file.replace(/\.png$/, ".svg")), svg);
    // the same walk in all four seasons, for the gallery's redraw (drawn the
    // way skySVG draws it, at the middle of the night sky)
    const seasons = {};
    for (const season of SEASON_LIST) {
      const stars = [];
      const g = sky.trailSVG(path, { season, cx: 50, cy: 50, inner: 0, outer: 46, seed, order, joins, motion: true, stars });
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
    if (codesOf(text).length < 1) { skipped++; continue; }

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
      const joined = joinWalks(item.path, text, pieces);
      if (joined !== item.path && stopsIn(joined) > stopsIn(item.path)) {
        const before = item.path;
        item.path = joined;
        settle(item, at, before);
        await draw(item);
        grown++;
      }
      continue;
    }

    // a new walk, named after its key, so it keeps its file as it grows
    item = { key, path: text, stars: 0, first: new Date(first).toISOString().slice(0, 10), season, file: `sky/${key}.png` };
    if (isOld) item.old = true;
    settle(item, at);
    await draw(item);
    list.push(item);
    byKey.set(key, item);
    added++;
  }

  // every trail on file: redraw pictures from an older look
  for (const item of list) {
    if (!SEASONS.has(item.season)) item.season = seasonOf(item.first + "T12:00:00-05:00");
    if (!item.key) item.old = true;   // listed before ids existed
    if (codesOf(item.path).length < 1) continue;
    if (!layouts[item.layout]) settle(item, Date.parse(`${item.first}T23:59:59-05:00`));
    // an older look, a new season, or a picture that's gone from sky/
    const stale = item.v !== DRAW_VERSION || item.drawn !== item.season
      || !existsSync(join(ROOT, item.file)) || !existsSync(seasonsFile(item));
    if (stale) { await draw(item); redrawn++; }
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
  await saveArchive(archive);
  await writeFile(listFile, JSON.stringify(list, null, 2) + "\n");
  console.log(`${rows.length} walks collected, ${added} new drawn, ${grown} grown, ${redrawn} redrawn, ${skipped} with no pieces left on the site, ${list.filter(i => !i.hidden).length} showing in the gallery.`);
}

main().catch(error => { console.error(error.message || error); process.exit(1); });
