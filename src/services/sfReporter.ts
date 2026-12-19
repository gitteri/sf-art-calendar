import { ArtEvent } from '../types/event';
import { CitySparkClient } from './cityspark';

export class SfReporterService {
  private readonly client = new CitySparkClient({
    portalSlug: 'SFReporter',
    ppid: 9740,
    source: 'Santa Fe Reporter',
    origin: 'https://sfreporter.com',
    calendarBaseUrl: 'https://sfreporter.com/calendar'
  });

  async fetchArtEvents(monthsAhead: number = 12): Promise<ArtEvent[]> {
    return this.client.fetchArtEvents(monthsAhead);
  }
}
