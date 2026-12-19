import { ArtEvent } from '../types/event';
import { CitySparkClient } from './cityspark';

export class SfNewMexicanService {
  private readonly client = new CitySparkClient({
    portalSlug: 'SFNewMexican',
    ppid: 7184,
    source: 'Santa Fe New Mexican',
    origin: 'https://www.santafenewmexican.com',
    calendarBaseUrl: 'https://www.santafenewmexican.com/calendar/'
  });

  async fetchArtEvents(monthsAhead: number = 12): Promise<ArtEvent[]> {
    return this.client.fetchArtEvents(monthsAhead);
  }
}
