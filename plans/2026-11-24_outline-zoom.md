# Outline Zoom Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let Erik zoom and pan the Outline pane so an outline can be hand-fixed precisely against the photo.

**Architecture:** The pane's view becomes "fitted view × zoom". A new pure module (`web/src/zoom.ts`) holds the zoom state and its math; `OutlineView` keeps one `Zoom` value, derives its existing screen transform from it in `draw()`, and feeds it from the wheel, three buttons and a drag on empty space. At 100% the transform is exactly today's fitted one.

**Tech Stack:** TypeScript (strict), Vite, Vitest (node environment), Playwright (system Chrome), canvas 2D.

**Spec:** the Design section below (approved by Erik on 2026-11-24).

## Design

**Why:** The trace of the crimper took shadow for tool at the two notches where the handles meet the body. Fixing that by hand needs a closer look than the fitted view gives.

**What Erik approved:**
- Zoom from fit (100%) up to 800%, centred on the cursor. Scrolling zooms, as in the 3D preview.
- Drag empty space to pan. Double-click empty space to fit again.
- A `− 200% +` control beside the point count. Clicking the percentage fits again.
- The view goes back to fit when the part or the tool changes.

**Approaches considered:**
1. **Scroll zooms, drag pans (picked).** Matches the 3D preview in the same app; a mouse wheel works with no modifier key.
2. **Scroll pans, pinch zooms.** Familiar from Preview and Figma, but a mouse wheel would need Cmd held to zoom, and it would differ from the 3D preview.
3. **Buttons only.** Simplest, but slow and imprecise for the "look closer right here" job.

**Non-goals:**
- Changing how the tracer treats shadows.
- Raising the stored photo's resolution (4 px/mm, so it looks soft when zoomed in).
- Zoom in the Layout or Trace panes.
- Safari's trackpad pinch and two-finger pinch on touch screens. Scrolling and the buttons work there.
- The Python reference in `src/gts/`.

**Claude's calls, not yet seen by Erik (strike any you disagree with):**
1. A press on empty space deselects on release, and only if the pointer did not move. Today it deselects on press. This lets a pan keep the selected point.
2. With the view zoomed, Tab brings the point it picks to the middle of the pane, so keyboard users can see it.
3. The buttons step through 100, 150, 200, 300, 400, 600 and 800%.
4. No new keyboard shortcuts. `−` and `+` already mean Detail here; the zoom buttons are reachable with Tab.
5. When a zoom button disables itself after a click (the percentage at 100%, `+` at 800%), focus moves to the canvas instead of being dropped.
6. This design lives in this plan file, with no separate design document.
7. Tests are unit (the zoom math) plus end-to-end (the pane in Chrome). There is no integration layer between them: Vitest runs in node with no canvas, so a pane-level test there would test a mocked canvas.

## Global Constraints

- Node 22 or newer. All web commands run from `web/`.
- Only Erik commits. Every task ends by stopping and asking Erik to commit, with the suggested message. No `Co-Authored-By` or "Generated with" trailers.
- TDD: write the failing test, run it and see it fail for the expected reason, then write only enough code to pass.
- TypeScript `strict`; `npm run typecheck` must be clean. No new dependencies.
- New files start with two comment lines that each begin `// ABOUTME: `. Existing files keep their header comments, style and whitespace.
- Comments and names describe what the code does now. No "new", "old", "improved", and no notes about what changed.
- User-facing text is sentence case. The minus sign is `−` (U+2212), as in the key legend.
- Zoom range is 1 to 8 (`MAX_ZOOM = 8`). Button levels are `[1, 1.5, 2, 3, 4, 6, 8]`.
- Keep the UI consistent with `docs/design-spec.md` and update its §3.18.
- Do not touch `src/gts/`, `tests/fixtures/` or the stored photo resolution.

## Review Focus

