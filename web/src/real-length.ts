// ABOUTME: A part's real length: what the tool measures, where its photo made it look bigger or smaller than it is.
// ABOUTME: Cleaning a stored one, the trace's own length, the scale between them, and sizing a part and its edits to it.
import { bounds, type Ring, type Vec2 } from './geometry/pocket';
import { scaledWell } from './geometry/well';
import type { Part, Placement } from './kit';
import { clamp } from './params';
import { scaledPath } from './path/bezier';

/** Least and greatest real length (mm). */
export const REAL_LENGTH: readonly [number, number] = [1, 2000];
/** Least and greatest share of its traced length a part is sized to. */
export const REAL_LENGTH_SHARE: readonly [number, number] = [0.5, 1.5];

/** `v` as a real length to 0.01 mm; null when it is not a length within the limits. */
export function cleanRealLength(v: unknown): number | null {
  if (typeof v !== 'number' || !(v >= REAL_LENGTH[0] && v <= REAL_LENGTH[1])) {
    return null;
  }
  return Math.round(v * 100) / 100;
}

/** The length a part was traced at: the longer side of its outline's box in the part's frame (mm). */
export function tracedLength(outline: Ring): number {
  const b = bounds(outline);
  return Math.max(b.xmax - b.xmin, b.ymax - b.ymin);
}

/** What a part traced `traced` mm long is scaled by to be `real` mm long, within REAL_LENGTH_SHARE; 1 without a
 * real length, or without a traced one to compare it with. */
export function lengthScale(traced: number, real: number | undefined): number {
  if (real === undefined || !(traced > 0) || !Number.isFinite(traced)) {
    return 1;
  }
  return clamp(real / traced, REAL_LENGTH_SHARE[0], REAL_LENGTH_SHARE[1]);
}

/** The least and greatest real length a part traced `traced` mm long can be sized to, to 0.1 mm. */
export function realLengthRange(traced: number): [number, number] {
  return [Math.ceil(traced * REAL_LENGTH_SHARE[0] * 10) / 10, Math.floor(traced * REAL_LENGTH_SHARE[1] * 10) / 10];
}

/** `part` at `scale` times its traced size, from its origin: its outline, its symmetric version and mirror axis,
 * and its crop. Its outline still lies where it did on the sheet. */
export function sizedPart(part: Part, scale: number): Part {
  if (scale === 1) {
    return part;
  }
  const sized = (P: Ring): Ring => P.map(([x, y]): Vec2 => [x * scale, y * scale]);
  const [[a, b, c], [d, e, f]] = part.up2sheet;
  const { symmetry } = part;
  return {
    ...part,
    outline: sized(part.outline),
    crop: [part.crop[0] * scale, part.crop[1] * scale],
    up2sheet: [[a / scale, b / scale, c], [d / scale, e / scale, f]],
    symmetry: {
      ...symmetry,
      outline: sized(symmetry.outline),
      offset: symmetry.offset * scale,
      centre: [symmetry.centre[0] * scale, symmetry.centre[1] * scale],
    },
  };
}

/** `pl` with the real length `real` (none for undefined, or for what is not a length), for a part traced `traced`
 * mm long. Its edited outline and its wells were drawn on the part at the size it had, so they are scaled to the
 * size it gets. */
export function withRealLength(pl: Placement, traced: number, real: number | undefined): Placement {
  const length = cleanRealLength(real) ?? undefined;
  const by = lengthScale(traced, length) / lengthScale(traced, pl.realLength);
  const { realLength: _was, path, wells, ...rest } = pl;
  return {
    ...rest,
    ...(path ? { path: by === 1 ? path : scaledPath(path, by) } : {}),
    ...(wells ? { wells: wells.map((w) => scaledWell(w, by)) } : {}),
    ...(length === undefined ? {} : { realLength: length }),
  };
}
