# Plan: split `nhl-api-ts` into `@nhl-api-ts/sdk` and `@nhl-api-ts/cli`

Status: not started. Paths are relative to the repository root.

Out of scope: the scraper (`@nhl-api-ts/scraper`). It will be ported from an
existing project in a separate effort. Its open questions (what it scrapes,
runtime dependencies, fixtures) are left for that effort. `helpers` stays in
the SDK.

## Problem

`packages/nhl-api-ts` ships the SDK and the CLI as one npm package
(`nhl-api-ts`, 0.3.3 on npm). CLI changes (flags, output) force SDK releases,
and SDK users install a bin they don't use. The upcoming scraper needs a
scoped home next to them.

## Goal

- `packages/sdk` → `@nhl-api-ts/sdk`: everything in `packages/nhl-api-ts`
  except `src/cli.mts` and `src/cli/`.
- `packages/cli` → `@nhl-api-ts/cli`: the CLI, depending on
  `@nhl-api-ts/sdk` through its public exports only.
- `packages/test-utils` → `@nhl-api-ts/test-utils`: private, never
  published. Holds the shared `fetch-mock`.
- `nhl-api-ts` on npm is deprecated, pointing at the new packages.
- All checks in AGENTS.md and CI pass after each phase. Each phase is its own
  PR.

## Facts this plan relies on

- The CLI imports only public SDK API. `src/cli/commands.mts:1-4` and
  `src/cli/run.mts:11-13` import `buildQuery`, `isValidQuery`, `filter`,
  `SKATER_REPORT_TYPES`, `NHLClient`, `ClientOptions`, `NHLApiException` and
  `createNHLClient`. All are exported from `src/index.mts` (via
  `src/api/query/index.mts`).
- `src/cli/run.mts:15` hardcodes `BIN = 'nhl-api-ts'`. `src/cli/run.mts:47`
  reads the version from `../../package.json`.
- `test/cli.test.mts` imports `#src/cli/*`, `#src/index.mjs` and
  `./fetch-mock.mts`. Six test files import `fetch-mock.mts`, which is 41
  lines.
- `packages/api-types-infer` resolves the SDK by package name:
  `package.json` (`"nhl-api-ts": "workspace:*"`), `src/paths.mts:9`,
  `src/samples.mts:10`, `src/fetch.mts:9`. `src/replay.mts:90` hardcodes
  `packages/nhl-api-ts/` inside a git worktree of an arbitrary revision.
- `scripts/build-llms-full.mts:9-10` sets `REPO_RAW` to
  `.../main/packages/nhl-api-ts/` and **throws** on any `llms.txt` link that
  doesn't start with it (`:22`). It reads each linked file relative to the
  package root.
- `examples/tsconfig.json:8` and `test/types/tsconfig.json:8` map the path
  `"nhl-api-ts"` to `src/index.mts`. The examples import `from 'nhl-api-ts'`.
- `.github/workflows/pr.yml` diffs
  `packages/nhl-api-ts/api-report.md packages/nhl-api-ts/llms-full.txt`.
- Root `package.json` scripts use `--filter nhl-api-ts`. `build` builds only
  that package.

## Decisions (made)

1. **Scope everything.** The SDK becomes `@nhl-api-ts/sdk`. The unscoped
   `nhl-api-ts` gets `npm deprecate`, with no final README-only release.
2. **The CLI bin stays `nhl-api-ts`.** Usage is
   `npx @nhl-api-ts/cli <module> <method>`, or a global install followed by
   `nhl-api-ts ...`.
3. **Versions.** `@nhl-api-ts/sdk` continues at **0.4.0** and keeps
   `CHANGELOG.md`. `@nhl-api-ts/cli` starts at **0.1.0**.
4. **Versioning is independent.** `fixed` and `linked` stay empty in
   `.changeset/config.json`.
5. **The CLI depends on the SDK** as `"@nhl-api-ts/sdk": "workspace:^"` in
   `dependencies`.
