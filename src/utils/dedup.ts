import stringSimilarity from 'string-similarity';
import { ArtEvent, EventCategory, EventSource } from '../types/event';
import { ScenestEdition, ScenestFeaturedPick } from '../types/edition';
import { formatSantaFeDateKey } from './html';
import { classifyNeighborhood } from './neighborhoods';

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'of', 'and', 'in', 'at', 'for', 'on', 'with', 'to', 'by',
  'gallery', 'galleries', 'museum', 'contemporary', 'fine', 'art', 'arts',
  'santa', 'fe', 'nm', 'new', 'mexico', 'opening', 'reception', 'exhibition',
  'show', 'presents', 'group', 'solo', 'annual'
]);

const VENUE_ALIASES: Record<string, string> = {
  'new mexico museum of art': 'new mexico museum of art',
  'nm museum of art': 'new mexico museum of art',
  'nmmoa': 'new mexico museum of art',
  'site santa fe': 'site santa fe',
  'blue rain gallery': 'blue rain gallery',
  'zane bennett': 'zane bennett contemporary art',
  'zane bennett contemporary art': 'zane bennett contemporary art',
  'sun & dust': 'sun & dust gallery',
  'sun and dust gallery': 'sun & dust gallery',
  'sun & dust gallery': 'sun & dust gallery',
  'king galleries': 'king galleries',
  'iaia museum of contemporary native arts': 'iaia mocna',
  'mocna': 'iaia mocna',
  'museum of contemporary native arts': 'iaia mocna',
  'hecho a mano': 'hecho a mano',
  'evoke contemporary': 'evoke contemporary',
  'charlotte jackson fine art': 'charlotte jackson fine art',
  'gerald peters contemporary': 'gerald peters contemporary',
  'monroe gallery of photography': 'monroe gallery of photography',
  'vladem contemporary': 'vladem contemporary',
  '4kinship': '4kinship',
  '4 kinship': '4kinship',
  'sensoria': 'sensoria',
  'relay': 'relay santa fe',
  'relay santa fe': 'relay santa fe',
  'lewallengalleries': 'lewallen galleries',
  'lewallen galleries': 'lewallen galleries',
  'the ownings gallery': 'the owings gallery',
  'the owings gallery': 'the owings gallery',
  'museum of international folk art neutrogena lounge': 'museum of international folk art',
  'museum of international folk art': 'museum of international folk art',
  'el zaguan at the historic santa fe foundation': 'el zaguan historic santa fe foundation',
  'el zaguan historic santa fe foundation': 'el zaguan historic santa fe foundation'
};

const CANONICAL_VENUE_DISPLAY: Record<string, string> = {
  'evoke contemporary': 'EVOKE Contemporary',
  'relay santa fe': 'Relay Santa Fe',
  'lewallen galleries': 'LewAllen Galleries',
  'the owings gallery': 'The Owings Gallery',
  'heidi loewen fine art': 'Heidi Loewen Fine Art',
  'art is gallery': 'Art Is Gallery',
  'smoke the moon': 'Smoke the Moon',
  'underwood gallery': 'Underwood Gallery',
  'museum of international folk art': 'Museum of International Folk Art',
  'iaia mocna': 'IAIA Museum of Contemporary Native Arts (MoCNA)',
  'el zaguan historic santa fe foundation': 'El Zaguán / Historic Santa Fe Foundation',
  'center for contemporary arts santa fe': 'Center for Contemporary Arts',
  'site santa fe': 'SITE Santa Fe',
  'vivo contemporary': 'ViVO Contemporary',
  'tai modern': 'TAI Modern',
  'new mexico museum of art': 'New Mexico Museum of Art',
  'blue rain gallery': 'Blue Rain Gallery',
  'zane bennett contemporary art': 'Zane Bennett Contemporary Art',
  'sun & dust gallery': 'Sun & Dust Gallery',
  'king galleries': 'King Galleries',
  'hecho a mano': 'Hecho a Mano',
  'monroe gallery of photography': 'Monroe Gallery of Photography',
  'charlotte jackson fine art': 'Charlotte Jackson Fine Art',
  'gerald peters contemporary': 'Gerald Peters Contemporary',
  'vladem contemporary': 'Vladem Contemporary',
  '4kinship': '4Kinship',
  'sensoria': 'Sensoria'
};

