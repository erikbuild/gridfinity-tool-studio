// ABOUTME: Tests for the preview's dimensions: the lines and labels that give a bin's length, width and height
// ABOUTME: and the depth of each pocket and well, laid out in the bin's own millimetres.
import { describe, expect, it } from 'vitest';
import { dimensionLines, type Segment, type Vec3 } from './dimensions';

// a 3 × 6, 3U bin
const BBOX = { min: [-62.75, -125.75, 0] as Vec3, max: [62.75, 125.75, 21] as Vec3 };
const length = ([a, b]: Segment) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const middle = ([a, b]: Segment): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
/** The segment whose middle is `at`. */
const through = (segments: Segment[], at: Vec3) => segments.filter((s) => middle(s).every((v, k) => Math.abs(v - at[k]!) < 1e-9));
/** Whether a point is strictly inside the box. */
const inside = (q: Vec3) => q.every((v, k) => v > BBOX.min[k]! + 1e-9 && v < BBOX.max[k]! - 1e-9);

describe('dimensionLines', () => {
  it('labels the bin\'s length, width and height in mm, each on a line of that length', () => {
    const { segments, labels } = dimensionLines(BBOX, []);
    expect(labels.map((l) => l.text)).toEqual(['125.5 mm', '251.5 mm', '21 mm']);
    expect(labels.every((l) => l.kind === 'size')).toBe(true);
    [125.5, 251.5, 21].forEach((size, axis) => {
      const [line, ...more] = through(segments, labels[axis]!.at);
      expect(more).toEqual([]);
      expect(length(line!)).toBeCloseTo(size, 9);
      // along its own axis only
      const [a, b] = line!;
      expect([0, 1, 2].filter((k) => Math.abs(b[k]! - a[k]!) > 1e-9)).toEqual([axis]);
    });
  });

  it('draws them outside the bin: the length in front, the width to the right, the height at the front left', () => {
    const { segments, labels } = dimensionLines(BBOX, []);
    expect(labels[0]!.at[1]).toBeLessThan(BBOX.min[1]);
    expect(labels[0]!.at[2]).toBe(0);
    expect(labels[1]!.at[0]).toBeGreaterThan(BBOX.max[0]);
    expect(labels[1]!.at[2]).toBe(0);
    expect(labels[2]!.at[0]).toBeLessThan(BBOX.min[0]);
    expect(labels[2]!.at[1]).toBe(BBOX.min[1]);
    // each with a line out to it from both of the bin's corners it spans
    expect(segments).toHaveLength(9);
    for (const s of segments) {
      expect(inside(s[0]) || inside(s[1])).toBe(false);
      for (const q of s) {
        q.forEach((v, k) => {
          expect(v).toBeGreaterThan(BBOX.min[k]! - 15);
          expect(v).toBeLessThan(BBOX.max[k]! + 15);
        });
      }
    }
  });

  it('draws a pocket\'s depth as an upright line from its opening to its floor, labelled above the opening', () => {
    const { segments, labels } = dimensionLines(BBOX, [{ at: [-20, 30], top: 16.6, floor: 5.55 }]);
    expect(labels).toHaveLength(4);
    expect(labels[3]).toEqual({ at: [-20, 30, 16.6], text: '11.05 mm', kind: 'depth' });
    const [line] = through(segments, [-20, 30, (16.6 + 5.55) / 2]);
    expect(line).toEqual([[-20, 30, 16.6], [-20, 30, 5.55]]);
    // and a short level tick at each end
    expect(segments).toHaveLength(9 + 3);
    for (const z of [16.6, 5.55]) {
      const [tick] = through(segments, [-20, 30, z]);
      expect(tick![0][2]).toBe(z);
      expect(tick![1][2]).toBe(z);
      expect(length(tick!)).toBeGreaterThan(1);
      expect(length(tick!)).toBeLessThan(6);
    }
  });

  it('gives depths without trailing zeros, and says so when a well goes through the base', () => {
    const { labels } = dimensionLines(BBOX, [
      { at: [0, 0], top: 16.6, floor: 6.6 }, { at: [5, 5], top: 16.6, floor: 3.35 }, { at: [9, 9], top: 16.6, floor: 0, through: true },
    ]);
    expect(labels.slice(3).map((l) => l.text)).toEqual(['10 mm', '13.25 mm', 'through']);
  });
});
