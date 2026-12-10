# A prominent "New Tool…" button at the top of the Tool section

## Context

Starting a tool from a photo is the app's main action, but its button is a plain "Upload Photo…" in the second
row of the Tool card, no more visible than "Open…" or "Remove". Erik asked (2026-12-10) for a prominent "New
tool" button at the top. He chose: it goes at the **top of the Tool section** as a full-width blue button, and
the **"Photo: Upload Photo…" row is removed**, so there is one way to start from a photo.

## Design

- **The button:** between the "Tool" heading and the card, as wide as the card, 36 px tall (`--ctl-h-xl`), in
  the accent fill with a bold label and a plus icon: **New Tool…** (title case and an ellipsis, since it opens
  the file picker). It does exactly what "Upload Photo…" does: pick a photo, agree to the model download if
  needed, name the tool, trace it.
- **Busy:** while a photo is being named and traced the button is disabled, as today: it goes grey and the
  spinner takes the plus icon's place.
- **The Tool card** keeps Saved tool, the "Saved in this browser / Remove" row for an upload, and Tool file.
- **No behaviour change otherwise:** the status line, the model question and the name step stay where they are.

The button keeps its id `upBtn` (it is still the button that uploads a photo), so the script and the tests
that watch it enabled and disabled do not change.

## Changes

1. `web/index.html`: remove the Photo row; add
   `<button class="btn primary" id="upBtn" title="Trace a new tool from a photo of it on the calibration sheet">`
   with an inline plus icon (drawn like `#exp`'s) and the label, after `<h2 class="section">Tool</h2>`.
2. `web/src/styles.css`: `#upBtn` at the card's width and inset, 36 px tall, bold; its icon hidden while it is
   disabled, where the existing `#upBtn:disabled::before` spinner shows.
3. `README.md` (step 3 names the button) and `docs/design-spec.md` (the inspector sketch, the Tool card's list,
   the upload flow, section 3.6 and the markup list say what is there now).
4. `plans/2026-12-10_new-tool-button.md`: this plan, written before any code.

No change to `web/src/main.ts`.

## Tests (written first, seen to fail)

- `web/e2e/app.spec.ts`, a new test "New Tool… heads the Tool section and opens the photo picker": the button
  reads "New Tool…", lies above the Saved tool menu and spans the card's width; clicking it opens a file
  chooser that takes images; nothing on the page reads "Upload Photo"; and at phone width (390 px) it is whole
  inside the viewport.
- The existing upload tests keep passing unchanged (they set the file on `#upFile` and watch `#upBtn`).
- No unit tests: there is no logic, only markup and style.

## Workflow

- Branch `new-tool-button` off `main` (clean). No commit, push or deploy without Erik's say-so; one commit at
  the end.

## Verification

- `cd web && npm test && npx tsc --noEmit && npx playwright test`, output clean.
- Look at the button in light and dark, at 1440 px and at phone width, idle and busy (disabled with spinner).
- After a deploy Erik approves: the live checks.
