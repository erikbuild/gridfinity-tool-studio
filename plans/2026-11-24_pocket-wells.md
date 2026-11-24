# Pocket Wells Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Erik drop an adjustable circle or rectangle on a part in the Outline pane to make its pocket deeper at that spot, for something that sticks out of the tool's back.

**Architecture:** A well is a small shape stored on the part's placement, in the part's own frame, with how much deeper than the pocket it goes. A pure module (`web/src/geometry/well.ts`) owns its shape, limits and edits. The worker clips each well to its part's pocket, places it with the part and hands it to `genbin` as a cut that only removes material below the pocket's floor. `OutlineView` draws, selects, moves and resizes wells and reports each committed change through a hook, so wells are saved, undone and rebuilt like every other layout change.

**Tech Stack:** TypeScript (strict), Vite, Vitest (node environment), Playwright (system Chrome), canvas 2D, manifold-3d.

**Spec:** the Design section below. Erik approved its three shaping choices on 2026-11-24; the rest are Claude's calls, listed there.

## Design

**Why:** Erik's crimper has a small protrusion on its back. A flat pocket floor leaves the tool rocking on it. He asked for "shape primitives where I could throw an adjustable sized rectangle or circle to further recess the pocket at that point".

**What Erik approved:**
- A well belongs to a part and moves with it.
- It is placed in the Outline pane, over the photo.
- Its depth is "this much deeper than the part's pocket".

**Approaches considered:**
1. **Wells as floor-only cuts through the existing pipeline (picked).** Stored on the placement, clipped to the part's pocket in the worker, cut by `genbin` from the pocket's floor down. The bin size, the clearance warnings and the pocket's top edge cannot change, because nothing outside the pocket is ever cut.
2. **Wells as ordinary extra pockets.** `genbin` already lets a deeper pocket win, so this needs no geometry change. But a well that pokes past the pocket would cut a full-depth hole through the bin's top with its own round-over, so it would have to count towards the footprint and the too-close checks, and its top round-over would lie almost on the pocket's own (sliver faces).
3. **Subtract boxes and cylinders from the finished mesh.** Simple cutters, but it repeats the floor limits outside `genbin` and skips the bottom round.

**Goals:**
- Add a circle or a rectangle, move it, resize it, set how much deeper it goes, delete it. By mouse, by number fields and by keyboard.
- The well shows in the 3D preview and the exported STL.
- Wells are saved with an upload's layout and take part in undo and redo.

**Non-goals:**
- Turning a rectangle. It is upright in the part's frame.
- Drawing wells in the Layout or Trace panes, or in the SVG and DXF exports.
- Raising the bin's Height automatically when a well does not fit.
- Other shapes, a round-over where the well meets the pocket floor, wells that float in the bin.
- The Python reference in `src/gts/`.

**Anti-goal:** a well must never change the outside of the bin, break through its floor, or cut outside its part's pocket.

**Claude's calls, not yet seen by Erik (strike any you disagree with):**
1. The feature is called a **well** in the code and the UI. "Recess" already names the lip trough the pocket opens in (`recess()`, `RECESS`).
2. Only the part of a well inside its part's pocket is cut. The whole shape is still drawn, filled only where it will cut.
3. Rectangles cannot be turned (see non-goals). Adding that later is one optional field.
4. **+ Circle** and **+ Rectangle** sit in the pane's top row. With a well selected, its size, depth and **Delete well** take the place of the point buttons in the bottom bar, so nothing in the pane shifts when a well is picked.
5. Limits: size 2 to 200 mm, 0.5 to 30 mm deeper, at most 12 wells per part. A new circle is 10 mm across, a new rectangle 12 × 8 mm, both 2 mm deeper, placed at the middle of the view.
6. The bin's floor limits a well as it limits a pocket: it is cut as deep as fits, and the bar says how much fits. At the default 3U with a 10 mm pocket only 1.05 mm fits.
7. ~~A well's floor gets the **Bottom round** setting.~~ Changed after review: a well keeps its full size down to a flat floor. Its top edge stays sharp.
8. Keyboard: Tab goes on from the last point through the wells, arrows nudge a well 0.1 mm (Shift 1 mm), D or Delete removes it, Escape deselects.
9. A well's centre stays inside the pocket's bounding box when it is moved, so it cannot be lost off the part.
10. Tests are unit (well math, placement cleaning, the bin cut), handler-level with the real geometry kernel (the integration layer) and end-to-end in Chrome.
11. The branch `wip/pocket-wells` is stacked on `wip/outline-zoom`: both change `outline-view.ts`.
12. The whole branch gets a Codex review at the end, as Erik asked for the last in-session build.
13. This design lives in this plan file, and no separate reviewer read it before the build.