1. **Zooming or panning at the edge of the part:** the part can never be pushed out of the pane, and every point of it can still be brought into view. Pinned by the `clampZoom` unit tests (Task 1).
2. **The outline changes under a zoomed view** (an edit triggers a rebuild, which moves the pocket and so the fitted size): the zoom level holds and the view does not jump back to fit. Pinned in the Task 3 end-to-end test.
3. **The window is resized while zoomed:** the zoom level holds. Pinned in the Task 3 end-to-end test.
4. **Odd wheel input:** a trackpad pinch (wheel with Ctrl), line-based deltas from a Firefox mouse wheel, a huge delta, zero and NaN. Pinned by the `wheelFactor` unit tests (Task 1) and the Ctrl+wheel step in the Task 2 end-to-end test.
5. **A gesture is interrupted:** the wheel turns during a point drag (ignored, the drag still lands), or the pointer is cancelled during a pan (the view returns to where the pan began). Pinned in the Task 3 end-to-end test.

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `web/src/zoom.ts` | Create | Zoom state of a 2D pane and its pure math |
| `web/src/zoom.test.ts` | Create | Unit tests for the above |
| `web/src/outline-view.ts` | Modify | Hold a `Zoom`, derive the transform from it, handle wheel, buttons, pan |
| `web/index.html` | Modify | Zoom control markup, status and screen-reader text |
| `web/src/styles.css` | Modify | Zoom control pill |
| `web/src/main.ts` | Modify (`:261-266`) | Hand the three buttons to `OutlineView` |
| `web/e2e/app.spec.ts` | Modify | End-to-end tests and two helpers |
| `README.md`, `docs/design-spec.md` | Modify | Describe the zoom |

---

### Task 1: Zoom math

**Files:**
- Create: `web/src/zoom.ts`
- Test: `web/src/zoom.test.ts`

**Interfaces:**
- Consumes: `Box2`, `Vec2` from `web/src/geometry/pocket.ts`.
- Produces (all exported from `web/src/zoom.ts`):
  - `const MAX_ZOOM = 8`
  - `const ZOOM_LEVELS: readonly number[] = [1, 1.5, 2, 3, 4, 6, 8]`
  - `interface Zoom { k: number; centre: Vec2 }`: magnification over the fitted view (1 = fitted) and the content point (mm) at the middle of the pane.
  - `fitted(box: Box2): Zoom`
  - `clampZoom(z: Zoom, box: Box2): Zoom`
  - `zoomAbout(z: Zoom, at: Vec2, k: number): Zoom`
  - `panned(z: Zoom, d: Vec2): Zoom`
  - `steppedZoom(k: number, dir: 1 | -1): number`
  - `wheelFactor(deltaY: number, deltaMode: number, pinch: boolean): number`

- [ ] **Step 1: Set up and record the baseline**

Run: `cd web && npm ci && npm run typecheck && npm test`
Expected: typecheck clean, all unit tests pass. The first `npm test` downloads the IS-Net model (about 88 MB) to `web/.cache/`; those tests skip when offline.

Run: `npm run e2e`
Expected: all pass (the upload test skips without the model). If anything fails before any change, stop and tell Erik.

- [ ] **Step 2: Write the failing tests** in `web/src/zoom.test.ts`

