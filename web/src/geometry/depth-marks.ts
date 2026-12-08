// ABOUTME: Depth marks: where on the built bin each pocket's and each well's depth is shown (mm, Z up).
// ABOUTME: A mark is a vertical from the pocket opening down to the floor cut at one spot.
import { centroid } from '../vision/symmetry';
import { WELL_MIN, type PocketCut } from './bin';
import type { Ring, Vec2 } from './pocket';

export interface DepthMark {
  /** Where the mark stands in the bin (bin centred on the origin). */
  at: Vec2;
  /** Height of the pocket opening and of the floor cut here, above the bin's underside. */
  top: number;
  floor: number;
  /** Set for a well cut through the base: there is no floor, and the mark ends at the underside. */
  through?: true;
}

/** The side of the bin away from where the preview first looks at it from: a mark on a pocket's wall there is
 * seen across the open pocket. */
const FAR: Vec2 = [-1, 1];

/** The vertex of `ring` furthest toward the far side. */
function farVertex(ring: Ring): Vec2 {
  const reach = ([x, y]: Vec2) => x * FAR[0] + y * FAR[1];
  return ring.reduce((best, q) => (reach(q) > reach(best) ? q : best));
}

/** The marks for `cuts`, whose depths as cut are `depths` (in the same order), in a bin whose pockets open
 * `opening` mm above its underside: a pocket's on its wall at the far side, a well's at its middle. `cutDepth`
 * gives the depth a pocket asked to be so deep is cut to; a well no deeper than its pocket is not cut, and has
 * no mark. */
export function depthMarks(
  cuts: readonly PocketCut[], depths: readonly number[], opening: number, cutDepth: (requested: number) => number,
): DepthMark[] {
  return cuts.flatMap((c, i): DepthMark[] => {
    const depth = depths[i]!;
    if (c.below === undefined) {
      return [{ at: farVertex(c.ring), top: opening, floor: opening - depth }];
    }
    if (depth - cutDepth(c.below) < WELL_MIN) {
      return [];
    }
    return [{ at: centroid(c.ring), top: opening, ...(c.through ? { floor: 0, through: true } : { floor: opening - depth }) }];
  });
}
