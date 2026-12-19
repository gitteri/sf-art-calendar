# THE SCENEST — Santa Fe Art & Gallery Calendar

A curated Santa Fe art, gallery, and museum calendar showcasing weekly editorial picks from **The Scenest** (Rose Media) at the top, paired with deduplicated upcoming listings from:
- **Santa Fe Reporter** (CitySpark Visual Arts & Galleries API)
- **Santa Fe New Mexican / Pasatiempo** (CitySpark Visual Arts & Galleries API)
- **Southwest Contemporary** (WordPress The Events Calendar REST API)

It also includes a built-in **Newsletter Archive** seeded with **Issue No. 55** (`December 10–17, 2026`).

## Design & Architecture

- **No AI/LLM pipeline required.** All three calendar feeds return structured JSON, deduplication is deterministic (date + normalized venue/title similarity), and newsletter ingestion uses a deterministic Constant Contact HTML/EML parser (`cheerio`).
- **Static site (`docs/`).** Zero backend or database required — deploys directly to GitHub Pages.
- **Scenest-inspired design.** Uses the newsletter's folded-ribbon accordion masthead, venue pennant banners, ochre/slate-navy/sand/sage-teal palette, and editorial typography.

## Quick Start

```bash
npm install
npm run build
npm run update   # Fetches all 3 calendars, merges editions, writes docs/events.json & docs/editions.json
npm run serve    # Preview locally at http://localhost:3000
```

## Adding a Newsletter Edition to the Archive

Save a weekly issue from Gmail as `.eml` (More ⋮ → *Download message*) or `.html`, then run:

```bash
npm run import:newsletter -- path/to/issue.eml --number 56 --date "December 17 – 24, 2026"
npm run update
```

This creates `data/editions/no-56.json`. You can review or tweak any field (`ribbonLeft`, `ribbonRight`, `pullQuote`, `categories`, etc.) before running `npm run update`.

## Future: Connecting a Dedicated Gmail Inbox

Automated Gmail ingestion is stubbed cleanly in `src/services/gmailIngest.ts`. When ready to hand off self-service automation:
1. Create a dedicated Gmail account and subscribe it to *The Scenest* (`joshua@rosecreative.ccsend.com`).
2. Turn on 2-Step Verification and create a Gmail **App Password**.
3. Copy `env.example` to `.env` (or add `GMAIL_USER` and `GMAIL_APP_PASSWORD` to GitHub Repository Secrets).
4. Wire `imapflow` + `mailparser` in `src/services/gmailIngest.ts` to call `parseScenestHtml()` on new messages.

## Deploying to GitHub Pages

1. Push this repo to GitHub.
2. Go to **Settings → Pages → Build and deployment**, select **Deploy from a branch**, branch `main`, folder `/docs`.
3. The included workflow `.github/workflows/update-calendar.yml` refreshes `docs/events.json` and `docs/editions.json` automatically every morning (and can be triggered manually from the **Actions** tab).

## Project Structure

- `src/services/cityspark.ts` — Shared CitySpark API client (Santa Fe Reporter & Santa Fe New Mexican)
- `src/services/southwestContemporary.ts` — Southwest Contemporary REST API scraper
- `src/services/newsletterParser.ts` — Deterministic Constant Contact `.eml` / `.html` parser
- `src/services/gmailIngest.ts` — Archived edition loader + future Gmail/IMAP sync hook
- `src/utils/dedup.ts` — Cross-source deduplication & Scenest featured-pick linking
- `data/editions/` — Archived newsletter editions (`no-55.json`, ...)
- `docs/` — Static frontend + generated JSON ready for GitHub Pages
