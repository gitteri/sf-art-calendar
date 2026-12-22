import 'dotenv/config';
import * as fs from 'fs';
import * as path from 'path';
import { SfReporterService } from './services/sfReporter';
import { SfNewMexicanService } from './services/sfNewMexican';
import { SouthwestContemporaryService } from './services/southwestContemporary';
import { loadArchivedEditions, syncNewEditionsFromGmail } from './services/gmailIngest';
import { syncConstantContactArchive } from './services/constantContactArchive';
import { collapseOngoingSeries, deduplicateEvents, linkScenestEditions } from './utils/dedup';

async function main() {
  const monthsAhead = Number(process.env.MONTHS_AHEAD || 12);
  console.log(`Building THE SCENEST calendar (looking ${monthsAhead} months ahead)...`);

  // 1. Sync new/backfilled editions from Constant Contact public archive (+ optional Gemini Vision extraction)
  await syncConstantContactArchive();

  // 1b. Legacy Gmail ingest hook (no-ops gracefully when unconfigured)
  await syncNewEditionsFromGmail();

  // 2. Load archived newsletter editions from data/editions/*.json
  const rawEditions = loadArchivedEditions();
  console.log(`[Editions] Loaded ${rawEditions.length} archived Scenest edition(s).`);

  // 3. Fetch live art/gallery/museum calendars in parallel
  const sfr = new SfReporterService();
  const sfnm = new SfNewMexicanService();
  const swc = new SouthwestContemporaryService();

  const [sfrEvents, sfnmEvents, swcEvents] = await Promise.all([
    sfr.fetchArtEvents(monthsAhead).catch(err => {
      console.error('[Santa Fe Reporter] Failed:', err.message);
      return [];
    }),
    sfnm.fetchArtEvents(monthsAhead).catch(err => {
      console.error('[Santa Fe New Mexican] Failed:', err.message);
      return [];
    }),
    swc.fetchArtEvents(monthsAhead).catch(err => {
      console.error('[Southwest Contemporary] Failed:', err.message);
      return [];
    })
  ]);

  const combined = [...swcEvents, ...sfrEvents, ...sfnmEvents];
  console.log(`[Pipeline] Fetched ${combined.length} total raw art events before deduplication.`);

  // 4. Deduplicate across sources & collapse multi-day recurring gallery/museum runs
  const deduped = deduplicateEvents(combined);
  console.log(`[Pipeline] Deduplicated down to ${deduped.length} dated records.`);

  const collapsed = collapseOngoingSeries(deduped);
  console.log(`[Pipeline] Collapsed recurring exhibitions down to ${collapsed.length} unique events & shows.`);

  // 5. Cross-link "Featured in The Scenest" picks and backfill live images/links
  const { events, editions } = linkScenestEditions(collapsed, rawEditions);
  const featuredCount = events.filter(e => e.featuredInScenest).length;
  console.log(`[Pipeline] Linked ${featuredCount} upcoming calendar event(s) with The Scenest editorial writeups.`);

  // 6. Write static JSON output for docs/ frontend (GitHub Pages ready)
  const docsDir = path.join(process.cwd(), 'docs');
  fs.mkdirSync(docsDir, { recursive: true });

  const meta = {
    updatedAt: new Date().toISOString(),
    totalEvents: events.length,
    featuredMatches: featuredCount,
    latestEditionNumber: editions[0]?.number ?? null,
    latestEditionSlug: editions[0]?.slug ?? null,
    sourceCounts: {
      'Santa Fe Reporter': events.filter(e => e.sources.includes('Santa Fe Reporter')).length,
      'Santa Fe New Mexican': events.filter(e => e.sources.includes('Santa Fe New Mexican')).length,
      'Southwest Contemporary': events.filter(e => e.sources.includes('Southwest Contemporary')).length,
      'The Scenest': events.filter(e => e.sources.includes('The Scenest')).length
    }
  };

  fs.writeFileSync(
    path.join(docsDir, 'events.json'),
    JSON.stringify({ meta, events }, null, 2) + '\n',
    'utf8'
  );

  fs.writeFileSync(
    path.join(docsDir, 'editions.json'),
    JSON.stringify({ updatedAt: meta.updatedAt, editions }, null, 2) + '\n',
    'utf8'
  );

  console.log(`\nWrote docs/events.json (${events.length} events) and docs/editions.json (${editions.length} editions).`);
}

main().catch(err => {
  console.error('Fatal build error:', err);
  process.exit(1);
});
