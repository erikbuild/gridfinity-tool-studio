# Depth slider: the saved depth is the one shown

## The problem

A part can be saved with a pocket depth the Depth slider cannot show. The slider then shows more than the
part is cut to.

Steps, on the default pliers:

1. Set Height to 1U. The bin is too short for a pocket and Depth reads 0.
2. Give the tool a layout of its own: turn the part, move it, or add a well.
3. Set Height back to 3U.

Depth now reads 3 mm, the part's saved depth is 0 mm, and the bin is built with no pocket. With a well on
the part, the well is cut into the flat top on its own (the Codex finding on the wells branch, declined
there because the fault is here).

## Root cause

`syncDepth()` in `web/src/main.ts` lowers the slider's minimum to the deepest pocket the Height allows
(`Math.min(3, deepest)`), so in a bin with less than 3 mm of room the slider's value drops to that room,
down to 0. The slider's value is the depth the inspector hands to a new layout, so the layout is saved
with it. Once the bin is taller the slider's minimum is 3 mm again, and a range input shows a value under
its minimum as its minimum.

At every Height with 3 mm or more of room the slider already works the other way: its value is the depth
asked for, only its top is capped, and the bin cuts what fits.

## The fix

The slider's minimum stays at the 3 mm in `index.html` at every Height. In a bin with less room the slider
sits at 3 mm, the readout shows what will be cut (as now), and the build cuts what fits (as now). No
depth under 3 mm is handed to a layout, so the saved depth is always one the slider can show.

One function changes: `syncDepth()` stops writing `el.min`, and keeps `el.max` from going under it.

## Not changed

- **Layouts already saved with a depth under 3 mm** keep it, and still show 3 mm until Depth is moved.
  Lifting them on load would be backward compatibility, which needs Erik's say.
- **Lowering Height still lowers the depth asked for** on a tool without a layout of its own (10 mm at 3U
  becomes 4.5 mm after a visit to 2U). A tool with a layout gets its 10 mm back. That difference is
  older than this fix and is not a mismatch between what is shown and what is cut.
- `RANGES.depth` in `params.ts` still allows 0.

## Task

- [x] Failing end-to-end test in `web/e2e/app.spec.ts`: a part laid out at 1U is sent to the build with the
      3 mm the slider shows at 3U, and the slider's top is not under its minimum at 1U.
- [x] Fix `syncDepth()`.
- [x] Type check, unit tests, the whole end-to-end suite.
- [x] Commit.