const VENUE_WEBSITES: Record<string, string> = {
  'evoke contemporary': 'https://www.evokecontemporary.com',
  'relay santa fe': 'https://www.relaysantafe.org',
  'lewallen galleries': 'https://lewallengalleries.com',
  'the owings gallery': 'https://www.owingsgallery.com',
  'heidi loewen fine art': 'https://www.heidiloewen.com',
  'smoke the moon': 'https://www.smokethemoon.com',
  'underwood gallery': 'https://underwoodgallerynm.com',
  'museum of international folk art': 'https://www.internationalfolkart.org',
  'iaia mocna': 'https://iaia.edu/museum',
  'el zaguan historic santa fe foundation': 'https://www.historicsantafe.org',
  'center for contemporary arts santa fe': 'https://ccasantafe.org',
  'center for contemporary arts': 'https://ccasantafe.org',
  'site santa fe': 'https://www.sitesantafe.org',
  'vivo contemporary': 'https://www.vivocontemporary.com',
  'tai modern': 'https://taimodern.com',
  'new mexico museum of art': 'https://www.nmartmuseum.dca.nm.gov',
  'new mexico history museum': 'https://www.nmhistorymuseum.org',
  'blue rain gallery': 'https://blueraingallery.com',
  'zane bennett contemporary art': 'https://zanebennettgallery.com',
  'sun & dust gallery': 'https://sunanddust.gallery',
  'king galleries': 'https://kinggalleries.com',
  'hecho a mano': 'https://hechoamano.org',
  'monroe gallery of photography': 'https://www.monroegallery.com',
  'charlotte jackson fine art': 'https://www.charlottejackson.com',
  'gerald peters contemporary': 'https://www.gpcontemporary.com',
  'vladem contemporary': 'https://www.nmartmuseum.dca.nm.gov/vladem-contemporary/',
  '4kinship': 'https://www.4kinship.com',
  'obscura gallery': 'https://www.obscuragallery.net',
  'pie projects contemporary art': 'https://pieprojects.org',
  'kouri corrao gallery': 'https://kouricorrao.com',
  'k contemporary': 'https://kcontemporaryart.com',
  'vital spaces': 'https://www.vitalspaces.org',
  'edition one gallery': 'https://www.editiononegallery.com',
  'new concept gallery': 'https://www.newconceptgallery.com',
  'mclarry fine art': 'https://www.mclarryfineart.com',
  'andrea fisher fine pottery': 'https://www.andreafisherpottery.com',
  'antieau gallery santa fe': 'https://www.antieaugallery.com',
  'jen tough gallery': 'https://www.jentough.gallery',
  'santa fe childrens museum': 'https://santafechildrensmuseum.org',
  'house of eternal return': 'https://meowwolf.com/visit/santa-fe',
  'museum of new mexico foundation': 'https://www.museumfoundation.org',
  'santa fe community college': 'https://www.sfcc.edu',
  'big happy': 'https://www.bighappysf.com',
  'paseo pottery': 'https://paseopottery.com',
  'dusk gallery': 'https://www.duskgallerysantafe.com',
  'rainbow rainbow': 'https://www.rainbowrainbowsantafe.com'
};

export function getVenueWebsite(venue: string): string | undefined {
  return VENUE_WEBSITES[normalizeVenue(venue)];
}

export function normalizeVenue(venue: string): string {
  const cleaned = venue
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/[^a-z0-9& ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return VENUE_ALIASES[cleaned] || cleaned;
}

/**
 * Return a clean, canonical display name for a venue so duplicates like
 * "EVOKE Contemporary", "Evoke Contemporary", and "evoke contemporary" merge into one.
 */
export function canonicalizeVenueDisplay(venue: string): string {
  const trimmed = (venue || '').trim();
  if (!trimmed) return 'Santa Fe Venue';
  const norm = normalizeVenue(trimmed);
  if (CANONICAL_VENUE_DISPLAY[norm]) return CANONICAL_VENUE_DISPLAY[norm];
  // Also strip common room sub-suffixes on museums ("Museum X - Room Y")
  const baseOnly = trimmed.replace(/\s*[-–]\s*(neutrogena lounge|auditorium|atrium|lobby|gallery \d+)$/i, '').trim();
  const baseNorm = normalizeVenue(baseOnly);
  if (CANONICAL_VENUE_DISPLAY[baseNorm]) return CANONICAL_VENUE_DISPLAY[baseNorm];
  return baseOnly;
}

export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/^(opening reception|closing reception|artist reception|exhibition opening|reception)\s*[:|–-]\s*/i, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function significantTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, ' ')
      .split(/\s+/)
      .filter(t => t.length >= 3 && !STOP_WORDS.has(t))
  );
}