## Global Constraints

- Node 22 or newer. All web commands run from `web/`.
- Erik approved commits on work branches in this repo. Commit at each task's end with a plain message: no `Co-Authored-By` or "Generated with" trailers. Never skip a hook. No push, merge or pull request without asking.
- TDD: write the failing test, run it and see it fail for the expected reason, then write only enough code to pass.
- TypeScript `strict`; `npm run typecheck` must be clean. No new dependencies.
- New files start with two comment lines that each begin `// ABOUTME: `. Existing files keep their header comments, style and whitespace.
- Comments and names describe what the code does now. No "new", "old", "improved", and no notes about what changed.
- User-facing text is sentence case. The plus on the add buttons is `+`, the multiplication sign `×`.
- `WELL_SIZE = [2, 200]`, `WELL_DEEPER = [0.5, 30]`, `MAX_WELLS = 12`. A circle is drawn and cut with `CIRCULAR_SEGMENTS` (64) sides.
- An edit rounds a well's sizes and depth to 0.01 mm and its position to 0.001 mm (half a size is then exact, so a resized rectangle's fixed corner does not creep).
- Existing single-pocket bins must come out bit-identical (the parity tests in `bin.test.ts` stay green untouched).
- Keep the UI consistent with `docs/design-spec.md` and update its §3.18.
- Do not touch `src/gts/` or `tests/fixtures/`.

## Review Focus

1. **A well that crosses the pocket's edge, or lies outside it:** only the inside part is cut; footprint, warnings and the bin's outside are unchanged. Pinned in Task 2 (`wellInPocket`, handler tests).
2. **A bin too low for the well** (the default 3U): cut as deep as fits, nothing when there is no room, the mesh stays one valid solid, and the bar says how much fits. Pinned in Task 2 (bin tests) and Task 4 (end-to-end note).
3. **Wells on a turned and moved part of a kit whose bin is auto-sized:** the cut lands under that part. Pinned in Task 2 (`wellCuts` test).
4. **A stored layout with broken or too many wells:** cleaned on use, never a crash. Pinned in Task 1 (`cleanWells`, `clampPlacement`).
5. **Undo, redo, or a part or tool change while a well is selected or held:** the selection never points at a missing well and a held drag never writes to another part. Pinned in Tasks 3 and 4 (end-to-end).

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `web/src/geometry/well.ts` | Create | A well's shape, limits, edits, picking, and its part inside a pocket |
| `web/src/geometry/well.test.ts` | Create | Unit tests for the above |
| `web/src/kit.ts` | Modify | `Placement.wells`, cleaned in `clampPlacement` |
| `web/src/kit.test.ts` | Modify | Placement cleaning tests |
| `web/src/geometry/bin.ts` | Modify | `PocketCut.below`: a cut that only removes what lies below a pocket's floor |
| `web/src/geometry/bin.test.ts` | Modify | Tests for such cuts |
| `web/src/worker/handlers/placed.ts` | Modify | `BinLayout.shift`, `wellCuts()` |
| `web/src/worker/handlers/build.ts` | Modify | Pass the wells' cuts to `genbin` |
| `web/src/worker/handlers/outline.test.ts` | Modify | Handler-level tests (build with wells) |
| `web/src/outline-view.ts` | Modify | Draw, pick, move, resize, add, delete wells; fields; keys |
| `web/src/main.ts` | Modify | Hand the controls to `OutlineView`; store committed wells in the layout |
| `web/index.html` | Modify | Add buttons, the selected well's fields, help text |
| `web/src/styles.css` | Modify | Wells pill, bar tools, `--trace-well` |
| `web/e2e/app.spec.ts` | Modify | End-to-end tests and helpers |
| `README.md`, `docs/design-spec.md` | Modify | Describe wells |

---

### Task 1: A well's shape, limits and edits

**Files:**
- Create: `web/src/geometry/well.ts`, `web/src/geometry/well.test.ts`
- Modify: `web/src/kit.ts` (`Placement`, `clampPlacement`), `web/src/kit.test.ts`

**Interfaces:**
- Consumes: `Ring`, `Vec2`, `Box2`, `ccw`, `signedArea` from `./pocket`; `CIRCULAR_SEGMENTS` from `./constants`; `clamp` from `../params`.
- Produces (all exported from `web/src/geometry/well.ts`):

