// ABOUTME: Tests for wells, the deeper spots in a pocket's floor: cleaning stored ones, their outline and picking.
// ABOUTME: Also the moves, resizes and number edits the Outline pane makes to them.
import type { ManifoldToplevel } from 'manifold-3d';
import { beforeAll, describe, expect, it } from 'vitest';
import { initManifold } from './manifold';
import { signedArea, type Box2, type Ring } from './pocket';
import {
  cleanWell, cleanWells, deepenedWell, hitWell, inWell, MAX_WELLS, moveWell, newWell, resizeWell, scaledWell, sizedWell, throughWell,
  turnedWell, wellGrips, wellInPocket, wellRing, wellRoom, wellTurnHandle, type CircleWell, type RectWell, type Well,
} from './well';

const circle = (over: Partial<CircleWell> = {}): CircleWell => ({ kind: 'circle', x: 0, y: 0, d: 10, deeper: 2, ...over });
const rect = (over: Partial<RectWell> = {}): RectWell => ({ kind: 'rect', x: 0, y: 0, w: 10, h: 6, deeper: 2, ...over });
const BOX: Box2 = { xmin: -40, ymin: -100, xmax: 60, ymax: 100 };
/** Expect `ring` to be the points `want`, each to within a billionth of a millimetre. */
const expectRing = (ring: Ring, want: Ring) => {
  expect(ring).toHaveLength(want.length);
  ring.forEach((q, i) => {
    expect(q[0]).toBeCloseTo(want[i]![0], 9);
    expect(q[1]).toBeCloseTo(want[i]![1], 9);
  });
};

describe('cleanWell', () => {
  it('keeps a sound circle and a sound rectangle as they are', () => {
    expect(cleanWell(circle({ x: 3.5, y: -2 }))).toEqual(circle({ x: 3.5, y: -2 }));
    expect(cleanWell(rect({ x: 1, y: 2, w: 12, h: 8, deeper: 4 }))).toEqual(rect({ x: 1, y: 2, w: 12, h: 8, deeper: 4 }));
  });

  it('brings sizes, depth and position within their limits', () => {
    expect(cleanWell(circle({ d: 0.1 }))).toMatchObject({ d: 2 });
    expect(cleanWell(rect({ w: 999, h: 0 }))).toMatchObject({ w: 200, h: 2 });
    expect(cleanWell(circle({ deeper: 0 }))).toMatchObject({ deeper: 0.5 });
    expect(cleanWell(circle({ deeper: 99 }))).toMatchObject({ deeper: 30 });
    expect(cleanWell(circle({ x: 5000, y: -5000 }))).toMatchObject({ x: 1000, y: -1000 });
  });

  it('is null for anything that is not a well', () => {
    expect(cleanWell(null)).toBeNull();
    expect(cleanWell('circle')).toBeNull();
    expect(cleanWell({ ...circle(), kind: 'star' })).toBeNull();
    expect(cleanWell(circle({ x: NaN }))).toBeNull();
    expect(cleanWell({ kind: 'rect', x: 0, y: 0, w: 10, deeper: 2 })).toBeNull();
    expect(cleanWell({ kind: 'circle', x: 0, y: 0, d: '10', deeper: 2 })).toBeNull();
  });

  it('keeps only a well\'s own fields', () => {
    expect(cleanWell({ ...circle(), w: 4, colour: 'red' })).toEqual(circle());
    expect(cleanWell({ ...rect(), d: 4 })).toEqual(rect());
  });

  it('keeps a well cut through the base as one, and takes anything but true as not', () => {
    expect(cleanWell(circle({ through: true }))).toEqual(circle({ through: true }));
    expect(cleanWell(rect({ through: true, deeper: 4 }))).toEqual(rect({ through: true, deeper: 4 }));
    expect(cleanWell({ ...circle(), through: false })).toEqual(circle());
    expect(cleanWell({ ...rect(), through: 'yes' })).toEqual(rect());
    expect('through' in cleanWell({ ...circle(), through: 1 })!).toBe(false);
  });

  it('keeps a rectangle\'s angle, folded into (-90, 90] and to a hundredth of a degree', () => {
    expect(cleanWell(rect({ rot: 30 }))).toEqual(rect({ rot: 30 }));
    expect(cleanWell(rect({ rot: 120 }))).toEqual(rect({ rot: -60 }));
    expect(cleanWell(rect({ rot: -90 }))).toEqual(rect({ rot: 90 }));
    expect(cleanWell(rect({ rot: 3.14159, through: true }))).toEqual(rect({ rot: 3.14, through: true }));
  });

  it('gives an upright rectangle, and any circle, no angle', () => {
    expect('rot' in cleanWell(rect({ rot: 0 }))!).toBe(false);
    expect('rot' in cleanWell(rect({ rot: 180 }))!).toBe(false);
    expect('rot' in cleanWell({ ...rect(), rot: '30' })!).toBe(false);
    expect('rot' in cleanWell({ ...circle(), rot: 30 })!).toBe(false);
  });
});