function tokenOverlapRatio(a: string, b: string): number {
  const ta = significantTokens(a);
  const tb = significantTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const tok of ta) {
    if (tb.has(tok)) shared++;
  }
  return shared / Math.min(ta.size, tb.size);
}

function isSameVenue(a: string, b: string): boolean {
  const na = normalizeVenue(a);
  const nb = normalizeVenue(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 5 && nb.length >= 5 && (na.includes(nb) || nb.includes(na))) return true;
  return stringSimilarity.compareTwoStrings(na, nb) >= 0.84;
}

function isSameTitle(a: string, b: string): boolean {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (stringSimilarity.compareTwoStrings(na, nb) >= 0.78) return true;
  return tokenOverlapRatio(na, nb) >= 0.75;
}

function sourcePriority(sources: EventSource[]): number {
  if (sources.includes('The Scenest')) return 4;
  if (sources.includes('Southwest Contemporary')) return 3;
  if (sources.includes('Santa Fe Reporter')) return 2;
  return 1;
}

function mergeEvents(existing: ArtEvent, incoming: ArtEvent): ArtEvent {
  const preferIncoming = sourcePriority(incoming.sources) > sourcePriority(existing.sources);
  const mergedSources = Array.from(new Set<EventSource>([...existing.sources, ...incoming.sources]));

  const linkMap = new Map<EventSource, string | undefined>();
  for (const l of [...existing.sourceLinks, ...incoming.sourceLinks]) {
    if (!linkMap.has(l.source) || (!linkMap.get(l.source) && l.url)) {
      linkMap.set(l.source, l.url);
    }
  }

  const mergedCategories = Array.from(
    new Set<EventCategory>([...existing.categories, ...incoming.categories])
  );

  const pickDescription = (): string | undefined => {
    const a = existing.description?.trim() || '';
    const b = incoming.description?.trim() || '';
    if (!a) return b || undefined;
    if (!b) return a || undefined;
    return b.length > a.length && b.length <= 1600 ? b : a;
  };

  const canonicalVenue = canonicalizeVenueDisplay(
    existing.venue.length >= incoming.venue.length ? existing.venue : incoming.venue
  );

  return {
    ...existing,
    title: preferIncoming ? incoming.title : existing.title,
    venue: canonicalVenue,
    venueUrl: existing.venueUrl || incoming.venueUrl || getVenueWebsite(canonicalVenue),
    address: existing.address || incoming.address,
    city: existing.city || incoming.city,
    neighborhood:
      existing.neighborhood ||
      incoming.neighborhood ||
      classifyNeighborhood(canonicalVenue, existing.address || incoming.address, existing.city || incoming.city),
    endDate: existing.endDate || incoming.endDate,
    displayDate: existing.displayDate || incoming.displayDate,
    hasTime: existing.hasTime || incoming.hasTime,
    categories: mergedCategories,
    priceText: existing.priceText || incoming.priceText,
    isFree: existing.isFree ?? incoming.isFree,
    description: pickDescription(),
    imageUrl: existing.imageUrl || incoming.imageUrl,
    listingUrl: existing.listingUrl || incoming.listingUrl,
    ticketUrl: existing.ticketUrl || incoming.ticketUrl,
    sources: mergedSources,
    sourceLinks: Array.from(linkMap.entries()).map(([source, url]) => ({ source, url })),
    featuredInScenest: existing.featuredInScenest || incoming.featuredInScenest,
    scenestEditionNumber: existing.scenestEditionNumber ?? incoming.scenestEditionNumber,
    scenestEditionSlug: existing.scenestEditionSlug ?? incoming.scenestEditionSlug,
    scenestRibbonLeft: existing.scenestRibbonLeft ?? incoming.scenestRibbonLeft,
    scenestRibbonRight: existing.scenestRibbonRight ?? incoming.scenestRibbonRight,
    scenestWriteup: existing.scenestWriteup ?? incoming.scenestWriteup,
    scenestQuote: existing.scenestQuote ?? incoming.scenestQuote
  };
}