```ts
export interface CircleWell { kind: 'circle'; x: number; y: number; d: number; deeper: number }
export interface RectWell { kind: 'rect'; x: number; y: number; w: number; h: number; deeper: number }
/** Centred on (x, y) in its part's frame (mm), cut `deeper` mm below the pocket's floor. */
export type Well = CircleWell | RectWell;
export const WELL_SIZE: readonly [number, number];   // [2, 200]
export const WELL_DEEPER: readonly [number, number]; // [0.5, 30]
export const MAX_WELLS: number;                      // 12
export function cleanWell(v: unknown): Well | null;
export function cleanWells(v: unknown): Well[];
export function wellRing(w: Well): Ring;
export function inWell(w: Well, at: Vec2, reach?: number): boolean;
export function wellGrips(w: Well): Vec2[];
export function resizeWell(w: Well, grip: number, to: Vec2): Well;
export function moveWell(w: Well, to: Vec2, within: Box2): Well;
export function sizedWell(w: Well, a: number, b?: number): Well;
export function deepenedWell(w: Well, deeper: number): Well;
export function newWell(kind: Well['kind'], at: Vec2, within: Box2, others: readonly Well[]): Well;
export function hitWell(wells: readonly Well[], at: Vec2, selected: number | null, reach: number): { i: number; grip: number | null } | null;
export function wellRoom(maxDepth: number, depth: number): number;
```

  and in `web/src/kit.ts`: `Placement.wells?: Well[]`.

Decisions the signatures leave open:
- `cleanWell`: null unless `kind` is `'circle'` or `'rect'` and every number is finite. Sizes clamped to `WELL_SIZE`, `deeper` to `WELL_DEEPER`, `x` and `y` to ±1000. Returns only the well's own fields.
- `cleanWells`: `[]` for a non-array; drops nulls; keeps the first `MAX_WELLS`.
- `wellRing`: a rectangle's four corners; a circle as `CIRCULAR_SEGMENTS` points starting at (x + d/2, y).
- `wellGrips`: a rectangle's corners in the order (−,−), (+,−), (+,+), (−,+); a circle's four points (x + r, y), (x, y + r), (x − r, y), (x, y − r).
- `resizeWell`: a rectangle keeps the corner opposite `grip` where it is and spans from it to `to` (either side of it), each side clamped to `WELL_SIZE`; a circle keeps its centre and takes `d = 2 × distance(centre, to)`, clamped.
- `moveWell`: centre at `to`, clamped into `within`.
- `sizedWell`: circle `d = a`; rectangle `w = a`, `h = b ?? w.h`; clamped; a non-finite number leaves that size as it was.
- `deepenedWell`: clamped to `WELL_DEEPER`; a non-finite number leaves it.
- `newWell`: circle `d` 10, rectangle 12 × 8, `deeper` 2, centred on `at`; while another well's centre is within 1 mm it steps 3 mm right and down (at most `others.length + 1` times); then clamped into `within`.
- `inWell`: inside the shape grown by `reach` (default 0).
- `hitWell`: the selected well's nearest grip within `reach` first (`grip` its index); else the last well in the list that `inWell(w, at, reach)` (`grip: null`); else null.
- `wellRoom`: `max(0, maxDepth − depth)`.
- Every edit rounds the sizes and depth it changes to 0.01 mm and the position to 0.001 mm.
- `clampPlacement`: `wells` present only when `cleanWells(pl.wells)` is non-empty.

- [ ] **Step 1: Write the failing tests** in `web/src/geometry/well.test.ts`:
  - `cleanWell`: keeps a sound circle and rectangle; clamps `d: 0.1 → 2`, `w: 999 → 200`, `deeper: 0 → 0.5`, `deeper: 99 → 30`; null for `kind: 'star'`, for `x: NaN`, for `null`, for a rectangle without `h`; drops extra fields.
  - `cleanWells`: `[]` for `undefined` and `'x'`; 15 sound wells → 12; a broken one among sound ones is dropped.
  - `wellRing`: rectangle `{x: 5, y: -3, w: 4, h: 2}` → corners `[3,-4] [7,-4] [7,-2] [3,-2]`; a circle has 64 points, each `d/2` from the centre, the first at `[x + d/2, y]`; ring area of a Ø10 circle within 0.5% of `π·25`.
  - `inWell`: centre in, a point 0.1 outside out, the same point in with `reach` 0.2; for both kinds.
  - `resizeWell` rectangle: grip 2 of `{x:0,y:0,w:10,h:6}` dragged to `[9, 5]` → `{x: 2, y: 1, w: 14, h: 8}` (corner `[-5,-3]` stays); dragged past the fixed corner to `[-9, -7]` → `w: 4, h: 4, x: -7, y: -5`; dragged onto the fixed corner → `w: 2, h: 2`, the fixed corner still a corner.
  - `resizeWell` circle: any grip to a point 7 mm from the centre → `d: 14`, centre unchanged; to the centre → `d: 2`.
  - `moveWell`: inside the box → there; outside → clamped to the box edge.
  - `sizedWell`, `deepenedWell`: set, clamp, ignore `NaN`.
  - `newWell`: defaults as above; with one well already at `at` → centred 3 mm right and down; `at` outside `within` → clamped.
  - `hitWell`: the selected well's grip wins over another well's body under the same point; with nothing selected the later of two overlapping wells is hit; a miss is null.
  - `wellRoom`: `(11.05, 10) → 1.05` (to 1e-9), `(11.05, 12) → 0`.
  And in `web/src/kit.test.ts`, `describe('clampPlacement wells')`: keeps sound wells (clamped), leaves `wells` out when there are none or none is sound, keeps at most 12.

