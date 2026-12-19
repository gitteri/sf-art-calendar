import * as path from 'path';
import * as fs from 'fs';
import { ScenestEdition } from '../types/edition';

export interface GmailIngestConfig {
  imapHost?: string;
  imapPort?: number;
  user?: string;
  appPassword?: string;
  senderFilter?: string;
}

/**
 * Placeholder for automated Gmail/IMAP newsletter ingestion.
 *
 * Planned follow-up:
 * 1. Create a dedicated Gmail address subscribed to The Scenest (joshua@rosecreative.ccsend.com).
 * 2. Enable 2-Step Verification and generate an App Password (stored in .env / GitHub Secrets).
 * 3. Connect via IMAP (e.g. `imapflow` + `mailparser`), fetch unseen messages matching
 *    SCENEST_SENDER_FILTER, pass the HTML body to `parseScenestHtml()`, and save to data/editions/.
 *
 * Until configured, this safely no-ops and loads local editions already stored in data/editions/.
 */
export function isGmailIngestConfigured(config: GmailIngestConfig = getGmailConfigFromEnv()): boolean {
  return Boolean(config.user && config.appPassword);
}

export function getGmailConfigFromEnv(): GmailIngestConfig {
  return {
    imapHost: process.env.GMAIL_IMAP_HOST || 'imap.gmail.com',
    imapPort: Number(process.env.GMAIL_IMAP_PORT || 993),
    user: process.env.GMAIL_USER,
    appPassword: process.env.GMAIL_APP_PASSWORD,
    senderFilter: process.env.SCENEST_SENDER_FILTER || 'rosecreative.ccsend.com'
  };
}

export async function syncNewEditionsFromGmail(): Promise<ScenestEdition[]> {
  const config = getGmailConfigFromEnv();
  if (!isGmailIngestConfigured(config)) {
    console.log(
      '[Gmail Ingest] Not configured yet — using archived editions in data/editions/. (See env.example & README.md to connect a dedicated Gmail inbox later.)'
    );
    return [];
  }

  // Follow-up: wire imapflow + mailparser here once dedicated Gmail inbox credentials are ready.
  console.log(
    `[Gmail Ingest] Config detected for ${config.user} (sender filter: ${config.senderFilter}). Automated IMAP sync is queued as the next integration step.`
  );
  return [];
}

export function loadArchivedEditions(editionsDir: string = path.join(process.cwd(), 'data', 'editions')): ScenestEdition[] {
  if (!fs.existsSync(editionsDir)) return [];

  const files = fs
    .readdirSync(editionsDir)
    .filter(f => f.endsWith('.json'))
    .sort();

  const editions: ScenestEdition[] = [];
  for (const file of files) {
    try {
      const raw = fs.readFileSync(path.join(editionsDir, file), 'utf8');
      const parsed = JSON.parse(raw) as ScenestEdition;
      if (parsed && parsed.slug && Array.isArray(parsed.featuredPicks)) {
        editions.push(parsed);
      }
    } catch (err: any) {
      console.error(`[Editions] Failed to load ${file}: ${err.message}`);
    }
  }

  // Sort newest edition first
  return editions.sort((a, b) => {
    if (a.number !== b.number) return b.number - a.number;
    return new Date(b.sentAt).getTime() - new Date(a.sentAt).getTime();
  });
}
