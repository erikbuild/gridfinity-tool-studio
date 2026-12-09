// ABOUTME: Wells: deeper spots in a pocket's floor, each a circle or a rectangle in its part's frame (mm).
// ABOUTME: Their outline, the limits they are kept within, picking, and the edits the Outline pane makes to them.
import type { ManifoldToplevel } from 'manifold-3d';
import { clamp } from '../params';
import { CIRCULAR_SEGMENTS } from './constants';
import { ringsInside, rotate, type Box2, type Ring, type Vec2 } from './pocket';

export interface CircleWell {
  kind: 'circle';
  x: number;
  y: number;
  /** Diameter. */
  d: number;
  deeper: number;
  through?: true;
}

export interface RectWell {
  kind: 'rect';
  x: number;
  y: number;
  /** Width (along x) and length (along y), as it stands upright. */
  w: number;
  h: number;
  /** How far it is turned about its centre (degrees, as `rotate` turns), in (-90, 90]; upright without one. */
  rot?: number;
  deeper: number;
  through?: true;
}

/** A deeper spot in a part's pocket floor: centred on (`x`, `y`) in the part's frame, cut `deeper` mm below the
 * pocket's floor, or with `through` out of the bin's underside (it keeps its `deeper` for when it is not). */
export type Well = CircleWell | RectWell;

/** Least and greatest diameter or side, and least and greatest depth below the pocket's floor (mm). */
export const WELL_SIZE: readonly [number, number] = [2, 200];
export const WELL_DEEPER: readonly [number, number] = [0.5, 30];
/** Most wells one part keeps. */
export const MAX_WELLS = 12;
/** A well's centre is kept this close to its part's origin (mm). */
const REACH = 1000;
/** The size and depth a well starts with. */
const START = { d: 10, w: 12, h: 8, deeper: 2 };
/** A well added where another is centred (within `SAME` mm) steps this far aside: right and down, or another
 * way where the edge of its pocket's box is in the way. */
const SAME = 1;
const ASIDE = 3;
const ASIDE_WAYS: readonly Vec2[] = [[1, 1], [-1, -1], [1, -1], [-1, 1]];
/** A piece of a well inside its pocket smaller than this (mm²) is not cut. */
const LEAST_AREA = 0.01;

const size = (v: number) => clamp(v, WELL_SIZE[0], WELL_SIZE[1]);
const depth = (v: number) => clamp(v, WELL_DEEPER[0], WELL_DEEPER[1]);
/** Sizes and depths are kept to 0.01 mm, positions to 0.001 mm (so half a size is exact). */
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** An angle to 0.01° and folded into (-90, 90]: a rectangle turned half way round is the same rectangle. */
const turn = (deg: number) => {
  const r = r2(deg % 180);
  return r > 90 ? r2(r - 180) : r <= -90 ? r2(r + 180) : r || 0;
};

/** `v` as a well with its sizes, depth and position within their limits; null when it is not a well. */
export function cleanWell(v: unknown): Well | null {
  if (!v || typeof v !== 'object') {
    return null;
  }
  const q = v as Record<string, unknown>;
  if (!isNum(q.x) || !isNum(q.y) || !isNum(q.deeper)) {
    return null;
  }
  const at = { x: clamp(q.x, -REACH, REACH), y: clamp(q.y, -REACH, REACH) };
  const cut = { deeper: depth(q.deeper), ...(q.through === true ? { through: true as const } : {}) };
  if (q.kind === 'circle' && isNum(q.d)) {
    return { kind: 'circle', ...at, d: size(q.d), ...cut };
  }
  if (q.kind === 'rect' && isNum(q.w) && isNum(q.h)) {
    const rot = isNum(q.rot) ? turn(q.rot) : 0;
    return { kind: 'rect', ...at, w: size(q.w), h: size(q.h), ...(rot ? { rot } : {}), ...cut };
  }
  return null;
}

/** The sound wells in `v`, at most MAX_WELLS of them. */
export function cleanWells(v: unknown): Well[] {
  if (!Array.isArray(v)) {
    return [];
  }
  return v.flatMap((q) => cleanWell(q) ?? []).slice(0, MAX_WELLS);
}

/** Half a well's extent along x and y, as it stands upright. */
function half(w: Well): Vec2 {
  return w.kind === 'circle' ? [w.d / 2, w.d / 2] : [w.w / 2, w.h / 2];
}

