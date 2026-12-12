# AGENTS.md

Guidance for AI coding agents (and humans) working in this repository.

## Project overview

This is an [OpenRCT2](https://openrct2.io/) plugin called **Staff Manager**. It automates park
staff management (handymen, security guards, entertainers, mechanics) by splitting the park's
paths and queues into patrol areas and assigning staff accordingly. Handymen are split between
**cleanup** (paths + queues) and **gardening** (mow/water); mechanics patrol ride exits.

Patrol/gardening area construction is height‑, water‑ and fence‑aware: tiles are only linked
into the same area when actually walkable between each other (matching footpath/slope heights, no
unclimbable terrain steps, never across water, never across a park fence), so every assigned
patrol area is guaranteed to be one contiguous, fully reachable region rather than accidentally
including unreachable tiles at a different height or across a fence. Entertainers have dedicated
controls (Tiles/Staff, Staff/Area, and a Queue checkbox) instead of the generic density spinner
used by handymen/guards.

- Plugin project: all runtime logic lives in the `src/` subdirectory as several TypeScript modules,
  bundled into a single compiled JavaScript file. `src/main.ts` is the entry point.
- Distributed as a single compiled JavaScript file that OpenRCT2 loads as a "local" plugin.

## Key files

- `src/main.ts` — entry point: registers the plugin/menu item and hydrates staff settings **before**
  `initAuto()`, so persisted auto mode cannot reconcile using compile-time defaults.
- `src/ui.ts` — the flexui window and its widgets (titles/labels/spinners/toggles/sliders).
- `src/store.ts` — the reactive stores (raw scan counts, per-component work sizes, user settings,
  hired/assigned counts, derived Needed computations and disabled/progress stores).
- `src/config.ts` — default values for the user-facing settings (tiles per staff, enabled flags, etc.).
- `src/settings.ts` — one-time hydration and versioned, validated shared-storage persistence for all
  staff settings; subscribed writes are unsubscribed by the test reset to prevent duplicate listeners.
- `src/scan.ts` — map scans seeded by every park entrance (or all owned paths when no entrance
  exists), a height-aware chunked footpath walk, gardening-tile scan, connected-exit counting,
  per-component work counts, and scan-generation cancellation. Contains the shared connectivity
  primitives (`footpathsConnect`/`pathLevelsConnect`, `surfacesConnect`/`surfaceTilesConnect`,
  `surfaceFenceBlocksWalking`), stacked-level helpers, and pure geometry helpers.
- `src/paths/path-graph.ts` — thin `PathNavigator` wrappers and the canonical connected-ride-exit
  lookup shared by Needed counts and both assignment modes. It is not a second zoning graph.
- `src/staff.ts` — staff roster logic: hire/fire (typed results and new peep ids), classification,
  stable graph-distance area matching, diff-based patrol updates, and serialised teleports.
- `src/auto.ts` — incremental auto-queue lifecycle and debounced reconciliation for removals,
  map/ride changes, external roster changes and settings changes.
- `src/staff-auto.ts` — synchronous per-purpose auto areas, persistent coverage/adjacency indexes,
  overlapping entertainer slots, FIFO hires, rollback and generation-safe callbacks.
- `src/i18n/` — translation dictionaries (en-GB, de-DE) and the `t()` helper.
- `@openrct2/types` (npm dev dependency) — official OpenRCT2 scripting API type definitions,
  providing `node_modules/@openrct2/types/openrct2.d.ts`. Kept up to date via `npm update`; do not
  vendor a local copy.
- `tsconfig.json` — compiles `src/**/*.ts` to `dist/staff-manager.js` (ES2023, no module
  system, strict mode).
- `tsconfig.node.json` — type-checks the Node build-tooling `.ts` files (`bundle.ts`,
  `deploy.ts`, `vitest.config.ts`, and `src/globals.d.ts`) against `@types/node` as part of
  `npm run typecheck`.
- `.oxlintrc.json` — [oxlint](https://oxc.rs/docs/guide/usage/linter.html) configuration covering
  all `.ts` files (`src/**`, `test/**`, and build-tooling scripts like `deploy.ts`). oxlint is a
  Rust-based linter with no dependency on the `typescript`/`typescript-eslint` version, which is
  why it replaced ESLint here (ESLint's type-aware `typescript-eslint` presets lagged behind
  TypeScript major releases and blocked upgrading past TypeScript 6). It does not do type-aware
  linting; TypeScript's own `strict` compiler options in `tsconfig.json`/`tsconfig.node.json`
  cover the type-checking rules ESLint used to provide via `typescript-eslint`.
- `bundle.ts` — the esbuild build script (JS API) that bundles `src/main.ts` into
  `dist/staff-manager.js`. It reads `version` from `package.json` and injects it via esbuild's
  `define` as the `STAFF_MANAGER_VERSION` global, so the compiled plugin always reports the
  package version. `npm run bundle`/`watch` run `node bundle.ts [--watch]`.
- `deploy.ts` — copies `dist/staff-manager.js` into the local OpenRCT2 `plugin` folder
  (OS-specific default path, overridable via `OPENRCT2_PLUGIN_DIR` env var) so it can be
  hot-reloaded in-game. Run with `node` (project is `"type": "module"`).
- `openrct2-staff-manager.slnx` / `openrct2-staff-manager.esproj` — Visual Studio JavaScript/TypeScript
  project so the plugin can be opened and built from Visual Studio. `BaseIntermediateOutputPath` is set to
  `.tmp\obj\` so VS build artefacts don't pollute the repo root.
- `.github/workflows/release.yml` — release-please automation on `main`; the publish job runs full
  `npm run verify` on Node 24 before attaching `dist/staff-manager.js` and publishing a draft release.
- `test/` — Vitest unit and orchestration tests using fake game/map/object/context seams.
- `mcdc/` — project-local MC/DC (Modified Condition/Decision) coverage tooling: `extract.ts`
  (oxc-parser decision/condition extraction, shared by instrument and gate), `transform.ts`
  (instrumentation splicer), `runtime.ts` (tuple recorder), `plugin.ts` (Vitest transform),
  `vitest-setup.ts` (recorder globals), `analyze.ts` (masking MC/DC matcher + 100% gate) and
  `run.ts` (clean shards, instrumented Vitest run, gate). `npm run mcdc` re-runs the whole test
  suite with instrumentation enabled and fails unless every condition has an independence pair.

## Build & run

```powershell
npm install        # first time only
npm run build      # verify + esbuild bundle + deploy to local OpenRCT2 plugin folder
npm run verify     # format + lint + coverage-gated tests + MC/DC gate + tsc typecheck (no bundle/deploy)
npm run dev        # bundle + deploy only, skipping verify - fast inner dev loop
npm run watch       # bundle.ts --watch, for iterative development (does not auto-deploy)
npm test           # run the unit tests alone (vitest run)
npm run mcdc       # instrument the suite and gate on 100% MC/DC coverage (mcdc/)
npm run typecheck  # run the TypeScript compiler alone (src + tsconfig.node.json)
npm run lint       # run the linter alone (oxlint .)
```

Requires Node.js and npm on PATH. In Visual Studio, building the `.esproj`/`.slnx` runs the same
`npm run build` script.

## Conventions

- Tabs for indentation in the TypeScript files under `src/` (match existing style).
- Strict TypeScript (`strict: true`); avoid introducing `any` where a proper OpenRCT2 API type
  exists in `node_modules/@openrct2/types/openrct2.d.ts`.
- The compiled output has no runtime module system — the plugin must remain a single self-contained
  script, so internal modules are only allowed via `import`/`export` that esbuild bundles into the
  output file. Do not split into separate compiled output files.
- Footpath traversal (128 nodes), gardening (16 columns), staffing and assignment are chunked across
  ticks. Every scan has a generation token: older path/garden callbacks must not publish over a newer
  scan (`cancelScan`/`scanInProgressStore`). Staff teleports ARE serialised through a
  single queue (`teleportQueue`/`processTeleportQueue`) because OpenRCT2 only supports one peep
  being picked up at a time — preserve this when adding any teleport logic. `processTeleportQueue`
  continues on the next tick via `context.setTimeout` rather than recursing, so a large queue
  never blows the call stack. Each operation has a token plus watchdog: exceptions and lost callbacks
  must not wedge the queue, and a late callback must not disturb a later operation. Never teleport a
  **gardening** handyman onto a queue/fenced tile —
  pick a non-queue work tile from the same area so they can reach the grass.
- Automatic mode (`src/auto.ts` + the "Incremental automatic helpers" in `src/staff-auto.ts`) decides
  **synchronously** against an in-memory record of each purpose's assigned areas
  (`autoAreasByPurpose` / `AutoArea`), _not_ against the live staff roster/`patrolArea`s — those
  only update after async `staffhire`/`patrolArea.add` calls complete, so reading them mid-drag would
  hire one member per tile. Consecutive connected tiles extend one area up to its tiles/staff cap, hiring
  a new member only when nothing adjacent is under the cap. Hires use a per-purpose FIFO, bind the
  returned `StaffHireNewActionResult.peep`, roll back failed/unresolved areas, and ignore stale
  generations. Ghost placements/removals never trigger hires or reconciliation. Never discard new
  player edits because a batch is busy, and always advance past a failed tile. Removals, external
  roster edits, relevant map/ride edits and setting changes instead schedule one debounced full
  reconciliation. Manual passes and disabling auto invalidate cached auto areas via `resetAutoAreas`.
  Entertainer slots sharing a zone must all stay at `entertainersPerAreaStore` and receive the same
  nodes. Preserve these invariants when touching auto mode.
  Auto areas track **tile levels**, not tiles: an `AutoArea` is a set of `(x, y, baseZ)` nodes
  (`pathNodeKey`), because the engine's patrol area API is x/y-only (z-less) and a tile can carry
  stacked footpaths (a bridge over a ground path) that belong to separate walkable networks. Decisions
  run per level (`decideAreaAction` is node-based), enlarge-adjacency is checked level-to-level with
  `pathLevelsConnect`, and a member's seeded area resolves stacked tiles' ambiguous levels via the last
  scan's walk-graph components (`lastScanComponentOf`) so a bridge level is never glued onto a
  ground-level area (or vice versa) — the classic "handyman patrols a bridge and the garden under it"
  bug.
- Path connections and `connection.position.z` are authoritative; don't reconstruct a connected node
  independently with slope arithmetic. For density/cap calculations count distinct x/y work tiles,
  not levels. Every component counted by Needed must receive areas for cleanup, guards and
  entertainers (not only gardens) whenever the roster matches Needed; avoid global chunk-index drops.
  An at-cap adjacent area must not hide another connected under-cap area.
- This is a `local` plugin: do **not** subscribe to `map.changed` (that hook is intransient-only).
  Local plugins reload per park, so `main.ts` hydration/initial ordering creates fresh state. Every
  superseded scan must call its completion callback with `cancelled = true` so auto reconciliation
  cannot wedge. `resetAutoForTests` and `resetStaffSettingsForTests` dispose old subscriptions;
  `FakeContext` accepts only valid local hooks and must not hide an engine hook-type error.
- Plugin metadata (name, version, author) is set in the `registerPlugin(...)` call at the bottom
  of `src/main.ts`. The `version` is build-injected, not hardcoded: `bundle.ts` reads it from
  `package.json` and `define`s it in as the `STAFF_MANAGER_VERSION` global (declared in
  `src/globals.d.ts`), and `vitest.config.ts` applies the same `define` so tests see the real
  version. `package.json` is the single source of truth — don't hardcode the version in
  `src/main.ts`.
- Do not rely on `FootpathElement`/`EntranceElement.ride` as a sentinel to distinguish park
  entrances from ride entrances/exits, since a park entrance can share the same ride id as an
  unrelated ride. Instead, build the set of real ride entrance/exit tiles from
  `map.rides[*].stations[*].entrance/exit` (dividing by 32 to convert to tile coords).
- Gardening patrol areas may include **plain (non-queue) footpath tiles** as walkable
  connectors so a handyman can reach/cross a lawn split by a path (these are marked
  `PathTileInfo.isConnector` and do NOT count toward gardener staffing — use the work-tile count,
  not the full area length, wherever staffing/needed is computed). Queue tiles are NEVER garden
  connectors because their railing blocks stepping onto grass. Park fences block walking:** don't link
  two tiles across a fence (`surfaceFenceBlocksWalking`), so fenced grass stays in separate areas.
- `surfaceFenceBlocksWalking` uses the surface's `parkFences` bitmask (bit set means the
  neighbour in that cardinal direction is in the park, per OpenRCT2's `Park.cpp` `UpdateFences`:
  north=0x4, east=0x2, south=0x1, west=0x8). When splitting areas on fences, check the bit on
  **both** tiles (each carries the shared-edge fence for its inward direction).

## Releasing

Releases are automated with release-please on `main`; do not manually bump versions/edit changelogs or
manually tag releases. Merge the release PR through the normal PR flow. The publish job verifies on
Node 24, bundles and attaches the plugin, rewrites notes, then publishes the draft. See CONTRIBUTING.md.

## Testing changes

Validate changes by:

1. Running `npm run build` to confirm lint, typecheck, AND the unit tests (`vitest`) pass.
2. Loading the deployed `staff-manager.js` in OpenRCT2 and exercising the affected functionality
   (open the plugin window from the map/red-toolbox menu, verify staff assignment behavior).

### Tests

Unit/orchestration tests live in `test/` and use fake game/map/object-manager seams, fake timers,
and an optional deferred-action mode in `FakeContext`; they do not touch a real park. They run on
every build and in CI (`npm run coverage`, which also enforces thresholds). Mocked FlexUI tests may
exercise `ui.ts`, but `main.test.ts` verifies registration without a real game. Test failure and
cancellation paths as well as pure helpers: delayed hires, action errors, overlapping scans, queue
exceptions and disabling auto mid-batch. Reset all cached objects/settings/areas between tests.

### MC/DC coverage (DO-178C objective A-5)

In addition to 100% branch coverage, `npm run verify` gates on 100% **modified condition/decision
coverage (MC/DC)** — the Level A structural-coverage objective from DO-178C. The tooling is
project-local under `mcdc/`; it instruments only `src/**` (skipping `src/i18n/` and `.d.ts`).

- `mcdc/extract.ts` parses each source file with `oxc-parser` and extracts every decision
  (`&&`/`||` chains, `if`/loop tests, ternaries, switch discriminants) and its leaf conditions.
  The same extractor runs at instrument time and at analyze time, so decision ids
  (`<file>#<indexPerFile>`) stay stable. Decisions containing `await`/`yield` are skipped (they
  span suspension points, so a single call cannot observe both tuple evaluations).
- `mcdc/plugin.ts` is a Vitest-only transform that wraps each decision in
  `__mcdcBegin/__mcdcDecision` calls and probes each leaf with `__mcdcCondition` (which records
  the leaf's truthiness and returns the original value). The recorder is injected as globals by
  `mcdc/vitest-setup.ts` and appends observed tuples to per-worker NDJSON shards in `mcdc-out/`.
- `mcdc/analyze.ts` matches the observed tuples against the **masking** MC/DC criterion
  (DO-178C-accepted): condition _i_ of an _n_-condition decision is satisfied iff two observed
  tuples differ at _i_, differ in outcome, and every other condition agrees or is masked in at
  least one tuple. A leaf that was short-circuited (`·`) never satisfies its condition — both
  tuples of the pair must actually evaluate it. One-condition decisions need both outcomes.
- `mcdc/run.ts` cleans the shards, runs Vitest with `MCDC=1`, then gates: any unsatisfied
  condition fails the build.

Conventions to keep it green:

- Cover every new condition with a **behavioural** gap test that drives the required tuple pair
  through the existing seams (`FakeContext`, `fakeMap`, stores, exported functions) and asserts on
  observable results, never on recorded tuples.
- A condition that is **mathematically unreachable** (e.g. `a && b` where `b` can never be false
  once `a` is true) is excluded with a `/* v8 ignore next */` marker — the `v8 ignore` text must
  sit on the line directly before the decision (or anywhere inside the decision's span) — plus a
  comment explaining why the tuple pair cannot exist. Never use v8-ignores to paper over a test
  gap: first prove the unreachability.
- When editing `src/`, expect `npm run verify` to fail if the change alters a decision without
  covering its tuples; re-run `node mcdc/run.ts` for the failing-decision report (set
  `MCDC_CONTEXT=1` to print the surrounding source for each failure).

## Automatic ducks

- Requires OpenRCT2 0.5.8's `Duck` scripting API (`map.getAllEntities("duck")`,
  `map.createEntity("duck", ...)` and `Entity.remove`). `src/main.ts` sets
  `minApiVersion`/`targetApiVersion` to 127 and the documented minimum is 0.5.8.
- `src/scan.ts` records real owned water tiles (`SurfaceElement.hasOwnership` and
  `waterHeight > 0`) as `lastOwnedWaterTiles`; construction-rights-only/unowned water
  does not count. Scripting `SurfaceElement.waterHeight` is already the converted
  world-Z water-surface height; use it directly for duck spawns.
- Cardinal-adjacent owned water with the same `waterHeight` forms a lake:
  `lastWaterAreas` / `ownedWaterAreaSizesStore`. `waterTilesPerDuckStore` is the
  per-lake denominator (default 10). Needed sums each lake's
  `ceil(waterTileCount / waterTilesPerDuck)` target, so every lake gets at least one
  duck before extras are allocated. `maximumDuckCountStore` is the global cap
  (default 200, range 0–6400); density/cap 0 gives 0 ducks. One slot goes to each
  lake first, then extras are distributed in scan order. When the cap is below the
  lake count, the cap wins and those requirements conflict. The Ducks Enabled
  toggle forces all lake targets to 0.
- Exact population control is intentional: reconciliation counts all ducks, including
  player-placed/already-flying ducks, places new and retained ducks directly on water,
  preserves IDs within each lake's quota, and removes surplus/out-of-lake ducks
  lowest-ID first (deterministic, not duck age — IDs are recycled). Keep this visible
  in the UI/docs rather than silently changing it to preserve flying ducks.
- Generic `map.createEntity("duck", ...)` only creates/moves the entity; it does not
  invoke `Duck::create()`. Set `animation = "swim"`, `positionFrozen = false`, and
  `animationFrozen = false` on both new and retained ducks, starting each placement on
  water but then allowing natural takeoff, swimming and migration.
- Reconciliation requires a completed map scan (`tilesCalculatedStore`). Before the
  first completed scan, refresh the count but do not create, move or delete ducks;
  incremental water edits must never turn an incomplete cache into mass duck removal.
- `src/ducks.ts` reconciles synchronously from the latest completed scan, refreshes
  `ducksCountStore`, and does not mutate ducks on network clients. Manual Adjust and
  assign and automatic full reconciliation call it; incremental land purchases also
  update the water-tile cache before calling it. Water-height and ownership changes
  use the existing debounced full reconciliation. Preserve auto generation checks and
  catch failures so duck errors never wedge the worker.
