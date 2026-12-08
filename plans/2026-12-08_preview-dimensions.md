# Dimensions in the 3D preview

## Context

Erik wants to judge a bin in the 3D preview before printing it: its overall length, width and height, and how
deep each pocket and well is cut. Today the preview shows only the bin mesh; the bin's size is text in the header
and well depths appear nowhere once cut.

Erik approved the design on 2026-12-08, with the toggle **on by default**. He did not answer how a well's depth
should read, so it shows the total depth from the pocket opening (Claude's call).

## One change from what you approved

I proposed that the toggle be "remembered". The app keeps no preferences today: the only browser storage is
uploads in IndexedDB, and `privacy.html` lists exactly what is stored. Remembering one button would add a new
kind of stored data and a privacy-page edit. With on-by-default, I recommend **not remembering it**: it is on at
every load and off for the session when pressed. Say so if you want it remembered and I will add it with the
privacy line.

## Design

- **Toggle:** a `Dimensions` button (`aria-pressed`, `.btn.mini`) beside the "Preview" caption. On at load.
- **Bin:** three dimension lines just outside the bin, on the sides facing the default camera: length (x) and
  width (y) at the underside, height at a silhouette corner. Each has end ticks and a label in mm. They are the
  mesh's true extents (125.5 mm, where the header rounds to 126).
- **Pockets:** one vertical line per visible pocket, on its wall at the vertex farthest from the default camera,
  from the pocket opening to its floor. Label: the depth actually cut.
- **Wells:** one vertical line per cut piece of a well, at its centroid, from the pocket opening to the well's
  floor. Label: total depth from the opening. A through well runs to the underside and reads "through". A well
  with no room (not cut) gets no line.
- **Drawing:** lines are in the scene and turn with the bin; they draw over the bin (no depth test) so a line
  inside a pocket is never hidden. Labels are HTML placed over the canvas, so they stay sharp, face the viewer
  and follow the theme.
- **Left out:** per-pocket length and width, anything in the STL, remembering the toggle.

## Changes

1. `web/src/geometry/depth-marks.ts` (new, pure): `depthMarks(cuts, depths, opening, pocketDepthOf)` returns
   `DepthMark[]` (`at`, `top`, `floor`, `through?`) from the cuts `build` already makes and genbin's
   `effectiveDepths`. Reuses `centroid` (`web/src/vision/symmetry.ts`) and `WELL_MIN` (exported from
   `web/src/geometry/bin.ts`) so "is this well cut" has one rule.
2. `web/src/worker/protocol.ts`, `web/src/worker/handlers/build.ts`: `BuildResult` gains `depthMarks` and the
   mesh `bbox` genbin already computes.
3. `web/src/dimensions.ts` (new, pure): `dimensionLines(bbox, marks)` returns line segments (with ticks) and
   labels (position and text) in bin mm.
4. `web/src/dimension-overlay.ts` (new): a `THREE.Group` of `LineSegments` plus `CSS2DRenderer` labels
   (`three/addons/renderers/CSS2DRenderer.js`, already installed). Methods to show a build's dimensions, switch
   visibility, resize, render and take the theme's colour. Writes the line count to the canvas `dataset`, as the
   Outline pane does for tests.
5. `web/src/main.ts`: create the overlay; in `showMesh` attach its group to the mesh, shifted by the centre
   `geo.center()` removes; render and size it in the existing loop and `size3`; colour in `applyTheme3D`; wire
   the button.
6. `web/index.html`, `web/src/styles.css`: the button, the label layer (`pointer-events:none`) and label style.
7. Docs: README (preview section and options table), `docs/design-spec.md` (3D pane).
8. `plans/2026-12-08_preview-dimensions.md`: this plan, written before any code.

## Tests (written first, each seen to fail)

- `web/src/geometry/depth-marks.test.ts`: a pocket's mark sits on its far vertex from opening to floor; a well's
  at its centroid with total depth; a well without room has none; a through well ends at 0 and is flagged.
- `web/src/worker/handlers/outline.test.ts`: `build` reports `bbox` and marks for a pocket, a well, a through
  well and none for a hidden part or an uncut well; every mark lies inside the bin.
- `web/src/dimensions.test.ts`: three bin lines of the bbox's lengths, parallel to the axes and outside it, with
  ticks and labels; one vertical line and label per mark; "through" for a through well; numbers trimmed as the
  app trims them (11.05, 10, 125.5).
- `web/e2e/app.spec.ts`: at load the button is pressed and the labels are the bin's three sizes and the pocket's
  depth; a 3 mm well at 5U adds "13 mm"; Through makes it "through"; pressing the button hides lines and labels,
  pressing again brings them back; a reload shows them again; orbiting still works with the label layer on top.
  Screenshot for a look.

## Workflow

- Branch `preview-dimensions` off `main` (clean). No commits or deploy by Claude without Erik's say-so; prompt to
  commit after the worker step and at the end.
- TDD order: depth marks, build result, dimension lines, overlay and button, e2e, docs.

## Verification

- `cd web && npm test && npm run typecheck && npm run e2e`, output clean.
- Look at the e2e screenshot in light and dark (`?theme=dark`), and from below, for placement and legibility;
  adjust offsets and label style by eye.