/** The corners of an upright well's bounding box, in the order (−,−), (+,−), (+,+), (−,+). */
const SIGNS: readonly Vec2[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

/** A point given from a well's centre, in the frame the well is upright in, as it lies in the part's frame. */
function fromWell(w: Well, [x, y]: Vec2): Vec2 {
  const [tx, ty] = w.kind === 'rect' && w.rot ? rotate([[x, y]], w.rot)[0]! : [x, y];
  return [w.x + tx, w.y + ty];
}

/** A point of the part's frame, from a well's centre in the frame the well is upright in. */
function toWell(w: Well, [x, y]: Vec2): Vec2 {
  const d: Vec2 = [x - w.x, y - w.y];
  return w.kind === 'rect' && w.rot ? rotate([d], -w.rot)[0]! : d;
}

/** A well's outline: a rectangle's corners (turned as it is), or a circle as CIRCULAR_SEGMENTS points from the
 * one level with its centre. */
export function wellRing(w: Well): Ring {
  const [hx, hy] = half(w);
  if (w.kind === 'rect') {
    return SIGNS.map(([sx, sy]) => fromWell(w, [sx * hx, sy * hy]));
  }
  return Array.from({ length: CIRCULAR_SEGMENTS }, (_, i): Vec2 => {
    const t = (2 * Math.PI * i) / CIRCULAR_SEGMENTS;
    return [w.x + hx * Math.cos(t), w.y + hx * Math.sin(t)];
  });
}

/** Whether `at` is inside the well grown by `reach`. */
export function inWell(w: Well, at: Vec2, reach = 0): boolean {
  const [hx, hy] = half(w);
  const [dx, dy] = toWell(w, at);
  return w.kind === 'circle' ? Math.hypot(dx, dy) <= hx + reach : Math.abs(dx) <= hx + reach && Math.abs(dy) <= hy + reach;
}

/** The points a well is resized by: a rectangle's corners, or the four ends of a circle's level and upright
 * diameters. */
export function wellGrips(w: Well): Vec2[] {
  if (w.kind === 'rect') {
    return wellRing(w);
  }
  const r = w.d / 2;
  return [[w.x + r, w.y], [w.x, w.y + r], [w.x - r, w.y], [w.x, w.y - r]];
}

/** Where a rectangle's turn handle is: `gap` mm beyond the middle of the edge that is its top while it stands
 * upright. Null for a circle, which has no angle. */
export function wellTurnHandle(w: Well, gap: number): Vec2 | null {
  return w.kind === 'rect' ? fromWell(w, [0, -(w.h / 2 + gap)]) : null;
}

/** `w` resized by dragging grip `grip` to `to`. A rectangle keeps the corner opposite the grip where it is and
 * spans from it to `to`, along its own sides; a circle keeps its centre and reaches `to`. */
export function resizeWell(w: Well, grip: number, to: Vec2): Well {
  if (w.kind === 'circle') {
    return { ...w, d: r2(size(2 * Math.hypot(to[0] - w.x, to[1] - w.y))) };
  }
  const [sx, sy] = SIGNS[grip] ?? SIGNS[0]!;
  const [tx, ty] = toWell(w, to);
  const ox = -(sx * w.w) / 2, oy = -(sy * w.h) / 2;
  const nw = r2(size(Math.abs(tx - ox))), nh = r2(size(Math.abs(ty - oy)));
  const [x, y] = fromWell(w, [ox + ((tx >= ox ? 1 : -1) * nw) / 2, oy + ((ty >= oy ? 1 : -1) * nh) / 2]);
  return { ...w, w: nw, h: nh, x: r3(x), y: r3(y) };
}

/** `w` with its centre at `to`, kept inside `within`. */
export function moveWell(w: Well, to: Vec2, within: Box2): Well {
  return { ...w, x: r3(clamp(to[0], within.xmin, within.xmax)), y: r3(clamp(to[1], within.ymin, within.ymax)) };
}

/** `w` with a circle's diameter `a`, or a rectangle's width `a` and length `b`. A value that is not a number
 * leaves that size as it was. */
export function sizedWell(w: Well, a: number, b?: number): Well {
  const next = (v: number | undefined, was: number) => (isNum(v) ? r2(size(v)) : was);
  return w.kind === 'circle' ? { ...w, d: next(a, w.d) } : { ...w, w: next(a, w.w), h: next(b, w.h) };
}

/** `w` as it is on its part at `k` times the size: its centre, from the part's origin, and its sizes (within their
 * limits) scaled, its depth and angle kept. A `k` that is not a scale leaves `w` as it was. */
export function scaledWell(w: Well, k: number): Well {
  if (!isNum(k) || k <= 0 || k === 1) {
    return w;
  }
  const at = { x: r3(clamp(w.x * k, -REACH, REACH)), y: r3(clamp(w.y * k, -REACH, REACH)) };
  return w.kind === 'circle' ? { ...w, ...at, d: r2(size(w.d * k)) } : { ...w, ...at, w: r2(size(w.w * k)), h: r2(size(w.h * k)) };
}

/** `w` cut `deeper` mm below the pocket's floor; left as it was when that is not a number. */
export function deepenedWell(w: Well, deeper: number): Well {
  return isNum(deeper) ? { ...w, deeper: r2(depth(deeper)) } : w;
}

/** A rectangle turned to `rot` degrees about its centre. A circle, or an angle that is not a number, leaves `w`
 * as it was. */
export function turnedWell(w: Well, rot: number): Well {
  if (w.kind !== 'rect' || !isNum(rot)) {
    return w;
  }
  const next = turn(rot);
  if (next === (w.rot ?? 0)) {
    return w;
  }
  const { rot: _was, ...rest } = w;
  return next ? { ...rest, rot: next } : rest;
}

/** `w` cut through the bin's base when `on`, else down to its own floor, `deeper` mm below the pocket's. */
export function throughWell(w: Well, on: boolean): Well {
  const { through: _was, ...rest } = w;
  return on ? { ...rest, through: true } : rest;
}

/** A well of `kind` at its starting size, centred on `at` inside `within`. Where one of `others` is already
 * centred it steps aside, so no well hides another. */
export function newWell(kind: Well['kind'], at: Vec2, within: Box2, others: readonly Well[]): Well {
  const made = (to: Vec2): Well => moveWell(
    kind === 'circle' ? { kind, x: 0, y: 0, d: START.d, deeper: START.deeper } : { kind, x: 0, y: 0, w: START.w, h: START.h, deeper: START.deeper },
    to, within);
  const free = (w: Well) => !others.some((o) => Math.hypot(o.x - w.x, o.y - w.y) < SAME);
  const there = made(at);
  if (free(there)) {
    return there;
  }
  for (const [sx, sy] of ASIDE_WAYS) {
    for (let n = 1; n <= others.length; n++) {
      const w = made([at[0] + sx * n * ASIDE, at[1] + sy * n * ASIDE]);
      if (free(w)) {
        return w;
      }
    }
  }
  return there;
}

/** What is under `at`: the selected well's nearest grip within `reach` (`grip` its index), else the last of
 * `wells` that `at` is inside or within `reach` of (`grip` null). On a small well the grips reach less, so its
 * middle can still be picked. */
export function hitWell(
  wells: readonly Well[], at: Vec2, selected: number | null, reach: number,
): { i: number; grip: number | null } | null {
  const sel = selected === null ? undefined : wells[selected];
  if (sel && selected !== null) {
    let best = -1, bestD = Infinity;
    wellGrips(sel).forEach((g, k) => {
      const d = Math.hypot(g[0] - at[0], g[1] - at[1]);
      // a grip reaches no further than halfway to the well's middle, which is left to the body
      if (d <= Math.min(reach, Math.hypot(g[0] - sel.x, g[1] - sel.y) / 2) && d < bestD) {
        bestD = d;
        best = k;
      }
    });
    if (best >= 0) {
      return { i: selected, grip: best };
    }
  }
  for (let i = wells.length - 1; i >= 0; i--) {
    if (inWell(wells[i]!, at, reach)) {
      return { i, grip: null };
    }
  }
  return null;
}

/** How much deeper than a pocket `depth` mm deep a well in it can be cut, in a bin whose deepest pocket is
 * `maxDepth` mm. */
export function wellRoom(maxDepth: number, depth: number): number {
  return Math.max(0, maxDepth - depth);
}

/** The parts of `w` that lie inside `pocket` (both in the part's frame), counter-clockwise: what is cut. A well
 * across a gap in the pocket gives a piece on each side. */
export function wellInPocket(m: ManifoldToplevel, w: Well, pocket: Ring): Ring[] {
  return ringsInside(m, wellRing(w), pocket, LEAST_AREA);
}
