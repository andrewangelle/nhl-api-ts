import { readFileSync } from 'node:fs';

export function packageVersion(url: URL | string): string {
  try {
    return JSON.parse(readFileSync(url, 'utf8')).version;
  } catch {
    return 'unknown';
  }
}

/** `@nhl-api-ts/cli <version> (sdk <version>)`. Resolves from `src/` and `dist/`. */
export function version(): string {
  const cli = packageVersion(new URL('../../package.json', import.meta.url));
  const sdk = packageVersion(
    new URL(import.meta.resolve('@nhl-api-ts/sdk/package.json')),
  );
  return `@nhl-api-ts/cli ${cli} (sdk ${sdk})`;
}
