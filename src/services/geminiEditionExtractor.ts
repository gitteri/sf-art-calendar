import axios from 'axios';
import { ScenestEdition, ScenestFeaturedPick, ScenestGuideSection } from '../types/edition';
import { EventCategory } from '../types/event';
import { mapWithConcurrency } from '../utils/concurrency';
import type { ParsedCampaignPage } from './constantContactArchive';

const DEFAULT_GEMINI_MODEL = 'gemini-flash-lite-latest';
const FALLBACK_GEMINI_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'];

const VALID_CATEGORIES = new Set<EventCategory>([
  'Opening / Reception',
  'Exhibition',
  'Museum',
  'Photography',
  'Sculpture & Ceramics',
  'Drawing & Painting',
  'Mixed Media & Fiber',
  'Market / Pop-Up',
  'Talk / Tour',
  'Workshop'
]);

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 10);
}

function slugifyToken(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36) || 'item';
}

function normalizeCategories(raw: unknown): EventCategory[] {
  if (!Array.isArray(raw)) return ['Exhibition'];
  const clean = raw
    .map(v => String(v).trim() as EventCategory)
    .filter(v => VALID_CATEGORIES.has(v));
  return clean.length ? Array.from(new Set(clean)) : ['Exhibition'];
}

function detectMimeType(contentType: string | undefined, url: string): string {
  if (contentType && /^image\/(jpeg|png|webp|gif)/i.test(contentType)) {
    return contentType.split(';')[0].trim().toLowerCase();
  }
  if (/\.png(\?|$)/i.test(url)) return 'image/png';
  if (/\.webp(\?|$)/i.test(url)) return 'image/webp';
  return 'image/jpeg';
}

async function downloadPanelInlineData(url: string): Promise<{ mimeType: string; data: string } | null> {
  try {
    const res = await axios.get<ArrayBuffer>(url, {
      timeout: 20000,
      responseType: 'arraybuffer',
      headers: { 'User-Agent': 'TheScenestCalendarBot/1.0' }
    });
    const rawContentType = res.headers['content-type'];
    const mimeType = detectMimeType(typeof rawContentType === 'string' ? rawContentType : undefined, url);
    const data = Buffer.from(res.data).toString('base64');
    return { mimeType, data };
  } catch (err: any) {
    console.warn(`[Gemini Extractor] Skipping panel image (${url}): ${err.message}`);
    return null;
  }
}

interface RawGeminiExtraction {
  issueNumber?: number;
  dateRangeLabel?: string;
  shortDateLabel?: string;
  leadArtist?: string;
  leadArtworkTitle?: string;
  leadImagePanelIndex?: number | null;
  epigraph?: {
    lines?: string[];
    attribution?: string;
  } | null;
  introEssay?: string[];
  featuredPicks?: Array<{
    ribbonLeft?: string;
    ribbonRight?: string;
    venue?: string;
    address?: string;
    title?: string;
    displayDate?: string;
    startDate?: string | null;
    endDate?: string | null;
    hasTime?: boolean;
    categories?: string[];
    writeup?: string[];
    pullQuote?: string | null;
    imagePanelIndex?: number | null;
    linkPanelIndex?: number | null;
    listingUrl?: string | null;
    sourceNote?: string | null;
  }>;
  guides?: Array<{
    ribbonLeft?: string;
    ribbonRight?: string;
    items?: Array<{
      title?: string;
      description?: string;
      venue?: string;
      address?: string;
      displayDate?: string;
      startDate?: string | null;
      endDate?: string | null;
      categories?: string[];
      linkPanelIndex?: number | null;
      listingUrl?: string | null;
    }>;
  }>;
  publisherFooter?: string;
}

