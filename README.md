# .oConstellations

Every path a visitor takes through kritiquekapital.com, drawn as a constellation.

Once a week (Mondays, 8 AM Boston time in winter, 9 AM in summer) a GitHub
Action asks Umami for the trails the site recorded, draws the new ones as night
skies and saves them here. The gallery page (`index.html`, at sky.kritiquekapital.com) shows them all, and
each picture opens the same sky live on the site at
`kritiquekapital.com/#constellation/<path>`.

The drawing code isn't copied here. Each run reads `js/sky.js` and the section
files straight from the site repo, so the stars always sit where the live wheel
puts them.

## Setup (once)

1. Create a new **public** repo named `.oConstellations` and upload everything in this folder.
2. In Umami: **Settings → API keys → Create key**. Copy it.
3. In this repo: **Settings → Secrets and variables → Actions → New repository
   secret**. Name it `UMAMI_API_KEY` and paste the key.
4. **Settings → Pages**: source **Deploy from a branch**, branch `main`, folder `/ (root)`.
   The `CNAME` file already asks for `sky.kritiquekapital.com`.
5. Where kritiquekapital.com's DNS is managed, add a **CNAME** record: name `sky`,
   target `kritiquekapital.github.io` (if that's Cloudflare, set it to DNS only,
   the grey cloud). Back in Settings → Pages, tick **Enforce HTTPS** once it's offered.
6. **Actions → constellations → Run workflow** to draw the first batch now,
   instead of waiting for Monday.

## Notes

- A visit sends its trail again each time it grows, so a path that's only the
  start of a longer one is skipped. The rare side effect: if two visitors start
  the same way and one stops early, only the longer trail gets drawn.
- Trails with fewer than two stops, or stops that no longer match a piece on
  the site, aren't drawn.
- Pictures are never redrawn, so an old constellation keeps its first look even
  if the site's pieces move around later.
