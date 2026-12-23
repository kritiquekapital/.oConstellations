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

  const listFile = join(ROOT, "data/constellations.json");
  const list = existsSync(listFile) ? JSON.parse(await readFile(listFile, "utf8")) : [];
  const byPath = new Map(list.map(item => [item.path, item]));

  const rows = await recordedPaths();
  await mkdir(join(ROOT, "sky"), { recursive: true });
  let added = 0, skipped = 0;

  for (const { path: text, count, at } of rows) {
    if (rows.some(other => isStartOf(text, other.path))) continue;   // still growing
    const { path, missing } = sky.readPath(text);
    if (path.length < 2) { skipped++; continue; }
    const known = byPath.get(text);
    if (known) { known.count = Math.max(known.count ?? 1, count); continue; }

    // a stable file name from the path itself
    const name = sky.codeOf(text) + path.length.toString(36);
    const when = new Date(at);
    const svg = sky.skySVG(path, { date: when });
    await writeFile(join(ROOT, "sky", `${name}.svg`), svg);
    const png = new Resvg(svg, { fitTo: { mode: "width", value: 1240 }, font: { loadSystemFonts: true } }).render().asPng();
    await writeFile(join(ROOT, "sky", `${name}.png`), png);

    const item = { path: text, stars: path.length, first: when.toISOString().slice(0, 10), count, file: `sky/${name}.png` };
    if (missing) item.missing = missing;
    list.push(item);
    byPath.set(text, item);
    added++;
  }

  // hide any drawn trail that a later visit carried further
  list.forEach(item => {
    const longer = list.some(other => isStartOf(item.path, other.path));
    if (longer) item.hidden = true; else delete item.hidden;
  });

  list.sort((a, b) => (b.first.localeCompare(a.first)) || (b.stars - a.stars));
  await mkdir(join(ROOT, "data"), { recursive: true });
  await writeFile(listFile, JSON.stringify(list, null, 2) + "\n");
  console.log(`${rows.length} trails collected, ${added} new drawn, ${skipped} too short, ${list.filter(i => !i.hidden).length} showing in the gallery.`);
}

main().catch(error => { console.error(error.message || error); process.exit(1); });
