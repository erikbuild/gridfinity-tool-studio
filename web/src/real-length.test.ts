// ABOUTME: Tests for a part's real length: cleaning a stored one, the trace's own length and the scale between them.
// ABOUTME: Also sizing a part to it with its place on the sheet kept, and taking a placement's edits along.
import { describe, expect, it } from 'vitest';
import type { Ring, Vec2 } from './geometry/pocket';
import { initialLayout, type Part, type Placement } from './kit';
import { DEFAULTS } from './params';
import type { BezierPath } from './path/bezier';
import { cleanRealLength, lengthScale, realLengthRange, sizedPart, tracedLength, withRealLength } from './real-length';
import type { Affine } from './vision/outline';

const box = (w: number, h: number): Ring => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
const onSheet = ([[a, b, c], [d, e, f]]: Affine, [x, y]: Vec2): Vec2 => [a * x + b * y + c, d * x + e * y + f];

/** A 40 by 200 part lying on the sheet turned by 30 degrees, its mirror axis a little off its centre. */
function part(): Part {
  const t = Math.PI / 6;
  return {
    id: 'p1', outline: box(40, 200), crop: [60, 220],
    up2sheet: [[Math.cos(t), -Math.sin(t), 105], [Math.sin(t), Math.cos(t), 140]],
    symmetry: { outline: box(38, 200), score: 0.93, axisDeg: 2, offset: 3, centre: [2, 4] },
  };
}

describe('cleanRealLength', () => {
  it('keeps a length, to a hundredth of a millimetre', () => {
    expect(cleanRealLength(194.5)).toBe(194.5);
    expect(cleanRealLength(194.456)).toBe(194.46);
  });

  it('is null for what is not a length from 1 to 2000 mm', () => {
    for (const v of [Number.NaN, Infinity, '194', null, undefined, 0, -5, 0.5, 2001]) {
      expect(cleanRealLength(v)).toBeNull();
    }
  });
});

describe('tracedLength', () => {
  it('is the longer side of the outline\'s box, whichever way the outline lies', () => {
    expect(tracedLength(box(40, 200))).toBe(200);
    expect(tracedLength(box(200, 40))).toBe(200);
  });
});

describe('lengthScale', () => {
  it('is the real length over the traced one', () => {
    expect(lengthScale(208.3, 194.5)).toBeCloseTo(194.5 / 208.3, 12);
  });

  it('is 1 without a real length, or without a traced one to compare it with', () => {
    expect(lengthScale(208.3, undefined)).toBe(1);
    expect(lengthScale(0, 194.5)).toBe(1);
    expect(lengthScale(Number.NaN, 194.5)).toBe(1);
  });

  it('stays between a half and one and a half', () => {
    expect(lengthScale(100, 10)).toBe(0.5);
    expect(lengthScale(100, 400)).toBe(1.5);
  });
});

describe('realLengthRange', () => {
  it('is the real lengths a trace can be sized to, to a tenth of a millimetre and inside the limits', () => {
    expect(realLengthRange(208.33)).toEqual([104.2, 312.4]);
    expect(realLengthRange(100)).toEqual([50, 150]);
  });
});

describe('sizedPart', () => {
  it('scales the outline, its symmetric version and the mirror axis from the part\'s origin', () => {
    const q = sizedPart(part(), 0.9);
    expect(q.outline).toEqual(box(40, 200).map(([x, y]) => [x * 0.9, y * 0.9]));
    expect(q.symmetry.outline).toEqual(box(38, 200).map(([x, y]) => [x * 0.9, y * 0.9]));
    expect(q.symmetry.centre[0]).toBeCloseTo(1.8, 12);
    expect(q.symmetry.centre[1]).toBeCloseTo(3.6, 12);
    expect(q.symmetry.offset).toBeCloseTo(2.7, 12);
    expect(q.symmetry.score).toBe(0.93);
    expect(q.symmetry.axisDeg).toBe(2);
    expect(q.crop[0]).toBeCloseTo(54, 12);
    expect(q.crop[1]).toBeCloseTo(198, 12);
    expect(q.id).toBe('p1');
  });

  it('keeps the outline where it lay on the sheet', () => {
    const p = part();
    const q = sizedPart(p, 0.9);
    p.outline.forEach((at, i) => {
      const was = onSheet(p.up2sheet, at), now = onSheet(q.up2sheet, q.outline[i]!);
      expect(now[0]).toBeCloseTo(was[0], 9);
      expect(now[1]).toBeCloseTo(was[1], 9);
    });
  });

  it('is the part itself at a scale of 1', () => {
    const p = part();
    expect(sizedPart(p, 1)).toBe(p);
  });
});