describe('cleanWells', () => {
  it('is empty for anything that is not a list', () => {
    expect(cleanWells(undefined)).toEqual([]);
    expect(cleanWells('x')).toEqual([]);
    expect(cleanWells({ 0: circle() })).toEqual([]);
  });

  it('drops the broken ones and keeps the rest in order', () => {
    expect(cleanWells([circle({ x: 1 }), { kind: 'star' }, null, rect({ x: 2 })])).toEqual([circle({ x: 1 }), rect({ x: 2 })]);
  });

  it(`keeps at most ${MAX_WELLS}`, () => {
    const many = Array.from({ length: 15 }, (_, i) => circle({ x: i }));
    const kept = cleanWells(many);
    expect(kept).toHaveLength(12);
    expect(kept.at(-1)).toEqual(circle({ x: 11 }));
  });
});

describe('wellRing', () => {
  it('is a rectangle\'s four corners', () => {
    expect(wellRing(rect({ x: 5, y: -3, w: 4, h: 2 }))).toEqual([[3, -4], [7, -4], [7, -2], [3, -2]]);
  });

  it('is a turned rectangle\'s corners, turned about its middle', () => {
    // a quarter turn takes (x, y) from the middle to (-y, x)
    expectRing(wellRing(rect({ x: 5, y: -3, rot: 90 })), [[8, -8], [8, 2], [2, 2], [2, -8]]);
    const r = Math.SQRT1_2;
    expectRing(wellRing(rect({ w: 2, h: 2, rot: 45 })), [[0, -2 * r], [2 * r, 0], [0, 2 * r], [-2 * r, 0]]);
  });

  it('is a circle as 64 points on its rim, the first level with the centre', () => {
    const ring = wellRing(circle({ x: 5, y: -3, d: 10 }));
    expect(ring).toHaveLength(64);
    expect(ring[0]![0]).toBeCloseTo(10, 9);
    expect(ring[0]![1]).toBeCloseTo(-3, 9);
    for (const [x, y] of ring) expect(Math.hypot(x - 5, y + 3)).toBeCloseTo(5, 9);
    expect(Math.abs(signedArea(ring)) / (Math.PI * 25)).toBeGreaterThan(0.995);
    expect(Math.abs(signedArea(ring))).toBeLessThan(Math.PI * 25);
  });
});

describe('inWell', () => {
  it.each<[string, Well, [number, number]]>([
    ['circle', circle({ x: 5, y: 5 }), [10.1, 5]],
    ['rectangle', rect({ x: 5, y: 5 }), [10.1, 5]],
    ['rectangle, above', rect({ x: 5, y: 5 }), [5, 1.9]],
  ])('%s: its centre is in, a point just past its edge is out, and in again with some reach', (_name, w, out) => {
    expect(inWell(w, [5, 5])).toBe(true);
    expect(inWell(w, out)).toBe(false);
    expect(inWell(w, out, 0.2)).toBe(true);
  });

  it('a circle\'s corner of its bounding box is outside it', () => {
    expect(inWell(circle(), [4.5, 4.5])).toBe(false);
    expect(inWell(rect({ w: 10, h: 10 }), [4.5, 4.5])).toBe(true);
  });

  it('a turned rectangle takes its length and width with it', () => {
    // 10 wide and 6 long, a quarter turn: now 6 across and 10 up and down
    const w = rect({ x: 5, y: 5, rot: 90 });
    expect(inWell(w, [5, 9.5])).toBe(true);
    expect(inWell(w, [9.5, 5])).toBe(false);
    expect(inWell(w, [8.1, 5])).toBe(false);
    expect(inWell(w, [8.1, 5], 0.2)).toBe(true);
  });
});

