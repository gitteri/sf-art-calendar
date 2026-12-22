import axios from 'axios';
import * as cheerio from 'cheerio';
import * as fs from 'fs';
import * as path from 'path';
import { ScenestEdition, ScenestGraphicPanel } from '../types/edition';
import { extractEditionWithGemini, isGeminiConfigured } from './geminiEditionExtractor';

export const DEFAULT_ARCHIVE_ID = 'a07ejrqwynd0';

interface ArchiveActivity {
  subject: string;
  campaignUrl: string;
}

export interface ParsedCampaignPage {
  campaignUrl: string;
  resolvedUrl: string;
  aid?: string;
  subject: string;
  ogDescription: string;
  issueNumber?: number;
  dateRangeLabel?: string;
  shortDateLabel?: string;
  sentAt: string;
  panels: ScenestGraphicPanel[];
}

const MONTH_MAP: Record<string, number> = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12
};

const MONTH_NAMES = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

function parseDateMetadata(ogDescription: string): {
  issueNumber?: number;
  dateRangeLabel?: string;
  shortDateLabel?: string;
  sentAt?: string;
} {
  const numMatch = ogDescription.match(/SCENEST\s+(?:NO\.?\s*)?(\d+)/i);
  const issueNumber = numMatch ? Number(numMatch[1]) : undefined;

  // Examples:
  // "Week of November 5-12, 2026"
  // "Week of November 26- December 2, 2026"
  // "Week of December 3-December 10, 2026"
  const rangeMatch = ogDescription.match(
    /Week\s+of\s+([A-Za-z]+)\s+(\d{1,2})\s*[–\-—]\s*(?:([A-Za-z]+)\s+)?(\d{1,2})(?:,?\s*(\d{4}))?/i
  );

  if (!rangeMatch) {
    return { issueNumber };
  }

  const startMonthNum = MONTH_MAP[rangeMatch[1].toLowerCase()];
  const startDay = Number(rangeMatch[2]);
  const endMonthNum = rangeMatch[3] ? MONTH_MAP[rangeMatch[3].toLowerCase()] : startMonthNum;
  const endDay = Number(rangeMatch[4]);
  const year = rangeMatch[5] ? Number(rangeMatch[5]) : new Date().getFullYear();

  if (!startMonthNum || !endMonthNum) {
    return { issueNumber };
  }

  const startMonthName = MONTH_NAMES[startMonthNum];
  const endMonthName = MONTH_NAMES[endMonthNum];
  const dateRangeLabel =
    startMonthNum === endMonthNum
      ? `${startMonthName} ${startDay} – ${endDay}, ${year}`
      : `${startMonthName} ${startDay} – ${endMonthName} ${endDay}, ${year}`;
  const shortDateLabel = `${startMonthNum}/${startDay}/${endMonthNum}/${endDay}`;

  const sentDate = new Date(Date.UTC(year, startMonthNum - 1, startDay, 15, 0, 0));
  return {
    issueNumber,
    dateRangeLabel,
    shortDateLabel,
    sentAt: Number.isNaN(sentDate.getTime()) ? undefined : sentDate.toISOString()
  };
}

