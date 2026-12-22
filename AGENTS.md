# AGENTS.md

Repo guide for **THE SCENEST — Santa Fe Art & Gallery Calendar** (`https://gitteri.github.io/sf-art-calendar/`).
Static site served from `docs/` (GitHub Pages on `main`), built by a TypeScript pipeline. Calendar aggregation/deduplication is deterministic (no LLM); newsletter ingestion uses Constant Contact's public archive JSON + optional Gemini Vision (`GEMINI_API_KEY`) because *The Scenest* emails are exported from InDesign as stacked JPG panels.

## Common Commands

```bash
npm run build             # Compile TypeScript (src/ -> dist/)
npm run update:prod       # Build + fetch live calendars + write docs/events.json & docs/editions.json
npm run import:newsletter -- path/to/issue.eml|.html --number 57 --date "December 24 – 31, 2026"
npm run serve             # Local preview on http://localhost:3000 (-c-1)
npm test                  # Run 27 Playwright E2E checks in tests/e2e.mjs (saves screenshots to tests/screenshots/)
```

`tests/e2e.mjs` reuses the locally cached Playwright Chromium binary (`~/Library/Caches/ms-playwright/chromium-*`) or `/Applications/Google Chrome.app`. `tests/screenshots/` is gitignored.

## Data Sources & Pipeline Invariants

- **Santa Fe Reporter**: CitySpark API (`portalSlug: 'SFReporter'`, `ppid: 9740`, `calendarBaseUrl: 'https://sfreporter.com/calendar'`).
- **Santa Fe New Mexican**: CitySpark API (`portalSlug: 'SFNewMexican'`, `ppid: 7184`, `calendarBaseUrl: 'https://www.santafenewmexican.com/calendar/'`).
- **Southwest Contemporary**: WordPress Tribe Events REST API (`southwestcontemporary.com/wp-json/tribe/events/v1/events`), filtered to Santa Fe metro.
- **Chunking**: CitySpark caps results around ~1,000 rows per query. `src/services/cityspark.ts` queries 12 months in **3-month chunks** so later months aren't truncated.
- **Constant Contact archive**: `src/services/constantContactArchive.ts` polls `https://campaignlp.constantcontact.com/v1/archive/a07ejrqwynd0/activities?limit=100` (zero auth; opt-in per campaign so other Rose Media client emails stay private). Dedupe by `aid` / URL / normalized subject & date (subjects occasionally duplicate issue numbers).
- **Gemini Vision extraction**: `src/services/geminiEditionExtractor.ts` runs only when `GEMINI_API_KEY` is set and only for new or `panels-only` editions (never re-bills already-extracted issues, never overwrites curated `no-55.json` / `no-56.json`). Uses `gemini-flash-lite-latest` by default (`gemini-2.5-flash` is deprecated for new users and `gemini-flash-latest`/`3.x-flash` timed out on free tier; `gemini-flash-lite-latest` extracts a 25-panel issue in ~20s). Without `GEMINI_API_KEY`, new issues still save as `panels-only` so the Archive renders the designer's exact JPG panels + clickable links.
- **No AI for calendar feeds**: All 3 calendars return structured JSON; deduplication is deterministic (`src/utils/dedup.ts`); manual `.eml`/`.html` imports parse via `cheerio` (`src/services/newsletterParser.ts`).
- **Visual Arts filtering**: Keep `tag 3` (Visual Arts) events unless they match `EXCLUDE_TITLE_REGEX` or are purely non-visual. Don't require the literal word `"gallery"` or `"exhibition"`.
- **Never infer `isOngoing` from description text**: Matching `"through "` or `"on view"` in descriptions misclassifies single-day talks/openings as ongoing shows (previously dropped 431 real events down to 43). Only `collapseOngoingSeries()` sets `isOngoing: true`, and only for true multi-day exhibitions (`3+` days, excluding Openings, Talks/Tours, Workshops, Markets, and recurring dated programs).
- **Distinct same-day events**: Do not merge e.g. `Opening Reception` with `Artist Talk` or `Workshop` at the same venue on the same day (`isDistinctEventType()` in `src/utils/dedup.ts`).
- **Accurate links**:
  - `listingUrl` / `ticketUrl` = actual underlying gallery/organizer event page.
  - `sourceLinks` = actual source permalink (`sfreporter.com/calendar#!/details/<slug>/<PId>`, `santafenewmexican.com/calendar/#!/details/<slug>/<PId>`, `southwestcontemporary.com/event/...`, or `#archive/<slug>`).
