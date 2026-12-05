// Runs only the oracle files (@tanstack/oracles). The rest of the suite runs
// on node:test (`pnpm test`), which doesn't match `*.oracle.mts`.
import { defineConfig } from 'vitest/config';

// Vite's default server conditions, with `source` first so `#src/*.mjs` and
// workspace packages resolve to their .mts sources, as `--conditions=source` does.
const conditions = ['source', 'module', 'node', 'development|production'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: { include: ['test/oracles/**/*.oracle.mts'] },
});