describe('wellGrips', () => {
  it('are a rectangle\'s corners', () => {
    expect(wellGrips(rect({ x: 5, y: -3, w: 4, h: 2 }))).toEqual([[3, -4], [7, -4], [7, -2], [3, -2]]);
  });

  it('are a turned rectangle\'s corners, where they are turned to', () => {
    expectRing(wellGrips(rect({ x: 5, y: -3, rot: 90 })), [[8, -8], [8, 2], [2, 2], [2, -8]]);
  });

  it('are the four ends of a circle\'s level and upright diameters', () => {
    expect(wellGrips(circle({ x: 5, y: -3, d: 10 }))).toEqual([[10, -3], [5, 2], [0, -3], [5, -8]]);
  });
});

describe('wellTurnHandle', () => {
  it('is beyond the middle of a rectangle\'s top edge, by the gap asked for', () => {
    expect(wellTurnHandle(rect({ x: 5, y: -3 }), 4)).toEqual([5, -10]);
  });

  it('turns with the rectangle', () => {
    const at = wellTurnHandle(rect({ x: 5, y: -3, rot: 90 }), 4)!;
    expect(at[0]).toBeCloseTo(12, 9);
    expect(at[1]).toBeCloseTo(-3, 9);
  });

  it('is nowhere on a circle, which has no angle', () => {
    expect(wellTurnHandle(circle(), 4)).toBeNull();
  });
});

describe('resizeWell', () => {
  it('moves a rectangle\'s dragged corner and keeps the opposite one where it is', () => {
    expect(resizeWell(rect(), 2, [9, 5])).toEqual(rect({ x: 2, y: 1, w: 14, h: 8 }));
    expect(resizeWell(rect(), 0, [-9, -5])).toEqual(rect({ x: -2, y: -1, w: 14, h: 8 }));
  });

  it('spans from the fixed corner to the pointer when dragged past it', () => {
    // grip 2 is (5, 3); its opposite corner (-5, -3) stays
    expect(resizeWell(rect(), 2, [-9, -7])).toEqual(rect({ x: -7, y: -5, w: 4, h: 4 }));
  });

  it('never makes a rectangle smaller than the least size, and still keeps the fixed corner', () => {
    const w = resizeWell(rect(), 2, [-5, -3]) as RectWell;
    expect([w.w, w.h]).toEqual([2, 2]);
    expect(wellGrips(w)).toContainEqual([-5, -3]);
  });

  it('gives a circle the diameter that reaches the pointer, about the same centre', () => {
    for (const grip of [0, 1, 2, 3]) {
      expect(resizeWell(circle({ x: 5, y: 5 }), grip, [5, 12])).toEqual(circle({ x: 5, y: 5, d: 14 }));
    }
    expect(resizeWell(circle({ x: 5, y: 5 }), 0, [5, 5])).toEqual(circle({ x: 5, y: 5, d: 2 }));
    expect(resizeWell(circle(), 0, [500, 0])).toEqual(circle({ d: 200 }));
  });

  it('rounds sizes to a hundredth of a millimetre, with the fixed corner still exactly where it was', () => {
    expect(resizeWell(circle(), 0, [3.14159, 0])).toEqual(circle({ d: 6.28 }));
    const w = resizeWell(rect(), 2, [5.123456, 3.987654]);
    expect(w).toEqual(rect({ x: 0.06, y: 0.495, w: 10.12, h: 6.99 }));
    expect(wellGrips(w)[0]![0]).toBeCloseTo(-5, 9);
    expect(wellGrips(w)[0]![1]).toBeCloseTo(-3, 9);
  });
});

