import axios from 'axios';
import { ArtEvent, EventCategory, SwcEvent, SwcEventsResponse } from '../types/event';
import { decodeHtmlEntities, formatSantaFeDateKey, santaFeLocalToIso, stripHtml } from '../utils/html';

const SWC_API_URL = 'https://southwestcontemporary.com/wp-json/tribe/events/v1/events';
const MAX_PAGES = 10;
const PER_PAGE = 50;

const ALLOWED_SWC_SLUGS = new Set([
  'openings',
  'receptions',
  'ongoing',
  'talks-lectures',
  'workshops',
  'fairsfestivals'
]);

const MUSEUM_REGEX = /\b(museum|site santa fe|vladem|mocna|o'keeffe|folk art|indian arts)\b/i;
const SANTA_FE_METRO = new Set([
  'santa fe',
  'tesuque',
  'eldorado',
  'eldorado at santa fe',
  'galisteo',
  'cerrillos',
  'madrid',
  'lany',
  'lamy'
]);

export class SouthwestContemporaryService {
  async fetchArtEvents(monthsAhead: number = 12): Promise<ArtEvent[]> {
    const start = new Date();
    const end = new Date(start);
    end.setMonth(end.getMonth() + monthsAhead);

    const startParam = formatSantaFeDateKey(start);
    const endParam = formatSantaFeDateKey(end);
    const events: ArtEvent[] = [];
    const seenIds = new Set<number>();

    for (let page = 1; page <= MAX_PAGES; page++) {
      let data: SwcEventsResponse;
      try {
        const res = await axios.get<SwcEventsResponse>(SWC_API_URL, {
          params: {
            per_page: PER_PAGE,
            page,
            start_date: startParam,
            end_date: endParam
          },
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
          },
          timeout: 15000
        });
        data = res.data;
      } catch (err: any) {
        if (err.response?.status === 404) break;
        console.error(`[Southwest Contemporary] Error on page ${page}: ${err.message}`);
        break;
      }

      const list = Array.isArray(data?.events) ? data.events : [];
      if (list.length === 0) break;

      for (const raw of list) {
        if (seenIds.has(raw.id)) continue;
        seenIds.add(raw.id);

        const mapped = this.toArtEvent(raw);
        if (mapped) events.push(mapped);
      }

      if (page >= (data.total_pages || 1) || list.length < PER_PAGE) break;
    }

    console.log(`[Southwest Contemporary] Kept ${events.length} Santa Fe art events`);
    return events;
  }

  private toArtEvent(ev: SwcEvent): ArtEvent | null {
    if (ev.is_virtual) return null;

    const venueObj = ev.venue && !Array.isArray(ev.venue) ? ev.venue : null;
    const city = (venueObj?.city || '').trim();
    if (!city || !SANTA_FE_METRO.has(city.toLowerCase())) {
      return null;
    }

    const catSlugs = (ev.categories || []).map(c => c.slug.toLowerCase());
    if (catSlugs.length > 0 && !catSlugs.some(s => ALLOWED_SWC_SLUGS.has(s))) {
      return null;
    }

    const title = decodeHtmlEntities(ev.title || '').trim();
    if (!title) return null;

    const venue = decodeHtmlEntities(venueObj?.venue || 'Santa Fe Venue').trim();
    const venueUrl = venueObj?.website?.trim() || undefined;
    const address = venueObj?.address ? decodeHtmlEntities(venueObj.address).trim() : undefined;
    const description = stripHtml(ev.description || ev.excerpt || '') || undefined;
    const categories = this.mapCategories(ev, title, venue);

    const startDate = santaFeLocalToIso(ev.start_date);
    const endDate = ev.end_date ? santaFeLocalToIso(ev.end_date) : undefined;
    const imageUrl = ev.image && typeof ev.image === 'object' ? ev.image.url : undefined;
    const priceText = ev.cost ? decodeHtmlEntities(ev.cost).trim() : undefined;
    const isFree = priceText ? /free/i.test(priceText) : undefined;

    // Prefer the venue/organizer's direct event page as listingUrl; keep SWC's page as its source link
    const listingUrl = ev.website?.trim() || ev.url || undefined;

    return {
      id: `swc-${ev.id}`,
      title,
      venue,
      venueUrl,
      address,
      city,
      startDate,
      endDate,
      hasTime: !ev.all_day,
      allDay: Boolean(ev.all_day),
      isOngoing: catSlugs.includes('ongoing') && !categories.includes('Opening / Reception'),
      categories,
      priceText,
      isFree,
      description: description ? description.slice(0, 1600) : undefined,
      imageUrl,
      listingUrl,
      sources: ['Southwest Contemporary'],
      sourceLinks: [{ source: 'Southwest Contemporary', url: ev.url || undefined }]
    };
  }

  private mapCategories(ev: SwcEvent, title: string, venue: string): EventCategory[] {
    const categories = new Set<EventCategory>();
    const slugs = new Set((ev.categories || []).map(c => c.slug.toLowerCase()));

    if (
      slugs.has('openings') ||
      slugs.has('receptions') ||
      /\b(opening|reception|closing reception|preview)\b/i.test(title)
    ) {
      categories.add('Opening / Reception');
    }
    if (slugs.has('ongoing')) {
      categories.add('Exhibition');
    }
    if (slugs.has('talks-lectures') || /\b(talk|lecture|walkthrough|curator|panel)\b/i.test(title)) {
      categories.add('Talk / Tour');
    }
    if (slugs.has('workshops') || /\bworkshop\b/i.test(title)) {
      categories.add('Workshop');
    }
    if (slugs.has('fairsfestivals') || /\b(market|fair|pop[\s-]?up|festival|trunk show)\b/i.test(title)) {
      categories.add('Market / Pop-Up');
    }
    if (MUSEUM_REGEX.test(`${title} ${venue}`)) {
      categories.add('Museum');
    }
    if (/\bphoto(graph|graphy)?\b/i.test(title)) {
      categories.add('Photography');
    }
    if (/\b(sculpture|ceramic|pottery|clay)\b/i.test(title)) {
      categories.add('Sculpture & Ceramics');
    }
    if (categories.size === 0) {
      categories.add('Exhibition');
    }

    return Array.from(categories);
  }
}
