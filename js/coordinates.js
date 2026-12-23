// ── Coordinates: every piece has a place, and a link can travel to it ───────
// A coordinate is "section/piece", like "writing/turk-in-the-machine-essay",
// "film/ukraine/ukrainian-trilogy" or "systems/chandler-simpson-parlay".
// A section alone ("music") just opens that section.
//
// kritiquekapital.com/#writing/turk-in-the-machine-essay loads the wheel first,
// then the camera travels to the piece. The address bar goes back to plain
// right away, so browsing never changes it. A coordinate that doesn't exist
// opens the wheel (or just its section), never an error.
//
// Anything on the site can travel: travelTo("writing/...") or dispatch
// "kk:travel" with { to: "writing/..." } on document.
//
// Ids are the ones already in js/sections/*.js. Keep them stable once a link
// has been shared, or the link will only reach the section.

import { threads }        from "./data/threads.js";
import { writingSection } from "./sections/writing-section.js";
import { filmSection }    from "./sections/film-section.js";
import { systemsSection } from "./sections/systems-section.js";
import { creativeSection } from "./sections/creative-section.js";

const SITE = "https://kritiquekapital.com/";
const SECTIONS = ["writing", "film", "systems", "music", "creative", "resume"];
const WAIT_FOR_WHEEL = 1100;   // the wheel and greeting settle first
const WAIT_FOR_PANEL = 550;    // then the section opens before the piece does

const slug = text => String(text ?? "").trim().toLowerCase()
  .replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

function parse(coord) {
  const parts = String(coord ?? "").replace(/^#?\/?/, "").split("/")
    .map(p => { try { return decodeURIComponent(p).trim(); } catch { return ""; } })
    .filter(Boolean);
  const section = (parts.shift() ?? "").toLowerCase();
  return SECTIONS.includes(section) ? { section, rest: parts } : null;
}

const panelOf = section => document.querySelector(`.section-panel[data-section="${section}"]`);

// each section knows how to open one of its pieces; unknown ids do nothing,
// so the reader is left in the section
const openPiece = {
  writing([id]) {
    if (!id) return;
    panelOf("writing")?.querySelector(".writing-feature-module")
      ?.dispatchEvent(new CustomEvent("writing:open", { detail: { id } }));
  },

  film([group, id]) {
    if (!group) return;
    const reel = panelOf("film")?.querySelector(".film-reel");
    const groupEl = reel?.querySelector(`[data-reel-group="${CSS.escape(group)}"]`);
    if (!groupEl) return;
    const detail = { group };
    if (id && groupEl.querySelector(`[data-reel-piece="${CSS.escape(id)}"]`)) detail.piece = id;
    else if (id && groupEl.querySelector(`[data-reel-card="${CSS.escape(id)}"]`)) detail.card = id;
    document.dispatchEvent(new CustomEvent("film:goto", { detail }));
  },

  systems([id]) {
    if (!id) return;
    panelOf("systems")?.querySelector(".systems-project-grid-module")
      ?.dispatchEvent(new CustomEvent("systems:open", { detail: { id } }));
  },

  creative([series]) {
    if (!series) return;
    const tab = [...(panelOf("creative")?.querySelectorAll(".slideshow-series-tab") ?? [])]
      .find(t => slug(t.textContent) === slug(series));
    tab?.click();
  }
};

export function travelTo(coord) {
  // a guided route (#route/<name>), the hidden route builder (#route-builder)
  // or the hidden constellation viewer (#constellation)
  const raw = String(coord ?? "").replace(/^#?\/?/, "");
  // (#constellation, or #constellation/<path> to open straight on one sky)
  if (/^constellation(\/|$)/i.test(raw)) {
    const path = raw.replace(/^constellation\/?/i, "");
    document.dispatchEvent(new CustomEvent("kk:constellation", { detail: { path } }));
    return true;
  }
  if (/^route-builder\/?$/i.test(raw)) {
    document.dispatchEvent(new CustomEvent("kk:route-builder"));
    return true;
  }
  if (/^route\//i.test(raw)) {
    document.dispatchEvent(new CustomEvent("kk:route", { detail: { name: raw.split("/")[1] ?? "" } }));
    return true;
  }

  const place = parse(coord);
  if (!place) return false;   // not a place on the map: stay on the wheel
  document.dispatchEvent(new CustomEvent("kk:open-section", { detail: { section: place.section } }));
  const open = openPiece[place.section];
  if (open && place.rest.length) setTimeout(() => open(place.rest), WAIT_FOR_PANEL);
  return true;
}

// read a coordinate from the address, then put the address back to plain
function takeFromAddress() {
  const hash = location.hash;
  if (!hash || hash.length < 2) return null;
  history.replaceState(history.state, "", location.pathname + location.search);
  return hash.slice(1);
}

// ── Copy link ───────────────────────────────────────────────────────────────
// A small "copy link" sits on each writing piece (in its side card and at its
// end), each take, film write-up, film card, creative series and systems
// project. It copies
// kritiquekapital.com/#<coordinate>.

const linkFor = coord => SITE + "#" + coord.split("/").map(encodeURIComponent).join("/");

function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    const area = Object.assign(document.createElement("textarea"), { value: text });
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0;";
    document.body.append(area);
    area.select();
    const ok = document.execCommand?.("copy");
    area.remove();
    ok ? resolve() : reject(new Error("copy failed"));
  });
}

