// ── .oConstellations: draw this week's constellations ─────────────────────
// 1. Copy the drawing code (js/sky.js) and the section files it reads from the
//    public site repo, so the stars always sit where the live wheel puts them.
// 2. Read every trail from the collector (collector/worker.js, a Cloudflare
//    Worker the site sends trails to).
// 3. Draw each new trail as a picture (sky/<code>.svg and .png) and list it in
//    data/constellations.json, which the gallery page reads. A trail kept in a
//    visitor's browser keeps growing on later visits, so a trail that turns out
//    to be the start of a longer one stays on file but is hidden from the gallery.
//
// Run it yourself with: COLLECTOR_URL=... COLLECTOR_KEY=... npm run build

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE_REPO = process.env.SITE_REPO || "kritiquekapital/kritiquekapital";
const SITE_BRANCH = process.env.SITE_BRANCH || "main";
const COLLECTOR = (process.env.COLLECTOR_URL || "").replace(/\/+$/, "");
const KEY = process.env.COLLECTOR_KEY;

// Bump this when the pictures' look changes, and every picture is redrawn once.
const DRAW_VERSION = 2;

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

async function recordedPaths() {
  if (!COLLECTOR || !KEY) throw new Error("COLLECTOR_URL and COLLECTOR_KEY need to be set");
  const res = await fetch(`${COLLECTOR}/trails`, { headers: { Authorization: `Bearer ${KEY}`, Accept: "application/json" } });
  if (!res.ok) throw new Error(`the collector said ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const rows = await res.json();
  // the same trail from different visits counts once, with how many sent it
  const byPath = new Map();
  (Array.isArray(rows) ? rows : []).forEach(row => {
    const path = String(row?.path ?? "").trim();
    if (!path) return;
    const at = Number(row.at) || Date.now();
    const seen = byPath.get(path);
    if (seen) { seen.count++; seen.at = Math.min(seen.at, at); }
    else byPath.set(path, { path, count: 1, at });
  });
  return [...byPath.values()];
}

const isStartOf = (short, long) => long !== short && long.startsWith(short + ".");

// ── 3. drawing and listing ──────────────────────────────────────────────────

async function main() {
  await copyFromSite("js/sky.js");
  const sky = await import(pathToFileURL(join(SITE, "js/sky.js")).href);
  const names = await pieceNames();
  const fontFiles = await archivo();

  const listFile = join(ROOT, "data/constellations.json");
  const list = existsSync(listFile) ? JSON.parse(await readFile(listFile, "utf8")) : [];
  const byPath = new Map(list.map(item => [item.path, item]));

  const rows = await recordedPaths();
  await mkdir(join(ROOT, "sky"), { recursive: true });
  let added = 0, skipped = 0, redrawn = 0;

  const draw = async (item, path) => {
    const svg = sky.skySVG(path, { date: new Date(item.first + "T12:00:00") });
    await writeFile(join(ROOT, item.file.replace(/\.png$/, ".svg")), svg);
    const png = new Resvg(svg, {
      fitTo: { mode: "width", value: 1240 },
      font: { fontFiles, loadSystemFonts: true, defaultFontFamily: fontFiles.length ? "Archivo" : "DejaVu Sans" }
    }).render().asPng();
    await writeFile(join(ROOT, item.file), png);
    item.v = DRAW_VERSION;
  };

  for (const { path: text, count, at } of rows) {
    if (rows.some(other => isStartOf(text, other.path))) continue;   // still growing
    const { path, missing } = sky.readPath(text);
    if (path.length < 2) { skipped++; continue; }
    const known = byPath.get(text);
    if (known) { known.count = Math.max(known.count ?? 1, count); continue; }

    // a stable file name from the path itself
    const name = sky.codeOf(text) + path.length.toString(36);
    const item = { path: text, stars: path.length, first: new Date(at).toISOString().slice(0, 10), count, file: `sky/${name}.png` };
    if (missing) item.missing = missing;
    await draw(item, path);
    list.push(item);
    byPath.set(text, item);
    added++;
  }

  // every trail on file: redraw pictures from an older look, and save where
  // each star sits and which piece it is, for the gallery's live sky
  for (const item of list) {
    const { path } = sky.readPath(item.path);
    if (path.length < 2) continue;
    if (item.v !== DRAW_VERSION) { await draw(item, path); redrawn++; }
    item.points = path.map(c => { const p = sky.pointOf(c); return p ? [+p.x.toFixed(2), +p.y.toFixed(2)] : null; }).filter(Boolean);
    item.names = path.map(c => names.get(c) ?? c.split("/").pop().replace(/-/g, " "));
  }

  // hide any drawn trail that a later visit carried further
  list.forEach(item => {
    const longer = list.some(other => isStartOf(item.path, other.path));
    if (longer) item.hidden = true; else delete item.hidden;
  });

  // the ring of every piece, as faint stars behind each constellation
  const ring = [...sky.known].map(c => sky.pointOf(c)).filter(Boolean).map(p => [+p.x.toFixed(2), +p.y.toFixed(2)]);
  await mkdir(join(ROOT, "data"), { recursive: true });
  await writeFile(join(ROOT, "data/ring.json"), JSON.stringify(ring) + "\n");

  list.sort((a, b) => (b.first.localeCompare(a.first)) || (b.stars - a.stars));
  await writeFile(listFile, JSON.stringify(list, null, 2) + "\n");
  console.log(`${rows.length} trails collected, ${added} new drawn, ${redrawn} redrawn, ${skipped} too short, ${list.filter(i => !i.hidden).length} showing in the gallery.`);
}

main().catch(error => { console.error(error.message || error); process.exit(1); });
