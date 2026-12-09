// ABOUTME: Tests for a photo's flash shadow beside a part: cleaning a stored one and reading one off a drag.
// ABOUTME: Also trimming it from an outline, on shapes whose answer is known and on a traced tool.
import type { ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { refit, isValid } from '../path/edit';
import { checkRing } from '../path/ring';
import { presetFixture } from '../test/fixtures';
import { initManifold } from './manifold';
import { bounds, signedArea, type Ring, type Vec2 } from './pocket';
import { cleanShadow, shadowAlong, withoutShadow, type Shadow } from './shadow';

let m: ManifoldToplevel;
beforeAll(async () => {
  m = await initManifold();
});

const area = (P: Ring) => Math.abs(signedArea(P));
/** The shadow's reach along x and y. */
const reach = ({ mm, deg }: Shadow): Vec2 => [mm * Math.cos((deg * Math.PI) / 180), mm * Math.sin((deg * Math.PI) / 180)];
/** The outline of a `w` by `h` rectangle (its corner at the origin) and the shadow it casts. */
function shadowed(w: number, h: number, s: Shadow): Ring {
  const [dx, dy] = reach(s);
  const box: Ring = [[0, 0], [w, 0], [w, h], [0, h]];
  const cast = box.map(([x, y]): Vec2 => [x + dx, y + dy]);
  const hull = new m.CrossSection([box, cast], 'Positive').hull();
  try {
    return hull.toPolygons()[0]!.map(([x, y]): Vec2 => [x, y]);
  } finally {
    hull.delete();
  }
}

describe('cleanShadow', () => {
  it('keeps a sound shadow as it is', () => {
    expect(cleanShadow({ mm: 2.9, deg: 60 })).toEqual({ mm: 2.9, deg: 60 });
  });

  it('rounds the length to 0.1 mm and the direction to a whole degree', () => {
    expect(cleanShadow({ mm: 2.94, deg: 59.6 })).toEqual({ mm: 2.9, deg: 60 });
  });

  it('caps the length at 20 mm and folds the direction into 0 to 359', () => {
    expect(cleanShadow({ mm: 99, deg: 0 })).toEqual({ mm: 20, deg: 0 });
    expect(cleanShadow({ mm: 1, deg: -90 })).toEqual({ mm: 1, deg: 270 });
    expect(cleanShadow({ mm: 1, deg: 360 })).toEqual({ mm: 1, deg: 0 });
    expect(cleanShadow({ mm: 1, deg: 359.6 })).toEqual({ mm: 1, deg: 0 });
  });

  it('is null for a length that rounds to nothing, and for anything that is not a shadow', () => {
    expect(cleanShadow({ mm: 0.04, deg: 10 })).toBeNull();
    expect(cleanShadow({ mm: 0, deg: 10 })).toBeNull();
    expect(cleanShadow({ mm: -3, deg: 10 })).toBeNull();
    expect(cleanShadow(null)).toBeNull();
    expect(cleanShadow('3 mm')).toBeNull();
    expect(cleanShadow({ mm: 3 })).toBeNull();
    expect(cleanShadow({ mm: NaN, deg: 0 })).toBeNull();
    expect(cleanShadow({ mm: '3', deg: 0 })).toBeNull();
  });

  it('keeps only a shadow\'s own fields', () => {
    expect(cleanShadow({ mm: 3, deg: 45, colour: 'grey' })).toEqual({ mm: 3, deg: 45 });
  });
});

describe('shadowAlong', () => {
  it('reads the length and direction off a drag: right is 0°, down is 90°', () => {
    expect(shadowAlong([5, 5], [8, 5])).toEqual({ mm: 3, deg: 0 });
    expect(shadowAlong([5, 5], [5, 8])).toEqual({ mm: 3, deg: 90 });
    expect(shadowAlong([0, 0], [-2, -2])).toEqual({ mm: 2.8, deg: 225 });
  });

  it('is null for a drag too short to be a shadow', () => {
    expect(shadowAlong([5, 5], [5.02, 5.02])).toBeNull();
  });

  it('caps a long drag at 20 mm', () => {
    expect(shadowAlong([0, 0], [0, -50])).toEqual({ mm: 20, deg: 270 });
  });

  it('gives the length in the photo\'s millimetres for a drag across a part shown at another size', () => {
    expect(shadowAlong([5, 5], [7.7, 5], 0.9)).toEqual({ mm: 3, deg: 0 });
    expect(shadowAlong([5, 5], [5, 8.3], 1.1)).toEqual({ mm: 3, deg: 90 });
  });
});

describe('withoutShadow', () => {
  it.each([0, 48, 90, 200, 315])('gives a rectangle back from its outline with a shadow at %d°', (deg) => {
    const s = { mm: 3, deg };
    const T = withoutShadow(m, shadowed(40, 20, s), s)!;
    expect(area(T)).toBeCloseTo(800, 2);
    const b = bounds(T);
    expect([b.xmin, b.ymin, b.xmax, b.ymax].map((v) => +v.toFixed(3))).toEqual([0, 0, 40, 20]);
  });

  it('keeps the outline\'s winding', () => {
    const s = { mm: 3, deg: 30 };
    const P = shadowed(40, 20, s);
    const back = [...P].reverse();
    expect(Math.sign(signedArea(withoutShadow(m, P, s)!))).toBe(Math.sign(signedArea(P)));
    expect(Math.sign(signedArea(withoutShadow(m, back, s)!))).toBe(Math.sign(signedArea(back)));
  });

  it('trims each of two limbs that lie closer together than the shadow is long', () => {
    // two limbs 10 mm wide and 2 mm apart, joined by a bar across their ends
    const U: Ring = [[0, 0], [10, 0], [10, 40], [12, 40], [12, 0], [22, 0], [22, 50], [0, 50]];
    const T = withoutShadow(m, U, { mm: 3, deg: 0 })!;
    // each limb is 7 mm wide now, and the bar 19 mm long
    expect(area(T)).toBeCloseTo(7 * 40 + 7 * 40 + 19 * 10, 2);
    expect(bounds(T).xmax).toBeCloseTo(19, 6);
  });

  it('keeps the largest piece when the trim cuts the outline in two', () => {
    // a 30 mm square and a 20 mm square joined by a neck 2 mm thick
    const P: Ring = [[0, 0], [30, 0], [30, 14], [40, 14], [40, 5], [60, 5], [60, 25], [40, 25], [40, 16], [30, 16], [30, 30], [0, 30]];
    const T = withoutShadow(m, P, { mm: 3, deg: 90 })!;
    expect(area(T)).toBeCloseTo(30 * 27, 2);
    expect(bounds(T).xmax).toBeCloseTo(30, 6);
  });

  it('is null when nothing is left', () => {
    const box: Ring = [[0, 0], [40, 0], [40, 20], [0, 20]];
    expect(withoutShadow(m, box, { mm: 20, deg: 90 })).toBeNull();
    expect(withoutShadow(m, box, { mm: 20, deg: 270 })).toBeNull();
  });

  it('trims a traced tool to a sound outline that the Outline pane can fit', () => {
    const P = presetFixture('needlenose').outline_mm;
    const T = withoutShadow(m, P, { mm: 2.9, deg: 60 })!;
    expect(checkRing(T).ok).toBe(true);
    expect(area(T)).toBeLessThan(area(P) - 100);
    expect(area(T)).toBeGreaterThan(area(P) * 0.7);
    // the side away from the shadow stays where it was
    expect(bounds(T).xmin).toBeCloseTo(bounds(P).xmin, 2);
    expect(bounds(T).ymin).toBeCloseTo(bounds(P).ymin, 2);
    expect(isValid(refit(T, 0.3))).toBe(true);
  });
});
