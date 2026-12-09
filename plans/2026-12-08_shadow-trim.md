# Shadow trim

## Context

The tracer has no shadow step: the outline is the segmentation model's mask as it comes. On Erik's JST crimper
photo the flash cast a hard, dark band about 2.9 mm wide along the lower right of the tool, and the model took it
for tool, so the pocket is that much too wide on one side.

Two automatic trims were prototyped (scratch only). The better one found the crimper's shadow but also cut about
1 mm off three of the seven shadow-free photos, and the crimper is the only photo with a real shadow, so nothing
automatic is safe to ship. Erik chose the manual control: "Let's add the trim shadow manual approach. Go".

Outcome: in the Outline pane, **Trim** under "Shadow" lets him drag across the shadow once (from the tool's edge
to the shadow's edge). The trace loses that much on that side, everywhere along the part, and the pocket follows.
Two fields beside it hold the length (mm) and direction (°) for fine-tuning.

Erik said "Go" without seeing the details, so the choices below are Claude's calls. Strike any you disagree with.

## Design (Claude's calls)

- **What is stored.** `shadow?: { mm, deg }` on the part's placement, beside `path` and `wells`, so it is saved,
  undone and sent to the worker like every other Outline edit. `mm` is 0.1 to 20 in steps of 0.1; `deg` is a whole
  number 0 to 359, the way the shadow falls from the tool as seen in the Outline pane: 0° to the right, 90° down.
  Placements without the field are untouched.
- **The trim.** The mask is the tool swept along the shadow, so the tool is what is left when every point whose
  way along the shadow leaves the outline is removed: the outline minus its own boundary swept back by the
  shadow. One exact 2D boolean (about 5 ms for a 720-point outline), not a stepped approximation, and right where
  two limbs lie closer together than the shadow is long. The largest piece is kept. The side away from the shadow
  does not move. Across the shadow, an end narrower than the shadow is long (a rounded tip) loses its very top,
  under 1 mm for 3 mm of shadow, as it should: that is where the mask was all shadow.
- **It is uniform.** A real shadow is longer beside the taller parts of a tool. The trim takes the same length
  everywhere, so Erik picks the length that suits most of the tool and fixes the rest by hand. The README says so.
- **Where it applies.** In the worker, to the traced outline, before anything else is made from it. The pocket,
  the dashed trace, the Detail slider's refit, deleting a point and "Reset to trace" all then see the trimmed
  trace, and so do the Trace pane, the Layout pane and the SVG/DXF export.
- **Symmetric.** The stored symmetric outline and mirror axis were made from the untrimmed outline, and a
  one-sided shadow pulls that axis sideways. So a trimmed part's symmetry is made again from the trimmed outline
  (about 240 ms), and kept per part for the trim last asked for, so only a change of trim pays for it.
- **An edited outline.** An edited outline replaces the trace, so a trim under it would show nothing. Setting,
  changing or removing a trim therefore puts the outline back to the (trimmed) trace, as one undo step, and the
  status line says so. Trim first, then edit. The other choice, leaving the edit in place until "Reset to trace"
  is pressed, makes the trim look broken after as little as a touch of the Detail slider.
- **Too long a trim.** If nothing of the outline would be left, the worker leaves the outline untrimmed and says
  so in its result, and the pane shows "Too long" beside the fields (the full sentence is its title). It is not
  an error, so a saved layout can never lock a tool out.
- **The control.** A pill in the Outline pane's top row (which wraps): the label "Shadow", a **Trim** button
  (`aria-pressed`), a length field with "mm" and a direction field with "°". Trim arms the canvas (crosshair
  cursor): the next drag draws a line from where it went down and, let go, sets the trim to that length and
  direction, and disarms. Escape or the button disarms. A length of 0 removes the trim. The direction field is
  off while there is no trim. No key binding. While the line is held the two fields show its length and
  direction: the status line under the outline is squeezed out of sight at common window widths (it is 20 px wide
  in a 1440 px window, with or without this change), so it cannot be the only readout.
- **The fields take room only when used.** They show while the part has a trim or Trim is pressed. Always shown,
  the pill filled the wells' row in a 1440 px window, so the note of a well that is too deep wrapped onto a row
  of its own and the outline jumped 17 px whenever such a well was picked (two existing e2e tests caught it).
  With a trim the pill and the short note still share the row; the e2e test pins that.
- **Scope.** Web app only (`src/gts/` and `tests/fixtures/` are not touched). No change to the tracer, so no new
  photo fixture is needed. No preview of the trimmed outline while dragging; it shows when the drag is let go.

## Changes

1. `web/src/geometry/shadow.ts` (new); `web/src/geometry/pocket.ts` exports its `outerRing` for it.
   - `Shadow { mm: number; deg: number }`, `SHADOW_MM = [0.1, 20]`.
   - `cleanShadow(v: unknown): Shadow | null`: `mm` clamped to 20 and rounded to 0.1, `deg` rounded and folded
     into 0..359; null for anything else and for a length that rounds below 0.1.
   - `shadowAlong(from: Vec2, to: Vec2): Shadow | null`: the shadow a drag names (through `cleanShadow`).
   - `withoutShadow(m, ring: Ring, shadow: Shadow): Ring | null`: the trim above, in the ring's own winding;
     null when nothing is left.
2. `web/src/kit.ts`: `Placement.shadow?: Shadow`; `clampPlacement` keeps `cleanShadow(pl.shadow)`.
3. `web/src/worker/handlers/placed.ts`
   - `unshadowed(m, part, shadow)`: the part with its outline trimmed and its symmetry made from that
     (`symmetrize`), kept in a `WeakMap` on the part's outline ring for the latest shadow; the part itself with
     `trimmed: false` when nothing would be left.
   - `placeKit` uses it; `PlacedPart.part` is that part, and `PlacedPart.trimmed?: boolean` is set when the
     placement has a shadow.
4. `web/src/worker/protocol.ts`, `handlers/outline.ts`: `PartTrace.trimmed?: boolean`, passed on.
5. `web/src/outline-view.ts`
   - `ui.shadowTrim`, `ui.shadowMm`, `ui.shadowDeg`, `ui.shadowNote`; `hooks.shadow(shadow | undefined, said)`.
   - Armed state and the drag (before points, wells and panning while armed); Escape disarms; keys and the wheel
     wait while the line is held; a change of part disarms.
   - Fields commit on change and then show what was kept; an empty field keeps its value. `ui.shadowFields`
     holds them and the note, hidden without a trim unless the pane is armed.
   - Committing a trim drops the pane's own path so it refits to the trace that comes back.
   - Draw: the drag's line (2 px `--trace-tool` over a 4 px white halo, a dot where it began).
     `data-shadow` and `data-aiming` on the canvas for the e2e test.
6. `web/src/main.ts`, `web/index.html`, `web/src/styles.css`: the pill, its lookups, the hook (which also drops
   `path` and `pathSym`), the crosshair, and the `#outlineKeys` help text.
7. Docs: README (a "Trimming a flash shadow" section and the options table); `docs/design-spec.md` §3.18 (top
   row and canvas).

## Tests (written first, each seen to fail)

- `web/src/geometry/shadow.test.ts`
  - `cleanShadow` rounds, clamps and folds; null for junk and for a length under 0.05.
  - `shadowAlong` for right, down and up-left drags; null for a drag too short; a long drag is capped at 20 mm.
  - `withoutShadow`: a 40 × 20 rectangle swept along a shadow comes back as the rectangle (area and bounds), for
    four directions; the winding is kept, both ways round; two limbs 2 mm apart trimmed by 3 mm each lose 3 mm
    (750 mm² left, where intersecting the outline with a shifted copy leaves a sliver); a trim that splits the
    outline keeps the largest piece; null when nothing is left; a real fixture outline trims to a sound ring that
    refits to a valid path.
- `web/src/kit.test.ts`: `clampPlacement` cleans and keeps a shadow, and drops an unsound one.
- `web/src/worker/handlers/outline.test.ts` ("a shadow trim")
  - Symmetric off: the trace and the pocket are 3 mm narrower on the shadow's side and where they were on the
    other; `trimmed` is true, and absent without a shadow.
  - Symmetric on: the trace mirrors onto itself about the axis the result reports, and is narrower than the
    untrimmed symmetric trace.
  - An edited path still cuts the pocket, and the trace reported is the trimmed one.
  - A trim longer than the part leaves the trace as it was, with `trimmed` false.
  - The same preset and shadow asked twice give the same trace ring (the symmetry is not made again).
  - The `volume` helper moves out of the wells block to the top of the file, so both blocks use it.
  - `build` cuts less out of the bin with the trim than without.
- `web/e2e/app.spec.ts`
  - "outline: a shadow is trimmed by a drag and by its fields, and undo takes it back": Trim arms (pressed,
    `data-aiming`, fields shown), Escape disarms; a 3 mm drag to the right sends `shadow: { mm: 3, deg: 0 }`,
    disarms, fills the fields and narrows the pocket by about 3 mm; the rows of controls are no taller for the
    fields, nor for the note of a too-deep well picked then; the fields change it; a Detail edit made first is
    dropped by the trim and the status says the outline is back to the trace; undo and redo step through; 0 mm
    removes it and hides the fields; a length typed while armed sets a trim and disarms.
  - "a kit part keeps its shadow trim through a reload".

## Workflow

- Branch `shadow-trim` off `main` (tree is clean). No commits by Claude; prompt Erik to commit after the worker
  step and again at the end.
- TDD order: shadow geometry, placement, worker, Outline pane, e2e, docs.

## Verification

- `cd web && npm test && npm run typecheck && npm run e2e`, output clean.
- In the running app (`npm run dev`): load the saved jst-wc240 tool, open Outline, zoom in on the head, press
  Trim and drag from the head's lower right corner to its shadow's corner. The dashed trace and the blue outline
  should land on the steel; nudge the mm field until they do. Check the Trace pane and the 3D preview follow.
