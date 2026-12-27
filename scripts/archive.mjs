import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE_REPO = process.env.SITE_REPO || "kritiquekapital/kritiquekapital";
const SITE_BRANCH = process.env.SITE_BRANCH || "main";
const RAW = `https://raw.githubusercontent.com/${SITE_REPO}/${SITE_BRANCH}/`;
const SITE = join(ROOT, ".site");
const PIECES = join(ROOT, "data/pieces.json");
const LAYOUTS = join(ROOT, "data/layouts.json");

async function copyFromSite(file, seen = new Set()) {
  if (seen.has(file)) return;
  seen.add(file);
  let text;
  if (process.env.SITE_LOCAL) {
    text = await readFile(join(process.env.SITE_LOCAL, file), "utf8");
  } else {
    const res = await fetch(RAW + file);
    if (!res.ok) throw new Error(`couldn't read ${file} from ${SITE_REPO} (${res.status})`);
    text = await res.text();
  }
  await mkdir(dirname(join(SITE, file)), { recursive: true });
  await writeFile(join(SITE, file), text);
  for (const [, spec] of text.matchAll(/^\s*import\s[^;]*?from\s+["'](\.[^"']+)["']/gm)) {
    await copyFromSite(posix.normalize(posix.join(posix.dirname(file), spec)), seen);
  }
}

async function pieceNames() {
  const load = async file => import(pathToFileURL(join(SITE, file)).href);
  const names = new Map();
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
  return names;
}

export async function readSite() {
  await copyFromSite("js/sky.js");
  const sky = await import(pathToFileURL(join(SITE, "js/sky.js")).href);
  const names = await pieceNames();
  const order = Object.keys(sky.SLOTS).sort((a, b) => sky.SLOTS[a] - sky.SLOTS[b]).flatMap(s => sky.pieces[s] ?? []);
  return { sky, names, order };
}

const sectionOf = coord => coord.split("/")[0];
const layoutId = codes => createHash("sha256").update(codes.join(".")).digest("hex").slice(0, 8);

export async function loadArchive() {
  const read = async file => existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : {};
  return { pieces: await read(PIECES), layouts: await read(LAYOUTS) };
}

export function learn(archive, { order, names, codeOf }, now = new Date().toISOString()) {
  const { pieces, layouts } = archive;
  const day = now.slice(0, 10);
  const here = new Set(order);

  const before = new Map();
  Object.values(pieces).filter(p => !p.gone).forEach(p => before.set(sectionOf(p.at), (before.get(sectionOf(p.at)) ?? 0) + 1));
  for (const [section, count] of before) {
    if (count > 1 && !order.some(c => sectionOf(c) === section)) throw new Error(`every ${section} piece is missing from the site, so nothing was changed`);
  }

  const codes = order.map(coord => {
    const code = codeOf(coord);
    const title = names.get(coord);
    const known = pieces[code];
    if (!known) {
      pieces[code] = { at: coord, title: title ?? coord.split("/").pop().replace(/-/g, " "), added: day };
    } else if (known.at !== coord) {
      throw new Error(`${coord} and ${known.at} share the code ${code}: give the new piece a different id`);
    } else {
      delete known.gone;
      if (title && title !== known.title) {
        known.was = [...(known.was ?? []), { title: known.title, until: day }];
        known.title = title;
      }
    }
    return code;
  });
  Object.values(pieces).forEach(p => { if (!here.has(p.at) && !p.gone) p.gone = day; });

  const newest = Object.values(layouts).filter(l => l.from).sort((a, b) => Date.parse(b.from) - Date.parse(a.from))[0];
  if (newest?.order.join() !== codes.join()) {
    let id = layoutId(codes);
    if (layouts[id]) id = layoutId([...codes, now]);
    layouts[id] = { from: now, order: codes };
  }
  return archive;
}

export async function saveArchive({ pieces, layouts }) {
  const lines = all => `{\n${Object.entries(all).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n")}\n}\n`;
  await mkdir(join(ROOT, "data"), { recursive: true });
  await writeFile(PIECES, lines(pieces));
  await writeFile(LAYOUTS, lines(layouts));
}

export function layoutFor({ layouts }, codes, time) {
  const dated = Object.entries(layouts).filter(([, l]) => l.from).sort(([, a], [, b]) => Date.parse(a.from) - Date.parse(b.from));
  if (!dated.length) throw new Error("no layouts on file");
  const holds = l => codes.filter(c => l.order.includes(c)).length;
  const past = dated.filter(([, l]) => Date.parse(l.from) <= time);
  const pool = past.length ? past : dated.slice(0, 1);
  const best = pool.reduce((a, b) => holds(b[1]) >= holds(a[1]) ? b : a);

  const order = [...best[1].order];
  const lost = codes.filter(c => !order.includes(c));
  if (!lost.length) return best[0];
  lost.forEach(code => {
    const home = dated.map(([, l]) => l.order).filter(o => o.includes(code)).pop();
    if (!home) return;
    let at = -1;
    for (let i = home.indexOf(code) - 1; i >= 0 && at < 0; i--) at = order.indexOf(home[i]);
    order.splice(at + 1, 0, code);
  });
  const id = layoutId(order);
  layouts[id] ??= { order };
  return id;
}

export function joinWalks(before, after, pieces) {
  const out = after.split(".").filter(Boolean);
  const old = before.split(".").filter(Boolean);
  old.forEach((code, i) => {
    if (out.includes(code) || !pieces[code]?.gone) return;
    let at = -1;
    for (let j = i - 1; j >= 0 && at < 0; j--) at = out.indexOf(old[j]);
    out.splice(at + 1, 0, code);
  });
  return out.join(".");
}

export async function updateArchive() {
  const site = await readSite();
  const archive = learn(await loadArchive(), { order: site.order, names: site.names, codeOf: site.sky.codeOf });
  await saveArchive(archive);
  return { ...site, archive };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  updateArchive()
    .then(({ archive }) => console.log(`${Object.keys(archive.pieces).length} pieces and ${Object.keys(archive.layouts).length} layouts on file.`))
    .catch(error => { console.error(error.message || error); process.exit(1); });
}
