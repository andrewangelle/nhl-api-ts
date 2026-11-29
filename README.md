# nhl-api-ts

TypeScript SDK, command line tool and bulk scraper for the NHL API and NHL EDGE stats.

This repository is a pnpm workspace:

| Package | Description |
| --- | --- |
| [`@nhl-api-ts/sdk`](packages/sdk) | The SDK, published to npm. Start with its [README](packages/sdk/README.md). |
| [`@nhl-api-ts/cli`](packages/cli) | The CLI (`nhl-api-ts` command), published to npm. See its [README](packages/cli/README.md). |
| [`@nhl-api-ts/scraper`](packages/scraper) | Resumable bulk scraper for play-by-play and shift chart data, published to npm. See its [README](packages/scraper/README.md). |
| [`api-types-infer`](packages/api-types-infer) | Private tooling that derives the SDK's response types from live API responses. Not published. |

```bash
npm install @nhl-api-ts/sdk        # SDK
npm install -g @nhl-api-ts/cli     # CLI
npm install @nhl-api-ts/scraper    # scraper
```

See [CONTRIBUTING.md](CONTRIBUTING.md) to develop, and [AGENTS.md](AGENTS.md)
for repository conventions.

## License

[MIT](LICENSE)
