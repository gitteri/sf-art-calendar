export type EventSource =
  | 'The Scenest'
  | 'Santa Fe Reporter'
  | 'Santa Fe New Mexican'
  | 'Southwest Contemporary';

export type SantaFeNeighborhood =
  | 'Canyon Road'
  | 'Railyard & Guadalupe'
  | 'Plaza & Downtown'
  | 'Museum Hill'
  | 'Midtown & Siler'
  | 'Around Santa Fe';

export type EventCategory =
  | 'Opening / Reception'
  | 'Exhibition'
  | 'Museum'
  | 'Photography'
  | 'Sculpture & Ceramics'
  | 'Drawing & Painting'
  | 'Mixed Media & Fiber'
  | 'Market / Pop-Up'
  | 'Talk / Tour'
  | 'Workshop';

export interface SourceLink {
  source: EventSource;
  url?: string;
}

export interface ArtEvent {
  id: string;
  title: string;
  venue: string;
  venueUrl?: string;
  address?: string;
  city?: string;
  neighborhood?: SantaFeNeighborhood;
  startDate: string; // ISO string
  endDate?: string; // ISO string
  displayDate?: string; // Optional editorial time label (e.g. "Saturday Dec 12 · 5–8pm")
  hasTime: boolean;
  allDay?: boolean;
  isOngoing?: boolean;
  runStartDate?: string; // First upcoming date when collapsed from recurring series
  runEndDate?: string; // Last date in the recurring window
  occurrenceCount?: number; // Number of days collapsed into this entry
  categories: EventCategory[];
  priceText?: string;
  isFree?: boolean;
  description?: string;
  imageUrl?: string;
  listingUrl?: string;
  ticketUrl?: string;
  sources: EventSource[];
  sourceLinks: SourceLink[];
  // The Scenest editorial enrichment
  featuredInScenest?: boolean;
  scenestEditionNumber?: number;
  scenestEditionSlug?: string;
  scenestRibbonLeft?: string;
  scenestRibbonRight?: string;
  scenestWriteup?: string;
  scenestQuote?: string;
}

// --- CitySpark API (Santa Fe Reporter & Santa Fe New Mexican) ---

export interface CitySparkEventsRequest {
  ppid: number;
  start: string;
  end: string | null;
  labels: string[];
  pick: boolean;
  tps: unknown;
  sparks: boolean;
  sort: string;
  category: number[];
  distance: number;
  lat: number;
  lng: number;
  search: string;
  skip: number;
  defFilter: string;
}

export interface CitySparkEventsResponse {
  Value: CitySparkEvent[];
  Possible: number;
  ErrorMessage: string | null;
  Success: boolean;
  UserOkErrorMsg: boolean;
}

export interface CitySparkLink {
  name: string;
  url: string;
  sId: number;
  revP: number;
  ourTix: boolean;
  type: number;
}

export interface CitySparkImage {
  id: number;
  url: string;
}

export interface CitySparkEvent {
  PId: number;
  Id: string;
  Name: string;
  Summary: string | null;
  Description: string | null;
  Short: string | null;
  Venue: string | null;
  VenuePhone: string | null;
  CityState: string | null;
  Address: string | null;
  Zip: string | null;
  Distance: number;
  /** Local Santa Fe time formatted with a trailing Z (do not treat as UTC). */
  DateStart: string;
  DateEnd: string | null;
  Date: string;
  /** True UTC ISO timestamp for the event start. */
  StartUTC: string | null;
  EndUTC: string | null;
  StartLocal: string | null;
  EndLocal: string | null;
  AllDay: boolean;
  HasTime: boolean;
  Tags: number[];
  Labels: string[];
  Price: number | null;
  PriceHigh: number | null;
  PriceText: string | null;
  Free: boolean;
  SmallImg: string | null;
  MediumImg: string | null;
  LargeImg: string | null;
  Images: CitySparkImage[] | null;
  Links: CitySparkLink[] | null;
  TicketUrl: string | null;
  PrimaryUrl: string | null;
  IsTicketed: boolean;
  longitude: number | null;
  latitude: number | null;
  isVirtual: boolean;
  featured: boolean;
  Picked: boolean;
}

// --- Southwest Contemporary (The Events Calendar REST API) ---

export interface SwcCategory {
  id: number;
  name: string;
  slug: string;
}

export interface SwcVenue {
  id?: number;
  venue?: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  website?: string;
}

export interface SwcImage {
  url?: string;
  width?: number;
  height?: number;
}

export interface SwcEvent {
  id: number;
  title: string;
  description?: string;
  excerpt?: string;
  url: string;
  website?: string;
  all_day?: boolean;
  start_date: string;
  end_date?: string;
  utc_start_date?: string;
  utc_end_date?: string;
  timezone?: string;
  cost?: string;
  image?: SwcImage | false;
  categories?: SwcCategory[];
  tags?: SwcCategory[];
  venue?: SwcVenue | [];
  is_virtual?: boolean;
}

export interface SwcEventsResponse {
  events: SwcEvent[];
  total: number;
  total_pages: number;
  next_rest_url?: string;
}