- [ ] **Step 2: Run them and watch them fail**

Run: `cd web && npx vitest run src/geometry/well.test.ts src/kit.test.ts`
Expected: FAIL, `well.ts` cannot be resolved; the `clampPlacement wells` tests fail on `wells` being undefined.

- [ ] **Step 3: Implement `web/src/geometry/well.ts` and the `kit.ts` change** as specified above.

- [ ] **Step 4: Run the tests and the type check**

Run: `cd web && npx vitest run src/geometry/well.test.ts src/kit.test.ts && npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 5: Commit**

```bash
git add web/src/geometry/well.ts web/src/geometry/well.test.ts web/src/kit.ts web/src/kit.test.ts
git commit -m "feat(web): wells, deeper spots in a pocket floor: shape, limits and edits"
```

---

### Task 2: Cut wells into the bin

**Files:**
- Modify: `web/src/geometry/well.ts` (add `wellInPocket`), `web/src/geometry/well.test.ts`
- Modify: `web/src/geometry/bin.ts` (`PocketCut`, `genbinManifold`), `web/src/geometry/bin.test.ts`
- Modify: `web/src/worker/handlers/placed.ts`, `web/src/worker/handlers/build.ts`, `web/src/worker/handlers/outline.test.ts`

**Interfaces:**
- Consumes: Task 1's `Well`, `wellRing`; `Placement.wells`.
- Produces:

```ts
// geometry/well.ts
/** The parts of `w` inside `pocket` (both in the part's frame): what is cut. */
export function wellInPocket(m: ManifoldToplevel, w: Well, pocket: Ring): Ring[];

// geometry/bin.ts
export interface PocketCut {
  ring: Ring;
  depth: number;
  /** Set for a well in the floor of a pocket this deep (mm): the cut has no top round-over and only removes
   * what lies below that floor. */
  below?: number;
}

// worker/handlers/placed.ts
export interface BinLayout { /* existing fields */ shift: Vec2 } // what the placed pockets were moved by; [0, 0] when locked
export function wellCuts(m: ManifoldToplevel, kit: PlacedKit, shift: Vec2): PocketCut[];
```

Decisions:
- `wellInPocket`: the intersection's contours, counter-clockwise, those under 0.01 mm² dropped. Every manifold object it makes is deleted.
- `genbinManifold`: cuts without `below` are grouped and cut exactly as now. Cuts with `below` are grouped by (floor, ceiling) where `ceiling = floorOf(below)`. A group whose floor is not at least 0.05 mm under its ceiling cuts nothing. Its cutter is a slab of the ring from `floor + fb` up to `ceiling + (the pocket's own bottom round at that ceiling) + 0.01`, plus the bottom round layers, with `fb = max(0, min(bfillet, ceiling − floor − 0.5))`. No top round-over layers.
- `effectiveDepths` stays one entry per cut, in the order given.
- `binLayout`: `shift` is `[−cx, −cy]` of the pockets' combined box when auto-sized, `[0, 0]` when locked; `pockets` are the placed pockets moved by it (`x + shift[0]`, which is bit-identical to today's `x − cx`).
- `wellCuts`: for each visible part and each of its wells, each ring of `wellInPocket(m, well, part.pocket)` placed with `placeRing(ring, placement)` and moved by `shift`, as `{ ring, depth: placement.depth + well.deeper, below: placement.depth }`.
- `build`: `genbin` gets the pockets' cuts first, then `wellCuts(...)`, so `effectiveDepths[i]` still belongs to visible part `i`.