function copyButton(coord) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "kk-copy-link";
  button.dataset.kkCopy = coord;
  button.setAttribute("aria-label", "copy a link to this piece");
  button.textContent = "copy link";
  return button;
}

function place(container, coord, where = "append") {
  if (!container || !coord) return;
  const old = container.querySelector(":scope > .kk-copy-link");
  if (old?.dataset.kkCopy === coord) return;
  old?.remove();
  const button = copyButton(coord);
  where === "after" ? container.after(button) : container.append(button);
}

function decorate() {
  // writing: the open piece (its id is set on the stage when it renders)
  const stage = panelOf("writing")?.querySelector(".writing-stage-shell");
  const writingId = stage?.dataset.writingOpen;
  const inner = stage?.querySelector(".writing-meta-inner");
  if (inner && writingId && !inner.querySelector(`.kk-copy-link[data-kk-copy="writing/${CSS.escape(writingId)}"]`)) {
    inner.querySelectorAll(".kk-copy-link, .kk-threads").forEach(old => old.remove());
    const fields = inner.querySelector(".writing-meta-fields");
    const button = copyButton(`writing/${writingId}`);
    fields ? fields.after(button) : inner.append(button);
    const block = threadBlock(`writing/${writingId}`);
    if (block) button.after(block);
  }
  // and again at the very end of the piece, for when you finish reading
  const scroll = stage?.querySelector(".writing-body-scroll");
  if (scroll && writingId) {
    const last = scroll.lastElementChild;
    if (!(last?.classList.contains("kk-copy-link") && last.dataset.kkCopy === `writing/${writingId}`)) {
      scroll.querySelectorAll(":scope > .kk-copy-link").forEach(old => old.remove());
      const end = copyButton(`writing/${writingId}`);
      end.classList.add("kk-copy-link--end");
      scroll.append(end);
    }
  }
  // takes (marginalia, journals) each have their own place
  stage?.querySelectorAll(".take[id]").forEach(take => {
    if (take.querySelector(":scope > .kk-take-tools")) return;
    const tools = document.createElement("div");
    tools.className = "kk-take-tools";
    tools.append(copyButton(`writing/${take.id}`));
    const block = threadBlock(`writing/${take.id}`);
    if (block) tools.append(block);
    take.append(tools);
  });

  // film: each full write-up
  panelOf("film")?.querySelectorAll("[data-reel-group] [data-reel-piece]").forEach(piece => {
    const group = piece.closest("[data-reel-group]")?.dataset.reelGroup;
    const meta = piece.querySelector(".reel-meta");
    if (group && meta) place(meta, `film/${group}/${piece.dataset.reelPiece}`);
    if (group && !piece.querySelector(":scope > .kk-threads")) {
      const block = threadBlock(`film/${group}/${piece.dataset.reelPiece}`);
      if (block) piece.append(block);
    }
  });

  // film: small cards with a thread get a link in their foot
  panelOf("film")?.querySelectorAll("[data-reel-group] [data-reel-card]").forEach(card => {
    if (card.querySelector(".kk-thread")) return;
    const group = card.closest("[data-reel-group]")?.dataset.reelGroup;
    const links = threadsFrom(`film/${group}/${card.dataset.reelCard}`);
    if (!group || !links.length) return;
    let foot = card.querySelector(".reel-card-foot");
    if (!foot) {
      foot = document.createElement("div");
      foot.className = "reel-card-foot";
      card.append(foot);
    }
    card.classList.add("has-writing");
    // a card is small, so it uses the card's own wording
    links.forEach(link => foot.prepend(threadButton(
      { ...link, why: null, name: link.to.startsWith("writing/") ? "read my essay" : link.name },
      "reel-card-go"
    )));
  });

  // film: every small card gets its own link too, at the end of its text
  panelOf("film")?.querySelectorAll("[data-reel-group] [data-reel-card]").forEach(card => {
    const group = card.closest("[data-reel-group]")?.dataset.reelGroup;
    const body = card.querySelector(".reel-card-body");
    if (!group || !card.dataset.reelCard || !body) return;
    const coord = `film/${group}/${card.dataset.reelCard}`;
    if (body.querySelector(":scope > .kk-copy-link")?.dataset.kkCopy === coord) return;
    place(body, coord);
    body.querySelector(":scope > .kk-copy-link")?.classList.add("kk-copy-link--card");
  });

  // creative: the series that's showing, under its name in the info card
  const creative = panelOf("creative");
  const tab = creative?.querySelector(".slideshow-series-tab.is-active");
  const label = creative?.querySelector(".slideshow-series-label");
  if (tab && label) {
    const coord = `creative/${slug(tab.textContent)}`;
    if (label.nextElementSibling?.dataset?.kkCopy !== coord) {
      if (label.nextElementSibling?.classList.contains("kk-copy-link")) label.nextElementSibling.remove();
      label.after(copyButton(coord));
      label.nextElementSibling.setAttribute("aria-label", "copy a link to this series");
    }
  }

  // systems: the open project page
  const detail = panelOf("systems")?.querySelector(".systems-detail-shell.is-active");
  const systemsId = detail?.dataset.systemsOpen;
  const title = detail?.querySelector(".systems-detail-title");
  if (title && systemsId && title.nextElementSibling?.dataset?.kkCopy !== `systems/${systemsId}`) {
    if (title.nextElementSibling?.classList.contains("kk-copy-link")) title.nextElementSibling.remove();
    title.after(copyButton(`systems/${systemsId}`));
  }
}