```ts
// ABOUTME: Tests for the zoom state of a 2D pane (zoom.ts).
// ABOUTME: Pins the fitted view, zooming about a point, the pan limits and the wheel's zoom steps.
import { describe, expect, it } from 'vitest';
import type { Box2 } from './geometry/pocket';
import { clampZoom, fitted, MAX_ZOOM, panned, steppedZoom, wheelFactor, zoomAbout } from './zoom';

// centre [10, 0], half size [50, 100]
const box: Box2 = { xmin: -40, ymin: -100, xmax: 60, ymax: 100 };

describe('fitted', () => {
  it('is 100% with the box centre at the middle', () => {
    expect(fitted(box)).toEqual({ k: 1, centre: [10, 0] });
  });
});

describe('zoomAbout', () => {
  it('keeps the point under the cursor where it is in the pane', () => {
    const z = zoomAbout(fitted(box), [50, 80], 2);
    expect(z).toEqual({ k: 2, centre: [30, 40] });
    // offset from the middle, (at - centre) * k, is the same before and after
    expect((50 - z.centre[0]) * z.k).toBeCloseTo(40, 9);
    expect((80 - z.centre[1]) * z.k).toBeCloseTo(80, 9);
  });
  it('limits the magnification to 1..MAX_ZOOM', () => {
    expect(zoomAbout(fitted(box), [0, 0], 99).k).toBe(MAX_ZOOM);
    expect(zoomAbout({ k: 4, centre: [20, 20] }, [0, 0], 0.01).k).toBe(1);
  });
  it('leaves the middle alone when zooming about it', () => {
    expect(zoomAbout({ k: 2, centre: [20, -30] }, [20, -30], 6)).toEqual({ k: 6, centre: [20, -30] });
  });
});

describe('panned', () => {
  it('moves the middle against the drag, so the content follows the pointer', () => {
    expect(panned({ k: 2, centre: [10, 0] }, [5, -3])).toEqual({ k: 2, centre: [5, 3] });
  });
});

describe('clampZoom', () => {
  it('holds the fitted view on the box centre', () => {
    expect(clampZoom({ k: 1, centre: [33, 44] }, box)).toEqual({ k: 1, centre: [10, 0] });
  });
  it('lets the middle move (1 - 1/k) of the half size from the centre', () => {
    expect(clampZoom({ k: 2, centre: [20, 10] }, box)).toEqual({ k: 2, centre: [20, 10] });
    expect(clampZoom({ k: 2, centre: [90, -90] }, box)).toEqual({ k: 2, centre: [35, -50] });
    expect(clampZoom({ k: 8, centre: [-100, 0] }, box)).toEqual({ k: 8, centre: [-33.75, 0] });
  });
  it('keeps the far edge of the box in view at the limit', () => {
    for (const k of [1.5, 3, 8]) {
      const z = clampZoom({ k, centre: [1e6, 0] }, box);
      // the edge sits where it does in the fitted view: 50 mm of fitted-view width from the middle
      expect((box.xmax - z.centre[0]) * k).toBeCloseTo(50, 9);
    }
  });
  it('limits the magnification and falls back to fitted for a view that is not finite', () => {
    expect(clampZoom({ k: 20, centre: [10, 0] }, box).k).toBe(MAX_ZOOM);
    expect(clampZoom({ k: 0.2, centre: [0, 0] }, box)).toEqual(fitted(box));
    expect(clampZoom({ k: Number.NaN, centre: [0, 0] }, box)).toEqual(fitted(box));
    expect(clampZoom({ k: 2, centre: [Infinity, 0] }, box)).toEqual(fitted(box));
  });
});

describe('steppedZoom', () => {
  it('steps to the next level up or down', () => {
    expect(steppedZoom(1, 1)).toBe(1.5);
    expect(steppedZoom(1.82, 1)).toBe(2);
    expect(steppedZoom(8, 1)).toBe(8);
    expect(steppedZoom(1.82, -1)).toBe(1.5);
    expect(steppedZoom(2, -1)).toBe(1.5);
    expect(steppedZoom(1, -1)).toBe(1);
  });
});

describe('wheelFactor', () => {
  it('zooms in when scrolling up and out when scrolling down', () => {
    expect(wheelFactor(-100, 0, false)).toBeCloseTo(1.221403, 5);
    expect(wheelFactor(100, 0, false)).toBeCloseTo(0.818731, 5);
  });
  it('is more sensitive for a trackpad pinch', () => {
    expect(wheelFactor(-10, 0, true)).toBeCloseTo(1.105171, 5);
  });
  it('counts a line as 16 px', () => {
    expect(wheelFactor(-3, 1, false)).toBeCloseTo(1.100759, 5);
  });
  it('never more than doubles or halves in one event, and ignores zero and NaN', () => {
    expect(wheelFactor(-5000, 0, false)).toBe(2);
    expect(wheelFactor(5000, 0, false)).toBe(0.5);
    expect(wheelFactor(0, 0, false)).toBe(1);
    expect(wheelFactor(Number.NaN, 0, false)).toBe(1);
  });
});
```

- [ ] **Step 3: Run the tests and see them fail**

Run: `npx vitest run src/zoom.test.ts`
Expected: FAIL, cannot resolve `./zoom`.

- [ ] **Step 4: Implement `web/src/zoom.ts`**

Start the file with:

```ts
// ABOUTME: Zoom state of a 2D pane: how far it is magnified past its fitted view, and what sits at its middle.
// ABOUTME: Pure functions that zoom about a point, pan, and keep the content within reach.
```

The rules the signatures and tests do not fully determine:
- `zoomAbout`: `k2 = clamp(k, 1, MAX_ZOOM)`; `centre2 = at - (at - z.centre) * (z.k / k2)`.
- `panned`: `centre - d`.
- `clampZoom`: any non-finite `k` or centre coordinate returns `fitted(box)`. Otherwise `k` is clamped to `1..MAX_ZOOM`, and each centre coordinate to the box centre ± `(1 - 1/k)` × the box's half size.
- `steppedZoom`: the nearest entry of `ZOOM_LEVELS` strictly above (`dir` 1) or below (`dir` -1) `k`, with a `1e-9` tolerance; at the ends it returns `MAX_ZOOM` or `1`.
- `wheelFactor`: `px = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1)`; result `exp(-px * (pinch ? 0.01 : 0.002))` clamped to `0.5..2`; a non-finite `deltaY` gives `1`.

