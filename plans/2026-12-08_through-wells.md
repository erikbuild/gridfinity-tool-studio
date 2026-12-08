# Through wells

## Context

A well deepens a pocket at one spot, for something sticking out of a tool's back. It stops at the bin's lowest
floor (0.8 mm above the 4.75 mm feet), so under a pocket that is already as deep as the bin allows it is not cut
at all. Erik's JST crimper in a 3U bin is that case: 11.05 mm pocket, "No room under this pocket". He asked for a
well that can optionally punch all the way down through the base.

Outcome: each well has a **Through** switch. On, the well is a hole from the pocket's floor straight out of the
bin's underside, which gives 5.55 mm more than the lowest floor does.

Erik said "Proceed" without answering what the hole is for, so the choices below are Claude's calls.

## Design (Claude's calls)

- **Per well, kept with it.** `through?: true` on the well, beside `deeper`. `deeper` keeps its value while
  Through is on, so turning it off gives the depth back. Stored wells without the field are plain wells.
- **The cut.** The same footprint a well cuts today (inside its part's pocket, 4.4 mm inside the bin's wall),
  straight walls, from the pocket's floor down past z = 0. It ignores the lowest floor, so it also works under a
  pocket at the bin's full depth. The pocket above it is untouched.
- **Base holes.** A through well that lands on a magnet or screw hole merges with it. No warning, no moving the
  hole. The README says so.
- **Not guarded:** a closed ring of through wells cuts loose what it encloses. The README says so.
- **Outline pane.** A `Through` button (`aria-pressed`) in the picked well's bar after Deeper. While on, the
  Deeper field is disabled and the "No room" / "Only x mm fits" note is not shown. A through well's tint is
  denser (40% against 18%) so it reads as a hole. Status line: "Well 1: through the base." and, when turned off,
  "Well 1: 2 mm deeper."
- **Scope.** Web app only (wells are not in the Python package). No key binding. No change to SVG/DXF exports,
  which leave wells out today.

## Changes

1. `web/src/geometry/well.ts`
   - `through?: true` on `CircleWell` and `RectWell`.
   - `cleanWell` keeps `through` only when it is exactly `true`.
   - `throughWell(w, on)`: `w` with the switch set or cleared, `deeper` kept.
2. `web/src/geometry/bin.ts`
   - `PocketCut.through?: boolean`, for a cut that has `below`.
   - In `genbinManifold`: a through cut's floor is the bin's underside (z = 0, not `floorOf`), and its slab runs
     1 mm past it so the opening is clean. Its effective depth is the opening down to z = 0. Grouping by
     `floorTop/ceiling` and the `WELL_MIN` filter work as they are.
3. `web/src/worker/handlers/placed.ts`: `wellCuts` passes `through` on to the cut.
4. `web/src/outline-view.ts`
   - `ui.wellThrough` button; `syncWell` sets `aria-pressed` and disables `wellDeeper`; `wellFit` is null for a
     through well; `describe` says "through the base"; click handler goes through the existing `editWell`.
   - Draw: denser fill for a through well. `data-wells` gains `through` for the e2e test.
5. `web/src/main.ts`, `web/index.html`, `web/src/styles.css`: the button, its lookup, and the pressed look
   (extend the existing `.btn.mini[aria-pressed=true]` rule to the bar's button). Update the `#outlineKeys` help
   text and the Deeper field's title.
6. Docs: README "Making the pocket deeper at one spot" and the options table; `docs/design-spec.md` Outline bar
   and canvas paragraphs.
7. `plans/2026-12-08_through-wells.md`: this plan, written before any code.

## Tests (written first, each seen to fail)

- `web/src/geometry/well.test.ts`: `cleanWell` keeps `through: true` and drops any other value; `throughWell`
  sets and clears it and leaves `deeper` alone.
- `web/src/geometry/bin.test.ts` (in the wells block, reusing `taken`, `withBin`, `sliceArea`):
  - a through well takes its full area at every level from the pocket's floor to the underside, including inside
    a foot, and nothing above the pocket's floor;
  - the bin is `NoError`, one piece, genus 1 for one hole;
  - it is cut under a pocket at the bin's full depth (the 3U case that cuts nothing today);
  - a through well beside a plain well: each keeps its own floor;
  - `effectiveDepths` reports the opening-to-underside distance for it.
- `web/src/worker/handlers/outline.test.ts` ("wells in the build"): a through well removes at least
  DISC × (floor height − 4.75) and at most DISC × floor height; at 3U with the pocket at full depth it still
  removes material; the pocket's own `effectiveDepths` stay as they were.
- `web/src/kit.test.ts`: `clampPlacement` keeps `through` on a well.
- `web/e2e/app.spec.ts`: pick a well, press Through: the sent well has `through: true`, Deeper is disabled, the
  status reads "Well 1: through the base.", no note shows with the pocket at full depth; press again and `deeper`
  is back; undo and redo step through both.

## Workflow

- Branch `through-wells` off `main` (tree is clean). No commits by Claude; prompt Erik to commit after the
  geometry step and again at the end.
- TDD order: well model, bin cut, worker, Outline pane, e2e, docs.

## Verification

- `cd web && npm test && npm run typecheck && npm run e2e`, output clean.
- In the running app (`npm run dev`): load the saved jst-wc240 tool at 3U with the pocket at 11.05 mm, pick the
  well, press Through, and see the hole in the 3D preview from above and below; export the STL and check the
  slicer shows one sound body with the hole through the foot.