function buildExtractionPrompt(page: ParsedCampaignPage, recitationSafe = false): string {
  const validCategories = Array.from(VALID_CATEGORIES).join(', ');
  const writeupRule = recitationSafe
    ? `2. Summarize Joshua's editorial commentary in concise, original prose (1-2 paragraphs per pick) preserving all factual details (artists, venues, dates, themes, exhibitions). Do NOT transcribe poems, lyrics, or long prose verbatim.`
    : `2. Transcribe Joshua's writing accurately verbatim into clean paragraphs (no OCR artifacts, no hyphenation artifacts, fix obvious line-wrap breaks only).`;
  const epigraphRule = recitationSafe
    ? `7. Set epigraph to null and pullQuote to null (do not reproduce poems or literary quotes). Summarize the introEssay in 1-2 concise original paragraphs, and extract any special guide sections (like Holiday Pop-Ups Guide, Markets Guide, etc.) into guides[].`
    : `7. Extract the opening poem/quote epigraph (lines[] + attribution) if present, the introEssay paragraphs, and any special guide sections (like Holiday Pop-Ups Guide, Markets Guide, etc.) into guides[].`;

  return `You are transcribing an issue of "THE SCENEST" (a weekly Santa Fe, NM art & gallery newsletter by Joshua Rose / Rose Media) from its ordered InDesign graphic panels.

Metadata from email header:
- Subject: ${page.subject}
- Description: ${page.ogDescription}
- Detected Issue Number: ${page.issueNumber ?? 'unknown'}
- Detected Date Range: ${page.dateRangeLabel ?? 'unknown'}

Rules:
1. Preserve EXACT newsletter order for featuredPicks and guide items.
${writeupRule}
3. Skip Rose Media advertisements, "advertise in The Scenest" banners, social media follow banners, and Constant Contact footers.
4. For each featured pick, extract its ribbon banner left/right text, venue, street address (if shown), exhibition/event title, human-readable displayDate, ISO startDate/endDate (UTC ISO string when a specific date is known; otherwise null), categories chosen ONLY from [${validCategories}], writeup paragraphs, and pullQuote (${recitationSafe ? 'null' : 'if present'}).
5. Use imagePanelIndex (0-based integer from the panel markers) pointing to the artwork/photo panel best representing that pick (or null if none). Prefer panels showing artwork rather than dense text-only blocks.
6. Use linkPanelIndex (0-based integer) pointing to a panel whose provided linkUrl matches that pick/guide item (or null if none). Do NOT invent URLs.
${epigraphRule}
8. Return STRICT JSON only (no markdown fences) matching this shape:
{
  "issueNumber": number,
  "dateRangeLabel": "Month D – D, YYYY",
  "shortDateLabel": "M/D/M/D",
  "leadArtist": string | null,
  "leadArtworkTitle": string | null,
  "leadImagePanelIndex": number | null,
  "epigraph": { "lines": string[], "attribution": string } | null,
  "introEssay": string[],
  "featuredPicks": [
    {
      "ribbonLeft": string,
      "ribbonRight": string | null,
      "venue": string,
      "address": string | null,
      "title": string,
      "displayDate": string,
      "startDate": string | null,
      "endDate": string | null,
      "hasTime": boolean,
      "categories": string[],
      "writeup": string[],
      "pullQuote": string | null,
      "imagePanelIndex": number | null,
      "linkPanelIndex": number | null,
      "sourceNote": string | null
    }
  ],
  "guides": [
    {
      "ribbonLeft": string,
      "ribbonRight": string | null,
      "items": [
        {
          "title": string,
          "description": string,
          "venue": string,
          "address": string | null,
          "displayDate": string,
          "startDate": string | null,
          "endDate": string | null,
          "categories": string[],
          "linkPanelIndex": number | null
        }
      ]
    }
  ],
  "publisherFooter": string
}`;
}

function resolvePanelUrl(index: number | null | undefined, page: ParsedCampaignPage, field: 'imageUrl' | 'linkUrl'): string | undefined {
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= page.panels.length) {
    return undefined;
  }
  return page.panels[index]?.[field];
}