- [ ] **Step 5: Run the tests and see them pass**

Run: `npx vitest run src/zoom.test.ts && npm run typecheck`
Expected: PASS, typecheck clean.

- [ ] **Step 6: Stop and ask Erik to commit**

Suggested message: `feat(web): zoom state and math for a 2D pane`
Files: `web/src/zoom.ts`, `web/src/zoom.test.ts`, `plans/2026-11-24_outline-zoom.md`

---

### Task 2: Zoom the Outline pane with the wheel and the buttons

**Files:**
- Modify: `web/src/outline-view.ts` (constructor `:76-102`, `show` `:105-124`, `double` `:499-509`, `draw` `:512-533` and `:640-645`)
- Modify: `web/index.html:54` (after `#outlineCount`), `:66` (status text), `:68` (screen-reader text)
- Modify: `web/src/styles.css:314`
- Modify: `web/src/main.ts:261-266`
- Modify: `README.md` (Fixing an outline), `docs/design-spec.md` (§3.18)
- Test: `web/e2e/app.spec.ts` (add after the existing outline tests, near `:954`)

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces:
  - `OutlineView`'s `ui` argument gains `zoomOut`, `zoomFit` and `zoomIn`, each an `HTMLButtonElement`.
  - Element ids `outlineZoomOut`, `outlineZoomFit`, `outlineZoomIn`.
  - `#outlineCanvas` gets `data-zoom`: the magnification as `String(+k.toFixed(3))`, written wherever `data-scale` is.
  - `private zoom: Zoom` and `private zoomTo(k: number, at?: Vec2): void` on `OutlineView`, which Task 3 uses.
  - End-to-end helpers `zoomOf(page)`, `scaleOf(page)` and `emptySpot(page)` in `web/e2e/app.spec.ts`, which Task 3 uses.

- [ ] **Step 1: Write the failing end-to-end test** in `web/e2e/app.spec.ts`