- **Venues & districts**: Consolidate aliases/casing via `canonicalizeVenueDisplay()`, map official sites via `getVenueWebsite()`, and classify Santa Fe districts via `src/utils/neighborhoods.ts`.
- **Newsletter archives**: Stored in `data/editions/*.json` (curated `no-55.json` / `no-56.json` plus auto-synced Constant Contact archive issues). `linkScenestEditions()` enriches matching calendar events with Joshua's writeups and backfills live images/URLs/`onViewLabel` onto edition picks.
- **Subscribe link**: `https://lp.constantcontactpages.com/sl/iRaTuGG/THESCENEST` (linked from header action bar and footer).
- **No fake artwork**: Never AI-generate images for real artists/exhibitions; missing photos come from live calendar backfills or future `.eml`/`.html` imports.

## Frontend UX Invariants (`docs/`)

- **Bump `?v=N`** on `style.css` and `app.js` in `docs/index.html` whenever editing them (prevents stale cached assets when users paste `#hash` links).
- **Preserve exact newsletter order** in *Featured in The Scenest*. Do **not** reorder cards to promote items with images.
- **Share API (`navigator.share`)**:
  - Keep native `navigator.share` on desktop and mobile (clipboard copy is fallback only).
  - **Pass `{ title, url }` only — never pass `text`**. macOS Share Sheet's Copy glues `text` right onto `#hash` URLs with `%20`, breaking deep links.
  - Keep the `%20`/whitespace suffix strip in `applyHashRoute()` so previously shared links still recover.
- **CSS gotchas**:
  - Keep `[hidden] { display: none !important; }` at the top of `docs/style.css` (otherwise author `display: flex/grid` overrides `[hidden]` and forces dropdowns open).
  - Don't put `overflow: hidden` on `.event-card` or `.featured-card` (clips calendar dropdowns).
  - Keep `.month-cal-grid` on `repeat(7, minmax(0, 1fr))` and `.cal-day` with `appearance: none; border: 0; min-width: 0; overflow: hidden;`.
  - Keep `scroll-margin-top` on anchor sections (`#featured-section`, `#featured-guides`, `#calendar-section`, `#ongoing-section`) so the sticky jump bar doesn't cover headings.
- **Detail drawer**: Reset `#drawer-body.scrollTop = 0` *after* unhiding (and in `requestAnimationFrame` + on close) so mobile browsers never retain scroll position between events. Right-side slide-over on desktop; bottom sheet on mobile (`<= 640px`).
- **Editorial conventions**:
  - Term `"On View"` (not `"Ongoing"`).
  - Jump bar: `Featured · Pop-Ups · Calendar ↓ · On View` (`Pop-Ups` derives dynamically from the latest edition's guide title; `Calendar ↓` preserves active filters; `On View` switches straight to the `On View` tab).
  - Calendar tabs: `Events & Openings` (default, paginated with `Load more events` +30 at a time), `On View`, `All`.
  - Month View legend stays simple (no `Plus N on view` button).
  - `Export Saved (.ics)` is intentionally hidden from view for now (underlying `downloadIcs()` kept in code).
  - Event cards cap at 2 badges max (with `Free` inline in metadata) to keep row title baselines aligned.
  - Visually inspect `tests/screenshots/` after UI changes — unit assertions alone miss border/overflow/truncation bugs.

## Known Follow-Ups

- **Custom domain (`thescenest.com`)**: Do **not** commit `docs/CNAME` until after repo transfer & DNS records (`@` A records + `www` CNAME) are configured, otherwise the current `gitteri.github.io/sf-art-calendar/` URL redirects early.
- **Add `GEMINI_API_KEY` secret**: After repo transfer, add `GEMINI_API_KEY` in GitHub Repository Secrets so the Action extracts structured Featured cards from archived InDesign panels (and upgrades any `panels-only` issues).
- **Refining `Exhibition` default tag**: In `src/services/cityspark.ts`, recurring museum catch-alls like *MoCNA Free Fridays* and *Fine Art Friday* currently fall through to `Exhibition`; optionally tighten so they tag `Museum` only.
- **Redesigning `Export Saved (.ics)`**: Decide on an intuitive UX before re-exposing the hidden button.
- **Custom domain**: Optional `docs/CNAME` (mirroring `sf-playlist`).
