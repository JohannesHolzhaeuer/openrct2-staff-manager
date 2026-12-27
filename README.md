# Staff Manager

[![CI](https://github.com/JohannesHolzhaeuer/openrct2-staff-manager/actions/workflows/ci.yml/badge.svg)](https://github.com/JohannesHolzhaeuer/openrct2-staff-manager/actions/workflows/ci.yml)
[![Release](https://github.com/JohannesHolzhaeuer/openrct2-staff-manager/actions/workflows/release.yml/badge.svg)](https://github.com/JohannesHolzhaeuer/openrct2-staff-manager/actions/workflows/release.yml)
[![Coverage](https://img.shields.io/codecov/c/github/JohannesHolzhaeuer/openrct2-staff-manager/main)](https://app.codecov.io/gh/JohannesHolzhaeuer/openrct2-staff-manager)
[![Downloads](https://img.shields.io/github/downloads/JohannesHolzhaeuer/openrct2-staff-manager/total)](https://github.com/JohannesHolzhaeuer/openrct2-staff-manager/releases)

![Staff Manager screenshot](https://github.com/JohannesHolzhaeuer/openrct2-staff-manager/raw/main/screenshot.png)

> **Requires OpenRCT2 ≥ 0.5.8.** Patrol-area zoning uses the
> `PathNavigator`/`PathConnection` API introduced in 0.5.5, and automatic duck
> placement uses the `Duck` scripting API introduced in 0.5.8, so older builds
> cannot load the plugin.

An [OpenRCT2](https://openrct2.org/) plugin that automates park staff management:
it splits your paths (and ride **queues**) among **handymen, security guards and
entertainers**, assigns **mechanics** to ride exits, keeps a configurable **duck**
population on owned water, and can **hire, fire and (re)assign** staff so the right
number always patrol the right places — sending each staff member to their
**nearest** free zone.

---

## Features

### 🧹 Path staff — Handymen, Guards, Entertainers

- **One area per staff member.** The park's pathways are split into contiguous
  patrol areas and one is assigned to each staff member.
- **Nearest‑zone assignment.** Every staff member is matched to the **closest free
  zone** to where they currently stand, minimising walking.
- **Only relevant paths.** Path counting walks the real footpath graph from **every
  park entrance** (or owned paths when no entrance exists) and keeps only tiles on
  **park‑owned land** — so unusable public streets (e.g. _Bumbly Beach_) are ignored.
- **Configurable density.** A spinner sets how many tiles each staff member should
  cover; the stats table shows _Hired · Needed · Difference_ per type.
- **Handymen split in two.** Handymen are classified by their orders:
  - **Cleanup** handymen patrol the **path and queue** network.
  - **Gardening** handymen water and **mow** the park's grass/scenery tiles,
    with each connected garden area guaranteed at least one gardener.
- **Stable placement.** Staff already in their assigned area stay there; otherwise
  they move to the nearest safely‑placeable target. Unchanged patrol areas are not
  cleared/rebuilt, and disconnected path components get independent staffing needs.

### 🎭 Entertainers — dedicated options

Entertainers have their own controls instead of the generic density spinner:

- **Tiles / Staff** — how many tiles each entertainer covers.
- **Staff / Area** — how many entertainers share each area; **> 1 = overlapping**
  (the area grows so the tiles‑per‑staff density is preserved). Defaults to 2.
- **Queue** checkbox — include ride **queue** tiles in the patrol set, so
  entertainers can keep queuing guests happy instead of only patrolling plain paths.

### 🔧 Mechanics

- **One mechanic per connected ride exit.** Each mechanic patrols the exit tile
  plus its connected front path, chosen by the engine's `PathNavigator` (preferred
  facing direction first, then other neighbours). Pathless exits are deferred.
- **Busy mechanics are protected.** A mechanic currently servicing a ride is never
  teleported or interrupted; they keep their patrol area but finish their job first.

### 🦆 Ducks

- **Owned-water density.** The **Water tiles / Duck** spinner defaults to **10**.
  Cardinal-adjacent water tiles at the same water height form a lake, and each lake's
  Needed count is `ceil(lake tiles ÷ water tiles per duck)`. Density 0 produces no ducks.
- **Every lake first.** Every disconnected lake gets one duck before any extras are
  distributed. For example, two isolated one-tile ponds get one duck each instead of
  the global total being rounded down to one. Other ducks are distributed in scan order
  within the density limits.
- **Maximum population.** The **Maximum ducks** spinner defaults to **200** (range
  0–6400) and caps the whole park. Every lake still gets its minimum where the cap
  permits; when there are more lakes than available slots, the cap takes precedence.
- **Placed directly on water.** New and existing managed ducks are placed at
  owned-water tile centres and assigned `swim`. They are **not** position-frozen,
  so after placement they can swim elsewhere, take off and migrate naturally.
  Reconciliation also places already-flying ducks directly onto their lakes and
  preserves their IDs where each lake's quota allows, only removing misplaced or
  surplus ducks lowest-ID first.
- **Land and water changes.** Buying water, changing its ownership or raising/lowering
  water updates the target. Only real park-owned water counts; unowned water and
  construction-rights-only tiles are excluded.
- **Opting out removes ducks.** Disabling the Ducks group sets Needed to zero, so the
  next confirmed adjustment or automatic reconciliation removes all ducks.

### 🤖 Automatic management

- **Optional auto mode.** A toggle at the bottom of the window keeps staffing
  right-sized as the park changes, without pressing the buttons. New staff are only
  hired (or an existing area extended) when appropriate — see
  [Automatic staffing](#automatic-staffing-1) below.
- **Hovers don't hire.** A freshly placed path only triggers staff once it's a real
  (non-ghost) footpath; merely hovering the path tool never hires anyone.
- **Areas grow to their cap before hiring.** Auto mode tracks each type's assigned
  areas synchronously, so consecutive connected tiles extend one area up to the
  configured tiles/staff limit before hiring a new member — no more one hire per
  tile. Gardening handymen are created only for newly bought land with
  mowable/waterable grass that isn't already assigned.
- **Safe switching.** Enabling auto requires an initial manual pass; turning it
  off is always available and cancels pending automatic work. Settings changes,
  removals and external roster changes trigger a debounced reconciliation.

### 👥 Hire / Fire

- **Adjust and assign** button hires or fires the right number of **every enabled**
  type at once to match the calculated _Needed_ counts — hiring when understaffed,
  firing staff when overstaffed — and then rebuilds the patrol areas. Disabled
  staff types are left untouched.
- **Oldest staff first.** Surplus staff are fired oldest‑first for a stable,
  consistent result.

### 🖥️ UI & behaviour

- One resizable window with a **scan summary** at the top — _Paths_, _Queues_,
  _Garden_, _Ride exits_, _Owned tiles_ and _Owned water_ — refreshed by every run.
- Four staff groups (_Handymen_, _Guards_, _Mechanics_, _Entertainers_), each with
  an **Enabled** toggle, its own spinners and a _Hired / Needed / Difference_
  stat table. Handymen have separate **Cleanup** and **Gardening** spinners;
  mechanics need no spinner because they are derived from the ride exits.
- The **Ducks** group has an **Enabled** toggle, **Water tiles / Duck** and
  **Maximum ducks** spinners, and a _Current / Needed / Difference_ stat table.
- **Adjust and assign** builds every type's patrol areas from the most recently
  scanned tiles, preserves suitable existing placements, only moves staff
  who need to enter a newly assigned area, and reconciles ducks against owned water.
- A **continuous progress bar** with a status line below it reports the current
  stage, e.g. _Adjusting staff count..._, _Assigning guards..._, _Done_.
- A toggle at the bottom shows **Automatic assignment is ON/OFF** next to a
  red/green indicator.
- Staff teleports are **serialised through a single queue**, because OpenRCT2 only
  supports one peep being “picked up” at a time — overlapping pickups would
  otherwise clobber each other.

---

## Building

This plugin is written in TypeScript against the community-maintained
[`@openrct2/types`](https://www.npmjs.com/package/@openrct2/types) package, which provides
official OpenRCT2 plugin API typings and is installed as a dev dependency via `npm install`
(no vendored `.d.ts` file is checked into this repository).

> **Minimum OpenRCT2 version: 0.5.8.** `PathNavigator`/`PathConnection` power patrol
> zoning and mechanic exit detection, while the `Duck` scripting API powers duck
> lookup, creation and removal. The latter was introduced in 0.5.8, so older OpenRCT2
> builds cannot load this version of the plugin.

### Prerequisites

- **[Node.js](https://nodejs.org/) 24+ with npm** — required to install
  dependencies, run the TypeScript compiler, and run the `.ts` build tooling
  (`deploy.ts`, `vitest.config.ts`) through Node's native TypeScript support.
  Verify with:
  ```powershell
  node -v
  npm -v
  ```
- **OpenRCT2** installed at least once, so the local `plugin` folder (or your own custom
  location) exists to deploy into.
- Optional: **Visual Studio 2022/2026** with the Node.js/JavaScript workload if you want to open
  `openrct2-staff-manager.slnx` and build from the IDE instead of the command line (this runs the
  same `npm run build` script under the hood).

1. Install dependencies: `npm install`.
2. Build: `npm run build`.
   - Lints, runs the unit tests, type-checks, and compiles `src/` (entry
     `src/main.ts`) to `dist/staff-manager.js`, then automatically copies
     (`deploy.ts`) that file straight into your local OpenRCT2 **plugin**
     folder:
     - **Windows:** `Documents\OpenRCT2\plugin\`
     - **macOS:** `~/Library/Application Support/OpenRCT2/plugin/`
     - **Linux:** `~/.config/OpenRCT2/plugin/`
   - Override the destination with the `OPENRCT2_PLUGIN_DIR` environment
     variable if your OpenRCT2 user directory is somewhere else.
3. Use `npm run watch` while developing to recompile on save (note: this only
   recompiles; run `npm run build` again, or press the game's plugin
   hot-reload, after a `watch` recompile to redeploy the file).
4. For a fast inner loop, `npm run dev` bundles and deploys without the
   lint/test/typecheck pass, and `npm run verify` runs those checks on their
   own. `npm run build` is still the full `verify` + bundle + deploy pipeline.

### Code quality

- **Fast linting.** `npm run build` starts with `npm run lint`
  (`oxlint .`, configured in `.oxlintrc.json`), a Rust-based linter that
  covers plugin source, tests and build tooling (`deploy.ts`) without being
  tied to a specific TypeScript compiler version. Run `npm run lint` on its
  own any time.
- **Consistent formatting.** `npm run build` also runs `npm run format:check`
  (`oxfmt --check .`, configured in `.oxfmtrc.ts`), the matching Rust-based
  formatter for oxlint. Run `npm run format` to format the codebase in place,
  or `npm run format:check` to only verify it. A Husky `pre-commit` hook runs
  the check automatically before every commit.

### Tests

Tests use [Vitest](https://vitest.dev), fake game/map/object-manager adapters,
manual timers, optional delayed actions, and mocked FlexUI windows; they never
modify a real park. `npm run verify` runs formatting, lint, the coverage-gated
suite and typechecking; `npm test` runs the suite alone, and `npm run coverage`
also enforces the project coverage thresholds.

- Coverage includes pure helpers, scan/assignment orchestration, auto lifecycle
  and error paths, delayed hires, overlapping scans, teleports and window setup.
- The bundled QuickJS-NG plugin needs no runtime module loader; tests import the
  TypeScript modules directly and inject OpenRCT2 globals through fake adapters.

## Installation

1. Run `npm install` then `npm run build` (see [Building](#building)) — this
   compiles and deploys `staff-manager.js` directly into your OpenRCT2 plugin
   folder.
2. Start OpenRCT2 (or, in single‑player, use the plugin **hot‑reload**).
3. Open it from the **map / red‑toolbox button → “Staff Manager”**.

---

## Usage

1. **Open the window** from the toolbox menu.
2. For each staff type, tick the **Enabled** checkbox to include it. Unticked staff
   types keep their existing staff, but are not hired, fired or reassigned.
3. Wait for the scan, then click **Adjust and assign**. Review the hire/fire/reassignment
   summary and confirm any pass that would fire enabled staff. Progress and action errors
   are shown below the button.
4. Tune the per-type spinners (handyman cleanup/gardening density, guard and
   entertainer tiles/staff, entertainer staff/area, entertainer Queue checkbox).
   Settings persist with the park; with auto enabled, changes reconcile automatically.
5. Optionally **enable automatic management** (the _Automatic assignment is
   ON/OFF_ toggle at the bottom of the window) so
   the plugin keeps hiring/firing and assigning staff as you connect new paths or buy new
   land — see [Automatic staffing](#automatic-staffing-1).

---

## How it decides which tiles count

1. **Scan** every tile for footpaths (incl. queue flag), surface ownership and
   the park entrance.
2. **Walk the real footpath graph** from the park entrance using the engine's
   `PathNavigator`/`PathConnection` API ([`src/paths/path-graph.ts`](src/paths/path-graph.ts)):
   two tiles are only treated as connected when the engine itself reports a
   `PathConnection` between them, which already accounts for slopes, height
   offsets and queue/regular separation — a bridge path and the path passing
   underneath it are never merged just because they share the same x/y.
3. **Keep** only reachable tiles on **owned land**, split into **paths** and
   **queues**.
4. **Scan gardening tiles** — tiles with mowable grass or waterable scenery —
   grouped into connected components.
5. **Match** staff to the **nearest** zone (paths, or paths+queues for
   entertainers with the Queue checkbox on), or into fixed‑size overlapping areas for
   entertainers. Mechanics get the exit tile plus the path tile a `PathNavigator`
   query from the exit reports as connected, rather than a plain cardinal-neighbour
   probe, so this also resolves correctly across slopes.

If the entrance can't be found, it falls back to seeding from owned path tiles.

---

## Automatic staffing

Auto mode (the toggle at the bottom of the window) reacts to staff-relevant and
water/land map edits:

- **New footpath / queue tiles.** When a real (non-ghost) path is created, a
  cleanup handyman, guard or entertainer is hired only if **no area of that type
  already covers the tile**; otherwise the adjacent area is **extended** up to its
  tiles/staff cap. Hover previews (ghost paths) are ignored.
- **Newly bought land.** A gardening handyman is created only for newly bought land whose
  tile is actually mowable/waterable grass **and** is not yet assigned to a gardening
  handyman; adjacent garden areas are extended up to the mower-tiles/staff cap first.
- **Duck population control.** The same manual and automatic reconciliation paths create
  or remove ducks to match the density-derived Needed count exactly. Newly purchased
  water updates the cache incrementally; water-height and ownership changes schedule a
  full scan.
- **Destructive edits and setting changes.** Path/exit removal, ride and relevant terrain/scenery
  edits, external staff roster changes, and changed density/enabled settings schedule one debounced
  full reconciliation rather than incorrect incremental additions.
- **Reliable asynchronous hires.** Each purpose has a FIFO hire queue. The returned staff entity id
  is used directly, failed hires roll back their pending area, and stale callbacks cannot assign
  after a manual reset or after auto has been switched off.

Incremental growth uses a **synchronous in-memory record** of each staff type's assigned areas,
so a burst of connected tiles extends one area rather than hiring one member per tile. Entertainer
Staff/Area is applied to every shared auto zone. Enabling requires an initial manual pass; turning
off is always possible and cancels queued work.

---

## Notes & limitations

- **Incremental first.** Growth processes only affected tiles; reconciliation is debounced and
  chunked across ticks. Path nodes, garden columns and staff actions each have per-tick limits.
- **Clean park-load lifecycle.** Persisted settings load before auto subscriptions. This is a
  `local` plugin, so OpenRCT2 reloads it per park, creating fresh caches, staff references and timers.
  Superseded scans also report cancellation so they cannot stall a running reconciliation.
- **Mechanic dispatch:** the API does not expose a reliable servicing flag, so “busy” is inferred
  from the mechanic not standing on a footpath tile. Busy mechanics keep updated areas without
  being teleported.
- **Patrol areas are height‑ and water‑aware.** Path tiles are only linked into the
  same patrol area when the engine's `PathNavigator` reports a real `PathConnection`
  between them, and gardening tiles when actually walkable between each other
  (no unclimbable height differences, never through water), so an area is
  always one contiguous, fully reachable region. If there are more disconnected
  pockets than staff to cover them, the largest pockets are covered first rather
  than merging areas a staff member couldn't actually walk across.
- **Scan-local graph data.** Each scan caches footpath/surface/ownership reads and reuses one
  `PathNavigator` query per visited level. Overlapping scans use generation tokens so stale work
  cannot overwrite newer results; there is no second global zoning graph/cache to invalidate.
- **Teleport vs. patrol:** a staff member's patrol area is always built in full,
  but the physical teleport target is the **nearest safely‑placeable** path tile,
  since the game rejects placement on obstructed tiles (benches, scenery, queue TV,
  embedded ride elements, etc.).
- **External duck edits are reconciled on the next trigger:** ducks created or removed
  outside Staff Manager are not observable through a dedicated game-action hook. They
  are included at the next manual pass, map/setting change or automatic reconciliation.
- **Single‑player focus:** actions are skipped on network clients.

---

## Configuration

Defaults live in `src/config.ts`; runtime values are shown in the UI and persisted
with the park's shared storage. A disabled staff group's Needed count is zero and its
existing staff are left untouched; a disabled Ducks group removes all ducks on the
next confirmed adjustment or automatic reconciliation.

| Store (default)                         | Purpose                                                                                                  |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `handymenTilesPerStaffStore` (8)        | Path/queue tiles per cleanup handyman                                                                    |
| `handymenMowerTilesPerStaffStore` (256) | Garden tiles per gardening handyman                                                                      |
| `guardsTilesPerStaffStore` (16)         | Plain path tiles per guard                                                                               |
| `entertainersTilesPerStaffStore` (16)   | Tiles per entertainer                                                                                    |
| `entertainersPerAreaStore` (2)          | Entertainers assigned per area                                                                           |
| `entertainersIncludeQueueStore` (true)  | Whether entertainers patrol queues                                                                       |
| `waterTilesPerDuckStore` (10)           | Owned water tiles per duck, per lake                                                                     |
| `maximumDuckCountStore` (200)           | Maximum total ducks across all lakes                                                                     |
| `*EnabledStore` (true)                  | Whether each staff/duck group is managed (disabled staff are left untouched; disabled ducks are removed) |

---

## TODO

- **Fix patrol‑area edge cases** — continue shaking out issues in area assignment
  (gardening, mechanics, handymen) and the hire/fire flows.

---

## Localization

The plugin's UI text is localized through a small, self-contained TypeScript
i18n layer in [`src/i18n/`](src/i18n/) — OpenRCT2's built-in `StringId`/
`data/language/*.txt` localization system is part of the C++ core and isn't
exposed to plugins, so this layer replaces it entirely.

- **Language detection**: on startup, the plugin reads
  `context.configuration.get("general.language", "en-GB")` inside a
  try/catch (the API can vary between OpenRCT2 versions). If the read fails,
  or the detected language has no matching dictionary, the plugin falls back
  to **`en-GB`**, which is the canonical/fallback dictionary and always
  contains every translation key.
- **Adding a new language**: copy [`src/i18n/en-gb.ts`](src/i18n/en-gb.ts) to
  `src/i18n/<language-code>.ts` (e.g. `fr-FR.ts`), translate every value
  (the `Translations` type in [`src/i18n/types.ts`](src/i18n/types.ts) makes
  the TypeScript compiler fail the build if a key is missing or misspelled),
  then import and register the dictionary in the `translations` map in
  [`src/i18n/index.ts`](src/i18n/index.ts).
- **Build-time bundling**: translations live in separate `.ts` source files
  purely for maintainability. QuickJS-NG (the engine the bundled plugin runs
  in) has no runtime module loader or file-system access, so translations are
  never read from disk while the game is running — esbuild inlines every
  language file into the single bundled `dist/staff-manager.js` at build
  time.

---

## Contributing & Releases

Contributions go through pull requests only (no direct pushes to `main`), commit
messages follow [Conventional Commits](https://www.conventionalcommits.org/) and
are enforced via commitlint/husky, and releases (versioning, changelog, GitHub
Releases) are fully automated with [release-please](https://github.com/googleapis/release-please) —
no `npm publish` step involved. See [CONTRIBUTING.md](CONTRIBUTING.md) for the
full workflow.

---

## Licence

MIT © Johannes Holzhäuer
