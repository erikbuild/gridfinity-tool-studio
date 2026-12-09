// ABOUTME: Tests for tool files: a tool with its layout and bin settings packed into one JSON file and read back.
// ABOUTME: Also the files that are refused, each with its own sentence, and the names tools and files are given.
import { describe, expect, it } from 'vitest';
import type { Ring, Vec2 } from './geometry/pocket';
import type { Layout, Part } from './kit';
import { DEFAULTS } from './params';
import {
  binSettings, freeLabel, MAX_TOOL_FILE, packTool, toolFileName, ToolFileError, unpackTool, type BinSettings,
} from './tool-file';
import type { UploadResult } from './worker/protocol';

/** A closed rectangle ring `w` x `h` mm centred on the origin. */
const rect = (w: number, h: number): Ring =>
  ([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2], [-w / 2, -h / 2]] as Vec2[]);
const part = (id: string): Part => ({
  id,
  outline: rect(40, 80),
  crop: [60, 90],
  up2sheet: [[1, 0, 100], [0, 1, 140]],
  symmetry: { outline: rect(42, 82), score: 0.93, axisDeg: 2, offset: 0.5, centre: [0, 0] },
});
/** The first bytes of a JPEG, and a few more. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 2, 3, 250, 251, 252, 253, 254, 255]);
const tool = (over: Partial<UploadResult> = {}): UploadResult => ({
  id: 'up-11111111',
  label: 'crimper',
  sym: true,
  parts: [part('p1'), part('p2')],
  sheetViewJpeg: new Blob([JPEG], { type: 'image/jpeg' }),
  sheetBox: [10, 15, 205, 265],
  ...over,
});
const own = { sym: true, clearance: 1.5, slotOn: false, slotR: 10, slotOver: 6, slotFrac: 0.4, depth: 12 };
const layout: Layout = {
  placements: [
    { part: 'p1', x: -20, y: 3, rot: 90, ...own, realLength: 194.5, wells: [{ kind: 'rect', x: 1, y: 2, w: 12, h: 40, rot: 3.2, deeper: 2, through: true }] },
    { part: 'p2', x: 25, y: -4, rot: 0, ...own, hidden: true },
  ],
  cells: [3, 4],
};
const bin: BinSettings = { u: 5, fillet: 2, bfillet: 1, holes: 'magnet', holesCorners: true, lip: false, halfGrid: false };
const NOW = new Date('2026-12-09T10:00:00Z');
const bytes = async (b: Blob) => [...new Uint8Array(await b.arrayBuffer())];
/** The file `packTool` makes, as the object it holds, changed by `change` and made a file again. */
const changed = async (change: (file: Record<string, any>) => void): Promise<Blob> => {
  const file = JSON.parse(await (await packTool(tool(), layout, bin, NOW)).text()) as Record<string, any>;
  change(file);
  return new Blob([JSON.stringify(file)]);
};
/** What opening `file` is refused with. */
const refusal = async (file: Blob): Promise<string> => {
  try {
    await unpackTool(file, 'up-x');
  } catch (e) {
    expect(e).toBeInstanceOf(ToolFileError);
    return (e as Error).message;
  }
  throw new Error('the file was opened');
};

describe('a tool file', () => {
  it('is JSON that names its format, its version and when it was saved', async () => {
    const file = await packTool(tool(), layout, bin, NOW);
    expect(file.type).toBe('application/json');
    const held = JSON.parse(await file.text());
    expect(held).toMatchObject({ format: 'gridfinity-tool-studio/tool', version: 1, saved: '2026-12-09T10:00:00.000Z', bin });
    expect(held.tool).toMatchObject({ label: 'crimper', sym: true, sheetBox: [10, 15, 205, 265] });
    expect(typeof held.tool.sheetJpeg).toBe('string');
  });

  it('leaves out the id the tool has in this browser', async () => {
    expect(await (await packTool(tool(), layout, bin, NOW)).text()).not.toContain('up-11111111');
  });

  it('opens as the tool it was saved from, under the id it is given', async () => {
    const opened = await unpackTool(await packTool(tool(), layout, bin, NOW), 'up-22222222');
    expect(opened.bin).toEqual(bin);
    expect(opened.tool).toMatchObject({ id: 'up-22222222', label: 'crimper', sym: true, sheetBox: [10, 15, 205, 265] });
    expect(opened.tool.parts).toEqual(tool().parts);
    expect(opened.tool.layout).toEqual(layout);
    expect(opened.tool.sheetViewJpeg.type).toBe('image/jpeg');
    expect(await bytes(opened.tool.sheetViewJpeg)).toEqual([...JPEG]);
  });

  it('carries an image of any size whole', async () => {
    const big = new Uint8Array(200_003).map((_, i) => (i * 31) % 256);
    big.set([0xff, 0xd8, 0xff]);
    const opened = await unpackTool(await packTool(tool({ sheetViewJpeg: new Blob([big], { type: 'image/jpeg' }) }), layout, bin, NOW), 'up-x');
    expect(await bytes(opened.tool.sheetViewJpeg)).toEqual([...big]);
  });

  it('brings bin settings outside their limits back within them', async () => {
    const opened = await unpackTool(await changed((f) => {
      f.bin = { u: 99, fillet: -3, bfillet: 'x', holes: 'glue', holesCorners: 1, halfGrid: 0 };
    }), 'up-x');
    expect(opened.bin).toEqual({ u: 8, fillet: 0, bfillet: DEFAULTS.bfillet, holes: DEFAULTS.holes, holesCorners: true, lip: DEFAULTS.lip, halfGrid: false });
  });

  it('gives a tool with no name one, and keeps a long name short', async () => {
    expect((await unpackTool(await changed((f) => { f.tool.label = '   '; }), 'up-x')).tool.label).toBe('Tool');
    expect((await unpackTool(await changed((f) => { f.tool.label = 'x'.repeat(200); }), 'up-x')).tool.label).toHaveLength(60);
  });
});

