import * as fs from 'fs';
import * as path from 'path';
import { parseScenestFile } from './services/newsletterParser';

function parseArgs(argv: string[]): { filePath?: string; number?: number; dateRange?: string } {
  const result: { filePath?: string; number?: number; dateRange?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--number' && argv[i + 1]) {
      result.number = parseInt(argv[++i], 10);
    } else if (arg === '--date' && argv[i + 1]) {
      result.dateRange = argv[++i];
    } else if (!arg.startsWith('--') && !result.filePath) {
      result.filePath = arg;
    }
  }
  return result;
}

function main() {
  const { filePath, number, dateRange } = parseArgs(process.argv.slice(2));
  if (!filePath) {
    console.error('Usage: npm run import:newsletter -- <path/to/issue.eml|html|json> [--number 56] [--date "12/17 – 12/24, 2026"]');
    process.exit(1);
  }

  const resolved = path.resolve(process.cwd(), filePath);
  if (!fs.existsSync(resolved)) {
    console.error(`File not found: ${resolved}`);
    process.exit(1);
  }

  const edition = parseScenestFile(resolved, {
    number,
    dateRangeLabel: dateRange
  });

  const outDir = path.join(process.cwd(), 'data', 'editions');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `${edition.slug}.json`);
  fs.writeFileSync(outPath, JSON.stringify(edition, null, 2) + '\n', 'utf8');

  console.log(`Imported THE SCENEST ${edition.slug} (${edition.featuredPicks.length} featured picks) -> ${outPath}`);
  console.log('Review the JSON file to tweak ribbon headers, venues, or pull quotes, then run `npm run update`.');
}

main();