function normalizeDateKey(label?: string): string {
  if (!label) return '';
  return label
    .toLowerCase()
    .replace(/\b(jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/g, m => {
      const full = MONTH_NAMES[MONTH_MAP[m]];
      return full ? full.toLowerCase() : m;
    })
    .replace(/[–—-]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/\s*-\s*/g, '-')
    .trim();
}

function normalizeSubjectKey(subject?: string): string {
  return (subject || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractAidFromUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return parsed.searchParams.get('aid') || undefined;
  } catch {
    return undefined;
  }
}

function isContentPanelImage(src: string): boolean {
  if (!src || !/^https?:\/\//i.test(src)) return false;
  if (/imgssl\.constantcontact\.com/i.test(src)) return false;
  if (/SocialIcons|referralLogos|tracking|pixel|1x1|spacer/i.test(src)) return false;
  return /files\.constantcontact\.com/i.test(src) || /ctctcdn\.com/i.test(src);
}

export async function fetchArchiveActivities(
  archiveId: string = process.env.CONSTANT_CONTACT_ARCHIVE_ID || DEFAULT_ARCHIVE_ID,
  limit = 100
): Promise<ArchiveActivity[]> {
  const url = `https://campaignlp.constantcontact.com/v1/archive/${encodeURIComponent(archiveId)}/activities?limit=${limit}`;
  const res = await axios.get<ArchiveActivity[]>(url, {
    timeout: 20000,
    headers: { 'User-Agent': 'TheScenestCalendarBot/1.0' }
  });
  if (!Array.isArray(res.data)) return [];
  return res.data.filter(item => item && item.subject && item.campaignUrl);
}

export async function fetchCampaignPage(activity: ArchiveActivity): Promise<ParsedCampaignPage> {
  let res: any;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      res = await axios.get<string>(activity.campaignUrl, {
        timeout: 25000,
        maxRedirects: 5,
        responseType: 'text',
        headers: { 'User-Agent': 'TheScenestCalendarBot/1.0' }
      });
      break;
    } catch (err: any) {
      if (err?.response?.status === 429 && attempt < 2) {
        await new Promise(resolve => setTimeout(resolve, 3500));
        continue;
      }
      throw err;
    }
  }

  const resolvedUrl = res.request?.res?.responseUrl || activity.campaignUrl;
  const aid = extractAidFromUrl(resolvedUrl);
  const $ = cheerio.load(res.data);

  const ogTitle = $('meta[property="og:title"]').attr('content')?.trim() || activity.subject.trim();
  const ogDescription = $('meta[property="og:description"]').attr('content')?.trim() || '';
  const metaDates = parseDateMetadata(ogDescription);

  const panels: ScenestGraphicPanel[] = [];
  const seenImages = new Set<string>();
  $('img').each((_, el) => {
    const src = ($(el).attr('src') || '').trim();
    if (!isContentPanelImage(src) || seenImages.has(src)) return;
    seenImages.add(src);
    const rawLink = ($(el).closest('a').attr('href') || '').trim();
    const linkUrl =
      rawLink && /^https?:\/\//i.test(rawLink) && !/constantcontact\.com|conta\.cc/i.test(rawLink)
        ? rawLink
        : undefined;
    const alt = ($(el).attr('alt') || '').trim() || undefined;
    panels.push({ imageUrl: src, linkUrl, alt });
  });

  return {
    campaignUrl: activity.campaignUrl,
    resolvedUrl,
    aid,
    subject: ogTitle,
    ogDescription,
    issueNumber: metaDates.issueNumber,
    dateRangeLabel: metaDates.dateRangeLabel,
    shortDateLabel: metaDates.shortDateLabel,
    sentAt: metaDates.sentAt || new Date().toISOString(),
    panels
  };
}

function buildEditionSlug(page: ParsedCampaignPage, usedSlugs: Set<string>): { slug: string; number: number } {
  const num = page.issueNumber || 0;
  let baseSlug = num > 0 ? `no-${num}` : `cc-${(page.aid || 'issue').toLowerCase()}`;
  if (!usedSlugs.has(baseSlug)) return { slug: baseSlug, number: num };

  // Handle typoed/duplicate issue numbers cleanly (e.g., two "SCENEST 52" issues)
  let suffix = 2;
  while (usedSlugs.has(`${baseSlug}-${suffix}`)) suffix++;
  return { slug: `${baseSlug}-${suffix}`, number: num };
}

function buildPanelsOnlyEdition(page: ParsedCampaignPage, slug: string, number: number): ScenestEdition {
  return {
    slug,
    number,
    dateRangeLabel: page.dateRangeLabel || 'Weekly Edition',
    shortDateLabel: page.shortDateLabel || (number > 0 ? `No. ${number}` : 'Guide'),
    sentAt: page.sentAt,
    subject: page.subject,
    sender: 'Santa Fe Art Scene <joshua@rosecreative.ccsend.com>',
    introEssay: [],
    featuredPicks: [],
    sourceType: 'constant-contact-archive',
    sourceCampaignUrl: page.campaignUrl,
    constantContactAid: page.aid,
    graphicPanels: page.panels,
    extractionStatus: 'panels-only'
  };
}

function findMatchingExistingEdition(page: ParsedCampaignPage, existing: ScenestEdition[]): ScenestEdition | undefined {
  const pageSubjectKey = normalizeSubjectKey(page.subject);
  const pageDateKey = normalizeDateKey(page.dateRangeLabel);

  return existing.find(ed => {
    if (page.aid && ed.constantContactAid === page.aid) return true;
    if (page.campaignUrl && ed.sourceCampaignUrl === page.campaignUrl) return true;
    // Match curated existing imports (like PDF no-55 / no-56) by subject or date range
    if (pageSubjectKey && normalizeSubjectKey(ed.subject) === pageSubjectKey) return true;
    if (pageDateKey && normalizeDateKey(ed.dateRangeLabel) === pageDateKey) return true;
    return false;
  });
}

