import * as cheerio from 'cheerio';
import * as fs from 'fs';
import { EventCategory } from '../types/event';
import { ScenestEdition, ScenestFeaturedPick } from '../types/edition';
import { slugify, stripHtml } from '../utils/html';

export interface ParseOptions {
  number?: number;
  dateRangeLabel?: string;
  shortDateLabel?: string;
  subject?: string;
  sentAt?: string;
  sourceType?: ScenestEdition['sourceType'];
}

const SKIP_TEXT_PATTERNS = [
  /^unsubscribe\b/i,
  /^update profile\b/i,
  /^constant contact\b/i,
  /^rose media\s*\|/i,
  /^try email & social marketing/i,
  /^click here to promote your event/i,
  /^sent from my iphone$/i,
  /^begin forwarded message:?$/i
];

function decodeQuotedPrintable(input: string): string {
  return input
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * Extract headers and HTML body from a raw .eml file (handles multipart & quoted-printable).
 */
export function extractFromEml(rawEml: string): {
  subject?: string;
  from?: string;
  sentAt?: string;
  html: string;
} {
  const headerEnd = rawEml.search(/\r?\n\r?\n/);
  const headerBlock = headerEnd >= 0 ? rawEml.slice(0, headerEnd) : '';
  const bodyBlock = headerEnd >= 0 ? rawEml.slice(headerEnd).trim() : rawEml;

  // Unfold continuation header lines
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, ' ');
  const getHeader = (name: string): string | undefined => {
    const match = unfolded.match(new RegExp(`^${name}:\\s*(.+)$`, 'im'));
    return match?.[1]?.trim();
  };

  const subject = getHeader('Subject');
  const from = getHeader('From');
  const dateHeader = getHeader('Date');
  const sentAt = dateHeader && !Number.isNaN(Date.parse(dateHeader))
    ? new Date(dateHeader).toISOString()
    : undefined;

  const contentType = getHeader('Content-Type') || '';
  const boundaryMatch = contentType.match(/boundary="?([^";]+)"?/i);

  let html = '';
  if (boundaryMatch) {
    const parts = bodyBlock.split(`--${boundaryMatch[1]}`);
    for (const part of parts) {
      if (/content-type:\s*text\/html/i.test(part)) {
        const partSplit = part.search(/\r?\n\r?\n/);
        const partHeaders = partSplit >= 0 ? part.slice(0, partSplit) : '';
        let partBody = partSplit >= 0 ? part.slice(partSplit).trim() : part;
        if (/content-transfer-encoding:\s*base64/i.test(partHeaders)) {
          partBody = Buffer.from(partBody.replace(/\s+/g, ''), 'base64').toString('utf8');
        } else if (/content-transfer-encoding:\s*quoted-printable/i.test(partHeaders)) {
          partBody = decodeQuotedPrintable(partBody);
        }
        html = partBody;
        break;
      }
    }
  } else if (/quoted-printable/i.test(getHeader('Content-Transfer-Encoding') || '')) {
    html = decodeQuotedPrintable(bodyBlock);
  } else {
    html = bodyBlock;
  }

  return { subject, from, sentAt, html: html || bodyBlock };
}

function splitVenueRibbon(venue: string): { left: string; right?: string } {
  const words = venue.trim().toUpperCase().split(/\s+/);
  if (words.length <= 1) return { left: venue.toUpperCase() };
  const mid = Math.ceil(words.length / 2);
  return {
    left: words.slice(0, mid).join(' '),
    right: words.slice(mid).join(' ')
  };
}

function inferCategories(text: string): EventCategory[] {
  const cats = new Set<EventCategory>();
  if (/\b(opening|reception|preview|anniversary party|trunk show)\b/i.test(text)) {
    cats.add('Opening / Reception');
  }
  if (/\bmuseum\b/i.test(text)) cats.add('Museum');
  if (/\bphoto(graph|graphy)?\b/i.test(text)) cats.add('Photography');
  if (/\b(ceramic|pottery|sculpture|clay)\b/i.test(text)) cats.add('Sculpture & Ceramics');
  if (/\b(market|pop[\s-]?up|winter walk|holiday|trunk show)\b/i.test(text)) cats.add('Market / Pop-Up');
  if (/\b(workshop|class)\b/i.test(text)) cats.add('Workshop');
  if (/\b(tour|talk|lecture|q&a)\b/i.test(text)) cats.add('Talk / Tour');
  if (cats.size === 0) cats.add('Exhibition');
  return Array.from(cats);
}

