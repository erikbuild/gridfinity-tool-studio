# Turn a well, and snap it to the centre line

## Context

Erik's JST crimper sits a few degrees off upright in its photo, so its die head runs along the part's centre line
while a rectangle well can only be upright (screenshot, 2026-12-09). He wants to turn a well and have it snap
square to the centre line and centred on it. He confirmed on 2026-12-09 that the centre line is the only thing
wells snap to ("let's do centre line").

Today a well (`web/src/geometry/well.ts`) is a circle or an upright rectangle with no angle, nothing about a
well snaps, and the centre line (the part's mirror axis) is drawn only while **Symmetric tool** is on. The
Layout pane already turns a part by a round handle with its axis snapping to 0° and 90° and Alt turning it
freely (`snapRot` in `web/src/layout-view.ts`); this follows that.

## Design

- **Angle:** a rectangle well gains `rot` (degrees, the same sense as the axis's angle and `rotate()`: positive
  is clockwise as the Outline pane shows it). It turns about its own middle. A rectangle looks the same turned
  half way round, so the angle is kept in (−90, 90], to 0.01°, and left off the well when 0. Circles have none.
- **Turn handle:** the picked rectangle shows a round handle a little beyond the middle of its top edge, on a
  hairline stem (10 px across, 12 px reach, 20 px beyond the edge). Dragging it turns the well.
- **Angle field:** the bar gains a "°" field for a picked rectangle (hidden for a circle), −90 to 90 in steps
  of 1. Typed angles are taken as typed (no snap).
- **Centre line:** the green dashed line is drawn whenever a well is picked, not only in symmetric editing.
  With Symmetric on it is the mirror axis being edited about. With it off it is the axis the Layout pane snaps
  the part by: the mirror axis when the part is symmetric enough (`AXIS_SCORE`), else an upright line through
  the same centre.
- **Angle snap:** while turning by the handle, the well's sides snap parallel or square to the centre line
  within 5° and let go beyond 8° (`snapRot`, `SNAP`, `RELEASE`, reused).
- **Position snap:** while dragging a well (circle or rectangle) by its body, its middle snaps onto the centre
  line when within 6 px of it on screen.
- **Alt:** held, it turns either snap off, as in the Layout pane.
- **Feedback:** while a held well is snapped the centre line is drawn solid; let go, the status says so ("Well 1
  moved onto the centre line.", "Well 1 turned to 3.2°, along the centre line." or "square to").
- **Unchanged:** arrow keys nudge freely; resizing by a corner keeps the opposite corner where it is, now in
  the well's own turned frame; only the part of a well inside the pocket is cut.
- **Saved kits:** a well saved without an angle is upright, so nothing stored needs changing.
- **Left out:** snapping to other wells or the pocket's edges, mirroring a well across the line, starting a new
  rectangle already aligned, keys for turning, a keyboard way to snap.

## Changes

1. `web/src/geometry/well.ts`: `RectWell.rot?: number`; `cleanWell` keeps a rectangle's sound angle (folded,
   rounded, dropped at 0 and on circles); `wellRing`, `inWell` and `resizeWell` work in the well's turned frame
   (`rotate` from `geometry/pocket.ts`); new `turnedWell(w, rot)` (returns `w` itself when nothing changes) and
   `wellTurnHandle(w, gap)` (the handle's place, null for a circle). `wellGrips`, `wellInPocket` and the worker's
   `wellCuts` follow from `wellRing` with no change of their own.
2. `web/src/path/mirror.ts`: `ontoAxis(axis, p)` (the point of the axis nearest `p`), already there, exported.
3. `web/src/outline-view.ts`: the centre line for wells (`guide()`), the turn handle (drawn, picked before the
   grips, dragged with `snapRot`), the position snap in the body drag, the angle field, the status sentences,
   and for tests `data-wells` gains each well's `rot` and the picked rectangle's `turn` point, plus `data-guide`
   (the line's two ends on screen and its angle, empty when not drawn) and `data-snapped`.
4. `web/index.html`, `web/src/main.ts`, `web/src/styles.css`: the angle field (`#outlineWellTurn`) in
   `#outlineWellTools`, its lookup, and nothing new in style beyond what the other fields use.
5. Docs: README (wells section, keys, options table) and `docs/design-spec.md` (canvas, bar).
6. `plans/2026-12-09_turn-and-snap-wells.md`: this plan, written before any code.

## Tests (written first, each seen to fail)

- `web/src/geometry/well.test.ts`: an angle is kept on a rectangle, folded into (−90, 90], dropped at 0 and on
  a circle; a turned rectangle's corners, and what is inside it; resizing a turned rectangle keeps the opposite
  corner; `turnedWell`; the handle's place.
- `web/src/path/mirror.test.ts`: `ontoAxis` on a tilted, offset axis.
- `web/src/worker/handlers/outline.test.ts`: a turned well is cut as its turned rectangle (same area, the
  turned corners), and a build reports its depth mark.
- `web/e2e/app.spec.ts`: a picked rectangle shows the handle and the angle field, a circle neither; dragging
  the handle turns the well; near the centre line's angle it takes exactly that angle, and with Alt it does not;
  dragging the body near the line puts its middle on the line, and with Alt it does not; a typed angle is kept;
  with Symmetric off the line shows while a well is picked and not otherwise; undo takes a turn back; the turned
  well reaches the layout sent to the worker. Screenshot for a look.

## Workflow

- Branch `turn-and-snap-wells` off `main` (clean). No commits or deploy by Claude without Erik's say-so; prompt
  to commit after the model and worker steps (1 and 2) and at the end.
- TDD order: well model, worker cut, axis helpers, Outline pane (e2e first), docs.

## Verification

- `cd web && npm test && npx tsc --noEmit && npx playwright test`, output clean.
- Look at the e2e screenshot (light and dark) for the handle, the line and a turned well's tint; check the 3D
  preview of a turned through well.

## Queued next

Erik, 2026-12-09: save and load a configured tool bin (settings and photo, perhaps as a zip). Its own
brainstorm and plan after this ships.
