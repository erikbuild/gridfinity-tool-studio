// ABOUTME: The preview's dimensions: lines and labels for a bin's length, width and height, and for the depth
// ABOUTME: of each pocket and well, laid out in the bin's own millimetres (Z up, underside at 0).
import type { DepthMark } from './geometry/depth-marks';

export type Vec3 = [number, number, number];
export type Segment = [Vec3, Vec3];

export interface DimensionLabel {
  at: Vec3;
  text: string;
  /** One of the bin's three sizes (centred on its line), or a depth (above the top of its line). */
  kind: 'size' | 'depth';
}

export interface Dimensions {
  segments: Segment[];
  labels: DimensionLabel[];
}

/** A size's line is this far outside the bin, and the lines out to it from the bin run this much further (mm). */
const OFFSET = 8;
const PAST = 2;
/** Half the length of the level tick at each end of a depth's line (mm). */
const TICK = 1.5;

/** A length in mm without trailing zeros: 125.5 mm, 21 mm, 11.05 mm. */
const mm = (v: number) => `${+v.toFixed(2)} mm`;

/** The lines and labels for a bin with extents `bbox` and depth marks `marks`. The sizes sit on the sides the
 * preview first looks at: the length (x) in front and the width (y) to the right, both at the underside, and the
 * height at the front left corner. Each mark is an upright line with a level tick at each end. */
export function dimensionLines(bbox: { min: Vec3; max: Vec3 }, marks: readonly DepthMark[]): Dimensions {
  const { min, max } = bbox;
  const segments: Segment[] = [];
  const labels: DimensionLabel[] = [];
  /** The size from `a` to `b` (two of the bin's corners), on a line `out` (a unit direction) away from them. */
  const size = (a: Vec3, b: Vec3, out: Vec3): void => {
    const off = (q: Vec3, d: number): Vec3 => [q[0] + out[0] * d, q[1] + out[1] * d, q[2] + out[2] * d];
    const p = off(a, OFFSET), q = off(b, OFFSET);
    segments.push([p, q], [a, off(a, OFFSET + PAST)], [b, off(b, OFFSET + PAST)]);
    labels.push({ at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2], text: mm(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])), kind: 'size' });
  };
  size([min[0], min[1], min[2]], [max[0], min[1], min[2]], [0, -1, 0]);
  size([max[0], min[1], min[2]], [max[0], max[1], min[2]], [1, 0, 0]);
  size([min[0], min[1], min[2]], [min[0], min[1], max[2]], [-1, 0, 0]);
  for (const { at: [x, y], top, floor, through } of marks) {
    segments.push([[x, y, top], [x, y, floor]]);
    for (const z of [top, floor]) {
      segments.push([[x - TICK, y, z], [x + TICK, y, z]]);
    }
    labels.push({ at: [x, y, top], text: through ? 'through' : mm(top - floor), kind: 'depth' });
  }
  return { segments, labels };
}