function isUsableImageUrl(src: string | undefined): boolean {
  if (!src || !/^https?:\/\//i.test(src)) return false;
  if (/tracking|open\.aspx|pixel|1x1|social|facebook|instagram|twitter|constantcontact/i.test(src)) {
    return false;
  }
  return true;
}

/**
 * Deterministic parser for Constant Contact HTML emails from THE SCENEST.
 * Extracts edition metadata, intro essay, images, and feature blocks into a
 * reviewable ScenestEdition JSON structure (no LLM required).
 */
export function parseScenestHtml(html: string, options: ParseOptions = {}): ScenestEdition {
  const $ = cheerio.load(html);
  const fullText = stripHtml($.html());

  const numMatch = fullText.match(/\bNo\.?\s*(\d{1,4})\b/i);
  const editionNumber = options.number ?? (numMatch ? parseInt(numMatch[1], 10) : 0);
  const slug = editionNumber > 0 ? `no-${editionNumber}` : `edition-${Date.now()}`;

  const dateRangeMatch = fullText.match(/(\d{1,2}\/\d{1,2})[\/–\-\s]+(\d{1,2}\/\d{1,2})/);
  const shortDateLabel = options.shortDateLabel || dateRangeMatch?.[0] || '';
  const dateRangeLabel = options.dateRangeLabel || shortDateLabel || new Date().toLocaleDateString('en-US');

  const blocks: { type: 'text' | 'image'; text?: string; url?: string; link?: string }[] = [];
  const seenText = new Set<string>();

  // Walk meaningful paragraphs / headings / images in document order
  $('p, h1, h2, h3, h4, td, img').each((_, el) => {
    const tag = (el as any).tagName?.toLowerCase();
    if (tag === 'img') {
      const src = $(el).attr('src');
      const w = parseInt($(el).attr('width') || '0', 10);
      const h = parseInt($(el).attr('height') || '0', 10);
      if (!isUsableImageUrl(src)) return;
      if ((w > 0 && w < 120) || (h > 0 && h < 80)) return;
      const parentLink = $(el).closest('a').attr('href');
      blocks.push({ type: 'image', url: src, link: parentLink });
      return;
    }

    // Avoid duplicating wrapper table cells that contain nested p/td elements
    if (tag === 'td' && $(el).find('p, h1, h2, h3, h4, td').length > 0) return;

    const text = stripHtml($(el).text()).replace(/\s+/g, ' ').trim();
    if (!text || text.length < 18) return;
    if (SKIP_TEXT_PATTERNS.some(p => p.test(text))) return;
    if (seenText.has(text)) return;
    seenText.add(text);

    const link = $(el).find('a[href]').first().attr('href');
    blocks.push({ type: 'text', text, link });
  });

  // Heuristic segmentation: intro essay precedes the first short uppercase feature block
  const introEssay: string[] = [];
  const featuredPicks: ScenestFeaturedPick[] = [];
  let leadImageUrl: string | undefined;
  let currentPick: {
    title?: string;
    venue?: string;
    displayDate?: string;
    writeup: string[];
    imageUrls: string[];
    listingUrl?: string;
  } | null = null;

  const flushPick = () => {
    if (!currentPick || (!currentPick.title && currentPick.writeup.length === 0)) return;
    const title = currentPick.title || 'Featured Pick';
    const venue = currentPick.venue || 'Santa Fe';
    const ribbon = splitVenueRibbon(venue);
    const combinedText = `${title} ${venue} ${currentPick.writeup.join(' ')}`;

    featuredPicks.push({
      id: `${slug}-${slugify(title)}`,
      ribbonLeft: ribbon.left,
      ribbonRight: ribbon.right,
      venue,
      title,
      displayDate: currentPick.displayDate || dateRangeLabel,
      categories: inferCategories(combinedText),
      writeup: currentPick.writeup,
      imageUrl: currentPick.imageUrls[0],
      imageUrls: currentPick.imageUrls.length > 0 ? currentPick.imageUrls : undefined,
      listingUrl: currentPick.listingUrl
    });
    currentPick = null;
  };

  const looksLikeHeading = (text: string): boolean => {
    const letters = text.replace(/[^A-Za-z]/g, '');
    if (letters.length < 6 || text.length > 140) return false;
    const upperRatio = (letters.replace(/[^A-Z]/g, '').length) / letters.length;
    return upperRatio >= 0.78;
  };

  for (const block of blocks) {
    if (block.type === 'image' && block.url) {
      if (!leadImageUrl && introEssay.length === 0 && !currentPick) {
        leadImageUrl = block.url;
      } else if (currentPick) {
        currentPick.imageUrls.push(block.url);
        if (!currentPick.listingUrl && block.link && /^https?:\/\//i.test(block.link)) {
          currentPick.listingUrl = block.link;
        }
      }
      continue;
    }

    const text = block.text!;
    if (looksLikeHeading(text)) {
      if (currentPick && currentPick.writeup.length > 0) {
        flushPick();
      }
      if (!currentPick) {
        currentPick = {
          title: text,
          venue: 'Santa Fe',
          writeup: [],
          imageUrls: [],
          listingUrl: block.link
        };
      } else if (!currentPick.displayDate && /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun|\d{1,2}\s*[ap]m?)\b/i.test(text)) {
        currentPick.displayDate = text;
      } else {
        currentPick.title = `${currentPick.title} — ${text}`;
      }
      continue;
    }

    if (currentPick) {
      currentPick.writeup.push(text);
      if (!currentPick.listingUrl && block.link && /^https?:\/\//i.test(block.link)) {
        currentPick.listingUrl = block.link;
      }
    } else if (introEssay.length < 8) {
      introEssay.push(text);
    }
  }
  flushPick();

  return {
    slug,
    number: editionNumber,
    dateRangeLabel,
    shortDateLabel,
    sentAt: options.sentAt || new Date().toISOString(),
    subject: options.subject || `THE SCENEST No. ${editionNumber || ''}`.trim(),
    sender: 'Santa Fe Art Scene <joshua@rosecreative.ccsend.com>',
    leadImageUrl,
    introEssay,
    featuredPicks,
    publisherFooter: 'Rose Media | 369 Montezuma Avenue 641 | Santa Fe, NM 87505 US',
    sourceType: options.sourceType || 'html-import'
  };
}

export function parseScenestFile(filePath: string, options: ParseOptions = {}): ScenestEdition {
  const raw = fs.readFileSync(filePath, 'utf8');
  const lower = filePath.toLowerCase();

  if (lower.endsWith('.json')) {
    return JSON.parse(raw) as ScenestEdition;
  }

  if (lower.endsWith('.eml')) {
    const extracted = extractFromEml(raw);
    return parseScenestHtml(extracted.html, {
      ...options,
      subject: options.subject || extracted.subject,
      sentAt: options.sentAt || extracted.sentAt,
      sourceType: 'eml-import'
    });
  }

  return parseScenestHtml(raw, {
    ...options,
    sourceType: 'html-import'
  });
}