- [ ] **Step 1: Write the failing tests**
  - `well.test.ts`, `describe('wellInPocket')` (with `initManifold()`): a 10 × 10 well inside a 40 × 60 pocket → one ring of area 100; the same well centred on the pocket's right edge → one ring of area 50 whose every x ≤ the edge; a well outside → `[]`; a well across a U-shaped pocket's gap → two rings; `liveObjects()` is not involved, so assert no throw on 50 repeats (no leak crash).
  - `bin.test.ts`, `describe('wells')`, pocket = 40 × 60 rectangle centred, 2 × 2 cells, `u: 5`, `depth: 10`, `fillet: 3.175`, `bfillet: 0`:
    - a 10 × 10 well cut `{depth: 13, below: 10}` → one valid closed solid (`status() === 'NoError'`, genus 0, one part); volume = the same bin without it − 300 (±0.5); bounding box identical.
    - the well's ring sharing the pocket's wall (x from 10 to 20, the pocket's edge at 20) → valid solid, volume − 300 (±0.5).
    - with `bfillet: 2` → valid solid; the volume removed is under 300 and over 200.
    - `{depth: 10, below: 10}`, and `u: 3` with `{depth: 30, below: 20}` (both at the lowest floor) → volume equal to the bin without it (±1e-6 relative).
    - `effectiveDepths` → `[10, 13]`; `liveObjects()` is 0 afterwards.
  - `outline.test.ts`, `describe('wells in the build')` (needlenose preset, `u: 5`):
    - `wellCuts` for a two-part layout (the second part turned 90° and moved, auto-sized): every vertex of every cut lies inside or within 0.01 mm of its part's entry in `binLayout(...).pockets`.
    - `build()` with a Ø10 well on the finger slot's middle → mesh volume = build without − (64-gon area 78.41) × 3 (±1); a mesh-volume helper sums signed tetrahedra over `positions`/`indices`.
    - the same well moved far outside the pocket → volume equal to the build without (±1e-6 relative), and `outline()` returns the same `nx`, `ny` and `warnings` with and without wells.
    - a hidden part's wells are not cut (two-part layout, one hidden: volume equal with and without its wells).

- [ ] **Step 2: Run them and watch them fail**

Run: `cd web && npx vitest run src/geometry/well.test.ts src/geometry/bin.test.ts src/worker/handlers/outline.test.ts`
Expected: FAIL: `wellInPocket`/`wellCuts` are not exported; the `below` cut changes the top of the bin (the volume and bounding-box assertions fail).

- [ ] **Step 3: Implement** `wellInPocket`, the `below` cut in `genbinManifold`, `BinLayout.shift`, `wellCuts` and the `build` change.

- [ ] **Step 4: Run the whole unit suite and the type check**

Run: `cd web && npm test && npm run typecheck`
Expected: PASS (every earlier test, the parity tests included, untouched and green).

- [ ] **Step 5: Commit**

```bash
git add web/src/geometry web/src/worker/handlers
git commit -m "feat(web): cut a part's wells below its pocket floor"
```

---

### Task 3: Wells in the Outline pane: add, pick, move, resize

**Files:**
- Modify: `web/src/outline-view.ts`, `web/src/main.ts`, `web/index.html`, `web/src/styles.css`, `web/e2e/app.spec.ts`

**Interfaces:**
- Consumes: Task 1's `Well`, `cleanWells`, `wellRing`, `wellGrips`, `resizeWell`, `moveWell`, `newWell`, `hitWell`, `MAX_WELLS`.
- Produces:

```ts
// outline-view.ts
export interface OutlineKit { /* existing fields */ maxDepth: number } // the deepest pocket the bin allows (mm)
export interface OutlineHooks {
  /* existing hooks */
  /** A committed change to the part's wells. */
  wells(wells: Well[], said: string): void;
}
// ui gains: addCircle, addRect: HTMLButtonElement
```

  Canvas attributes for tests: `data-wells` = JSON array of `{ at: [x, y], grips: [x, y][] }` in css px (as `data-points`), `data-well` = the selected well's index or `''`.

Decisions:
- Markup, after the zoom group in `#outlineTop`:
  `<span class="outline-wells" role="group" aria-label="Wells" title="A well makes the pocket deeper at one spot, for something that sticks out of the tool's back"><span>Well</span><button class="btn mini" id="outlineAddCircle" disabled>+ Circle</button><button class="btn mini" id="outlineAddRect" disabled>+ Rectangle</button></span>`
- `--trace-well: var(--orange)` beside the other trace tokens. A well is stroked 1.5 px in it and filled at 18% only inside the pocket (canvas clip to `kit.part.pocket`); the selected one is stroked 2.5 px and shows its grips as 7 px white squares edged in the same colour. Wells are drawn under the outline path and its points; the grips over them.
- The view keeps `wells: Well[]` (loaded with `cleanWells(kit.placement.wells)` wherever the path is loaded, kept during a drag), `well: number | null` (the selected one) and a drag `{ pointer, i, grip: number | null, start: Well[], from: Vec2, moved }`.
- Press order: the selected well's grip (within `HIT_HANDLE` px) → the outline's handles, points and line as now → a well's body (within `HIT_HANDLE` px) → empty (pan). Picking a well clears the point selection and the other way round; a click on an empty spot and Escape clear both.
- A body drag moves the well with `moveWell(start, startCentre + pointer delta, bounds(kit.part.pocket))`; a grip drag is `resizeWell(start, grip, pointer)`. Both show live, commit once on release through `hooks.wells`, and go back to `start` on cancel. A press without movement only selects. The 2 px movement threshold is the point drag's.
- While a well is dragged the transform is frozen and the wheel ignored, as for a point drag.
- Add: `newWell(kind, zoom.centre, bounds(kit.part.pocket), wells)`, appended, selected, committed with "Circle well added: 10 mm across, 2 mm deeper." / "Rectangle well added: 12 × 8 mm, 2 mm deeper." The add buttons are disabled without a part and at `MAX_WELLS`.
- A double-click on a well does nothing (it must not fit the view).
- On a part or tool change: `well = null`, and a held well drag ends without committing (capture released).
- After any load, a selection past the end of `wells` is cleared (undo can remove the selected well).
- `main.ts`: `wells(wells)` writes `wells` to the outline part's placement (the field left out when empty) and commits with `layoutView.apply(next, l)`, sharing one helper with the existing `change` hook. `syncOutline` passes `maxDepth: r.maxDepth`.

- [ ] **Step 1: Write the failing end-to-end test** `'outline: a well is added, moved and resized, and undo takes each step back'` in `web/e2e/app.spec.ts`, with helpers `wellsOnScreen(page)` (from `data-wells`, as page px) and `sentWells(page)` (`(await sentPlacement(page)).wells`):
  1. `recordOutlines`, `open`, Outline tab. `#outlineAddCircle` and `#outlineAddRect` are enabled; `sentWells` is undefined.
  2. Click **+ Circle** → `data-wells` has one entry, `data-well` is `0`, `sentWells` is `[{ kind: 'circle', d: 10, deeper: 2, x, y }]`.
  3. Drag its middle 5 mm right and 3 mm down (`data-scale`) → `sentWells()[0].x` and `.y` are 5 and 3 more (±0.15).
  4. Drag its first grip 3 mm further out → `d` is 16 (±0.3), `x`/`y` unchanged.
  5. Click **+ Rectangle** → two wells, `data-well` is `1`; drag its third grip by (+4 mm, +2 mm) → `w` 16, `h` 10 (±0.3) and its first corner unmoved (`x − w/2`, `y − h/2` as before, ±0.15).
  6. Click the circle's middle → `data-well` is `0`. Click an outline point → `data-well` is `''` and `#outlineRemove` is enabled. Click an empty spot → both cleared.
  7. Undo four times (`ControlOrMeta+z` with the canvas focused) → the rectangle's resize, the rectangle, the circle's resize, the circle's move are taken back in turn; one more undo → `sentWells` is undefined; redo → one well again.
  8. Zoom in two steps, click **+ Circle** → the new well's centre on screen is within 2 px of the pane's fitted middle (`data-wells` vs the canvas box middle, allowing for the top and bottom room: compare with `emptySpot`-style maths from `data-origin`/`data-scale` and the sent `x`/`y`).
  9. A double-click on a well leaves `data-zoom` as it was.
  10. `pageErrors` is empty.
  And `'outline: a well drag held while the part changes does not land on the next part'` with `openKit`: add a circle on part 1, press on it, move 20 px, press ArrowRight on the part chooser (focus it first via `evaluate(el => el.focus())` on the selected option) so part 2 shows, move and release → part 2 has no wells, part 1's well is where it was before the drag.

- [ ] **Step 2: Run it and watch it fail**

Run: `cd web && npx playwright test -g "outline: a well"`
Expected: FAIL: `#outlineAddCircle` is not found.

- [ ] **Step 3: Implement** the markup, styles, `OutlineView` changes and `main.ts` wiring as decided above.

- [ ] **Step 4: Run the end-to-end tests for the pane, the unit suite and the type check**

Run: `cd web && npm run typecheck && npm test && npx playwright test -g "outline"`
Expected: PASS, the earlier outline tests included.

- [ ] **Step 5: Commit**

```bash
git add web/src/outline-view.ts web/src/main.ts web/index.html web/src/styles.css web/e2e/app.spec.ts
git commit -m "feat(web): add, move and resize wells in the Outline pane"
```

---

### Task 4: The selected well's fields, keys, depth note, and the bin they cut

**Files:**
- Modify: `web/src/outline-view.ts`, `web/src/main.ts`, `web/index.html`, `web/src/styles.css`, `web/e2e/app.spec.ts`, `README.md`, `docs/design-spec.md`

**Interfaces:**
- Consumes: Task 1's `sizedWell`, `deepenedWell`, `wellRoom`, `WELL_SIZE`, `WELL_DEEPER`; Task 3's view state and `OutlineKit.maxDepth`.
- Produces: ui gains `pointTools`, `wellTools: HTMLElement`, `wellSize`, `wellSize2`, `wellDeeper: HTMLInputElement`, `wellSizeLabel`, `wellBy: HTMLElement`, `wellRemove: HTMLButtonElement`, `wellNote: HTMLElement`.

Decisions:
- Markup in `.outline-bar .btn-pair`: the five existing point controls are wrapped in `<span class="outline-tools" id="outlinePointTools">`; beside it
  `<span class="outline-tools" id="outlineWellTools" hidden><label class="outline-field"><span id="outlineWellSizeL">Ø</span><input type="number" id="outlineWellSize" min="2" max="200" step="0.5" aria-label="Well diameter in mm"><span id="outlineWellBy">×</span><input type="number" id="outlineWellSize2" min="2" max="200" step="0.5" aria-label="Well length in mm"><span>mm</span></label><label class="outline-field">Deeper<input type="number" id="outlineWellDeeper" min="0.5" max="30" step="0.5" aria-label="How much deeper than the pocket, in mm"><span>mm</span></label><button class="btn" id="outlineWellRemove">Delete well</button><span class="outline-well-note" id="outlineWellNote"></span></span>`
- `.outline-tools{display:contents}`, `.outline-tools[hidden]{display:none}`; `.outline-field` shares `.outline-round`'s rules; the note is `var(--warning)`, one line, ellipsis, its full text also its `title`.
- With a well selected the point tools are hidden and the well tools shown; otherwise the reverse. A control that is hidden while it has the focus hands the focus to the canvas.
- Circle: label `Ø`, one size field (`aria-label` "Well diameter in mm"), `×` and the second field hidden. Rectangle: no `Ø`, both fields ("Well width in mm", "Well length in mm").
- A field commits on `change` (`sizedWell` / `deepenedWell`), then shows the value kept. Said: "Well 1: 8 mm across." / "Well 2: 16 × 10 mm." / "Well 1: 4 mm deeper."
- The note, with `room = wellRoom(kit.maxDepth, kit.placement.depth)`: empty when `deeper ≤ room + 1e-9`; "Only 1.05 mm fits. Raise Height or lower Depth." (room to 2 decimals, trailing zeros trimmed) when `0 < room < deeper`; "No room under this pocket. Raise Height or lower Depth." when `room` is 0.
- Keys with a well selected: arrows nudge it 0.1 mm (Shift 1 mm) through `moveWell` (one undo step each); `Delete`, `Backspace`, `D` remove it; Escape deselects. Tab steps through the points and then the wells (Shift+Tab backwards, from nothing selected to the last well if there is one); a zoomed view centres on the picked well. Said on Tab: "Well 1 of 2: circle, 10 mm across, 2 mm deeper."
- `#outlineKeys` gains: "Tab goes on from the last point through the wells. Arrow keys move a well, D or Delete removes it, and its size and depth are the number fields below the outline." The visible key legend is unchanged.
- `#outlineStatus` starting text gains " Add a well to deepen the pocket at one spot."
- README "Fixing an outline" gains a paragraph on wells and the settings table a row; `docs/design-spec.md` §3.18 describes the wells pill, the bar's two tool sets, the colour token and the drawing.

- [ ] **Step 1: Write the failing end-to-end tests** in `web/e2e/app.spec.ts`:
  - `'outline: a selected well is sized and deepened by its fields, and by keys'`:
    1. Outline tab, **+ Circle** → `#outlineWellTools` visible, `#outlinePointTools` hidden; `#outlineWellSize` is `10`, `#outlineWellSize2` hidden, `#outlineWellDeeper` is `2`.
    2. Fill size `8` + Enter/blur → `sentWells()[0].d` is 8; fill `999` → 200 and the field shows `200`; fill deeper `4` → `deeper` 4.
    3. The note reads "Only 1.05 mm fits. Raise Height or lower Depth." (3U, depth 10); `setSlider('u', 5)` → the note is empty.
    4. **+ Rectangle** → both size fields visible with `12` and `8`; fill the second `20` → `h` 20.
    5. Canvas focused, Escape → point tools back. Shift+Tab → `data-well` is `1` (the last well); Shift+ArrowRight → its `x` is 1 more; ArrowDown → `y` 0.1 more; Tab → focus leaves the canvas (no further stop); Shift+Tab twice from there lands on well `0`.
    6. `d` → that well is gone, one well left, `data-well` is `''`, point tools back; undo → two wells again.
    7. **Delete well** on the selected well with the size field focused → the well is gone and the canvas has the focus.
    8. `pageErrors` is empty.
  - `'a well deepens the exported bin under the part and nowhere else'`: `open`, `setSlider('u', 5)`, export the STL → volume `V0` and bounding box (a `stlVolume` helper: signed tetrahedra, and min/max of every vertex). Outline tab, **+ Circle**, drag it onto the finger slot's middle (up by 10% of the pocket's length, from `#pocketDims`), fill deeper `3`, wait for Export, export again → `V0 − V1` within 2% of `78.41 × 3`, the bounding box unchanged (±1e-3), and `#cells` unchanged.
  - `'a kit part keeps its wells through a reload'`: `openKit`, Outline tab, **+ Rectangle** on part 1, select part 2 → `data-wells` is `[]`; wait 700 ms (the save), reload, `open`, select the kit, Outline tab, part 1 → one well drawn, and the layout sent has it.