```ts
const zoomOf = async (page: Page) => Number(await page.locator('#outlineCanvas').getAttribute('data-zoom'));
const scaleOf = async (page: Page) => Number(await page.locator('#outlineCanvas').getAttribute('data-scale'));
/** A spot on the outline canvas more than 40 px from the outline and clear of the pane's bars. */
const emptySpot = async (page: Page) => {
  const box = (await page.locator('#outlineCanvas').boundingBox())!;
  const pts = await outlinePoints(page);
  const segDist = (x: number, y: number, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
  };
  let best = { x: 0, y: 0, d: -1 };
  for (let x = box.x + 60; x < box.x + box.width - 60; x += 40) {
    for (let y = box.y + 140; y < box.y + box.height - 160; y += 40) {
      const d = Math.min(...pts.map((p, i) => segDist(x, y, p, pts[(i + 1) % pts.length]!)));
      if (d > best.d) best = { x, y, d };
    }
  }
  expect(best.d).toBeGreaterThan(40);
  return best;
};

test('outline: zoom about the cursor, in steps, and back to fit', async ({ page }) => {
  const errors = pageErrors(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  const s0 = await scaleOf(page);
  expect(await zoomOf(page)).toBe(1);
  await expect(page.locator('#outlineZoomFit')).toHaveText('100%');
  await expect(page.locator('#outlineZoomFit')).toBeDisabled();
  await expect(page.locator('#outlineZoomOut')).toBeDisabled();
  await expect(page.locator('#outlineZoomIn')).toBeEnabled();

  // the wheel zooms about the cursor: the point under it stays put, the others spread from it
  const p0 = await outlinePoints(page);
  await page.mouse.move(p0[4]!.x, p0[4]!.y);
  await page.mouse.wheel(0, -300); // exp(300 * 0.002) = 1.822
  await expect.poll(() => zoomOf(page)).toBeCloseTo(1.822, 2);
  expect(await scaleOf(page)).toBeCloseTo(s0 * 1.822, 1);
  const p1 = await outlinePoints(page);
  expect(Math.abs(p1[4]!.x - p0[4]!.x)).toBeLessThan(1);
  expect(Math.abs(p1[4]!.y - p0[4]!.y)).toBeLessThan(1);
  expect(Math.abs((p1[0]!.x - p1[4]!.x) - (p0[0]!.x - p0[4]!.x) * 1.822)).toBeLessThan(1.5);
  await expect(page.locator('#outlineZoomFit')).toHaveText('182%');

  // a trackpad pinch arrives as a wheel event with Control held
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -20); // exp(20 * 0.01) = 1.2214
  await page.keyboard.up('Control');
  await expect.poll(() => zoomOf(page)).toBeCloseTo(2.226, 2);

  // the percentage fits the outline again, and hands focus to the canvas as it disables itself
  await page.locator('#outlineZoomFit').click();
  expect(await zoomOf(page)).toBe(1);
  expect(await scaleOf(page)).toBeCloseTo(s0, 3);
  const p2 = await outlinePoints(page);
  expect(Math.abs(p2[4]!.x - p0[4]!.x)).toBeLessThan(0.5);
  await expect(page.locator('#outlineCanvas')).toBeFocused();

  // the buttons step through the levels; a double-click on an empty spot fits
  await page.locator('#outlineZoomIn').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('150%');
  await page.locator('#outlineZoomIn').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('200%');
  const spot = await emptySpot(page);
  await page.mouse.dblclick(spot.x, spot.y);
  await expect(page.locator('#outlineZoomFit')).toHaveText('100%');
  for (let i = 0; i < 6; i++) await page.locator('#outlineZoomIn').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('800%');
  await expect(page.locator('#outlineZoomIn')).toBeDisabled();
  await page.locator('#outlineZoomOut').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('600%');

  // another tool starts fitted
  await page.locator('#tool').selectOption('studfinder');
  await expect.poll(() => zoomOf(page)).toBe(1);
  await expect(page.locator('#outlineZoomFit')).toHaveText('100%');
  expect(errors).toEqual([]);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx playwright test -g "zoom about the cursor"`
Expected: FAIL at the first `data-zoom` read (the attribute is missing, so `NaN`).

- [ ] **Step 3: Add the control to `web/index.html`**, straight after the `#outlineCount` span:

```html
        <span class="outline-zoom" role="group" aria-label="Zoom">
          <button class="btn mini" id="outlineZoomOut" aria-label="Zoom out" disabled>−</button>
          <button class="btn mini num" id="outlineZoomFit" title="Fit the outline to the pane" disabled>100%</button>
          <button class="btn mini" id="outlineZoomIn" aria-label="Zoom in" disabled>+</button>
        </span>
```

Text changes in the same file:
- `#outlineStatus` default text gains a last sentence: `Scroll to zoom.`
- `#outlineKeys` (hidden, read by screen readers) gains a last sentence: `The Zoom out and Zoom in buttons magnify the outline up to 800%, and the percentage between them fits it to the pane again.`

- [ ] **Step 4: Style it in `web/src/styles.css`**

Add `.outline-zoom` to the selector list of the existing `.outline-detail,.outline-count` rule (`:314`), then add:

```css
.outline-zoom{padding:0 2px;gap:0}
.outline-zoom .btn.mini{margin-left:0}
#outlineZoomFit{min-width:52px}
```

- [ ] **Step 5: Wire the buttons in `web/src/main.ts`**: add `zoomOut`, `zoomFit` and `zoomIn` (`$<HTMLButtonElement>('outlineZoomOut')` and so on) to the `ui` object passed to `new OutlineView`.

- [ ] **Step 6: Implement the zoom in `web/src/outline-view.ts`**