6. **The CLI source is flat:** `packages/cli/src/{cli,commands,run,colors}.mts`,
   with no `src/cli/` subfolder.
7. **`--version` prints both versions:** `@nhl-api-ts/cli 0.1.0 (sdk 0.4.0)`.
8. **The fetch mock lives in a private workspace package,**
   `packages/test-utils`, used by both the SDK and the CLI tests.
9. **There is one LLM index,** in `packages/sdk` (`llms.txt`, `llms-full.txt`,
   `skills/nhl-api-ts/SKILL.md`). It links to the CLI docs in `packages/cli`.
10. **The CLI gets no api-extractor report.** It has no public library API.
11. **Moves use `git mv`** so `git log --follow` keeps history.

## Phase 0: claim the npm scope (manual, outside the repo)

- [ ] Create the npm org `nhl-api-ts` under the account that publishes now.
- [ ] Make sure the release token (or trusted publishing) can publish under
      `@nhl-api-ts/*`. `.changeset/config.json` already sets
      `"access": "public"`, which scoped packages need.

## Phase 1: rename the SDK package (no code moves)

1. `git mv packages/nhl-api-ts packages/sdk`.
2. `packages/sdk/package.json`: `name` → `@nhl-api-ts/sdk`,
   `repository.directory` → `packages/sdk`. Keep `bin` for now; phase 3
   removes it.
3. `packages/api-types-infer`:
   - `package.json`: dependency `"@nhl-api-ts/sdk": "workspace:*"`.
   - `src/paths.mts:9`: `import.meta.resolve('@nhl-api-ts/sdk/package.json')`.
     Update the comment on line 7.
   - `src/samples.mts:10`, `src/fetch.mts:9`: import from `@nhl-api-ts/sdk`.
   - `src/replay.mts:90`: use `packages/sdk/` if it exists in the worktree,
     else fall back to `packages/nhl-api-ts/`, so replays of revisions from
     before the rename still work.
   - Docs: `README.md`, `docs/recipes/*.md`, and the `package.json`
     description.
4. `packages/sdk/examples/tsconfig.json`, `packages/sdk/test/types/tsconfig.json`:
   rename the `paths` key to `@nhl-api-ts/sdk`. Update every
   `from 'nhl-api-ts'` in `examples/*.mts`, `test/types/*.mts` and the
   `docs/**/*.md` code blocks.
5. `packages/sdk/scripts/build-llms-full.mts`: set `REPO_RAW` to the **repo
   root** (`.../main/`) and resolve links against the repo root rather than
   the package root. Phase 3 needs this so `llms.txt` can link to
   `packages/cli/docs/...` without the script throwing. Then rewrite the
   links in `packages/sdk/llms.txt` to `.../main/packages/sdk/...`.
6. Root `package.json`: `--filter nhl-api-ts` → `--filter @nhl-api-ts/sdk`.
7. `.github/workflows/pr.yml`: diff paths → `packages/sdk/...`.
8. `packages/sdk/api-extractor.json` and the `api:report` script: the script
   copies `node_modules/.api-extractor/nhl-api-ts.api.md`. Check the name
   api-extractor gives the report for a scoped package (`<unscopedPackageName>`
   resolves to `sdk`), then update the `cp` source or pin `reportFileName`.
9. Names, install commands and paths in `README.md` (root and package),
   `CONTRIBUTING.md`, `AGENTS.md`, `packages/sdk/skills/nhl-api-ts/SKILL.md`
   and `packages/sdk/.env.example`. Keep the skill folder name `nhl-api-ts`;
   it names the project, not the package.
10. `pnpm install` to refresh `pnpm-lock.yaml`.
11. Run `pnpm api:report` and `pnpm docs:llms`, then all the checks from
    AGENTS.md.
12. Changeset: a `minor` for `@nhl-api-ts/sdk` (0.3.3 → 0.4.0) noting the
    rename from `nhl-api-ts`. Before merging, run `pnpm version-packages` on a
    scratch branch to confirm changesets picks up the renamed package's
    existing version and `CHANGELOG.md`.