describe('resizeWell on a turned rectangle', () => {
  it('moves the dragged corner and keeps the opposite one where it is, in the rectangle\'s own frame', () => {
    // a quarter turn: grip 2 is at (-3, 5) and its opposite, grip 0, at (3, -5)
    const w = resizeWell(rect({ rot: 90 }), 2, [-5, 9]) as RectWell;
    expect([w.w, w.h, w.rot]).toEqual([14, 8, 90]);
    expect(w.x).toBeCloseTo(-1, 9);
    expect(w.y).toBeCloseTo(2, 9);
    expectRing([wellGrips(w)[0]!, wellGrips(w)[2]!], [[3, -5], [-5, 9]]);
  });

  it('keeps the fixed corner at any angle', () => {
    const was = rect({ x: 4, y: -2, rot: 33 });
    const w = resizeWell(was, 1, [20, 11]);
    expect(Math.hypot(wellGrips(w)[3]![0] - wellGrips(was)[3]![0], wellGrips(w)[3]![1] - wellGrips(was)[3]![1])).toBeLessThan(0.01);
  });
});

describe('scaledWell', () => {
  it('scales a well\'s place and size from its part\'s origin, and keeps its depth, angle and through', () => {
    expect(scaledWell(circle({ x: 10, y: -40, d: 8, deeper: 3 }), 0.9)).toEqual(circle({ x: 9, y: -36, d: 7.2, deeper: 3 }));
    expect(scaledWell(rect({ x: -5, y: 20, w: 12, h: 6, rot: 30, through: true }), 1.1))
      .toEqual(rect({ x: -5.5, y: 22, w: 13.2, h: 6.6, rot: 30, through: true }));
  });

  it('keeps the sizes within their limits', () => {
    expect(scaledWell(circle({ d: 3 }), 0.5)).toEqual(circle({ d: 2 }));
    expect(scaledWell(rect({ w: 150, h: 6 }), 1.5)).toEqual(rect({ w: 200, h: 9 }));
  });

  it('leaves a well as it is at a scale of 1, or one that is not a scale', () => {
    const w = rect({ x: 3, y: 4, rot: 30 });
    expect(scaledWell(w, 1)).toBe(w);
    expect(scaledWell(w, 0)).toBe(w);
    expect(scaledWell(w, Number.NaN)).toBe(w);
  });
});

describe('turnedWell', () => {
  it('turns a rectangle to an angle, folded into (-90, 90]', () => {
    expect(turnedWell(rect(), 30)).toEqual(rect({ rot: 30 }));
    expect(turnedWell(rect({ rot: 30 }), 100)).toEqual(rect({ rot: -80 }));
    expect(turnedWell(rect({ through: true }), 12.345)).toEqual(rect({ through: true, rot: 12.35 }));
  });

  it('stands a rectangle upright again with no angle left on it', () => {
    expect('rot' in turnedWell(rect({ rot: 30 }), 0)).toBe(false);
    expect(turnedWell(rect({ rot: 30 }), 180)).toEqual(rect());
  });

  it('leaves a well as it is when the angle is the one it has, is not a number, or it is a circle', () => {
    const w = rect({ rot: 30 });
    expect(turnedWell(w, 30)).toBe(w);
    expect(turnedWell(w, 210)).toBe(w);
    expect(turnedWell(w, NaN)).toBe(w);
    const c = circle();
    expect(turnedWell(c, 30)).toBe(c);
  });
});

describe('moveWell', () => {
  it('puts the centre where it is told', () => {
    expect(moveWell(circle(), [12.3456, -7.8914], BOX)).toEqual(circle({ x: 12.346, y: -7.891 }));
    expect(moveWell(rect(), [1, 2], BOX)).toEqual(rect({ x: 1, y: 2 }));
  });

  it('keeps the centre inside the box', () => {
    expect(moveWell(circle(), [500, 0], BOX)).toEqual(circle({ x: 60, y: 0 }));
    expect(moveWell(circle(), [-500, -500], BOX)).toEqual(circle({ x: -40, y: -100 }));
  });
});