- Add `private zoom: Zoom = { k: 1, centre: [0, 0] }`.
- `draw()`: build a `Box2` from the existing `x0, x1, y0, y1`. Inside the existing `if (!this.drag)` block, keep the fitted-scale expression as `fit`, then set `this.zoom = clampZoom(this.zoom, box)`, `s = fit * this.zoom.k`, and `this.xf = { s, ox: W / 2 - centre[0] * s, oy: top + (H - top - bottom) / 2 - centre[1] * s, dpr }`. At `k = 1` this is the transform the pane has today.
- `draw()` writes `canvas.dataset.zoom` beside `dataset.scale`, and calls a private `syncZoom()` on both of its paths (with and without a part).
- `syncZoom()`: the percentage text is `` `${Math.round(k * 100)}%` `` with `aria-label` `` `Zoom ${pct}. Fit to pane` ``; with no part all three buttons are disabled; otherwise the percentage and `−` are disabled at `k === 1` and `+` at `k >= MAX_ZOOM`. If the button that has focus becomes disabled, focus the canvas (`preventScroll: true`).
- `private zoomTo(k: number, at?: Vec2)`: `this.zoom = zoomAbout(this.zoom, at ?? this.zoom.centre, k)`, then `draw()`.
- Constructor: `zoomOut` and `zoomIn` call `zoomTo(steppedZoom(this.zoom.k, -1 or 1))`; `zoomFit` calls `zoomTo(1)`. Add a `wheel` listener with `{ passive: false }`.
- `wheel(e)`: nothing without a path. Otherwise `e.preventDefault()`, and unless a point drag is under way, `zoomTo(this.zoom.k * wheelFactor(e.deltaY, e.deltaMode, e.ctrlKey), this.toPart(e))`.
- `show()`: where the part key changes (and the selection is cleared), also reset `this.zoom` to `{ k: 1, centre: [0, 0] }`.
- `double()`: with nothing under the pointer, `zoomTo(1)`.

- [ ] **Step 7: Run the tests and see them pass**

Run: `npm run typecheck && npx playwright test -g "outline"`
Expected: PASS, including the outline tests that were there before.

- [ ] **Step 8: Update the docs**

- `README.md`, "Fixing an outline", after the sentence ending "…**Detail** refits the whole outline with fewer or more points.": `Scroll over the outline to zoom in on the cursor, up to 800 %. The **−** and **+** buttons in the top row zoom in steps, and the percentage between them (or a double-click on an empty spot) fits the outline to the pane again.` Copy the space before `%` from the README's existing "100 %".
- `docs/design-spec.md` §3.18: in **Canvas**, say the fitted view is 100% and the wheel zooms about the cursor up to 800%; in **Top row**, add the zoom pill (`.outline-zoom`: `.btn.mini` − and + around the percentage `#outlineZoomFit`, which fits again).

- [ ] **Step 9: Look at it in the browser**

Run: `npm run dev`, open http://localhost:5173, Outline tab. Check the pill against the Detail and point-count pills in light and dark, and that scrolling zooms about the cursor. Fix spacing in the Step 4 rules if it looks off.

- [ ] **Step 10: Stop and ask Erik to commit**

Suggested message: `feat(web): zoom the Outline pane with the wheel and buttons`

---

### Task 3: Pan the zoomed view, and keep the keyboard's point in view

**Files:**
- Modify: `web/src/outline-view.ts` (`key` `:342-349`, `down` `:420-437`, `move` `:439-462`, `up` `:464-487`, `cancel` `:489-497`)
- Modify: `README.md`, `docs/design-spec.md` (§3.18), `web/index.html:66`
- Test: `web/e2e/app.spec.ts`

**Interfaces:**
- Consumes: `panned` and `Zoom` from Task 1; `this.zoom`, `zoomOf`, `scaleOf`, `emptySpot` from Task 2.
- Produces: nothing later tasks use.

- [ ] **Step 1: Write the failing end-to-end tests** in `web/e2e/app.spec.ts`

