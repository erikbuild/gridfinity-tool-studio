// ABOUTME: Tests for depth marks: where on the built bin each pocket's and each well's depth is shown.
// ABOUTME: A mark runs from the pocket opening down to the floor that was cut there.
import { describe, expect, it } from 'vitest';
import type { PocketCut } from './bin';
import { depthMarks } from './depth-marks';
import type { Ring } from './pocket';

const rect = (x0: number, y0: number, w: number, h: number): Ring => [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]];
// a 5U bin with its lip: pockets open 30.6 mm above the underside and are cut 25.05 mm deep at most
const OPENING = 30.6;
const cutDepth = (requested: number) => Math.min(requested, 25.05);
const pocket: PocketCut = { ring: rect(-20, -30, 40, 60), depth: 10 };

describe('depthMarks', () => {
  it('marks a pocket on its wall at the far left corner, from its opening to its floor', () => {
    const marks = depthMarks([pocket], [10], OPENING, cutDepth);
    expect(marks).toHaveLength(1);
    expect(marks[0]!.at).toEqual([-20, 30]);
    expect(marks[0]!.top).toBe(OPENING);
    expect(marks[0]!.floor).toBeCloseTo(20.6, 9);
    expect('through' in marks[0]!).toBe(false);
  });

  it('marks a pocket as deep as it was cut, not as deep as was asked', () => {
    const [mark] = depthMarks([{ ...pocket, depth: 40 }], [25.05], OPENING, cutDepth);
    expect(mark!.floor).toBeCloseTo(5.55, 9);
  });

  it('marks a well at its middle, from the pocket\'s opening to the well\'s own floor', () => {
    const well: PocketCut = { ring: rect(4, -6, 10, 8), depth: 13, below: 10 };
    const marks = depthMarks([pocket, well], [10, 13], OPENING, cutDepth);
    expect(marks).toHaveLength(2);
    expect(marks[1]!.at[0]).toBeCloseTo(9, 9);
    expect(marks[1]!.at[1]).toBeCloseTo(-2, 9);
    expect(marks[1]!.top).toBe(OPENING);
    expect(marks[1]!.floor).toBeCloseTo(17.6, 9);
  });

  it('leaves out a well that was not cut: one with no room under its pocket', () => {
    const deep: PocketCut = { ...pocket, depth: 30 };
    const well: PocketCut = { ring: rect(4, -6, 10, 8), depth: 33, below: 30 };
    expect(depthMarks([deep, well], [25.05, 25.05], OPENING, cutDepth)).toHaveLength(1);
    // and one too little deeper than its pocket to be cut
    const faint: PocketCut = { ring: rect(4, -6, 10, 8), depth: 10.02, below: 10 };
    expect(depthMarks([pocket, faint], [10, 10.02], OPENING, cutDepth)).toHaveLength(1);
  });

  it('marks a well cut through the base down to the bin\'s underside', () => {
    const deep: PocketCut = { ...pocket, depth: 30 };
    const well: PocketCut = { ring: rect(4, -6, 10, 8), depth: 32, below: 30, through: true };
    const marks = depthMarks([deep, well], [25.05, OPENING], OPENING, cutDepth);
    expect(marks).toHaveLength(2);
    expect(marks[1]).toMatchObject({ top: OPENING, floor: 0, through: true });
  });

  it('gives the pockets\' marks first, in their order, then the wells\'', () => {
    const second: PocketCut = { ring: rect(30, -10, 20, 20), depth: 6 };
    const well: PocketCut = { ring: rect(34, -6, 4, 4), depth: 8, below: 6 };
    const marks = depthMarks([pocket, second, well], [10, 6, 8], OPENING, cutDepth);
    expect(marks.map((q) => +(q.top - q.floor).toFixed(6))).toEqual([10, 6, 8]);
    expect(marks[1]!.at).toEqual([30, 10]);
  });
});