describe('sizedWell and deepenedWell', () => {
  it('set a circle\'s diameter and a rectangle\'s width and length', () => {
    expect(sizedWell(circle(), 8)).toEqual(circle({ d: 8 }));
    expect(sizedWell(rect(), 16, 9)).toEqual(rect({ w: 16, h: 9 }));
    expect(sizedWell(rect(), 16)).toEqual(rect({ w: 16, h: 6 }));
  });

  it('keep sizes and depth within their limits', () => {
    expect(sizedWell(circle(), 999)).toEqual(circle({ d: 200 }));
    expect(sizedWell(rect(), 0, 0.5)).toEqual(rect({ w: 2, h: 2 }));
    expect(deepenedWell(circle(), 4)).toEqual(circle({ deeper: 4 }));
    expect(deepenedWell(circle(), 0)).toEqual(circle({ deeper: 0.5 }));
    expect(deepenedWell(rect(), 99)).toEqual(rect({ deeper: 30 }));
  });

  it('leave a size or depth alone when given something that is not a number', () => {
    expect(sizedWell(circle(), NaN)).toEqual(circle());
    expect(sizedWell(rect(), NaN, 9)).toEqual(rect({ h: 9 }));
    expect(deepenedWell(circle(), NaN)).toEqual(circle());
  });
});

describe('throughWell', () => {
  it('cuts a well through the base, and keeps its depth for when it is not', () => {
    expect(throughWell(circle({ deeper: 4 }), true)).toEqual(circle({ deeper: 4, through: true }));
    expect(throughWell(rect({ deeper: 3 }), true)).toEqual(rect({ deeper: 3, through: true }));
  });

  it('gives a well its own floor again, as deep as it was', () => {
    const back = throughWell(circle({ deeper: 4, through: true }), false);
    expect(back).toEqual(circle({ deeper: 4 }));
    expect('through' in back).toBe(false);
  });

  it('leaves a well as it is when told what it already is', () => {
    expect(throughWell(circle({ through: true }), true)).toEqual(circle({ through: true }));
    expect('through' in throughWell(rect(), false)).toBe(false);
  });
});

describe('newWell', () => {
  it('is a 10 mm circle or a 12 × 8 mm rectangle, 2 mm deeper, where it is asked for', () => {
    expect(newWell('circle', [3, 4], BOX, [])).toEqual({ kind: 'circle', x: 3, y: 4, d: 10, deeper: 2 });
    expect(newWell('rect', [3, 4], BOX, [])).toEqual({ kind: 'rect', x: 3, y: 4, w: 12, h: 8, deeper: 2 });
  });

  it('steps aside from wells already centred there, so none hides another', () => {
    const first = newWell('circle', [3, 4], BOX, []);
    const second = newWell('rect', [3, 4], BOX, [first]);
    const third = newWell('circle', [3, 4], BOX, [first, second]);
    expect([second.x, second.y]).toEqual([6, 7]);
    expect([third.x, third.y]).toEqual([9, 10]);
  });

  it('stays inside the box', () => {
    expect(newWell('circle', [500, -500], BOX, [])).toMatchObject({ x: 60, y: -100 });
  });

  it('steps inward at the box\'s corner, where a step right and down would land on the same spot', () => {
    const corner: [number, number] = [BOX.xmax, BOX.ymax];
    const first = newWell('circle', corner, BOX, []);
    const second = newWell('circle', corner, BOX, [first]);
    const third = newWell('rect', corner, BOX, [first, second]);
    expect([first.x, first.y]).toEqual([60, 100]);
    expect([second.x, second.y]).toEqual([57, 97]);
    expect([third.x, third.y]).toEqual([54, 94]);
  });
});

