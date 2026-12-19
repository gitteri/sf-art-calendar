import axios from 'axios';
import {
  ArtEvent,
  CitySparkEvent,
  CitySparkEventsRequest,
  CitySparkEventsResponse,
  EventCategory,
  EventSource
} from '../types/event';
import { formatSantaFeDateTime, santaFeLocalToIso, slugify, stripHtml } from '../utils/html';

const SANTA_FE_LAT = 35.6869752;
const SANTA_FE_LNG = -105.937799;
const DEFAULT_DISTANCE_MILES = 25;
const PAGE_SIZE = 25;
const MAX_PAGES = 60;

// CitySpark tag IDs discovered from portal scripts
const TAG_VISUAL_ARTS = 3;
const TAG_FILM = 26;
const TAG_PERFORMING_ARTS = 2;
const TAG_LITERARY_ARTS = 4;
const TAG_MUSIC = 17;
const TAG_MUSEUMS_EXHIBITS = 32;
const TAG_DRAWING_PAINTING = 22;
const TAG_SCULPTURE_CERAMICS = 23;
const TAG_ARCHITECTURE = 24;
const TAG_PHOTOGRAPHY = 25;
const TAG_ART_MUSEUMS = 10055;
const TAG_CULTURAL_MUSEUMS = 10171;
const TAG_GALLERIES = 10170;
const TAG_GLASS_ART = 10237;
const TAG_MIXED_MEDIA = 10256;
const TAG_FIBER_ART = 10291;

export const VISUAL_ARTS_TAG_IDS = [TAG_VISUAL_ARTS];
export const MUSEUM_TAG_IDS = [TAG_ART_MUSEUMS, TAG_MUSEUMS_EXHIBITS];

const VISUAL_MEDIA_TAGS = new Set([
  TAG_GALLERIES,
  TAG_ART_MUSEUMS,
  TAG_CULTURAL_MUSEUMS,
  TAG_MUSEUMS_EXHIBITS,
  TAG_DRAWING_PAINTING,
  TAG_SCULPTURE_CERAMICS,
  TAG_ARCHITECTURE,
  TAG_PHOTOGRAPHY,
  TAG_GLASS_ART,
  TAG_MIXED_MEDIA,
  TAG_FIBER_ART
]);

const NON_VISUAL_ONLY_TAGS = new Set([
  TAG_FILM,
  TAG_PERFORMING_ARTS,
  TAG_LITERARY_ARTS,
  TAG_MUSIC
]);

const OPENING_REGEX =
  /\b(opening reception|artist reception|opening night|grand opening|closing reception|preview party|art opening|exhibition opening|reception|trunk show|open studio)\b/i;
const MARKET_REGEX = /\b(market|pop[\s-]?up|bazaar|art fair|trunk show|holiday show|makers?)\b/i;
const TALK_TOUR_REGEX =
  /\b(talk|lecture|panel|walkthrough|curator|tour|docent|symposium|q\s*&\s*a|conversation)\b/i;