/**
 * Deterministically deduplicate events across Santa Fe Reporter, Santa Fe New Mexican,
 * and Southwest Contemporary based on date key + venue similarity + title similarity.
 */
function isDistinctEventType(a: ArtEvent, b: ArtEvent): boolean {
  const aTalk = /\b(artist talk|talk|lecture|panel|walkthrough|curator|tour|q&a)\b/i.test(a.title);
  const bTalk = /\b(artist talk|talk|lecture|panel|walkthrough|curator|tour|q&a)\b/i.test(b.title);
  const aOpen = /\b(opening|reception)\b/i.test(a.title);
  const bOpen = /\b(opening|reception)\b/i.test(b.title);
  const aWork = /\b(workshop|class)\b/i.test(a.title);
  const bWork = /\b(workshop|class)\b/i.test(b.title);
  if ((aOpen && bTalk) || (aTalk && bOpen)) return true;
  if ((aOpen && bWork) || (aWork && bOpen)) return true;
  if ((aTalk && bWork) || (aWork && bTalk)) return true;
  return false;
}

export function deduplicateEvents(events: ArtEvent[]): ArtEvent[] {
  // Sort so higher-priority sources establish canonical entries first
  const sorted = [...events].sort((a, b) => sourcePriority(b.sources) - sourcePriority(a.sources));
  const result: ArtEvent[] = [];

  for (const event of sorted) {
    const canonicalVenue = canonicalizeVenueDisplay(event.venue);
    const normalizedEvent: ArtEvent = {
      ...event,
      venue: canonicalVenue,
      venueUrl: event.venueUrl || getVenueWebsite(canonicalVenue),
      neighborhood: event.neighborhood || classifyNeighborhood(canonicalVenue, event.address, event.city)
    };
    const dateKey = formatSantaFeDateKey(new Date(normalizedEvent.startDate));
    let matchIndex = -1;

    for (let i = 0; i < result.length; i++) {
      const candidate = result[i];
      const candidateDateKey = formatSantaFeDateKey(new Date(candidate.startDate));
      if (candidateDateKey !== dateKey) continue;
      if (isDistinctEventType(candidate, normalizedEvent)) continue;
      if (isSameVenue(candidate.venue, normalizedEvent.venue) && isSameTitle(candidate.title, normalizedEvent.title)) {
        matchIndex = i;
        break;
      }
    }

    if (matchIndex >= 0) {
      result[matchIndex] = mergeEvents(result[matchIndex], normalizedEvent);
    } else {
      result.push(normalizedEvent);
    }
  }

  return result;
}

/**
 * Enrich calendar events with matching "Featured in The Scenest" picks,
 * and inversely copy live artwork image/URLs onto the edition picks when missing.
 */
