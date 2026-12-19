# Plan: split `packages/api-types-infer/src/` by layer

## Why

`src/` is 17 flat files (~5,000 lines). Only two real clusters exist, plus a
shared core that almost every command imports. Group those and leave the
pipeline commands that cut across them (`infer`, `check`, `fixtures`,
`openapi`) at the top of `src/`.

Pure file moves plus import rewrites. No behavior change, no renamed exports,
no new files. The package is private, so no changeset (CONTRIBUTING.md:138).

## Target layout

```
packages/api-types-infer/src/
  core/
    declarations.mts
    emit.mts
    load.mts
    paths.mts        # root URL changes to '../../'
    shape.mts
    specs.mts
  fetch/
    fetch.mts        # entry: pnpm api-types:fetch
    samples.mts
  conform/
    codemod.mts
    conform.mts      # entry: pnpm api-types:conform
    conformance.mts
    replay.mts       # manual dev tool (no script)
  check.mts          # entry
  fixtures.mts       # entry
  infer.mts          # entry
  openapi.mts        # entry
```

`test/` stays flat; only its import specifiers change.

## Steps

All paths below are relative to `packages/api-types-infer/` unless noted.

### 1. Move the files with `git mv` (keeps history)

First, from the repo root, record a fixtures baseline (before any move) so
step 7 has something to compare against if a newer cache produces diffs:

```bash
pnpm api-types:fixtures && pnpm lint:fix && git status --short packages/sdk/test/fixtures
git diff --stat packages/sdk/test/fixtures > /tmp/fixtures-baseline.txt
git checkout -- packages/sdk/test/fixtures   # discard baseline regeneration
```

Then move:

```bash
cd packages/api-types-infer
mkdir -p src/core src/fetch src/conform
git mv src/declarations.mts src/emit.mts src/load.mts src/paths.mts src/shape.mts src/specs.mts src/core/
git mv src/fetch.mts src/samples.mts src/fetch/
git mv src/codemod.mts src/conform.mts src/conformance.mts src/replay.mts src/conform/
```

### 2. Fix the package root in `src/core/paths.mts`

`paths.mts:5` resolves the package root relative to its own file:

```ts
const root = fileURLToPath(new URL('../', import.meta.url));
```

Change `'../'` to `'../../'`. Without this, `CACHE_DIR` and `SHAPES_DIR`
silently point at `src/.api-types` and `src/shapes`. This is the only
non-mechanical edit. (`SDK_DIR` uses `import.meta.resolve` and is unaffected.)

No other file uses `import.meta.url`. The `'./${name...}'` and `'#src/index.mjs'`
strings in `declarations.mts` / `fixtures.mts` are generated SDK code, not
imports of this package: leave them.

### 3. Rewrite `#src/` import specifiers

The `#src/*.mjs` → `./src/*.mts` map in `package.json` already matches
subdirectories (`*` spans `/`), so no `imports` change is needed.

Mapping:

| Old | New |
| --- | --- |
| `#src/declarations.mjs` | `#src/core/declarations.mjs` |
| `#src/emit.mjs` | `#src/core/emit.mjs` |
| `#src/load.mjs` | `#src/core/load.mjs` |
| `#src/paths.mjs` | `#src/core/paths.mjs` |
| `#src/shape.mjs` | `#src/core/shape.mjs` |
| `#src/specs.mjs` | `#src/core/specs.mjs` |
| `#src/fetch.mjs` | `#src/fetch/fetch.mjs` |
| `#src/samples.mjs` | `#src/fetch/samples.mjs` |
| `#src/codemod.mjs` | `#src/conform/codemod.mjs` |
| `#src/conform.mjs` | `#src/conform/conform.mjs` |
| `#src/conformance.mjs` | `#src/conform/conformance.mjs` |
| `#src/replay.mjs` | `#src/conform/replay.mjs` (nothing imports it today) |

`#src/infer.mjs`, `#src/check.mjs`, `#src/openapi.mjs` are unchanged.

Files to edit (every file that imports a moved module):

- `src/`: `check.mts`, `fixtures.mts`, `infer.mts`, `openapi.mts`,
  `core/emit.mts`, `core/load.mts`, `core/paths.mts`, `core/specs.mts`,
  `fetch/fetch.mts`, `conform/codemod.mts`, `conform/conform.mts`,
  `conform/conformance.mts`, `conform/replay.mts`. (`core/shape.mts`,
  `core/declarations.mts` and `fetch/samples.mts` have no `#src/` imports.)
- `test/`: `check.test.mts`, `codemod.test.mts`, `conform-helpers.mts`,
  `conformance.test.mts`, `drafts.test.mts`, `openapi.test.mts`,
  `shape.test.mts`.

Must NOT be touched (all are string literals of SDK code):
`#src/index.mjs` in `src/fixtures.mts:151` and `src/core/declarations.mts:53`
(`src/declarations.mts:53` before the move); `COMMON_SPECIFIER =
'#src/types/common.mjs'` in `src/conform/codemod.mts:58` (`src/codemod.mts:58`
before the move); and `#src/types/common.mjs` in `test/codemod.test.mts:129`.

Do it with a scoped `sed` over `src/` and `test/` (macOS `sed -i ''`), one
expression per row of the table, anchored on the full `'#src/<name>.mjs'`
specifier including quotes, so `#src/conform.mjs` can't clobber
`#src/conformance.mjs`. Then run `pnpm -w lint:fix` (the script exists only in the root
`package.json`, so it must run via `-w` or from the repo root) to re-sort
imports (Biome organizes imports, and the new paths change sort order).