- [ ] **Step 2: Run them and watch them fail**

Run: `cd web && npx playwright test -g "well"`
Expected: FAIL: `#outlineWellTools` is not found (the Task 3 tests still pass).

- [ ] **Step 3: Implement** the markup, styles, the view's fields, note and keys, the `main.ts` wiring and the docs.

- [ ] **Step 4: Run everything**

Run: `cd web && npm run typecheck && npm test && npm run e2e`
Expected: PASS, with clean output.

- [ ] **Step 5: Commit**

```bash
git add web README.md docs/design-spec.md
git commit -m "feat(web): size, deepen, nudge and delete the selected well"
```

---

## Changes during the build

| What the plan said | What was built | Why |
|---|---|---|
| Edits round every number to 0.01 mm | Sizes and depth to 0.01 mm, positions to 0.001 mm | Half a size is then exact, so a resized rectangle's fixed corner does not creep |
| (nothing) | Adding a well moves the focus to the canvas | Arrows, Delete and undo then act on the new well at once |
| The note reads "Only 1.05 mm fits. Raise Height or lower Depth." | The note reads "Only 1.05 mm fits" (or "No room under this pocket"); the full sentence is its tooltip, and the status says it when the depth is set | The bar is 450 to 570 px wide in common windows |
| A **Delete well** button | It reads **Delete**, with the accessible name "Delete well" | The longer label pushed the note out of a 1200 px window's pane |
| Eight new bin tests fail first | Three failed first; five passed already | A well inside a pocket was already cut right by "the deeper pocket wins". The three pin what `below` changes: the pocket's top is never opened, a shallow well keeps its full opening, and a 0.02 mm well is not cut |