describe('a file that is not opened', () => {
  const NOT_ONE = 'That file is not a tool saved by Gridfinity Tool Studio.';

  it('is not JSON, or JSON that is something else', async () => {
    expect(await refusal(new Blob(['\xff\xd8 a photo']))).toBe(NOT_ONE);
    expect(await refusal(new Blob(['[1, 2, 3]']))).toBe(NOT_ONE);
    expect(await refusal(new Blob(['{"placements": []}']))).toBe(NOT_ONE);
    expect(await refusal(await changed((f) => { f.format = 'something/else'; }))).toBe(NOT_ONE);
  });

  it('was saved by a version of the app this one cannot read', async () => {
    expect(await refusal(await changed((f) => { f.version = 2; })))
      .toBe('That tool file was saved by a version of the app this one can\'t open.');
  });

  it('has a tool that cannot be read', async () => {
    const DAMAGED = 'That tool file is damaged: its tool can\'t be read.';
    expect(await refusal(await changed((f) => { f.tool.parts = []; }))).toBe(DAMAGED);
    expect(await refusal(await changed((f) => { delete f.tool.parts[0].outline; }))).toBe(DAMAGED);
    expect(await refusal(await changed((f) => { f.tool.sheetBox = [1, 2]; }))).toBe(DAMAGED);
    expect(await refusal(await changed((f) => { f.tool = 'crimper'; }))).toBe(DAMAGED);
  });

  it('has a sheet image that cannot be read', async () => {
    const DAMAGED = 'That tool file is damaged: its sheet image can\'t be read.';
    expect(await refusal(await changed((f) => { f.tool.sheetJpeg = '!!! not base64 !!!'; }))).toBe(DAMAGED);
    expect(await refusal(await changed((f) => { f.tool.sheetJpeg = btoa('GIF89a, not a JPEG'); }))).toBe(DAMAGED);
    expect(await refusal(await changed((f) => { delete f.tool.sheetJpeg; }))).toBe(DAMAGED);
  });

  it('has a layout or bin settings that cannot be read', async () => {
    expect(await refusal(await changed((f) => { f.tool.layout = { placements: 'none' }; })))
      .toBe('That tool file is damaged: its layout can\'t be read.');
    expect(await refusal(await changed((f) => { delete f.tool.layout; })))
      .toBe('That tool file is damaged: its layout can\'t be read.');
    expect(await refusal(await changed((f) => { f.bin = null; })))
      .toBe('That tool file is damaged: its bin settings can\'t be read.');
  });

  it('is too big to be one, and is not read', async () => {
    const huge = { size: MAX_TOOL_FILE + 1, text: () => Promise.reject(new Error('read')) } as unknown as Blob;
    expect(await refusal(huge)).toBe('That file is too big to be a saved tool.');
  });
});

describe('binSettings', () => {
  it('are the settings of the whole bin, not of a part', () => {
    expect(binSettings({ ...DEFAULTS, u: 6, lip: false })).toEqual({
      u: 6, fillet: DEFAULTS.fillet, bfillet: DEFAULTS.bfillet, holes: DEFAULTS.holes, holesCorners: DEFAULTS.holesCorners, lip: false,
      halfGrid: DEFAULTS.halfGrid,
    });
  });
});

describe('freeLabel', () => {
  it('is the name itself while no tool has it', () => {
    expect(freeLabel('crimper', ['stripper', 'Crimper 2'])).toBe('crimper');
  });

  it('counts on from 2 when the name is taken', () => {
    expect(freeLabel('crimper', ['crimper'])).toBe('crimper (2)');
    expect(freeLabel('crimper', ['crimper', 'crimper (2)', 'crimper (3)'])).toBe('crimper (4)');
  });

  it('counts on from a name that already has a number', () => {
    expect(freeLabel('crimper (2)', ['crimper', 'crimper (2)'])).toBe('crimper (3)');
  });
});

describe('toolFileName', () => {
  it('is the tool\'s name with the tool file ending', () => {
    expect(toolFileName('jst-wc240')).toBe('jst-wc240.gridfinity-tool.json');
  });

  it('has nothing a file name cannot hold', () => {
    expect(toolFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('a-b-c-d-e-f-g-h-i-j.gridfinity-tool.json');
    expect(toolFileName('  ')).toBe('tool.gridfinity-tool.json');
  });
});