Done when the checks pass, the generated files are clean, and the dry run
shows `@nhl-api-ts/sdk@0.4.0`.

## Phase 2: add `packages/test-utils`

1. Create `packages/test-utils/package.json`:
   - `name: @nhl-api-ts/test-utils`, `private: true`, `type: module`,
     `engines.node >=24`.
   - `exports: { "./fetch-mock": { "source": "./src/fetch-mock.mts", "default": "./src/fetch-mock.mts" } }`.
     It's never built or published, and tests run it directly with
     `--conditions=source`.
   - Scripts: `typecheck` (`tsc --noEmit`). No `test` script unless it gets
     tests; check `pnpm -r test` doesn't fail on a missing script.
   - `tsconfig.json` extending `../../tsconfig.base.json` with
     `allowImportingTsExtensions` and `noEmit`.
2. `git mv packages/sdk/test/fetch-mock.mts packages/test-utils/src/fetch-mock.mts`.
3. `packages/sdk/package.json`: devDependency
   `"@nhl-api-ts/test-utils": "workspace:*"`. Change the six
   `from './fetch-mock.mts'` imports to `from '@nhl-api-ts/test-utils/fetch-mock'`.
4. Check `packages/sdk/test/tsconfig.json` resolves the package through the
   `source` condition (`customConditions` in the base config).
5. AGENTS.md "Testing rules" and `docs/recipes/testing.md` (if it mentions
   `test/fetch-mock.mts`): new location.
6. Run `pnpm install`, then all checks.

No changeset: the package is private and SDK behavior doesn't change.

## Phase 3: extract the CLI

1. Create `packages/cli/package.json`:
   - `name: @nhl-api-ts/cli`, `version: 0.0.0` (the changeset bumps it to
     0.1.0), `type: module`, `engines.node >=24`, `license`, `author`,
     `repository.directory: packages/cli`, `keywords`, `description`.
   - `bin: { "nhl-api-ts": "dist/cli.mjs" }`, `files: ["dist"]`.
   - `imports` with the same `#src/*.mjs` source/types/default conditions as
     the SDK.
   - `dependencies: { "@nhl-api-ts/sdk": "workspace:^" }`,
     `devDependencies: { "@nhl-api-ts/test-utils": "workspace:*", "@types/node", "typescript" }`.
   - Scripts: `build`, `test`, `typecheck`, `typecheck:test`.
   - `tsconfig.json` and `test/tsconfig.json` mirroring the SDK's.
   - Copy `LICENSE`.
2. Moves (flat layout, decision 6):
   - `git mv packages/sdk/src/cli.mts packages/cli/src/cli.mts`
   - `git mv packages/sdk/src/cli/commands.mts packages/cli/src/commands.mts`
   - `git mv packages/sdk/src/cli/run.mts packages/cli/src/run.mts`
   - `git mv packages/sdk/src/cli/colors.mts packages/cli/src/colors.mts`
   - `git mv packages/sdk/test/cli.test.mts packages/cli/test/cli.test.mts`
   - Move any CLI snapshot files next to the test, if `cli.test.mts` uses
     snapshots.
