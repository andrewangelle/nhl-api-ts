import type { NHLScraperClient, ScraperOptions } from '@nhl-api-ts/scraper';
import type { ClientOptions, NHLClient } from '@nhl-api-ts/sdk';

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  createClient?: (options: ClientOptions) => NHLClient;
  createScraper?: (options: ScraperOptions) => NHLScraperClient;
}
