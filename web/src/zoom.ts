// ABOUTME: Zoom state of a 2D pane: how far it is magnified past its fitted view, and what sits at its middle.
// ABOUTME: Pure functions that zoom about a point, pan, and keep the content within reach.
import type { Box2, Vec2 } from './geometry/pocket';
import { clamp } from './params';

/** Largest magnification over the fitted view. */
export const MAX_ZOOM = 8;
/** Magnifications the zoom buttons step through. */
export const ZOOM_LEVELS: readonly number[] = [1, 1.5, 2, 3, 4, 6, 8];

/** Zoom per pixel scrolled, and per pixel of a trackpad pinch (whose deltas are much smaller). */
const SCROLL_RATE = 0.002;
const PINCH_RATE = 0.01;
/** Pixels a wheel event stands for when its delta is in lines or in pages. */
const LINE_PX = 16;
const PAGE_PX = 400;
/** Levels closer than this count as the same level. */
const LEVEL_TOL = 1e-9;

/** A pane's view: magnification over the fitted view (1 = fitted) and the content point (mm) at the middle of
 * the pane. */
export interface Zoom {
  k: number;
  centre: Vec2;
}

/** The fitted view of `box`. */
export function fitted(box: Box2): Zoom {
  return { k: 1, centre: [(box.xmin + box.xmax) / 2, (box.ymin + box.ymax) / 2] };
}

/** `z` kept in reach of `box`: the magnification within 1..MAX_ZOOM, and the middle no further from the box's
 * centre than (k - 1) of its half size, up to all of it. So 100% is the fitted view, from 200% up any point of
 * the box can be brought to the middle (and zooming out keeps the point under the cursor), and the box never
 * leaves the middle of the pane. A view that isn't finite becomes the fitted one. */
export function clampZoom(z: Zoom, box: Box2): Zoom {
  const fit = fitted(box);
  if (![z.k, z.centre[0], z.centre[1]].every(Number.isFinite)) {
    return fit;
  }
  const k = clamp(z.k, 1, MAX_ZOOM);
  const reach = Math.min(1, k - 1);
  const rx = (reach * (box.xmax - box.xmin)) / 2;
  const ry = (reach * (box.ymax - box.ymin)) / 2;
  return {
    k,
    centre: [clamp(z.centre[0], fit.centre[0] - rx, fit.centre[0] + rx), clamp(z.centre[1], fit.centre[1] - ry, fit.centre[1] + ry)],
  };
}

/** `z` magnified to `k` (kept within 1..MAX_ZOOM) with the content point `at` staying where it is in the pane. */
export function zoomAbout(z: Zoom, at: Vec2, k: number): Zoom {
  const to = clamp(k, 1, MAX_ZOOM);
  const f = z.k / to;
  return { k: to, centre: [at[0] - (at[0] - z.centre[0]) * f, at[1] - (at[1] - z.centre[1]) * f] };
}

/** `z` moved so the content shifts by `d` (mm) in the pane. */
export function panned(z: Zoom, d: Vec2): Zoom {
  return { k: z.k, centre: [z.centre[0] - d[0], z.centre[1] - d[1]] };
}

/** The next button level above (`dir` 1) or below (-1) magnification `k`. */
export function steppedZoom(k: number, dir: 1 | -1): number {
  if (dir > 0) {
    return ZOOM_LEVELS.find((level) => level > k + LEVEL_TOL) ?? MAX_ZOOM;
  }
  return ZOOM_LEVELS.filter((level) => level < k - LEVEL_TOL).at(-1) ?? 1;
}

/** Magnification change for one wheel event: scrolling up, or pinching out on a trackpad (`pinch`), zooms in.
 * Never more than doubling or halving, whatever the event's delta. */
export function wheelFactor(deltaY: number, deltaMode: number, pinch: boolean): number {
  if (!Number.isFinite(deltaY)) {
    return 1;
  }
  const px = deltaY * (deltaMode === 1 ? LINE_PX : deltaMode === 2 ? PAGE_PX : 1);
  return clamp(Math.exp(-px * (pinch ? PINCH_RATE : SCROLL_RATE)), 0.5, 2);
}
