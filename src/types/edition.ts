import { EventCategory } from './event';

export interface ScenestEpigraph {
  lines: string[];
  attribution: string;
}

export interface ScenestFeaturedPick {
  id: string;
  ribbonLeft: string;
  ribbonRight?: string;
  venue: string;
  address?: string;
  title: string;
  displayDate: string;
  startDate?: string; // ISO string when known
  endDate?: string;
  hasTime?: boolean;
  categories: EventCategory[];
  writeup: string[]; // Paragraphs written by Joshua Rose
  pullQuote?: string;
  imageUrl?: string;
  imageUrls?: string[];
  listingUrl?: string;
  sourceNote?: string;
  onViewUntil?: string; // ISO date if matched to an active upcoming run
  onViewLabel?: string; // e.g. "Still on view · Through Feb 25"
}

export interface ScenestGuideItem {
  id: string;
  title: string;
  description: string;
  venue: string;
  address?: string;
  displayDate: string;
  startDate?: string;
  endDate?: string;
  categories: EventCategory[];
  listingUrl?: string;
}

export interface ScenestGuideSection {
  ribbonLeft: string;
  ribbonRight?: string;
  items: ScenestGuideItem[];
}

export interface ScenestGraphicPanel {
  imageUrl: string;
  linkUrl?: string;
  alt?: string;
}

export interface ScenestEdition {
  slug: string; // e.g., "no-55"
  number: number; // e.g., 55
  dateRangeLabel: string; // e.g., "12/10 – 12/17, 2026"
  shortDateLabel: string; // e.g., "12/10/12/17"
  sentAt: string; // ISO timestamp
  subject: string;
  sender?: string;
  leadArtist?: string;
  leadArtworkTitle?: string;
  leadImageUrl?: string;
  epigraph?: ScenestEpigraph;
  introEssay: string[]; // Opening essay paragraphs
  featuredPicks: ScenestFeaturedPick[];
  guides?: ScenestGuideSection[];
  publisherFooter?: string;
  sourceType: 'pdf-import' | 'html-import' | 'eml-import' | 'gmail' | 'constant-contact-archive';
  sourceCampaignUrl?: string;
  constantContactAid?: string;
  graphicPanels?: ScenestGraphicPanel[];
  extractionStatus?: 'complete' | 'panels-only';
}