Verify nothing old is left (from `packages/api-types-infer/`):

```bash
grep -rnE "#src/(declarations|emit|load|paths|shape|specs|fetch|samples|codemod|conform|conformance|replay)\.mjs" src test
```

should print nothing.

### 4. Update `package.json` scripts

```json
"conform": "node --conditions=source src/conform/conform.mts",
"fetch": "node --conditions=source src/fetch/fetch.mts",
```

`check`, `fixtures`, `infer`, `openapi`, `test`, `typecheck` are unchanged.
The root `package.json` calls these by `--filter … run` and needs no change.
`tsconfig.json` already includes `src/**/*.mts`.

### 5. Update in-source path comments

- `src/conform/replay.mts:8` usage line:
  `node --conditions=source src/replay.mts` → `src/conform/replay.mts`.
- `test/openapi.test.mts:29` and `:52`: "`SKIPPED in src/openapi.mts`" stays
  (openapi doesn't move). No change.

### 6. Update docs

`README.md` (package):

- `:24` diagram mentions `samples.mts` — fine as a bare name; optionally
  `fetch/samples.mts`.
- `:33` `src/samples.mts` → `src/fetch/samples.mts`
- `:38` `src/fetch.mts` → `src/fetch/fetch.mts`
- `:43` `shape.mts`, `emit.mts` → `core/shape.mts`, `core/emit.mts`
- `:57-58` `src/conform.mts`, `conformance.mts`, `declarations.mts`,
  `codemod.mts` → `src/conform/conform.mts`, `conform/conformance.mts`,
  `core/declarations.mts`, `conform/codemod.mts`
- `:83`, `:128` `src/specs.mts` → `src/core/specs.mts`
- `:127` `src/samples.mts` → `src/fetch/samples.mts`
- Add a short "Source layout" note (core / fetch / conform / top-level
  commands) near the pipeline section.

`docs/recipes/`:

- `add-a-response-type.md:12` samples → `src/fetch/samples.mts`;
  `:24`, `:36` specs → `src/core/specs.mts`. (`:92` openapi unchanged.)
- `check-for-drift.md:151` → `src/conform/replay.mts`
- `check-types-against-samples.md:98` → `src/conform/codemod.mts`;
  `:144`, `:150`, `:151` → `src/conform/replay.mts`. (`:50` bare
  `specs.mts` can stay.)
- `endpoint-specs.md:3` → `src/core/specs.mts`. (`:46`, `:51` bare-name code
  comments can stay; `:58` fixtures unchanged.)
- `full-manual-workflow.md:17` → `src/fetch/fetch.mts`
- `regenerate-fixtures-and-openapi.md:63`, `:80`: openapi unchanged.

Root `AGENTS.md` layout block (`:91-`): replace the
`src/  fetch, infer, conform, check, fixtures, openapi (#src/*.mjs imports)`
line with something like:

```
  src/                 commands: infer, check, fixtures, openapi (#src/*.mjs imports)
    core/              shape, emit, load, specs, paths, declarations (shared)
    fetch/             fetch command + samples matrix
    conform/           conform command, conformance, codemod, replay
```

`CONTRIBUTING.md`: no `src/*.mts` references to this package; no change.

Final doc check (from the repo root; paths are root-relative):

```bash
grep -rnE "src/(declarations|emit|load|paths|shape|specs|fetch|samples|codemod|conform|conformance|replay)\.mts" \
  packages/api-types-infer/README.md packages/api-types-infer/docs packages/api-types-infer/src AGENTS.md
```

should print nothing.

### 7. Verify

From the repo root:

```bash
pnpm lint:check && pnpm typecheck && pnpm typecheck:test && pnpm typecheck:examples \
  && pnpm typecheck:types && pnpm typecheck:scripts && pnpm test && pnpm test:oracles
```

Then smoke-test the entry points and the `paths.mts` root fix (no network):

```bash
pnpm api-types:check --replay --terse   # reads .api-types/check + shapes/; fails loudly if root is wrong
pnpm api-types:conform                  # reads .api-types/raw (needs a local cache)
pnpm openapi:schemas && git diff --exit-code packages/sdk/openapi.yaml
pnpm api-types:fixtures && pnpm lint:fix && git diff --exit-code packages/sdk/test/fixtures
node --conditions=source packages/api-types-infer/src/conform/replay.mts --help 2>&1 | head
```

The generator writes fixtures as single-line JSON; `pnpm lint:fix` formats them
the way they are committed (see `docs/recipes/regenerate-fixtures-and-openapi.md`),
so it must run before the diff. If the diff is not clean, compare against the
step 1 baseline: a newer cache also produces diffs, independent of this
refactor. Only a change relative to the baseline indicates a regression.

`api-types:fixtures` resolving with no new diff confirms `RAW_DIR` resolves as
before. `openapi:schemas` only exercises `SDK_DIR`, which is unaffected by the
root change, so it says nothing about `RAW_DIR`. A wrong root is caught by
`test/conformance.test.mts:313` (in `pnpm test`), which calls
`readdirSync(SHAPES_DIR)` and throws if the root is wrong.

Confirm no stray directories were created by a wrong root:

```bash
ls packages/api-types-infer/src   # must not contain .api-types/ or shapes/
```

## Out of scope

- Splitting command files into CLI vs. library halves (`import.meta.main`
  blocks in `fetch`, `infer`, `conform`).
- Moving the top-level commands into `src/commands/`.
- Mirroring the layout under `test/`.
- Adding an `import.meta.main` guard to `fixtures.mts`.
