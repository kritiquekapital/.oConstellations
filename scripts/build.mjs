// ── .oConstellations: draw this week's constellations ─────────────────────────────────────────
// 1. Copy the drawing code (js/sky.js) and the section files it reads from the
//    public site repo, so the stars always sit where the live wheel puts them.
// 2. Ask Umami for every "path" recorded with the "constellation" event.
// 3. Keep only finished trails: the site sends a visit's trail again each time
//    it grows, so a path that is just the start of a longer one is skipped.
// 4. Draw each new trail as a picture (sky/<code>.svg and .png) and list it in
//    data/constellations.json, which the gallery page reads.
//
// Run it yourself with: UMAMI_API_KEY=... UMAMI_WEBSITE_ID=... npm run build

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE_REPO = process.env.SITE_REPO || "kritiquekapital/kritiquekapital";
const SITE_BRANCH = process.env.SITE_BRANCH || "main";
const API = (process.env.UMAMI_API_URL || "https://api.umami.is/v1").replace(/\/$/, "");
const KEY = process.env.UMAMI_API_KEY;
const WEBSITE = process.env.UMAMI_WEBSITE_ID;
const SINCE = Date.parse("2026-12-01T00:00:00Z");   // constellations began in December 2026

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

// ── 2. the recorded paths ───────────────────────────────────────────────────

async function recordedPaths() {
  if (!KEY || !WEBSITE) throw new Error("UMAMI_API_KEY and UMAMI_WEBSITE_ID need to be set");
  const query = new URLSearchParams({
    startAt: String(SINCE),
    endAt: String(Date.now()),
    event: "constellation",
    eventName: "constellation",   // the older name of the same setting
    propertyName: "path"
  });
  const res = await fetch(`${API}/websites/${WEBSITE}/event-data/values?${query}`, {
    headers: { Authorization: `Bearer ${KEY}`, "x-umami-api-key": KEY, Accept: "application/json" }
  });
  if (!res.ok) throw new Error(`Umami said ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = await res.json();
  const rows = Array.isArray(body) ? body : body.data ?? body.values ?? [];
  return rows
    .map(row => ({ path: String(row.value ?? row.stringValue ?? row.propertyValue ?? "").trim(), count: Number(row.total ?? row.count ?? 1) }))
    .filter(row => row.path);
}

// a trail that is only the start of a longer one is the same visit, still going
function finishedOnly(rows) {
  const all = rows.map(r => r.path);
  return rows.filter(r => !all.some(other => other !== r.path && other.startsWith(r.path + ".")));
}

// ── 3. drawing and listing ──────────────────────────────────────────────────

async function main() {
  await copyFromSite("js/sky.js");
  const sky = await import(pathToFileURL(join(SITE, "js/sky.js")).href);

  const listFile = join(ROOT, "data/constellations.json");
  const list = existsSync(listFile) ? JSON.parse(await readFile(listFile, "utf8")) : [];
  const byPath = new Map(list.map(item => [item.path, item]));

  const rows = finishedOnly(await recordedPaths());
  await mkdir(join(ROOT, "sky"), { recursive: true });
  let added = 0, skipped = 0;
  const today = new Date();

  for (const { path: text, count } of rows) {
    const { path, missing } = sky.readPath(text);
    if (path.length < 2) { skipped++; continue; }
    const known = byPath.get(text);
    if (known) { known.count = Math.max(known.count ?? 1, count); continue; }

    // a stable file name from the path itself
    const name = sky.codeOf(text) + path.length.toString(36);
    const svg = sky.skySVG(path, { date: today });
    await writeFile(join(ROOT, "sky", `${name}.svg`), svg);
    const png = new Resvg(svg, { fitTo: { mode: "width", value: 1240 }, font: { loadSystemFonts: true } }).render().asPng();
    await writeFile(join(ROOT, "sky", `${name}.png`), png);

    const item = { path: text, stars: path.length, first: today.toISOString().slice(0, 10), count, file: `sky/${name}.png` };
    if (missing) item.missing = missing;
    list.push(item);
    byPath.set(text, item);
    added++;
  }

  list.sort((a, b) => (b.first.localeCompare(a.first)) || (b.stars - a.stars));
  await mkdir(join(ROOT, "data"), { recursive: true });
  await writeFile(listFile, JSON.stringify(list, null, 2) + "\n");
  console.log(`${rows.length} finished trails recorded, ${added} new drawn, ${skipped} too short, ${list.length} in the gallery.`);
}

main().catch(error => { console.error(error.message || error); process.exit(1); });
