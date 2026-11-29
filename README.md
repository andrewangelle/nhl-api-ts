# nhl-api-ts

TypeScript SDK **and** command line tool for the NHL API and NHL EDGE stats.

This repository is a pnpm workspace:

| Package | Description |
| --- | --- |
| [`@nhl-api-ts/sdk`](packages/sdk) | The SDK and CLI, published to npm. Start with its [README](packages/sdk/README.md). |
| [`api-types-infer`](packages/api-types-infer) | Private tooling that derives the SDK's response types from live API responses. Not published. |
| [`@nhl-api-ts/test-utils`](packages/test-utils) | Private test helpers (the `fetch` mock) shared by the package tests. Not published. |

```bash
npm install @nhl-api-ts/sdk
```

See [CONTRIBUTING.md](CONTRIBUTING.md) to develop, and [AGENTS.md](AGENTS.md)
for repository conventions.

## License

[MIT](LICENSE)