const WORKSHOP_REGEX = /\b(workshop|class|hands[\s-]?on|drawing in the galleries|printmaking|figure drawing)\b/i;
const MUSEUM_REGEX = /\b(museum|site santa fe|vladem|mocna|o'keeffe|folk art|indian arts)\b/i;
const GALLERY_EXHIBIT_REGEX =
  /\b(gallery|exhibition|exhibit|solo show|group show|opening|reception|retablo|sculpture|ceramic|painting|photography|photo|mixed media|installation|fine art|contemporary art)\b/i;
const EXCLUDE_TITLE_REGEX =
  /\b(film fest|movie screening|cinema|comedy show|open mic|karaoke|trivia|bingo|concert|symphony|opera|ballet|yoga|pilates|real estate open house|sound bath|tarot|bach festival|chamber music|string quartet|recital|live performance|live music|dj set|grace potter)\b/i;

export interface CitySparkSourceConfig {
  portalSlug: string;
  ppid: number;
  source: EventSource;
  origin: string;
  calendarBaseUrl: string;
}

export class CitySparkClient {
  private readonly apiUrl: string;
  private readonly headers: Record<string, string>;

  constructor(private readonly config: CitySparkSourceConfig) {
    this.apiUrl = `https://portal.cityspark.com/api/events/GetEvents/${config.portalSlug}`;
    this.headers = {
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      'Content-Type': 'application/json',
      Origin: config.origin,
      Referer: `${config.origin}/`,
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
    };
  }

  async fetchArtEvents(monthsAhead: number = 12): Promise<ArtEvent[]> {
    const categories = [
      TAG_VISUAL_ARTS,
      TAG_GALLERIES,
      TAG_ART_MUSEUMS,
      TAG_MUSEUMS_EXHIBITS,
      TAG_CULTURAL_MUSEUMS,
      TAG_DRAWING_PAINTING,
      TAG_SCULPTURE_CERAMICS,
      TAG_ARCHITECTURE,
      TAG_PHOTOGRAPHY,
      TAG_GLASS_ART,
      TAG_MIXED_MEDIA,
      TAG_FIBER_ART
    ];

    // Fetch in 3-month windows so CitySpark's per-query result cap never truncates later months
    const now = new Date();
    const rawEvents: CitySparkEvent[] = [];
    const seenKeys = new Set<string>();
    const chunkMonths = 3;

    for (let offset = 0; offset < monthsAhead; offset += chunkMonths) {
      const chunkStart = new Date(now);
      chunkStart.setMonth(chunkStart.getMonth() + offset);
      const chunkEnd = new Date(now);
      chunkEnd.setMonth(chunkEnd.getMonth() + Math.min(offset + chunkMonths, monthsAhead));

      const chunkEvents = await this.fetchByCategories(categories, chunkStart, chunkEnd);
      for (const ev of chunkEvents) {
        const key = `${ev.PId}_${ev.StartUTC || ev.DateStart}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          rawEvents.push(ev);
        }
      }
    }

    const events: ArtEvent[] = [];
    for (const raw of rawEvents) {
      if (!this.isVisualArtEvent(raw)) continue;
      const mapped = this.toArtEvent(raw);
      if (mapped) events.push(mapped);
    }

    console.log(
      `[${this.config.source}] Kept ${events.length} visual art/gallery/museum events (from ${rawEvents.length} raw CitySpark records across ${monthsAhead}mo)`
    );
    return events;
  }

  private async fetchByCategories(
    categories: number[],
    startDate: Date,
    endDate: Date
  ): Promise<CitySparkEvent[]> {
    const allEvents: CitySparkEvent[] = [];
    const seenKeys = new Set<string>();
    let skip = 0;

    for (let page = 0; page < MAX_PAGES; page++) {
      let pageEvents: CitySparkEvent[];
      try {
        pageEvents = await this.fetchPage(skip, startDate, endDate, categories);
      } catch (err: any) {
        console.error(
          `[${this.config.source}] Error on page ${page + 1} (skip=${skip}): ${err.message}`
        );
        break;
      }

      if (pageEvents.length === 0) break;

      let passedCutoff = false;
      for (const ev of pageEvents) {
        const startIso = this.parseEventDate(ev);
        if (new Date(startIso) > endDate) {
          passedCutoff = true;
          continue;
        }
        const key = `${ev.PId}_${ev.StartUTC || ev.DateStart}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          allEvents.push(ev);
        }
      }

      skip += pageEvents.length;
      if (passedCutoff || pageEvents.length < PAGE_SIZE) break;
    }

    return allEvents;
  }

  private async fetchPage(
    skip: number,
    startDate: Date,
    endDate: Date,
    category: number[]
  ): Promise<CitySparkEvent[]> {
    const payload: CitySparkEventsRequest = {
      ppid: this.config.ppid,
      start: formatSantaFeDateTime(startDate, '00:00'),
      end: formatSantaFeDateTime(endDate, '23:59'),
      labels: [],
      pick: false,
      tps: null,
      sparks: false,
      sort: 'Time',
      category,
      distance: DEFAULT_DISTANCE_MILES,
      lat: SANTA_FE_LAT,
      lng: SANTA_FE_LNG,
      search: '',
      skip,
      defFilter: 'all'
    };

    const response = await axios.post<CitySparkEventsResponse>(this.apiUrl, payload, {
      headers: this.headers,
      timeout: 15000
    });

    if (!response.data?.Success) {
      throw new Error(response.data?.ErrorMessage || 'CitySpark returned Success=false');
    }

    return Array.isArray(response.data.Value) ? response.data.Value : [];
  }

  private isVisualArtEvent(ev: CitySparkEvent): boolean {
    const title = (ev.Name || '').trim();
    const venue = (ev.Venue || '').trim();
    const desc = stripHtml(ev.Description || ev.Summary || '');
    const combined = `${title} ${venue} ${desc}`;
    const tags = Array.isArray(ev.Tags) ? ev.Tags : [];

    if (!title || ev.isVirtual) return false;

    // Exclude obvious non-visual-art items unless explicitly an art gallery/museum opening
    if (EXCLUDE_TITLE_REGEX.test(title) && !OPENING_REGEX.test(title)) {
      return false;
    }

    // If tagged Film/Performing/Literary/Music without any specific visual media tag or art text signal, skip
    const hasSpecificVisualTag = tags.some(t => VISUAL_MEDIA_TAGS.has(t));
    const hasNonVisualTag = tags.some(t => NON_VISUAL_ONLY_TAGS.has(t));
    if (hasNonVisualTag && !hasSpecificVisualTag && !GALLERY_EXHIBIT_REGEX.test(combined)) {
      return false;
    }

    // Keep if it has a specific visual art/gallery/museum tag
    if (hasSpecificVisualTag) return true;

    // Keep Visual Arts (3) items unless explicitly excluded or tagged purely as non-visual (already checked above)
    if (tags.includes(TAG_VISUAL_ARTS)) {
      return true;
    }

    return false;
  }

  private classifyCategories(ev: CitySparkEvent): EventCategory[] {
    const categories = new Set<EventCategory>();
    const tags = Array.isArray(ev.Tags) ? ev.Tags : [];
    const title = (ev.Name || '').trim();
    const venue = (ev.Venue || '').trim();
    const desc = stripHtml(ev.Description || ev.Summary || '').slice(0, 600);
    const titleAndVenue = `${title} ${venue}`;

    if (OPENING_REGEX.test(title) || OPENING_REGEX.test(desc.slice(0, 260))) {
      categories.add('Opening / Reception');
    }
    if (
      tags.includes(TAG_ART_MUSEUMS) ||
      tags.includes(TAG_CULTURAL_MUSEUMS) ||
      tags.includes(TAG_MUSEUMS_EXHIBITS) ||
      MUSEUM_REGEX.test(titleAndVenue)
    ) {
      categories.add('Museum');
    }
    if (tags.includes(TAG_PHOTOGRAPHY) || /\bphoto(graph|graphy|s)?\b/i.test(title)) {
      categories.add('Photography');
    }
    if (
      tags.includes(TAG_SCULPTURE_CERAMICS) ||
      /\b(sculpture|ceramic|pottery|clay|bronze|carv)\b/i.test(title)
    ) {
      categories.add('Sculpture & Ceramics');
    }
    if (
      tags.includes(TAG_DRAWING_PAINTING) ||
      /\b(painting|paintings|drawing|watercolor|oil on|etching|print)\b/i.test(title)
    ) {
      categories.add('Drawing & Painting');
    }
    if (
      tags.includes(TAG_MIXED_MEDIA) ||
      tags.includes(TAG_FIBER_ART) ||
      tags.includes(TAG_GLASS_ART) ||
      /\b(mixed media|textile|fiber|glass|tapestry|installation)\b/i.test(title)
    ) {
      categories.add('Mixed Media & Fiber');
    }
    if (MARKET_REGEX.test(title)) {
      categories.add('Market / Pop-Up');
    }
    if (TALK_TOUR_REGEX.test(title)) {
      categories.add('Talk / Tour');
    }
    if (WORKSHOP_REGEX.test(title)) {
      categories.add('Workshop');
    }
    if (categories.size === 0 || (!categories.has('Market / Pop-Up') && !categories.has('Workshop') && !categories.has('Talk / Tour'))) {
      categories.add('Exhibition');
    }

    return Array.from(categories);
  }

  private toArtEvent(ev: CitySparkEvent): ArtEvent | null {
    const title = (ev.Name || '').trim();
    if (!title) return null;

    const startDate = this.parseEventDate(ev);
    const endDate = ev.EndUTC
      ? new Date(ev.EndUTC).toISOString()
      : ev.DateEnd
        ? santaFeLocalToIso(ev.DateEnd)
        : undefined;

    const imageUrl =
      ev.LargeImg ||
      ev.MediumImg ||
      ev.SmallImg ||
      (ev.Images && ev.Images.length > 0 ? ev.Images[0].url : undefined) ||
      undefined;

    const listingUrl =
      ev.PrimaryUrl?.trim() ||
      (ev.Links && ev.Links.length > 0 ? ev.Links[0].url?.trim() : undefined) ||
      undefined;

    const eventSlug = slugify(title) || '-';
    const sourceCalendarUrl = ev.PId
      ? `${this.config.calendarBaseUrl}#!/details/${eventSlug}/${ev.PId}`
      : this.config.calendarBaseUrl;

    const ticketUrl = ev.TicketUrl?.trim() || undefined;
    const description = stripHtml(ev.Description || ev.Summary || ev.Short || '') || undefined;
    const categories = this.classifyCategories(ev);
    const isOpening = categories.includes('Opening / Reception');

    const venue = ev.Venue?.trim() || 'Santa Fe Venue';
    const address = ev.Address?.trim() || undefined;
    const cityState = ev.CityState?.trim() || 'Santa Fe, NM';
    const city = cityState.split(',')[0]?.trim() || 'Santa Fe';

    const priceText = ev.Free
      ? 'Free'
      : ev.PriceText?.trim() ||
        (typeof ev.Price === 'number' && ev.Price > 0 ? `$${ev.Price}` : undefined);

    return {
      id: `${this.config.portalSlug.toLowerCase()}-${ev.PId}-${startDate.slice(0, 10)}`,
      title,
      venue,
      address,
      city,
      startDate,
      endDate,
      hasTime: !ev.AllDay && ev.HasTime !== false,
      allDay: Boolean(ev.AllDay),
      isOngoing: false, // Only set true by collapseOngoingSeries() when the exact show repeats 3+ days
      categories,
      priceText,
      isFree: Boolean(ev.Free),
      description: description ? description.slice(0, 1600) : undefined,
      imageUrl,
      listingUrl,
      ticketUrl,
      sources: [this.config.source],
      sourceLinks: [{ source: this.config.source, url: sourceCalendarUrl }]
    };
  }

  private parseEventDate(ev: CitySparkEvent): string {
    if (ev.StartUTC) {
      const d = new Date(ev.StartUTC);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
    return santaFeLocalToIso(ev.DateStart);
  }
}