// ── Threads ─────────────────────────────────────────────────────────────────
// The pairs live in js/data/threads.js. Each end gets a link to the other.

const normalize = coord => parse(coord) ? [parse(coord).section, ...parse(coord).rest].join("/") : "";

// a readable name for any place, from the section data
const names = new Map();
(function indexNames() {
  const walkWriting = (list = []) => list.forEach(entry => {
    if (!entry || typeof entry !== "object") return;
    if (entry.id) names.set(`writing/${entry.id}`, entry.fullLabel ?? entry.title ?? entry.label ?? entry.works?.[0]?.work);
    walkWriting(entry.entries);
    (entry.groups ?? []).forEach(group => walkWriting(group.takes));
  });
  (writingSection.modules ?? []).forEach(module => walkWriting(module.entries));

  (filmSection.modules ?? []).forEach(module => (module.groups ?? []).forEach(group => {
    (group.pieces ?? []).forEach(piece => names.set(`film/${group.id}/${piece.id}`, piece.title));
    (group.list ?? []).forEach(card => {
      const piece = card.piece ? (group.pieces ?? []).find(p => p.id === card.piece) : null;
      const title = card.title ?? piece?.title;
      if (card.slug && title) names.set(`film/${group.id}/${card.slug}`, title);
    });
  }));

  (systemsSection.modules ?? []).forEach(module => (module.entries ?? []).forEach(entry => {
    if (entry.id) names.set(`systems/${entry.id}`, entry.title);
  }));

  // creative series: anything in the creative data with an id and a label
  const walkCreative = node => {
    if (Array.isArray(node)) return node.forEach(walkCreative);
    if (!node || typeof node !== "object") return;
    if (node.id && node.label) names.set(`creative/${slug(node.label)}`, node.label);
    Object.values(node).forEach(walkCreative);
  };
  walkCreative(creativeSection.modules);
})();