3. Imports:
   - SDK imports → `@nhl-api-ts/sdk` (`commands.mts:1-4`, `run.mts:11-13`,
     and `cli.test.mts`'s `#src/index.mjs`).
   - CLI-internal imports → `#src/commands.mjs`, `#src/run.mjs`,
     `#src/colors.mjs`.
   - `cli.test.mts`: `fetch-mock` from `@nhl-api-ts/test-utils/fetch-mock`.
4. `--version` (decision 7): `run.mts:47` reads the CLI's own
   `package.json` (path now `../package.json` from `src/`; check it also
   resolves from `dist/`). Read the SDK version from
   `import.meta.resolve('@nhl-api-ts/sdk/package.json')`; the SDK already
   exports `./package.json`. Output: `@nhl-api-ts/cli <v> (sdk <v>)`.
   Update the CLI test that checks `--version`.
5. The "exposes every SDK method as a command" test stays as is. It now
   checks across packages, so an SDK method added without a CLI command fails
   the root `pnpm test`.
6. `packages/sdk/package.json`: remove `bin`, drop `cli` from `keywords`,
   and change `description` to "TypeScript SDK for the NHL API and NHL EDGE
   stats."
7. Docs:
   - `git mv packages/sdk/docs/recipes/cli-and-jq.md packages/cli/docs/cli-and-jq.md`.
   - Move the `## CLI` section of `packages/sdk/README.md` into a new
     `packages/cli/README.md` (install, `npx @nhl-api-ts/cli`, command
     mapping, exit codes). Leave a short section with a link behind.
   - CLI exit codes in `packages/sdk/docs/errors.md`: move them to the CLI
     README and link to them.
   - `packages/sdk/llms.txt` (decision 9): `npx nhl-api-ts ...` →
     `npx @nhl-api-ts/cli ...`. Point the "CLI and jq" link at
     `.../main/packages/cli/docs/cli-and-jq.md` (this works after phase 1
     step 5). Same for `SKILL.md`.
   - Root `README.md`: list both packages.
   - AGENTS.md: "What this is" and the package list, the layout tree, the
     "run the CLI from source" command
     (`node --conditions=source packages/cli/src/cli.mts --help`), step 2 of
     "Adding or changing an endpoint" (the CLI spec is in
     `packages/cli/src/commands.mts`, the test in `packages/cli/test/cli.test.mts`),
     the CLI testing rule, and the "Never `console.log` from `src/`" rule
     (it applies to the SDK; the CLI writes JSON to stdout on purpose).
   - `CONTRIBUTING.md`: same changes.
8. Root `package.json`: `build` → `pnpm -r build` (pnpm builds the SDK
   before the CLI in topological order). Point `release` at the same command.
   Add `typecheck:test` for the CLI (`pnpm -r --if-present typecheck:test`,
   or a second filter).
9. Run `pnpm install`, `pnpm build`, `pnpm api:report` (the SDK report loses
   nothing, since the CLI was never exported), `pnpm docs:llms`, then all
   checks.
10. Smoke test: run `pnpm pack` in `packages/cli`, install the tarball in a
    scratch dir together with a packed SDK, and run `nhl-api-ts --version`
    and `nhl-api-ts --help`.
11. Changesets: `@nhl-api-ts/cli` `minor` (0.0.0 → 0.1.0, initial release)
    and `@nhl-api-ts/sdk` (bin removed; folds into the 0.4.0 release if
    phase 1 hasn't shipped yet).

Done when `node --conditions=source packages/cli/src/cli.mts --help` works,
`pnpm build` produces `packages/cli/dist/cli.mjs`, the packed tarball runs,
and the checks pass.

## Phase 4: deprecate `nhl-api-ts` (after both scoped packages are on npm)

- [ ] `npm deprecate nhl-api-ts "Moved: use @nhl-api-ts/sdk (library) and @nhl-api-ts/cli (CLI)"`.
- [ ] Update the GitHub repo description and topics.

## Risks

- **Published `llms.txt` copies link to `packages/nhl-api-ts/` on `main`.**
  Those links 404 after phase 1. Accepted (pre-1.0).
- **Changesets and the renamed package.** This is why phase 1 step 12 has the
  dry run. If the version or changelog doesn't carry over, set `version` to
  `0.3.3` by hand before versioning.
- **The `source` condition across packages.** The CLI and SDK tests resolve
  `@nhl-api-ts/sdk` and `@nhl-api-ts/test-utils` through `exports.source`.
  Make sure `pnpm test` works from a clean checkout without building the SDK
  first.
- **Typecheck order.** `pnpm -r typecheck` on the CLI resolves SDK types
  through the `source` condition (`customConditions`), so it shouldn't need
  `packages/sdk/dist`. Check this in CI from a clean checkout.
