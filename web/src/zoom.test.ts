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
  it('lets the middle reach the edge of the box from 200% up, and (k - 1) of the way there below that', () => {
    expect(clampZoom({ k: 2, centre: [20, 10] }, box)).toEqual({ k: 2, centre: [20, 10] });
    expect(clampZoom({ k: 1.5, centre: [90, -90] }, box)).toEqual({ k: 1.5, centre: [35, -50] });
    expect(clampZoom({ k: 2, centre: [90, -190] }, box)).toEqual({ k: 2, centre: [60, -100] });
    expect(clampZoom({ k: 8, centre: [-100, 0] }, box)).toEqual({ k: 8, centre: [-40, 0] });
  });
  it('lets any point of the box be brought to the middle from 200% up', () => {
    expect(clampZoom({ k: 2, centre: [60, 100] }, box)).toEqual({ k: 2, centre: [60, 100] });
    expect(clampZoom({ k: 8, centre: [-40, -100] }, box)).toEqual({ k: 8, centre: [-40, -100] });
  });
  it('never lets the box leave the middle of the pane', () => {
    for (const k of [1.25, 1.5, 3, 8]) {
      const z = clampZoom({ k, centre: [1e6, 0] }, box);
      expect(box.xmax - z.centre[0]).toBeGreaterThanOrEqual(0);
    }
  });
  it('keeps the point under the cursor when zooming out of a panned view, down to 200%', () => {
    // panned towards the right end at 400%, the cursor on a point near it
    const z = clampZoom(zoomAbout({ k: 4, centre: [50, 0] }, [55, 0], 2), box);
    expect(z).toEqual({ k: 2, centre: [45, 0] });
    expect((55 - z.centre[0]) * z.k).toBeCloseTo((55 - 50) * 4, 9);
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