// is this a real place? A section alone always is; a piece has to exist
export function placeExists(coord) {
  const place = parse(coord);
  if (!place) return false;
  if (!place.rest.length) return true;
  if (place.section === "creative") return names.has(`creative/${slug(place.rest[0])}`);
  if (place.section === "film" && place.rest.length === 1) {
    return (filmSection.modules ?? []).some(m => (m.groups ?? []).some(g => g.id === place.rest[0]));
  }
  return names.has(normalize(coord));
}

export { nameOfPlace as nameOf };
function nameOfPlace(coord) {
  const place = parse(coord);
  if (!place) return "";
  if (!place.rest.length) return place.section;
  return names.get(place.section === "creative" ? `creative/${slug(place.rest[0])}` : normalize(coord))
    ?? place.rest[place.rest.length - 1].replace(/-/g, " ");
}

const nameOf = (coord, given) => given ?? names.get(coord) ?? coord.split("/").pop().replace(/-/g, " ");

const SECTION_WORD = { writing: "in writing", film: "in film", systems: "in systems", creative: "in creative", music: "in music" };

// every link that should show at this place
function threadsFrom(coord) {
  const here = normalize(coord);
  const out = [];
  threads.forEach(t => {
    if (!t || t.inline) return;
    const a = normalize(t.a), b = normalize(t.b);
    if (a === here) out.push({ to: b, name: nameOf(b, t.bName), why: t.why });
    else if (b === here && !t.oneWay) out.push({ to: a, name: nameOf(a, t.aName), why: t.why });
  });
  return out;
}

function threadButton(link, extraClass = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `kk-thread ${extraClass}`.trim();
  button.dataset.kkTravel = link.to;
  const section = link.to.split("/")[0];
  button.innerHTML = `<span class="kk-thread-name"></span><span class="kk-thread-where"></span>`;
  button.querySelector(".kk-thread-name").textContent = link.name;
  button.querySelector(".kk-thread-where").textContent =
    [link.why, SECTION_WORD[section]].filter(Boolean).join(" · ");
  return button;
}

function threadBlock(coord) {
  const links = threadsFrom(coord);
  if (!links.length) return null;
  const block = document.createElement("div");
  block.className = "kk-threads";
  const label = document.createElement("p");
  label.className = "kk-threads-label";
  label.textContent = "threads";
  const row = document.createElement("div");
  row.className = "kk-threads-row";
  links.forEach(link => row.append(threadButton(link)));
  block.append(label, row);
  return block;
}

function bindCopy() {
  document.addEventListener("click", event => {
    const thread = event.target instanceof Element ? event.target.closest("[data-kk-travel]") : null;
    if (thread) {
      event.preventDefault();
      event.stopPropagation();
      // leave a step behind, so the back button returns to this section,
      // still scrolled to the same spot
      const here = thread.closest(".section-panel")?.dataset.section;
      const there = parse(thread.dataset.kkTravel)?.section;
      if (here && there && here !== there) history.pushState({ section: here }, "");
      travelTo(thread.dataset.kkTravel);
      return;
    }
    const button = event.target instanceof Element ? event.target.closest("[data-kk-copy]") : null;
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    copyText(linkFor(button.dataset.kkCopy))
      .then(() => { button.textContent = "copied"; button.classList.add("is-copied"); })
      .catch(() => { button.textContent = "couldn't copy"; })
      .finally(() => setTimeout(() => { button.textContent = "copy link"; button.classList.remove("is-copied"); }, 1600));
  });
}

// ── Start ───────────────────────────────────────────────────────────────────

function init() {
  bindCopy();

  let pending = 0;
  const observer = new MutationObserver(() => {
    if (pending) return;
    pending = requestAnimationFrame(() => { pending = 0; decorate(); });
  });
  ["writing", "film", "systems", "creative"].forEach(section => {
    const panel = panelOf(section);
    // creative switches series by moving a class between tabs, so watch that too
    if (panel) observer.observe(panel, section === "creative"
      ? { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] }
      : { childList: true, subtree: true });
  });
  decorate();

  document.addEventListener("kk:travel", event => travelTo(event.detail?.to));

  const first = takeFromAddress();
  if (first) setTimeout(() => travelTo(first), WAIT_FOR_WHEEL);

  window.addEventListener("hashchange", () => {
    const coord = takeFromAddress();
    if (coord) travelTo(coord);
  });
}

init();