function safeIsoDate(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export async function extractEditionWithGemini(page: ParsedCampaignPage, editionSlug: string): Promise<ScenestEdition> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured');
  }
  const primaryModel = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const modelsToTry = Array.from(new Set([primaryModel, ...FALLBACK_GEMINI_MODELS]));

  // Download panel images concurrently (keep ordering intact)
  const downloaded = await mapWithConcurrency(page.panels, 4, async (panel, idx) => ({
    idx,
    panel,
    inlineData: await downloadPanelInlineData(panel.imageUrl)
  }));

  const parts: Array<Record<string, unknown>> = [{ text: buildExtractionPrompt(page) }];
  let imageCount = 0;
  for (const item of downloaded) {
    if (!item.inlineData) continue;
    parts.push({
      text: `PANEL INDEX ${item.idx}${item.panel.linkUrl ? ` (linkUrl: ${item.panel.linkUrl})` : ' (no link)'}`
    });
    parts.push({ inlineData: item.inlineData });
    imageCount++;
  }

  if (imageCount === 0) {
    throw new Error(`No graphic panels could be downloaded for ${page.campaignUrl}`);
  }

  let res: any;
  let lastErr: any;
  let parsed: RawGeminiExtraction | undefined;
  let recitationSafe = false;
  for (let i = 0; i < modelsToTry.length; i++) {
    const model = modelsToTry[i];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        parts[0] = { text: buildExtractionPrompt(page, recitationSafe) };
        res = await axios.post(
          endpoint,
          {
            contents: [{ role: 'user', parts }],
            generationConfig: {
              temperature: recitationSafe ? 0.3 : attempt === 1 ? 0.1 : 0,
              responseMimeType: 'application/json'
            }
          },
          {
            timeout: 120000,
            headers: { 'Content-Type': 'application/json' }
          }
        );
        const candidate = res.data?.candidates?.[0];
        const finishReason = candidate?.finishReason;
        const blockReason = res.data?.promptFeedback?.blockReason;
        const rawText = candidate?.content?.parts
          ?.map((p: any) => p.text || '')
          .join('')
          .trim();
        if (!rawText) {
          if (finishReason === 'RECITATION') {
            recitationSafe = true;
          }
          const detail = finishReason
            ? `finishReason: ${finishReason}`
            : blockReason
              ? `blockReason: ${blockReason}`
              : 'no candidate text';
          throw new Error(`Gemini returned an empty response (${detail})`);
        }
        const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        parsed = JSON.parse(cleaned) as RawGeminiExtraction;
        lastErr = undefined;
        break;
      } catch (err: any) {
        lastErr = err;
        const status = err?.response?.status;
        const isJsonError = err instanceof SyntaxError || /empty response/i.test(err?.message || '');
        const retryable = isJsonError || status === 503 || status === 500 || status === 429 || err?.code === 'ECONNABORTED';
        if (!retryable) throw err;
        const delayMs = isJsonError ? 1500 : attempt === 1 ? 4000 : 8000;
        const reason = status ? `HTTP ${status}` : err.message;
        const modeNote = recitationSafe && /RECITATION/i.test(reason) ? ' — switching to recitation-safe summary mode' : '';
        console.warn(`[Gemini Extractor] ${model} attempt ${attempt} failed (${reason}${modeNote}); ${attempt < 2 ? `retrying in ${delayMs / 1000}s...` : 'trying fallback model...'}`);
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }
    if (!lastErr && parsed) break;
  }
  if (lastErr || !parsed) {
    throw lastErr || new Error('All Gemini models failed');
  }

  const issueNumber = page.issueNumber || Number(parsed.issueNumber) || 0;
  const usedIds = new Set<string>();
  const makeUniqueId = (prefix: string, label: string): string => {
    const base = `${editionSlug}-${prefix}-${slugifyToken(label)}`;
    let candidate = base;
    let n = 2;
    while (usedIds.has(candidate)) {
      candidate = `${base}-${n++}`;
    }
    usedIds.add(candidate);
    return candidate;
  };

  const featuredPicks: ScenestFeaturedPick[] = (parsed.featuredPicks || [])
    .filter(p => p && p.title && p.venue)
    .map(p => {
      const id = makeUniqueId('pick', `${p.venue}-${p.title}`);
      const imageUrl = resolvePanelUrl(p.imagePanelIndex, page, 'imageUrl');
      const listingUrl = resolvePanelUrl(p.linkPanelIndex, page, 'linkUrl') || (typeof p.listingUrl === 'string' && /^https?:\/\//i.test(p.listingUrl) ? p.listingUrl : undefined);
      return {
        id,
        ribbonLeft: (p.ribbonLeft || p.venue || 'FEATURED').trim(),
        ribbonRight: p.ribbonRight ? p.ribbonRight.trim() : undefined,
        venue: p.venue!.trim(),
        address: p.address ? p.address.trim() : undefined,
        title: p.title!.trim(),
        displayDate: (p.displayDate || page.dateRangeLabel || '').trim(),
        startDate: safeIsoDate(p.startDate),
        endDate: safeIsoDate(p.endDate),
        hasTime: Boolean(p.hasTime),
        categories: normalizeCategories(p.categories),
        writeup: Array.isArray(p.writeup) ? p.writeup.map(s => String(s).trim()).filter(Boolean) : [],
        pullQuote: p.pullQuote ? p.pullQuote.trim() : undefined,
        imageUrl,
        listingUrl,
        sourceNote: p.sourceNote ? p.sourceNote.trim() : undefined
      };
    });

  const guides: ScenestGuideSection[] = (parsed.guides || [])
    .filter(g => g && Array.isArray(g.items) && g.items.length > 0)
    .map(g => ({
      ribbonLeft: (g.ribbonLeft || 'GUIDE').trim(),
      ribbonRight: g.ribbonRight ? g.ribbonRight.trim() : undefined,
      items: g.items!
        .filter(item => item && item.title && item.venue)
        .map(item => ({
          id: makeUniqueId('guide', `${item.venue}-${item.title}`),
          title: item.title!.trim(),
          description: (item.description || '').trim(),
          venue: item.venue!.trim(),
          address: item.address ? item.address.trim() : undefined,
          displayDate: (item.displayDate || page.dateRangeLabel || '').trim(),
          startDate: safeIsoDate(item.startDate),
          endDate: safeIsoDate(item.endDate),
          categories: normalizeCategories(item.categories),
          listingUrl:
            resolvePanelUrl(item.linkPanelIndex, page, 'linkUrl') ||
            (typeof item.listingUrl === 'string' && /^https?:\/\//i.test(item.listingUrl) ? item.listingUrl : undefined)
        }))
    }));

  return {
    slug: editionSlug,
    number: issueNumber,
    dateRangeLabel: page.dateRangeLabel || parsed.dateRangeLabel || 'Weekly Edition',
    shortDateLabel: page.shortDateLabel || parsed.shortDateLabel || `No. ${issueNumber}`,
    sentAt: page.sentAt,
    subject: page.subject,
    sender: 'Santa Fe Art Scene <joshua@rosecreative.ccsend.com>',
    leadArtist: parsed.leadArtist || undefined,
    leadArtworkTitle: parsed.leadArtworkTitle || undefined,
    leadImageUrl: resolvePanelUrl(parsed.leadImagePanelIndex, page, 'imageUrl'),
    epigraph:
      parsed.epigraph && Array.isArray(parsed.epigraph.lines) && parsed.epigraph.lines.length
        ? {
            lines: parsed.epigraph.lines.map(l => String(l).trim()).filter(Boolean),
            attribution: (parsed.epigraph.attribution || '').trim()
          }
        : undefined,
    introEssay: Array.isArray(parsed.introEssay) ? parsed.introEssay.map(p => String(p).trim()).filter(Boolean) : [],
    featuredPicks,
    guides: guides.length ? guides : undefined,
    publisherFooter: parsed.publisherFooter || 'Rose Media · Santa Fe, NM',
    sourceType: 'constant-contact-archive',
    sourceCampaignUrl: page.campaignUrl,
    constantContactAid: page.aid,
    graphicPanels: page.panels,
    extractionStatus: 'complete'
  };
}