describe('hitWell', () => {
  const wells: Well[] = [circle({ x: 0, y: 0, d: 20 }), rect({ x: 8, y: 0, w: 10, h: 10 })];

  it('hits the later of two wells that overlap under the point', () => {
    expect(hitWell(wells, [6, 0], null, 0.5)).toEqual({ i: 1, grip: null });
    expect(hitWell(wells, [-6, 0], null, 0.5)).toEqual({ i: 0, grip: null });
  });

  it('hits the selected well\'s grip before any well\'s body', () => {
    // the circle's first grip (10, 0) lies inside the rectangle
    expect(hitWell(wells, [10.2, 0.1], 0, 0.5)).toEqual({ i: 0, grip: 0 });
    expect(hitWell(wells, [10.2, 0.1], null, 0.5)).toEqual({ i: 1, grip: null });
  });

  it('takes the nearest grip when two are within reach', () => {
    const small = [rect({ w: 2, h: 2 })];
    expect(hitWell(small, [0.9, 0.9], 0, 3)).toEqual({ i: 0, grip: 2 });
    expect(hitWell(small, [-0.9, 0.9], 0, 3)).toEqual({ i: 0, grip: 3 });
  });

  it('leaves the middle of a small picked well to its body, so it can still be dragged', () => {
    // 6 mm across with 4 mm of reach: all of it is within reach of a grip
    const small = [circle({ d: 6 })];
    expect(hitWell(small, [0, 0], 0, 4)).toEqual({ i: 0, grip: null });
    expect(hitWell(small, [1.4, 0], 0, 4)).toEqual({ i: 0, grip: null });
    expect(hitWell(small, [2.2, 0], 0, 4)).toEqual({ i: 0, grip: 0 });
    expect(hitWell(small, [3, 0], 0, 4)).toEqual({ i: 0, grip: 0 });
    expect(hitWell(small, [4, 0], 0, 4)).toEqual({ i: 0, grip: 0 });
    const box = [rect({ w: 4, h: 4 })];
    expect(hitWell(box, [0.5, 0.5], 0, 4)).toEqual({ i: 0, grip: null });
    expect(hitWell(box, [1.8, 1.8], 0, 4)).toEqual({ i: 0, grip: 2 });
  });

  it('is null where there is no well, and for a selection that is not in the list', () => {
    expect(hitWell(wells, [50, 50], null, 0.5)).toBeNull();
    expect(hitWell(wells, [50, 50], 7, 0.5)).toBeNull();
    expect(hitWell([], [0, 0], null, 0.5)).toBeNull();
  });
});

describe('wellRoom', () => {
  it('is what the bin\'s deepest pocket leaves under this one', () => {
    expect(wellRoom(11.05, 10)).toBeCloseTo(1.05, 9);
    expect(wellRoom(25.05, 10)).toBeCloseTo(15.05, 9);
  });

  it('is nothing under a pocket already as deep as the bin allows', () => {
    expect(wellRoom(11.05, 12)).toBe(0);
    expect(wellRoom(11.05, 11.05)).toBe(0);
  });
});

describe('wellInPocket', () => {
  let m: ManifoldToplevel;
  beforeAll(async () => {
    m = await initManifold();
  });
  /** A 40 × 60 mm pocket centred on the origin. */
  const pocket: Ring = [[-20, -30], [20, -30], [20, 30], [-20, 30]];
  /** A U-shaped pocket: two arms 10 mm wide joined along the bottom, the gap between them 20 mm wide. */
  const u: Ring = [[-20, -30], [20, -30], [20, 30], [10, 30], [10, -20], [-10, -20], [-10, 30], [-20, 30]];

  it('is the whole well when the well is inside the pocket', () => {
    const rings = wellInPocket(m, rect({ w: 10, h: 10 }), pocket);
    expect(rings).toHaveLength(1);
    expect(signedArea(rings[0]!)).toBeCloseTo(100, 6);
    const round = wellInPocket(m, circle({ x: 3, y: -4 }), pocket);
    expect(round).toHaveLength(1);
    expect(signedArea(round[0]!)).toBeCloseTo(Math.abs(signedArea(wellRing(circle()))), 6);
  });

  it('is only the part inside when the well crosses the pocket\'s edge', () => {
    const rings = wellInPocket(m, rect({ x: 20, y: 0, w: 10, h: 10 }), pocket);
    expect(rings).toHaveLength(1);
    expect(signedArea(rings[0]!)).toBeCloseTo(50, 6);
    for (const [x] of rings[0]!) expect(x).toBeLessThanOrEqual(20 + 1e-9);
  });

  it('is nothing when the well is outside the pocket, or only grazes it', () => {
    expect(wellInPocket(m, circle({ x: 60, y: 0 }), pocket)).toEqual([]);
    expect(wellInPocket(m, rect({ x: 20.9995, y: 0, w: 2, h: 2 }), pocket)).toEqual([]);
  });

  it('is one piece per place the well meets the pocket', () => {
    const rings = wellInPocket(m, rect({ x: 0, y: 10, w: 36, h: 6 }), u);
    expect(rings).toHaveLength(2);
    for (const ring of rings) expect(signedArea(ring)).toBeCloseTo(48, 6);
  });
});