```ts
/** Index of the outline point nearest the middle of the canvas, where a zoomed view shows it clear of the bars. */
const middlePoint = async (page: Page) => {
  const box = (await page.locator('#outlineCanvas').boundingBox())!;
  const pts = await outlinePoints(page);
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const far = (p: { x: number; y: number }) => Math.hypot(p.x - cx, p.y - cy);
  let best = 0;
  pts.forEach((p, i) => { if (far(p) < far(pts[best]!)) best = i; });
  expect(Math.abs(pts[best]!.x - cx)).toBeLessThan(box.width / 2 - 60);
  expect(Math.abs(pts[best]!.y - cy)).toBeLessThan(box.height / 2 - 160);
  return best;
};

test('outline: pan a zoomed view, edit in it, and keep it through a rebuild and a resize', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  const canvas = page.locator('#outlineCanvas');
  const drag = async (from: { x: number; y: number }, dx: number, dy: number) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
    await page.mouse.up();
  };

  // at fit there is nothing to pan
  let p0 = await outlinePoints(page);
  await drag(await emptySpot(page), -40, 25);
  let p1 = await outlinePoints(page);
  expect(Math.abs(p1[0]!.x - p0[0]!.x)).toBeLessThan(0.5);

  // zoomed, a drag on an empty spot moves the outline with the pointer
  await page.locator('#outlineZoomIn').click();
  await page.locator('#outlineZoomIn').click();
  p0 = await outlinePoints(page);
  await drag(await emptySpot(page), -40, 25);
  p1 = await outlinePoints(page);
  expect(p1[0]!.x - p0[0]!.x).toBeCloseTo(-40, 0);
  expect(p1[0]!.y - p0[0]!.y).toBeCloseTo(25, 0);

  // a pan keeps the selected point; a click on an empty spot lets it go
  const picked = await middlePoint(page);
  await page.mouse.click(p1[picked]!.x, p1[picked]!.y);
  await expect(page.locator('#outlineRemove')).toBeEnabled();
  await drag(await emptySpot(page), 20, 0);
  await expect(page.locator('#outlineRemove')).toBeEnabled();
  const spot = await emptySpot(page);
  await page.mouse.click(spot.x, spot.y);
  await expect(page.locator('#outlineRemove')).toBeDisabled();

  // a point dragged 3 mm right in the zoomed, panned view moves 3 mm in the part's outline
  const s = await scaleOf(page);
  const box = (await canvas.boundingBox())!;
  const [ox] = JSON.parse((await canvas.getAttribute('data-origin'))!) as [number, number];
  const m = await middlePoint(page);
  const pts = await outlinePoints(page);
  const beforeMm = (pts[m]!.x - box.x - ox) / s;
  await drag(pts[m]!, 3 * s, 0);
  await expect.poll(async () => (await sentPath(page))?.anchors[m]?.p[0]).toBeCloseTo(beforeMm + 3, 0);
  // the rebuild that follows leaves the zoom alone
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  expect(await zoomOf(page)).toBe(2);

  // the wheel is ignored while a point is dragged
  const held = (await outlinePoints(page))[await middlePoint(page)]!;
  await page.mouse.move(held.x, held.y);
  await page.mouse.down();
  await page.mouse.move(held.x + 10, held.y, { steps: 2 });
  await page.mouse.wheel(0, -300);
  expect(await zoomOf(page)).toBe(2);
  await page.mouse.up();

  // a resize keeps the zoom
  await page.setViewportSize({ width: 1100, height: 800 });
  // wait until the pane has been redrawn at its new size
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => Math.abs(c.width / devicePixelRatio - c.getBoundingClientRect().width))).toBeLessThan(1);
  expect(await zoomOf(page)).toBe(2);
  await expect(page.locator('#outlineZoomFit')).toHaveText('200%');

  // a cancelled pan puts the view back where it started
  await page.evaluate(() => {
    document.getElementById('outlineCanvas')!.addEventListener('pointerdown',
      (e) => { (window as unknown as { pid: number }).pid = e.pointerId; }, { once: true });
  });
  const r0 = await outlinePoints(page);
  const away = await emptySpot(page);
  await page.mouse.move(away.x, away.y);
  await page.mouse.down();
  await page.mouse.move(away.x - 40, away.y + 25, { steps: 4 });
  const pid = await page.evaluate(() => (window as unknown as { pid: number }).pid);
  await canvas.dispatchEvent('pointercancel', { pointerId: pid, isPrimary: true });
  const r1 = await outlinePoints(page);
  expect(Math.abs(r1[0]!.x - r0[0]!.x)).toBeLessThan(0.5);
  await page.mouse.up();
  expect(errors).toEqual([]);
});

test('outline: Tab keeps the point it picks in view when zoomed', async ({ page }) => {
  const errors = pageErrors(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  for (let i = 0; i < 6; i++) await page.locator('#outlineZoomIn').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('800%');
  const canvas = page.locator('#outlineCanvas');
  await canvas.focus();
  const box = (await canvas.boundingBox())!;
  const n = await pointCount(page);
  for (let i = 0; i < n; i++) {
    await page.keyboard.press('Tab');
    await expect(page.locator('#outlineStatus')).toHaveText(new RegExp(`^Point ${i + 1} of ${n}`));
    const p = (await outlinePoints(page))[i]!;
    expect(p.x).toBeGreaterThan(box.x);
    expect(p.x).toBeLessThan(box.x + box.width);
    expect(p.y).toBeGreaterThan(box.y);
    expect(p.y).toBeLessThan(box.y + box.height);
  }
  expect(errors).toEqual([]);
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx playwright test -g "pan a zoomed view|Tab keeps the point"`
Expected: both FAIL. The first at "moves the outline with the pointer" (the points do not move); the second at a point outside the canvas.

