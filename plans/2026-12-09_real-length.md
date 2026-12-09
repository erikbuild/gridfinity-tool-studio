# A part's real length: size the trace to what the tool measures

## Context

Erik's JST WC-240 crimper measures 194.5 mm with calipers; the app traces his photo at 208.3 mm (7.1% long).
The print is right (the 100 mm bar measures 100 mm) and the photo's scale is right (the sheet's cm marks land
50.0 mm apart once straightened). The cause is parallax: the sheet calibrates the paper's surface only, the tool
is about 20 mm thick, and its raised edges project outward from the point under the lens. The corner markers
cannot fix this: they do not know the tool's height, and with the phone held level they cannot give the camera's
height either.

Erik approved a per-part "Real length" field (2026-12-09) and asked for it to be prominent in the inspector on
the right. The user types what the tool measures and the part is sized to it. One ratio is enough because edges
at one height are all pushed out from the lens point in the same proportion, which is a uniform scale of the
shape. It also covers a sheet printed at the wrong scale.

## Design

**What is stored:** `Placement.realLength?: number` (mm), the part's length as measured on the real tool. It is
in the layout, so it is saved in the browser, undone, and travels in a tool file like wells and the shadow trim.
No schema or file version change: a placement without one is as traced.

**What it does (worker, `placeKit`):** traced part, then its shadow trimmed (as today), then scaled about the
part's origin by `realLength / tracedLength`, then everything else as today (symmetric outline, edited outline,
wells, clearance, slot, pocket).
- `tracedLength` is the longer side of the trimmed trace's box in the part frame (the frame is upright, long
  side along y).
- The ratio is kept within 0.5 to 1.5.
- Scaled: the part's `outline`, `symmetry.outline`, `symmetry.centre`, `symmetry.offset` and `crop`. The linear
  part of `up2sheet` is divided by the ratio, so the outline still lies on the tool in the photo. The Trace and
  Outline panes already draw through the full affine (`trace.ts`, `outline-view.ts:1140` inverts by determinant),
  so the photo is drawn at the part's real size without changes there.
- Clearance, slot and well depths stay real millimetres; they are not scaled.

**Edits already on the part:** an edited outline (`path`) and wells were drawn against the photo, so when the
real length is set, changed or cleared they are scaled by the same change in ratio (well position and size; not
its depth or angle). One layout step, so one undo takes all of it back. Without this, a part with an edited
outline would not change at all.

**Shadow trim:** stays in the photo's millimetres and is trimmed before scaling, so the real length always
refers to the tool without its shadow. A shadow named by a drag in the Outline pane (which shows real size) is
divided by the ratio when recorded.

**Inspector (right side):** a section of its own, "Real size", above "Pocket", so it is the first setting after
the Tool card.
- One row: label "Real length", a number field (step 0.1) and "mm". It shows the traced length until a real one
  is typed. Enter or leaving the field commits; an empty field, or the "As traced" button that appears once a
  length is set, clears it.
- Footer under it (a status): before, "Traced at 208.3 mm long. A photo makes a thick tool look bigger than it
  is: measure the tool and type its real length." After, "Traced at 208.3 mm, sized to 194.5 mm (93.4%)."
- Prominence: while an uploaded tool's part has no real length, the card has an accent ring and the footer is in
  the warning colour. Both calm down once a length is set (typing the traced length confirms it as is).
- It is for one part, like Rotation: the selected part, or a kit's only part. With several parts and none
  selected the field is off and the footer says "Select a part to set its real length."
- A length outside 0.5 to 1.5 times the trace is refused: the field goes back and the footer gives the range.

**Left out:** automatic correction from camera height and tool thickness; a second measurement for width; the
Python CLI (`src/gts`), which has no layouts; the printed sheet's wording.

**Known limits:** one ratio for the whole part, so edges at different heights (the crimper's head against its
rounded grips) are off by what I expect to be about 1 mm; trimming a shadow that lies along the length after
wells exist changes the ratio slightly and does not move the wells.

## Changes

1. `web/src/real-length.ts` (new, no DOM): `REAL_LENGTH_SHARE` (0.5, 1.5), `cleanRealLength(v)`,
   `tracedLength(outline)` (uses `bounds`, `geometry/pocket.ts`), `lengthScale(traced, real)`,
   `sizedPart(part, scale)`, `withRealLength(placement, traced, real | undefined)` (sets or clears the length and
   scales `path` and `wells` by the change in ratio).
2. `web/src/geometry/well.ts`: `scaledWell(w, k)`. `web/src/path/bezier.ts`: `scaledPath(path, k)`.
   `web/src/geometry/shadow.ts`: `shadowAlong(from, to, scale = 1)`.
3. `web/src/kit.ts`: `realLength` on `Placement`; `clampPlacement` keeps a sound one.
4. `web/src/worker/handlers/placed.ts`: size the part after the shadow trim; `PlacedPart.tracedLength`.
   `web/src/worker/protocol.ts` and `handlers/outline.ts`: `PartTrace.tracedLength`.
5. `web/src/outline-view.ts`: the two `shadowAlong` calls pass the part's ratio.
6. `web/index.html`, `web/src/styles.css`, `web/src/main.ts`: the section, its field, button and footer;
   `syncInspector` shows them; the commit goes through `layoutView.apply` (one undo step), as Rotation's does.
7. README (a "Real length" section, and one line that a higher camera lessens the error), `docs/design-spec.md`
   (inspector), `plans/2026-12-09_real-length.md` (this plan, written before any code).

## Tests (written first, each seen to fail)

- `real-length.test.ts`: cleaning; traced length of upright and sideways rings; ratio and its limits; a sized
  part's outline, symmetry, crop and `up2sheet` (a point of the sized outline lands on the same sheet point);
  `withRealLength` scales wells and path by the change in ratio, sets and clears.
- `well.test.ts`, `bezier` tests, `shadow.test.ts`: the three helpers. `kit.test.ts`: `clampPlacement`.
- `worker/handlers/outline.test.ts`: with a real length and no clearance the tool's long side is that length and
  its short side scales with it; clearance is added unscaled; `tracedLength` is reported unchanged; `sheetTool`
  stays where it was on the sheet; with a shadow trim the ratio is against the trimmed length; an out-of-range
  length is held at the limit.
- `e2e/app.spec.ts`, one test on a built-in tool (no model needed): the field shows the traced length; add a
  well; type a shorter length; the tool size under Pocket, the header and the exported STL shrink, the well
  moves in by the same ratio, the footer gives both lengths; undo restores all of it; "As traced" clears; a
  length out of range is refused. The upload reload test gains a real length that survives the reload.

## Workflow

- Branch `real-length` off `main` (clean). No commit, push or deploy without Erik's say-so; prompt to commit
  after steps 1 to 4 (model and worker) and at the end.

## Verification

- `cd web && npm test && npx tsc --noEmit && npx playwright test`, output clean.
- The scratch probe on Erik's crimper photo with a real length of 194.5: the tool comes out 194.5 mm long, and
  its width is what Erik can check with calipers across the grip flares (predicted 65 to 67.5 mm).
- Look at the new section in light and dark, unset and set, at 1440 px and at phone width.