export function linkScenestEditions(
  events: ArtEvent[],
  editions: ScenestEdition[]
): { events: ArtEvent[]; editions: ScenestEdition[] } {
  const updatedEditions = editions.map(ed => ({
    ...ed,
    featuredPicks: ed.featuredPicks.map(p => ({ ...p }))
  }));

  for (const edition of updatedEditions) {
    for (const pick of edition.featuredPicks) {
      const matches = findMatchingEvents(events, pick);
      for (const ev of matches) {
        ev.featuredInScenest = true;
        ev.scenestEditionNumber = edition.number;
        ev.scenestEditionSlug = edition.slug;
        ev.scenestRibbonLeft = pick.ribbonLeft;
        ev.scenestRibbonRight = pick.ribbonRight;
        ev.scenestWriteup = pick.writeup.join('\n\n');
        ev.scenestQuote = pick.pullQuote;
        if (!ev.sources.includes('The Scenest')) {
          ev.sources = ['The Scenest', ...ev.sources];
          ev.sourceLinks = [
            { source: 'The Scenest', url: `#archive/${edition.slug}` },
            ...ev.sourceLinks
          ];
        }
    // Backfill missing image/link and active run status onto the edition pick from the live calendar entry
        if (!pick.imageUrl && ev.imageUrl) {
          pick.imageUrl = ev.imageUrl;
        }
        if (!pick.listingUrl && ev.listingUrl) {
          pick.listingUrl = ev.listingUrl;
        }
        const activeEnd = ev.runEndDate || ev.endDate || ev.startDate;
        if (activeEnd && new Date(activeEnd).getTime() >= Date.now()) {
          pick.onViewUntil = activeEnd;
          const endFmt = new Intl.DateTimeFormat('en-US', {
            timeZone: 'America/Denver',
            month: 'short',
            day: 'numeric'
          }).format(new Date(activeEnd));
          pick.onViewLabel = `Still on view · Through ${endFmt}`;
        }
      }
    }
  }

  // Sort: Scenest-featured first when on the same day, otherwise chronological
  const sortedEvents = [...events].sort((a, b) => {
    const aDay = formatSantaFeDateKey(new Date(a.startDate));
    const bDay = formatSantaFeDateKey(new Date(b.startDate));
    if (aDay !== bDay) return aDay.localeCompare(bDay);
    if (Boolean(a.featuredInScenest) !== Boolean(b.featuredInScenest)) {
      return a.featuredInScenest ? -1 : 1;
    }
    const aOpen = a.categories.includes('Opening / Reception') ? 1 : 0;
    const bOpen = b.categories.includes('Opening / Reception') ? 1 : 0;
    if (aOpen !== bOpen) return bOpen - aOpen;
    return new Date(a.startDate).getTime() - new Date(b.startDate).getTime();
  });

  return { events: sortedEvents, editions: updatedEditions };
}

/**
 * Collapse multi-day repeating exhibitions / recurring gallery hours (same venue + title
 * appearing 3+ times across the window) into a single clean entry showing its run dates.
 * Openings, receptions, and 1–2 day special events keep their individual dated listings.
 */
export function collapseOngoingSeries(events: ArtEvent[]): ArtEvent[] {
  const buckets = new Map<string, ArtEvent[]>();
  const keepDated: ArtEvent[] = [];

  for (const ev of events) {
    // Keep openings, talks/tours, workshops, and markets as real dated calendar events
    const isDatedEvent =
      ev.categories.includes('Opening / Reception') ||
      ev.categories.includes('Talk / Tour') ||
      ev.categories.includes('Workshop') ||
      ev.categories.includes('Market / Pop-Up') ||
      /\b(free fridays?|first friday|throwdown|singles|steam saturday|camp|dot art|make & take|adulti-verse|storytime|demo|demonstration|open house)\b/i.test(ev.title);
    if (isDatedEvent) {
      keepDated.push({ ...ev, isOngoing: false });
      continue;
    }
    const key = `${normalizeVenue(ev.venue)}::${normalizeTitle(ev.title)}`;
    const list = buckets.get(key) || [];
    list.push(ev);
    buckets.set(key, list);
  }

  const collapsed: ArtEvent[] = [...keepDated];
  for (const group of buckets.values()) {
    if (group.length <= 2) {
      collapsed.push(...group.map(g => ({ ...g, isOngoing: false })));
      continue;
    }

    // Sort chronologically inside the recurring run
    group.sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());
    const first = group[0];
    const last = group[group.length - 1];

    // Merge sources & metadata across the whole run
    let merged: ArtEvent = { ...first };
    for (let i = 1; i < group.length; i++) {
      merged = mergeEvents(merged, group[i]);
    }

    const endLabel = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Denver',
      month: 'short',
      day: 'numeric'
    }).format(new Date(last.startDate));

    merged.isOngoing = true;
    merged.runStartDate = first.startDate;
    merged.runEndDate = last.endDate || last.startDate;
    merged.occurrenceCount = group.length;
    merged.displayDate = `On view · Through ${endLabel}`;

    collapsed.push(merged);
  }

  return collapsed;
}

function findMatchingEvents(events: ArtEvent[], pick: ScenestFeaturedPick): ArtEvent[] {
  const matched: ArtEvent[] = [];
  for (const ev of events) {
    const venueMatch = isSameVenue(ev.venue, pick.venue);
    if (!venueMatch) continue;
    if (isSameTitle(ev.title, pick.title) || tokenOverlapRatio(ev.title, pick.title) >= 0.5) {
      matched.push(ev);
    }
  }
  return matched;
}