- [ ] **Step 3: Implement the pan in `web/src/outline-view.ts`**

- Add `private pan: { pointer: number; from: Vec2; start: Zoom; moved: boolean } | null = null`. `from` is the pointer in client px.
- `down()`: also return early while `this.pan` is set. With nothing under the pointer, start a pan (`start: this.zoom`), capture the pointer, and do not deselect yet.
- `move()`: for the pan's pointer, ignore movement under 2 px until it has moved (as point drags do), then `this.zoom = panned(pan.start, [dx * dpr / s, dy * dpr / s])` with `dx, dy` in client px and `s, dpr` from `this.xf`, and `draw()`.
- `up()`: for the pan's pointer, release the capture and clear `this.pan`; if it never moved, clear the selection (`sync()` and `draw()`), which is what a press on empty space does today.
- `cancel()`: for the pan's pointer, restore `this.zoom = pan.start`, clear `this.pan` and `draw()`.
- `wheel()`: also ignore the wheel while `this.pan` is set.
- `key()`, Tab branch: when `this.zoom.k > 1`, set `this.zoom = { ...this.zoom, centre: p.anchors[j]!.p }` before drawing.

- [ ] **Step 4: Run the tests and see them pass**

Run: `npm run typecheck && npx playwright test -g "outline"`
Expected: PASS, all outline tests.

- [ ] **Step 5: Update the docs**

- `README.md`: extend the Task 2 sentence so it also says `Drag an empty spot to pan a zoomed view.`
- `web/index.html` `#outlineStatus`: the last sentence becomes `Scroll to zoom, and drag an empty spot to pan.`
- `docs/design-spec.md` §3.18: in **Canvas**, add that a drag on an empty spot pans a zoomed view and a click there deselects; in **Keys**, add that Tab brings the point it picks to the middle of a zoomed view.

- [ ] **Step 6: Run everything**

Run: `npm test && npm run typecheck && npm run build && npm run e2e`
Expected: all pass, with no new warnings in the output.

- [ ] **Step 7: Stop and ask Erik to commit**

Suggested message: `feat(web): pan the zoomed Outline pane and keep Tab's point in view`

---

## Changes after the Codex review

The whole branch was reviewed with the Codex review kit (`gpt-6.2-sol`, high effort) once the three tasks were done. It reported five findings. Each was reproduced with a failing test, then fixed.

| Finding | Fix | Test that failed first |
|---|---|---|
| Zooming out of a panned view moved the point under the cursor, because the pan limit `(1 - 1/k)` shrank faster than the anchored view | The pan limit is now `min(1, k - 1)` of the part's half size (`clampZoom`), which supersedes the rule in Task 1 | `zoom.test.ts`: "keeps the point under the cursor when zooming out of a panned view"; end-to-end: "zooming out of a panned view keeps the point under the cursor" |
| Handles past the part's edge could not be panned into view at high zoom | Same change: from 200% up any point of the part can be brought to the middle | `zoom.test.ts`: "lets any point of the box be brought to the middle"; end-to-end: the Tab test now requires every point to land at the same spot |
| A click or double-click on a long straight edge, just along from its end, missed the edge at high zoom (and so reset the zoom) | `nearestOnCubic` starts from the point level with the cursor when its closest sample is an end with no handle (`path/bezier.ts`) | `path.test.ts`: "nearest point on a straight segment without handles" |
| The zoom buttons were clipped off the pane in windows narrower than about 1400 px | The top row wraps, and the canvas fits the part below however many rows it takes | End-to-end: "in a narrow window the zoom buttons stay in the pane and the outline clears the controls" |
| A pan still held while the part or tool changed restored the old zoom on the new part | The pan ends when the part shown changes | End-to-end: "a pan held while the tool changes leaves the next tool fitted" |

Still true after the fix, by design: between 100% and 200% the view glides back towards the fitted frame as you zoom out, so the point under the cursor can drift there. A handle more than half a pane beyond the part's edge at 800% needs one step of zooming out to reach.