export async function syncConstantContactArchive(
  editionsDir: string = path.join(process.cwd(), 'data', 'editions')
): Promise<{ added: number; upgraded: number; skipped: number }> {
  const archiveId = process.env.CONSTANT_CONTACT_ARCHIVE_ID || DEFAULT_ARCHIVE_ID;
  const maxPerRun = Number(process.env.MAX_ARCHIVE_EXTRACTIONS_PER_RUN || 10);
  const geminiReady = isGeminiConfigured();

  let activities: ArchiveActivity[];
  try {
    activities = await fetchArchiveActivities(archiveId, 100);
  } catch (err: any) {
    console.warn(`[CC Archive] Could not fetch archive (${archiveId}): ${err.message}`);
    return { added: 0, upgraded: 0, skipped: 0 };
  }

  console.log(`[CC Archive] Found ${activities.length} archived campaign(s) for ${archiveId}.`);
  if (!activities.length) return { added: 0, upgraded: 0, skipped: 0 };

  fs.mkdirSync(editionsDir, { recursive: true });
  const existingFiles = fs.readdirSync(editionsDir).filter(f => f.endsWith('.json'));
  const existing: ScenestEdition[] = [];
  const usedSlugs = new Set<string>();
  for (const file of existingFiles) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(editionsDir, file), 'utf8')) as ScenestEdition;
      if (parsed && parsed.slug) {
        existing.push(parsed);
        usedSlugs.add(parsed.slug);
      }
    } catch {
      // Ignore malformed files
    }
  }

  let added = 0;
  let upgraded = 0;
  let skipped = 0;
  let extractionAttempts = 0;
  let geminiHalted = false;
  const seenArchiveKeys = new Set<string>();

  for (const activity of activities) {
    if (!/scenest/i.test(activity.subject)) {
      skipped++;
      continue;
    }

    // Fast path: skip re-fetching conta.cc when we already stored this exact campaignUrl
    const urlMatch = existing.find(ed => ed.sourceCampaignUrl === activity.campaignUrl);
    if (urlMatch && urlMatch.graphicPanels && urlMatch.graphicPanels.length > 0) {
      if (urlMatch.extractionStatus !== 'panels-only' || !geminiReady || geminiHalted || extractionAttempts >= maxPerRun) {
        skipped++;
        continue;
      }
      extractionAttempts++;
      const cachedPage: ParsedCampaignPage = {
        campaignUrl: activity.campaignUrl,
        resolvedUrl: activity.campaignUrl,
        aid: urlMatch.constantContactAid,
        subject: urlMatch.subject,
        ogDescription: `${urlMatch.number ? `SCENEST ${urlMatch.number}: ` : ''}${urlMatch.dateRangeLabel}`,
        issueNumber: urlMatch.number || undefined,
        dateRangeLabel: urlMatch.dateRangeLabel,
        shortDateLabel: urlMatch.shortDateLabel,
        sentAt: urlMatch.sentAt,
        panels: urlMatch.graphicPanels
      };
      try {
        console.log(`[CC Archive] Upgrading ${urlMatch.slug} (${cachedPage.subject}) with Gemini Vision (${extractionAttempts}/${maxPerRun})...`);
        const extracted = await extractEditionWithGemini(cachedPage, urlMatch.slug);
        const merged: ScenestEdition = {
          ...extracted,
          slug: urlMatch.slug,
          number: extracted.number || urlMatch.number,
          sourceCampaignUrl: cachedPage.campaignUrl,
          constantContactAid: cachedPage.aid,
          graphicPanels: cachedPage.panels,
          sourceType: 'constant-contact-archive',
          extractionStatus: 'complete'
        };
        fs.writeFileSync(path.join(editionsDir, `${urlMatch.slug}.json`), JSON.stringify(merged, null, 2) + '\n', 'utf8');
        Object.assign(urlMatch, merged);
        upgraded++;
        continue;
      } catch (err: any) {
        const status = err?.response?.status;
        const detail = err?.response?.data?.error?.message || err.message;
        console.warn(`[CC Archive] Gemini extraction failed for ${urlMatch.slug}: ${status ? `HTTP ${status} ` : ''}${detail}`);
        if ([400, 401, 403, 404, 429].includes(status)) {
          console.warn('[CC Archive] Stopping further Gemini calls for this run.');
          geminiHalted = true;
        }
        skipped++;
        continue;
      }
    }

    // Small pacing delay avoids Constant Contact 429s when fetching multiple new campaigns
    await new Promise(resolve => setTimeout(resolve, 400));

    let page: ParsedCampaignPage;
    try {
      page = await fetchCampaignPage(activity);
    } catch (err: any) {
      console.warn(`[CC Archive] Failed to fetch campaign ${activity.campaignUrl}: ${err.message}`);
      skipped++;
      continue;
    }

    // Dedupe resends inside the archive list itself (e.g. identical subject + date range)
    const archiveDedupeKey = `${normalizeSubjectKey(page.subject)}|${normalizeDateKey(page.dateRangeLabel)}`;
    if (seenArchiveKeys.has(archiveDedupeKey)) {
      console.log(`[CC Archive] Skipping duplicate archive entry: ${page.subject} (${page.aid || page.campaignUrl})`);
      skipped++;
      continue;
    }
    seenArchiveKeys.add(archiveDedupeKey);

    const match = findMatchingExistingEdition(page, existing);
    if (match) {
      // Backfill campaign URL / graphic panels onto curated PDF editions without overwriting Joshua's curated text
      let changed = false;
      if (!match.sourceCampaignUrl && page.campaignUrl) {
        match.sourceCampaignUrl = page.campaignUrl;
        changed = true;
      }
      if (!match.constantContactAid && page.aid) {
        match.constantContactAid = page.aid;
        changed = true;
      }
      if ((!match.graphicPanels || !match.graphicPanels.length) && page.panels.length) {
        match.graphicPanels = page.panels;
        changed = true;
      }

      // Upgrade panels-only editions when GEMINI_API_KEY becomes available
      if (match.extractionStatus === 'panels-only' && geminiReady && !geminiHalted && extractionAttempts < maxPerRun) {
        extractionAttempts++;
        try {
          console.log(`[CC Archive] Upgrading ${match.slug} (${page.subject}) with Gemini Vision (${extractionAttempts}/${maxPerRun})...`);
          const extracted = await extractEditionWithGemini(page, match.slug);
          const merged: ScenestEdition = {
            ...extracted,
            slug: match.slug,
            number: extracted.number || match.number,
            sourceCampaignUrl: page.campaignUrl,
            constantContactAid: page.aid,
            graphicPanels: page.panels,
            sourceType: 'constant-contact-archive',
            extractionStatus: 'complete'
          };
          fs.writeFileSync(path.join(editionsDir, `${match.slug}.json`), JSON.stringify(merged, null, 2) + '\n', 'utf8');
          Object.assign(match, merged);
          upgraded++;
          continue;
        } catch (err: any) {
          const status = err?.response?.status;
          const detail = err?.response?.data?.error?.message || err.message;
          console.warn(`[CC Archive] Gemini extraction failed for ${match.slug}: ${status ? `HTTP ${status} ` : ''}${detail}`);
          if ([400, 401, 403, 404, 429].includes(status)) {
            console.warn('[CC Archive] Stopping further Gemini calls for this run.');
            geminiHalted = true;
          }
        }
      }

      if (changed) {
        fs.writeFileSync(path.join(editionsDir, `${match.slug}.json`), JSON.stringify(match, null, 2) + '\n', 'utf8');
      }
      skipped++;
      continue;
    }

    const { slug, number } = buildEditionSlug(page, usedSlugs);
    usedSlugs.add(slug);

    let newEdition: ScenestEdition;
    if (geminiReady && !geminiHalted && extractionAttempts < maxPerRun) {
      extractionAttempts++;
      try {
        console.log(`[CC Archive] Extracting new issue ${slug} (${page.subject}) with Gemini Vision (${extractionAttempts}/${maxPerRun})...`);
        newEdition = await extractEditionWithGemini(page, slug);
        newEdition.slug = slug;
        newEdition.sourceCampaignUrl = page.campaignUrl;
        newEdition.constantContactAid = page.aid;
        newEdition.graphicPanels = page.panels;
        newEdition.sourceType = 'constant-contact-archive';
        newEdition.extractionStatus = 'complete';
      } catch (err: any) {
        const status = err?.response?.status;
        const detail = err?.response?.data?.error?.message || err.message;
        console.warn(`[CC Archive] Gemini extraction failed for ${slug}, saving panels-only fallback: ${status ? `HTTP ${status} ` : ''}${detail}`);
        if ([400, 401, 403, 404, 429].includes(status)) {
          console.warn('[CC Archive] Stopping further Gemini calls for this run.');
          geminiHalted = true;
        }
        newEdition = buildPanelsOnlyEdition(page, slug, number);
      }
    } else {
      if (!geminiReady) {
        console.log(`[CC Archive] GEMINI_API_KEY not set — saving ${slug} as graphic panels (archive view ready).`);
      }
      newEdition = buildPanelsOnlyEdition(page, slug, number);
    }

    fs.writeFileSync(path.join(editionsDir, `${slug}.json`), JSON.stringify(newEdition, null, 2) + '\n', 'utf8');
    existing.push(newEdition);
    added++;
  }

  console.log(`[CC Archive] Sync complete: ${added} added, ${upgraded} upgraded, ${skipped} skipped.`);
  return { added, upgraded, skipped };
}