## Changes after the Codex review

Codex (`gpt-6.2-sol`, high effort, Erik's review kit) read the diff from `wip/outline-zoom` and reported eleven findings. Each fix has a test that failed first.

| Finding | Decision | What changed |
|---|---|---|
| P1: an edit made while the next tool's outline is on its way is saved under the wrong tool | Fixed | `main.ts` drops an Outline edit unless the pane shows the current tool and part. This also closes the same hole for point edits, which predated wells |
| P2: the bottom round's layers cut under an island that a ring of wells encloses | Fixed | Wells have no round-over layers (see the next row) |
| P2: the bottom round makes a narrow well too shallow | Fixed, by a design change | A well keeps its full size down to a flat floor, whatever Bottom round is. Call 7 above is withdrawn |
| P2: a well deepens the cut where its pocket already sticks out of a locked bin | Fixed | `wellCuts` also clips each well to the bin's interior, 4.4 mm inside the outer wall |
| P2: a well under a 0 mm pocket opens the bin's flat top | Not fixed | A well is cut below the part's stored pocket depth, and 0 mm is a depth. The odd case comes from the Depth slider showing more than a placement's stored 0 mm at 1U, which predates wells |
| P2: Delete or undo while a well is held throws on release | Fixed | Keys wait while a well is held |
| P2: a small picked well cannot be dragged by its body | Fixed | A grip reaches no further than halfway to its well's middle |
| P2: a double-click on a picked well's grip adds an outline point | Fixed | A double-click follows the press's order: grips first |
| P2: the depth note is clipped in a narrow pane | Fixed | The note is a pill in the top row, which wraps |
| P3: an edit that changes nothing adds an undo step | Fixed | Such an edit is not committed |
| P3: a well added at the corner of the pocket's box lands on the one before | Fixed | `newWell` steps inward where the box's edge is in the way |
