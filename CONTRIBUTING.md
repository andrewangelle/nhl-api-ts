# Contributing

Thanks for helping out. This guide covers setup, the checks your change must
pass, and how releases work. If you are a coding agent, also read
[AGENTS.md](AGENTS.md).

## Setup

Requirements: Node.js >= 24 and pnpm (the version is pinned in
`package.json` under `packageManager`. Run `corepack enable` to use it).

```bash
git clone https://github.com/andrewangelle/nhl-api-ts.git
cd nhl-api-ts
pnpm install          # also installs the husky pre-commit hook
pnpm test
```

This is a pnpm workspace with four packages:

- `packages/sdk`: the SDK, published to npm as `@nhl-api-ts/sdk`.
- `packages/cli`: the CLI (`nhl-api-ts` command), published to npm as
  `@nhl-api-ts/cli`. It depends on the SDK and the scraper.
- `packages/scraper`: the bulk play-by-play / shift chart scraper, published
  to npm as `@nhl-api-ts/scraper`. It depends on the SDK.
- `packages/api-types-infer`: private tooling that derives the SDK's response
  types from live API responses. Never published.

Run the scripts below from the repository root. They forward to the right
package with `pnpm --filter`.

You don't need a build step to develop. Tests and the CLI run the TypeScript
sources directly through Node's type stripping and the `source` export
condition:

```bash
node --conditions=source packages/cli/src/cli.mts teams teams --compact
```

## Checks

CI runs these on every pull request. Run them locally first:

```bash
pnpm lint:check            # biome (pnpm lint:fix to autofix)
pnpm typecheck             # src of every package
pnpm typecheck:test        # SDK, CLI and scraper tests
pnpm typecheck:examples    # examples
pnpm typecheck:types       # response-type augmentation test
pnpm typecheck:scripts     # SDK build scripts, scraper live-check script
pnpm build
pnpm test                  # every package
pnpm api:report            # must leave api-report.md unchanged, or commit the change
pnpm docs:llms             # must leave llms-full.txt unchanged, or commit the change
```

The pre-commit hook runs `biome check --write` and `biome format --write` on
staged files.

## Making a change

1. Branch from `main`.
2. Make the change, with tests. Tests mock `fetch` and never call the real
   API. See `packages/sdk/test/fetch-mock.mts` and any existing
   `test/*.test.mts`.
3. If the public API changed, run `pnpm api:report` and commit the updated
   `packages/sdk/api-report.md`. Reviewers read its diff to see API changes.
4. Update the docs that cover your change, all under `packages/sdk/`:
   `README.md`, `docs/`, `openapi.yaml` for new HTTP paths, `examples/` if
   they're affected, and `skills/nhl-api-ts/SKILL.md` for usage guidance. Then
   run `pnpm docs:llms`.
5. Add a changeset: `pnpm changeset`. Pick `patch`, `minor` or `major` and
   write one line for the changelog. Breaking changes also need a section in
   [MIGRATION.md](packages/sdk/MIGRATION.md) with before/after code.
6. Open a PR against `main`.

### Response types and api-types-infer

Response types in `packages/sdk/src/types/` are derived from live API
responses. The tools live in `packages/api-types-infer` and are run from the
repository root. None of them call the API in CI. `.api-types/` and `shapes/`
are in `packages/api-types-infer`; `src/types/`, `test/fixtures/` and
`openapi.yaml` are in `packages/sdk`:

```bash
pnpm api-types:fetch       # run the sample matrix, cache raw responses in .api-types/
pnpm api-types:infer       # write .api-types/report, .api-types/draft and shapes/ (merged)
pnpm api-types:infer --reset   # same, but rewrite shapes/ from the cache alone
pnpm api-types:conform     # check src/types against the cached samples; --fix [--write]
pnpm api-types:fixtures    # regenerate the SDK's typed fixtures in test/fixtures/
pnpm api-types:check       # refetch, diff against shapes/ and conform
pnpm api-types:check --replay --accept   # merge the last run's drift into shapes/
pnpm openapi:schemas       # regenerate the response schemas in openapi.yaml from src/types/
```

**Maintainers: run `pnpm api-types:check` before each release.** It lists every
drifted path (new fields, removed fields, kind or required/optional changes,
and `?` unseen optional fields; `--terse` prints one `+N -N ~N ?N` line per
shape instead), and it exits 1 when the SDK
types don't allow what the API sent. Shapes with a sample that was rate-limited
or hit a server error (after retries) are listed as skipped, not diffed; rerun
later or refetch them with `pnpm api-types:fetch --refresh --only <endpoint>`.
`--replay` reports on the last run's responses without calling the API again
(for example `pnpm api-types:check --replay --terse`), against the current
`shapes/` and SDK types. `--only <prefix>...` limits the run to some modules or
endpoints (`pnpm api-types:check --replay --only edge gameCenter`). Refresh the cache
(`pnpm api-types:fetch --refresh`), let `pnpm api-types:conform --fix --write`
apply the mechanical fixes to `packages/sdk/src/types/`, handle the
rest by hand, then update `packages/api-types-infer/shapes/`
(`pnpm api-types:infer`) and the fixtures (`pnpm api-types:fixtures`), and run
`pnpm openapi:schemas` and `pnpm typecheck:test`. A test in
`api-types-infer` fails when the schemas in `openapi.yaml` are stale.

### Adding an endpoint

See "Adding or changing an endpoint" in [AGENTS.md](AGENTS.md#adding-or-changing-an-endpoint).
In short (paths under `packages/sdk/`): SDK method + JSDoc, CLI
command in `packages/cli/src/commands/commands.mts`, a URL test, README entry, `openapi.yaml`
path, and the regenerated reports.

## Code style

- Biome handles formatting and lint. Don't fight it.
- `.mts` files, ESM only, with `#src/*.mjs` imports inside `src/`.
- Only erasable TypeScript syntax (no `enum`, `namespace` or parameter
  properties).
- No runtime dependencies.
- Use descriptive names. No single-letter variables.

## Releases

Releases are automated with [Changesets](https://github.com/changesets/changesets).
When changesets merge to `main`, the release workflow opens a
"chore: version packages" PR. Merging that PR publishes the changed packages
(`@nhl-api-ts/sdk`, `@nhl-api-ts/cli`, `@nhl-api-ts/scraper`) to npm and
creates a GitHub release for each, tagged `<package>@<version>`. They are
versioned independently.
`api-types-infer` is private, so Changesets never versions,
tags or publishes them
(`privatePackages` in `.changeset/config.json`).

## Reporting issues

Include the SDK method or CLI command, its arguments, and the output of the
same call with `--debug` (CLI) or `debug: true` (SDK), so we can see the exact
URL. The NHL API is undocumented and changes without notice. A request that
used to work and now returns 404 is often an upstream change.