describe('withRealLength', () => {
  const placed: Placement = initialLayout([part()], DEFAULTS).placements[0]!;
  const path: BezierPath = {
    anchors: [
      { p: [-20, -100], hin: [0, 0], hout: [0, 0], kind: 'corner' },
      { p: [20, -100], hin: [0, 0], hout: [4, 10], kind: 'corner' },
      { p: [0, 100], hin: [10, 0], hout: [-10, 0], kind: 'smooth' },
    ],
  };
  const edited: Placement = {
    ...placed, path, pathSym: true,
    wells: [
      { kind: 'circle', x: 10, y: -40, d: 8, deeper: 3 },
      { kind: 'rect', x: -5, y: 20, w: 12, h: 6, rot: 30, deeper: 2, through: true },
    ],
  };

  it('gives a placement its real length', () => {
    expect(withRealLength(placed, 200, 180)).toEqual({ ...placed, realLength: 180 });
  });

  it('takes the wells along: their place and size, not their depth or angle', () => {
    expect(withRealLength(edited, 200, 180).wells).toEqual([
      { kind: 'circle', x: 9, y: -36, d: 7.2, deeper: 3 },
      { kind: 'rect', x: -4.5, y: 18, w: 10.8, h: 5.4, rot: 30, deeper: 2, through: true },
    ]);
  });

  it('takes the edited outline along, still a mirrored pair', () => {
    const next = withRealLength(edited, 200, 180);
    expect(next.pathSym).toBe(true);
    const flat = (q: BezierPath) => q.anchors.flatMap((a) => [...a.p, ...a.hin, ...a.hout]);
    flat(next.path!).forEach((v, i) => expect(v).toBeCloseTo(flat(path)[i]! * 0.9, 12));
    expect(next.path!.anchors.map((a) => a.kind)).toEqual(['corner', 'corner', 'smooth']);
  });

  it('scales from the length the placement had to the next one', () => {
    const next = withRealLength(withRealLength(edited, 200, 180), 200, 190);
    expect(next.realLength).toBe(190);
    expect(next.wells![0]).toEqual({ kind: 'circle', x: 9.5, y: -38, d: 7.6, deeper: 3 });
    expect(next.path!.anchors[2]!.p[1]).toBeCloseTo(95, 9);
  });

  it('puts the edits back as traced when the real length is taken off', () => {
    const next = withRealLength(withRealLength(edited, 200, 180), 200, undefined);
    expect('realLength' in next).toBe(false);
    expect(next.wells).toEqual(edited.wells);
    expect(next.path!.anchors[2]!.p[1]).toBeCloseTo(100, 9);
  });

  it('takes a length that is not one as none', () => {
    expect('realLength' in withRealLength({ ...placed, realLength: 180 }, 200, Number.NaN)).toBe(false);
  });

  it('keeps a length beyond what the trace can be sized to, with the edits sized as far as the trace is', () => {
    const next = withRealLength(edited, 200, 50);
    expect(next.realLength).toBe(50);
    expect(next.wells![0]).toEqual({ kind: 'circle', x: 5, y: -20, d: 4, deeper: 3 });
  });

  it('leaves a placement whose length does not change as it is', () => {
    const sized = withRealLength(edited, 200, 180);
    expect(withRealLength(sized, 200, 180)).toEqual(sized);
  });
});
