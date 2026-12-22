# THE SCENEST — Santa Fe Art & Gallery Calendar

A curated Santa Fe art, gallery, and museum calendar showcasing weekly editorial picks from **The Scenest** (Rose Media) at the top, paired with deduplicated upcoming listings from:
- **Santa Fe Reporter** (CitySpark Visual Arts & Galleries API)
- **Santa Fe New Mexican / Pasatiempo** (CitySpark Visual Arts & Galleries API)
- **Southwest Contemporary** (WordPress The Events Calendar REST API)

It also includes a built-in **Newsletter Archive** synced automatically from *The Scenest*'s public Constant Contact archive (`data-m="a07ejrqwynd0"`).

## Weekly Self-Service Workflow (No Code Required)

Each week after sending the newsletter in Constant Contact:
1. Click **Add to archive** on *The Scenest* campaign only (other clients' emails stay private).
2. The daily GitHub Action (`.github/workflows/update-calendar.yml`) automatically:
   - Pulls new archived campaigns from Constant Contact's public JSON endpoint.
   - Extracts the InDesign graphic panels into structured **Featured in The Scenest** cards, guides, epigraphs, and links using **Gemini Vision** (when `GEMINI_API_KEY` is set in GitHub Repository Secrets).
   - Preserves the original stacked graphic panels with their clickable links in the **Newsletter Archive**.
   - Refreshes all three Santa Fe calendar feeds, deduplicates them, and commits updates to `data/editions/` and `docs/`.

> **No API key yet?** The archive sync still works out-of-the-box without `GEMINI_API_KEY` — new issues save as `panels-only` graphic editions in the Archive, and automatically upgrade to structured Featured cards once `GEMINI_API_KEY` is added.

## One-Time Owner Setup (GitHub + Domain)

1. **GitHub Actions permissions**: `Settings → Actions → General → Workflow permissions` → **Read and write permissions**.
2. **Add Gemini API key** (for automatic card extraction from InDesign JPG panels):
   - Create a free/paid API key in [Google AI Studio](https://aistudio.google.com/apikey).
   - Go to `Settings → Secrets and variables → Actions → New repository secret`.
   - Name: `GEMINI_API_KEY`, Value: your key.
3. **Custom domain (`thescenest.com`)**:
   - Point apex DNS (`@`) at GitHub Pages' 4 `A` records: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`.
   - Point `www` `CNAME` to `<github-username>.github.io`.
   - In `Settings → Pages`: `Deploy from a branch` → `main` → `/docs`, set custom domain to `thescenest.com`, and check **Enforce HTTPS** once DNS verifies.
4. **Run once manually**: `Actions → Update Santa Fe Art Calendar → Run workflow`.

## Making Small Changes Later

Point any AI coding agent (Antigravity / Gemini CLI, Claude Code, Codex, Cursor) at this repo — [AGENTS.md](AGENTS.md) documents all site conventions, invariants, and gotchas. Always run `git pull` before pushing because the daily Action commits updated calendar data to `main`.

## Local Commands

```bash
npm install
npm run build         # Compile TypeScript (src/ -> dist/)
npm run update:prod   # Build + sync Constant Contact archive + fetch live calendars
npm run serve         # Preview locally at http://localhost:3000
npm test              # Run 27 Playwright E2E checks (screenshots -> tests/screenshots/)
```

Manual newsletter import is also still available for PDF/HTML/EML files:

```bash
npm run import:newsletter -- path/to/issue.eml --number 57 --date "December 24 – 31, 2026"
```

## Project Structure

- `src/services/constantContactArchive.ts` — Fetches Constant Contact public archive JSON (`a07ejrqwynd0`) & ordered InDesign graphic panels + links
- `src/services/geminiEditionExtractor.ts` — Extracts structured `ScenestEdition` JSON from panel images via Gemini Vision (`GEMINI_API_KEY`)
- `src/services/cityspark.ts` — Shared CitySpark API client (Santa Fe Reporter & Santa Fe New Mexican)
- `src/services/southwestContemporary.ts` — Southwest Contemporary REST API scraper
- `src/services/newsletterParser.ts` — Manual Constant Contact `.eml` / `.html` parser fallback
- `src/utils/dedup.ts` — Cross-source deduplication & Scenest featured-pick linking
- `data/editions/` — Archived newsletter editions (auto-synced + curated)
- `docs/` — Static frontend + generated JSON served on GitHub Pages
