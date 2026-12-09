import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { liveObjects } from '../../geometry/bin';
import { initManifold } from '../../geometry/manifold';
import { bounds, footprint, makePocket, signedArea, type Ring } from '../../geometry/pocket';
import { placeRing, settingsFromParams, type Layout, type Placement } from '../../kit';
import { hausdorff, presetFixture, TOOLS } from '../../test/fixtures';
import { DEFAULTS } from '../../params';
import type { Deps } from '../deps';
import { partFromPreset, withUploads, type PresetData, type PresetSource } from '../presets';
import { PipelineError, type OutlineResult } from '../protocol';
import { refit } from '../../path/edit';
import { toRing } from '../../path/ring';
import { build } from './build';
import { outline } from './outline';
import { binLayout, placeKit, wellCuts } from './placed';
import type { Well } from '../../geometry/well';
import { inRing } from '../../layout-view';
import { mirrorScore } from '../../vision/symmetry';
import type { BuildResult } from '../protocol';

const readPublic = <T>(file: string): T =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../../../tests/fixtures/web-presets/${file}`, import.meta.url)), 'utf-8')) as T;

/** The fixture tools in the app's preset format (tests/fixtures/web-presets, written by build_presets.py). */
const diskPresets: PresetSource = {
  list: async () => readPublic<{ presets: { id: string; label: string; sym: boolean }[] }>('index.json').presets,
  get: async (id) => {
    if (!TOOLS.includes(id as never)) throw new PipelineError('unknown-tool', id);
    return readPublic<PresetData>(`${id}.json`);
  },
  url: (file) => `presets/${file}`,
};

let deps: Deps;
beforeAll(async () => {
  deps = { manifold: await initManifold(), presets: diskPresets };
});

/** The defaults these tests were written against (the needle-nose preset, symmetric). */
const NEEDLENOSE = { ...DEFAULTS, tool: 'needlenose', sym: true };

describe.each(TOOLS)('outline handler: %s', (tool) => {
  const fx = presetFixture(tool);
  const params = { ...DEFAULTS, ...fx.params, tool };

  it('serves preset data that matches the parity fixture', async () => {
    const p = await diskPresets.get(tool);
    expect(p.outline_mm).toEqual(fx.outline_mm);
    expect(p.symmetric_outline_mm).toEqual(fx.symmetric_outline_mm);
    expect(p.up2sheet).toEqual(fx.up2sheet);
    expect(p.sym).toBe(fx.params.sym);
  });

  it('returns the fixture footprint and pocket, and maps them onto the sheet', async () => {
    const r = await outline(params, deps);
    expect([r.nx, r.ny]).toEqual(fx.footprint);
    expect(hausdorff(r.parts[0]!.pocket, fx.pocket_mm)).toBeLessThanOrEqual(0.5);
    const [[a, b, c], [d, e, f]] = fx.up2sheet;
    const mapped = fx.pocket_mm.map(([x, y]) => [a * x + b * y + c, d * x + e * y + f] as [number, number]);
    expect(hausdorff(r.parts[0]!.sheetPocket, mapped)).toBeLessThanOrEqual(0.5);
    expect(r.sheetImage).toBe(`presets/${tool}-sheet.jpg`);
    expect(r.effectiveDepth).toBe(fx.bin.effective_depth);
  });
});

describe('outline handler parameters', () => {
  it('keeps the sheet trace unrotated when the pocket is rotated', async () => {
    const a = await outline({ ...NEEDLENOSE, rot: 0 }, deps);
    const b = await outline({ ...NEEDLENOSE, rot: 45 }, deps);
    expect(b.parts[0]!.sheetPocket).toEqual(a.parts[0]!.sheetPocket);
    expect(b.nx).toBeGreaterThan(a.nx);
  });

  it('clamps out-of-range and non-numeric values', async () => {
    const r = await outline({ ...NEEDLENOSE, clearance: 99, slotFrac: Number.NaN, u: 30, depth: 500 }, deps);
    const ref = await outline({ ...NEEDLENOSE, clearance: 5, u: 8, depth: 46.05 }, deps);
    expect(r.parts[0]!.pocket).toEqual(ref.parts[0]!.pocket);
    expect(r.effectiveDepth).toBeCloseTo(46.05, 10);
    expect(r.maxDepth).toBeCloseTo(46.05, 10);
  });

  it.each(TOOLS)('measures the %s pocket and tool along the upright axes', async (tool) => {
    const fx = presetFixture(tool);
    const params = { ...DEFAULTS, ...fx.params, tool, rot: 30 };
    const r = await outline(params, deps);
    const m = r.parts[0]!.measure;
    // the unrotated rings, in the upright frame
    const P0 = params.sym ? fx.symmetric_outline_mm : fx.outline_mm;
    const { tool: t, pocket: k } = makePocket(deps.manifold, P0, params);
    const tb = bounds(t), kb = bounds(k);
    expect(m.up2sheet).toEqual(fx.up2sheet);
    for (const key of ['xmin', 'xmax', 'ymin', 'ymax'] as const) {
      expect(m.pocket[key]).toBeCloseTo(kb[key], 6);
      expect(m.tool[key]).toBeCloseTo(tb[key], 6);
    }
    expect(m.pocketSize[0]).toBeCloseTo(kb.xmax - kb.xmin, 1);
    expect(m.pocketSize[1]).toBeCloseTo(kb.ymax - kb.ymin, 1);
    expect(m.toolSize[0]).toBeCloseTo(tb.xmax - tb.xmin, 1);
    expect(m.toolSize[1]).toBeCloseTo(tb.ymax - tb.ymin, 1);
    expect(m.gaps.xmin).toBeCloseTo(tb.xmin - kb.xmin, 1);
    expect(m.gaps.xmax).toBeCloseTo(kb.xmax - tb.xmax, 1);
    expect(m.gaps.ymin).toBeCloseTo(tb.ymin - kb.ymin, 1);
    expect(m.gaps.ymax).toBeCloseTo(kb.ymax - tb.ymax, 1);
    // the pocket box contains the tool box; the slot only widens it across the tool
    for (const g of Object.values(m.gaps)) expect(g).toBeGreaterThanOrEqual(params.clearance - 0.05);
    // the box mapped to the sheet holds the sheet pocket
    const [[a, b, c], [d, e, f]] = m.up2sheet;
    const back = (q: [number, number]) => {
      // invert the rigid map: A is a rotation (det 1), so A^-1 = A^T
      const x = q[0] - c, y = q[1] - f;
      return [a * x + d * y, b * x + e * y] as [number, number];
    };
    for (const q of r.parts[0]!.sheetPocket) {
      const [x, y] = back(q);
      expect(x).toBeGreaterThanOrEqual(m.pocket.xmin - 0.02);
      expect(x).toBeLessThanOrEqual(m.pocket.xmax + 0.02);
      expect(y).toBeGreaterThanOrEqual(m.pocket.ymin - 0.02);
      expect(y).toBeLessThanOrEqual(m.pocket.ymax + 0.02);
    }
  });

  it('gives a half-grid footprint in half cells', async () => {
    const whole = await outline({ ...NEEDLENOSE }, deps);
    const half = await outline({ ...NEEDLENOSE, halfGrid: true }, deps);
    expect(Number.isInteger(half.nx * 2) && Number.isInteger(half.ny * 2)).toBe(true);
    expect(half.nx).toBeLessThanOrEqual(whole.nx);
    expect(half.parts[0]!.pocket).toEqual(whole.parts[0]!.pocket);
    expect(half.maxDepth).toBeCloseTo(whole.maxDepth, 9);
    const screws = await outline({ ...NEEDLENOSE, holes: 'screw', halfGrid: true }, deps);
    expect(screws.maxDepth).toBeCloseTo(whole.maxDepth, 9);
  });

  it('rejects unknown tools with a typed error', async () => {
    await expect(outline({ ...DEFAULTS, tool: 'nope' }, deps)).rejects.toMatchObject({ code: 'unknown-tool' });
  });

  it('serves registered uploads until they are removed', async () => {
    const p = await diskPresets.get('stripper');
    const tools = withUploads(diskPresets);
    tools.add({
      id: 'up-test', label: 'Mine', sym: false, parts: [partFromPreset(p)],
      sheetBox: p.sheet_box_mm, sheetImage: 'blob:http://localhost/abc',
    });
    const up = { ...DEFAULTS, tool: 'up-test' };
    const r = await outline(up, { ...deps, presets: tools });
    const ref = await outline({ ...up, tool: 'stripper' }, deps);
    expect(r.parts[0]!.pocket).toEqual(ref.parts[0]!.pocket);
    expect(r.sheetImage).toBe('blob:http://localhost/abc');
    expect(r.parts[0]!.symmetryScore).toBe(p.symmetry_score);
    expect((await tools.list()).map((t) => t.id)).not.toContain('up-test');
    tools.remove('up-test');
    await expect(outline(up, { ...deps, presets: tools })).rejects.toMatchObject({ code: 'unknown-tool' });
  });
});

describe('kits with several parts', () => {
  /** A kit of the needle-nose and the stripper (the stripper's sheet placement), as one preset. */
  const kitPresets: PresetSource = {
    ...diskPresets,
    get: async (id) => {
      if (id !== 'kit') return diskPresets.get(id);
      const nn = await diskPresets.get('needlenose');
      const st = await diskPresets.get('stripper');
      return { ...nn, id: 'kit', parts: [partFromPreset(nn, 'p1'), partFromPreset(st, 'p2')] };
    },
  };
  const params = { ...DEFAULTS, tool: 'kit', sym: false };
  const layout = (dx: number): Layout => ({
    placements: [
      { part: 'p1', x: -dx, y: 0, rot: 0, ...settingsFromParams(params) },
      { part: 'p2', x: dx, y: 0, rot: 90, ...settingsFromParams(params) },
    ],
  });
  let kd: Deps;
  beforeAll(() => {
    kd = { ...deps, presets: kitPresets };
  });

  it('traces every part in its own frame and on the sheet where it lay', async () => {
    const r = await outline(params, kd, layout(60));
    expect(r.parts.map((q) => q.id)).toEqual(['p1', 'p2']);
    const alone = await outline({ ...params, tool: 'stripper' }, deps);
    expect(r.parts[1]!.sheetPocket).toEqual(alone.parts[0]!.sheetPocket);
    expect(r.parts[1]!.pocket).toEqual(alone.parts[0]!.pocket);
    expect(r.layout.placements.map((q) => q.x)).toEqual([-60, 60]);
  });

  it('sizes the bin for all placed pockets, and grows as they move apart', async () => {
    const near = await outline(params, kd, layout(40));
    const far = await outline(params, kd, layout(90));
    const placed = near.parts.map((q, i) => placeRing(q.pocket, near.layout.placements[i]!));
    expect([near.nx, near.ny]).toEqual(footprint(placed, params.fillet));
    expect(far.nx).toBeGreaterThan(near.nx);
    expect(far.w).toBeCloseTo(near.w + 100, 0);
  });

  it('builds the bin it sized, with both pockets cut', async () => {
    // without round-overs, to keep this quick
    const flat = { ...params, fillet: 0 };
    const o = await outline(flat, kd, layout(60));
    const b = await build(flat, kd, layout(60));
    expect([b.nx, b.ny]).toEqual([o.nx, o.ny]);
    expect(b.indices.length).toBeGreaterThan(1000);
    const one = await outline(flat, kd, { placements: [layout(60).placements[0]!, { ...layout(60).placements[1]!, hidden: true }] });
    expect(one.nx).toBeLessThan(o.nx);
  });

  it('starts several parts as photographed and refuses a layout with every part hidden', async () => {
    const r = await outline(params, kd);
    expect(r.layout.placements).toHaveLength(2);
    const [a, c] = r.layout.placements;
    expect(Math.hypot(c!.x - a!.x, c!.y - a!.y)).toBeGreaterThan(0);
    const hidden = layout(60).placements.map((q) => ({ ...q, hidden: true }));
    await expect(outline(params, kd, { placements: hidden })).rejects.toMatchObject({ code: 'invalid' });
  });

  it('cuts the finger slot across a turned part', async () => {
    const turned = await outline(params, kd, {
      placements: [{ part: 'p1', x: 0, y: 0, rot: 90, ...settingsFromParams(params) }],
    });
    const straight = await outline(params, kd, {
      placements: [{ part: 'p1', x: 0, y: 0, rot: 0, ...settingsFromParams(params) }],
    });
    // the same pocket, turned: width and length swap
    expect(turned.w).toBeCloseTo(straight.h, 1);
    expect(turned.h).toBeCloseTo(straight.w, 1);
  });

  it('gives each placement its own finger slot, across the part at any angle', async () => {
    const own = settingsFromParams(params);
    const r = await outline(params, kd, {
      placements: [
        { part: 'p1', x: -40, y: 0, rot: 90, ...own, slotOn: true, slotOver: 20 },
        { part: 'p1', x: 40, y: 0, rot: 90, ...own, slotOn: false },
      ],
    });
    const box = (i: number) => {
      const b = bounds(placeRing(r.parts[i]!.pocket, r.layout.placements[i]!));
      return { w: b.xmax - b.xmin, h: b.ymax - b.ymin };
    };
    const slotted = box(0), plain = box(1);
    // the slot runs along the bin's y (across the turned part): it adds the pill's length past the pocket there,
    // the crossing width plus 2 * (slotOver + slotR), and nothing along the part
    const tb = bounds(r.parts[0]!.tool);
    const pill = tb.xmax - tb.xmin + 2 * (own.clearance + 20 + own.slotR);
    expect(slotted.h).toBeGreaterThan(plain.h + 1);
    expect(slotted.h).toBeLessThanOrEqual(pill + 0.5);
    expect(slotted.w).toBeCloseTo(plain.w, 1);
  });

  it('uses a locked bin size as given, with the placements as bin coordinates', async () => {
    const flat = { ...params, fillet: 0 };
    const outside = (r: OutlineResult) => r.warnings?.filter((w) => w.kind === 'outside');
    const auto = await outline(flat, kd, layout(60));
    const cells: [number, number] = [auto.nx, auto.ny];
    // the auto bin is centred on the pockets; the same placements moved there fit it once locked
    const b = bounds(auto.parts.flatMap((q, i) => placeRing(q.pocket, auto.layout.placements[i]!)));
    const at = (dx: number) => auto.layout.placements.map((q) => ({ ...q, x: q.x - (b.xmin + b.xmax) / 2 + dx, y: q.y - (b.ymin + b.ymax) / 2 }));
    const fits = await outline(flat, kd, { placements: at(0), cells });
    expect([fits.nx, fits.ny]).toEqual(cells);
    expect(outside(fits)).toEqual([]);
    // moved 40 mm right, the stripper leaves the locked bin rather than the bin following the parts
    expect(outside(await outline(flat, kd, { placements: at(40) }))).toEqual([]);
    expect(outside(await outline(flat, kd, { placements: at(40), cells }))).toEqual([{ kind: 'outside', parts: ['p2'] }]);
    const bigger = await outline(flat, kd, { ...layout(60), cells: [8, 8] });
    expect([bigger.nx, bigger.ny]).toEqual([8, 8]);
  });

  it('warns of overlapping parts in the outline and builds them merged, each at its own depth', async () => {
    const flat = { ...params, fillet: 0, u: 6 };
    const own = settingsFromParams(flat);
    const kit: Layout = {
      placements: [
        { part: 'p1', x: 0, y: 0, rot: 0, ...own, depth: 8 },
        { part: 'p2', x: 10, y: 0, rot: 0, ...own, depth: 20 },
        { part: 'p1', x: 0, y: 0, rot: 0, ...own, hidden: true },
      ],
    };
    const o = await outline(flat, kd, kit);
    expect(o.warnings).toEqual([{ kind: 'overlap', parts: ['p1', 'p2'] }]);
    const b = await build(flat, kd, kit);
    expect(b.effectiveDepths).toEqual([8, 20, 0]);
    expect(b.effectiveDepth).toBe(20);
  });
});

describe('kit build performance', () => {
  /** Twelve fixture parts (each tool three times, at 40%, so they fit an 8x8 bin) as one preset. */
  const SCALE = 0.4;
  const ids = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);
  const twelve: PresetSource = {
    ...diskPresets,
    get: async (id) => {
      if (id !== 'twelve') return diskPresets.get(id);
      const tools = await Promise.all(TOOLS.map((t) => diskPresets.get(t)));
      const parts = ids.map((pid, i) => {
        const part = partFromPreset(tools[i % TOOLS.length]!, pid);
        const s = (P: Ring): Ring => P.map(([x, y]) => [x * SCALE, y * SCALE]);
        return { ...part, outline: s(part.outline), symmetry: { ...part.symmetry, outline: s(part.symmetry.outline) } };
      });
      return { ...tools[0]!, id: 'twelve', parts };
    },
  };

  // under 5 s here, under 20 s on CI's runners (about 2.5x slower; this build took 26 s here before the
  // round-over layers were simplified, so either bound still catches that coming back)
  const LIMIT = process.env.CI ? 20_000 : 5_000;

  it('builds 12 placed parts, each with its own depth, in a few seconds and frees everything', async () => {
    // with the default top round-over, the costliest part of each pocket
    const params = { ...DEFAULTS, tool: 'twelve', sym: false, u: 5, slotR: 5, slotOver: 2 };
    const own = settingsFromParams(params);
    // six columns of two rows
    const layout: Layout = {
      placements: ids.map((part, i) => ({
        part, x: -112.5 + 45 * (i % 6), y: i < 6 ? -50 : 50, rot: 0, ...own, depth: 6 + (i % 4) * 4,
      })),
    };
    const kd: Deps = { ...deps, presets: twelve };
    const t0 = performance.now();
    const r = await build(params, kd, layout);
    const ms = performance.now() - t0;
    expect(r.effectiveDepths).toEqual(layout.placements.map((q) => q.depth));
    expect(ms).toBeLessThan(LIMIT);
    expect(liveObjects()).toBe(0);
  }, 120_000);
});

describe('edited outlines', () => {
  const params = { ...DEFAULTS, tool: 'stripper', sym: false };
  it('cuts the pocket from a part\'s edited path, and ignores one that crosses itself', async () => {
    const r0 = await outline(params, deps);
    const pl = r0.layout.placements[0]!;
    // the fitted outline with one point pulled 1 mm out, away from the middle
    const path = refit(r0.parts[0]!.traced, 0.3);
    const a = path.anchors[3]!;
    const cx = path.anchors.reduce((t, x) => t + x.p[0], 0) / path.anchors.length;
    const cy = path.anchors.reduce((t, x) => t + x.p[1], 0) / path.anchors.length;
    const l = Math.hypot(a.p[0] - cx, a.p[1] - cy);
    const out: [number, number] = [a.p[0] + (a.p[0] - cx) / l, a.p[1] + (a.p[1] - cy) / l];
    const pulled = { anchors: path.anchors.map((x, k) => (k === 3 ? { ...a, p: out } : x)) };
    const r = await outline(params, deps, { placements: [{ ...pl, path: pulled }] });
    expect(r.parts[0]!.edited).toBe(true);
    expect(r.parts[0]!.traced).toEqual(r0.parts[0]!.traced);
    expect(hausdorff(r.parts[0]!.tool, toRing(pulled))).toBeLessThan(0.05);
    expect(r.parts[0]!.sheetAxis).toBeUndefined();
    // a figure-eight: the traced outline is used instead
    const crossed = { anchors: [[0, 0], [20, 20], [20, 0], [0, 20]].map((p) => ({ p: p as [number, number], hin: [0, 0] as [number, number], hout: [0, 0] as [number, number], kind: 'corner' as const })) };
    const bad = await outline(params, deps, { placements: [{ ...pl, path: crossed }] });
    expect(bad.parts[0]!.edited).toBe(false);
    expect(bad.parts[0]!.pocket).toEqual(r0.parts[0]!.pocket);
    // a mirrored edit of a symmetric part keeps its axis on the trace (and its flag through the clamp)
    const symR = await outline({ ...params, sym: true }, deps, { placements: [{ ...pl, sym: true, path: pulled, pathSym: true }] });
    expect(symR.parts[0]!.sheetAxis).toBeDefined();
    expect(symR.layout.placements[0]!.pathSym).toBe(true);
    expect(symR.parts[0]!.mirror.centre).toHaveLength(2);
    // with Symmetric off a mirrored edit is set aside (kept for when it is turned on again): the raw trace is cut
    const off = await outline(params, deps, { placements: [{ ...pl, sym: false, path: pulled, pathSym: true }] });
    expect(off.parts[0]!.edited).toBe(false);
    expect(off.parts[0]!.pocket).toEqual(r0.parts[0]!.pocket);
    expect(off.layout.placements[0]!.path).toBeDefined();
    // junk is dropped by the clamp
    const junk = await outline(params, deps, { placements: [{ ...pl, path: { anchors: [{ p: [Number.NaN, 0] }] } as never }] });
    expect(junk.layout.placements[0]!.path).toBeUndefined();
  });
});

/** Volume of a built bin's mesh (mm³). */
const volume = ({ positions: q, indices }: BuildResult): number => {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
    v += q[a]! * (q[b + 1]! * q[c + 2]! - q[b + 2]! * q[c + 1]!) - q[a + 1]! * (q[b]! * q[c + 2]! - q[b + 2]! * q[c]!)
      + q[a + 2]! * (q[b]! * q[c + 1]! - q[b + 1]! * q[c]!);
  }
  return v / 6;
};

describe('wells in the build', () => {
  /** The needle-nose and the stripper as a two-part kit. */
  const kitPresets: PresetSource = {
    ...diskPresets,
    get: async (id) => {
      if (id !== 'kit') return diskPresets.get(id);
      const nn = await diskPresets.get('needlenose');
      const st = await diskPresets.get('stripper');
      return { ...nn, id: 'kit', parts: [partFromPreset(nn, 'p1'), partFromPreset(st, 'p2')] };
    },
  };
  // 5U leaves 15 mm under a 10 mm pocket; no round-overs, to keep the builds quick
  const params = { ...DEFAULTS, tool: 'needlenose', sym: true, u: 5, fillet: 0 };
  const own = settingsFromParams(params);
  const one = (wells?: Well[]): Layout => ({ placements: [{ part: 'p1', x: 0, y: 0, rot: 0, ...own, ...(wells ? { wells } : {}) }] });
  /** The middle of the finger slot, which is part of the pocket whatever the tool: halfway between the pocket's
   * outermost crossings of the slot's line. */
  const slotMiddle = (pocket: Ring): [number, number] => {
    const b = bounds(pocket);
    const y = b.ymin + params.slotFrac * (b.ymax - b.ymin);
    const xs = pocket.flatMap(([x0, y0], i) => {
      const [x1, y1] = pocket[(i + 1) % pocket.length]!;
      return (y0 - y) * (y1 - y) < 0 ? [x0 + ((y - y0) / (y1 - y0)) * (x1 - x0)] : [];
    });
    return [(Math.min(...xs) + Math.max(...xs)) / 2, y];
  };
  /** Distance from a point to the nearest side of a ring. */
  const toRingEdge = ([x, y]: [number, number], P: Ring): number => Math.min(...P.map(([x0, y0], i) => {
    const [x1, y1] = P[(i + 1) % P.length]!;
    const t = Math.min(1, Math.max(0, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2 || 1)));
    return Math.hypot(x - x0 - t * (x1 - x0), y - y0 - t * (y1 - y0));
  }));
  /** Area of the 64-sided circle a 10 mm round well is cut as. */
  const DISC = 32 * 25 * Math.sin((2 * Math.PI) / 64);

  it('cuts a well in the pocket\'s floor as deep as asked', async () => {
    const [x, y] = slotMiddle((await outline(params, deps)).parts[0]!.pocket);
    const plain = await build(params, deps, one());
    const welled = await build(params, deps, one([{ kind: 'circle', x, y, d: 10, deeper: 3 }]));
    expect(Math.abs(volume(plain) - volume(welled) - DISC * 3)).toBeLessThan(1);
    expect([welled.nx, welled.ny]).toEqual([plain.nx, plain.ny]);
    // the part's own depth is reported as before
    expect(welled.effectiveDepths).toEqual([10]);
    expect(liveObjects()).toBe(0);
  });

  it('cuts a well only as deep as the bin\'s floor allows', async () => {
    // 3U: 11.05 mm at most, so 1.05 mm under a 10 mm pocket
    const low = { ...params, u: 3 };
    const [x, y] = slotMiddle((await outline(low, deps)).parts[0]!.pocket);
    const plain = await build(low, deps, one());
    const welled = await build(low, deps, one([{ kind: 'circle', x, y, d: 10, deeper: 3 }]));
    expect(Math.abs(volume(plain) - volume(welled) - DISC * 1.05)).toBeLessThan(1);
  });

  it('cuts a through well from the pocket\'s floor out of the bin\'s underside', async () => {
    const [x, y] = slotMiddle((await outline(params, deps)).parts[0]!.pocket);
    const plain = await build(params, deps, one());
    const holed = await build(params, deps, one([{ kind: 'circle', x, y, d: 10, deeper: 3, through: true }]));
    // the floor of a 10 mm pocket at 5U is 20.6 mm up; the feet under it (4.75 mm) have gaps between them
    const cut = volume(plain) - volume(holed);
    expect(cut).toBeGreaterThan(DISC * (20.6 - 4.75) - 1);
    expect(cut).toBeLessThan(DISC * 20.6 + 1);
    expect([holed.nx, holed.ny]).toEqual([plain.nx, plain.ny]);
    expect(holed.effectiveDepths).toEqual([10]);
    const zs = Array.from({ length: holed.positions.length / 3 }, (_, i) => holed.positions[i * 3 + 2]!);
    expect(Math.min(...zs)).toBeCloseTo(0, 6);
    expect(liveObjects()).toBe(0);
  });

  it('cuts a through well under a pocket as deep as the bin allows, where a well with a floor is not cut', async () => {
    // 3U: 11.05 mm at most, and the pocket takes all of it
    const low = { ...params, u: 3 };
    const full: Layout = { placements: [{ part: 'p1', x: 0, y: 0, rot: 0, ...own, depth: 11.05 }] };
    const withWell = (w: Well): Layout => ({ placements: [{ ...full.placements[0]!, wells: [w] }] });
    const [x, y] = slotMiddle((await outline(low, deps, full)).parts[0]!.pocket);
    const plain = volume(await build(low, deps, full));
    const floored = volume(await build(low, deps, withWell({ kind: 'circle', x, y, d: 10, deeper: 3 })));
    const holed = volume(await build(low, deps, withWell({ kind: 'circle', x, y, d: 10, deeper: 3, through: true })));
    expect(Math.abs(plain - floored)).toBeLessThan(1e-6 * plain);
    // the 0.8 mm floor at least, and at most that and the 4.75 mm feet
    expect(plain - holed).toBeGreaterThan(DISC * 0.8 - 1);
    expect(plain - holed).toBeLessThan(DISC * 5.55 + 1);
  });

  it('reports the bin\'s extents, and where each pocket and each well that is cut has its depth marked', async () => {
    const kit = placeKit(deps.manifold, await diskPresets.get('needlenose'), params, one());
    const { pockets } = binLayout(kit, params);
    const [x, y] = slotMiddle((await outline(params, deps)).parts[0]!.pocket);
    const plain = await build(params, deps, one());
    // 5U: 35 mm tall, its pockets opening 30.6 mm up
    expect(plain.bbox.min[2]).toBeCloseTo(0, 6);
    expect(plain.bbox.max[2]).toBeCloseTo(35, 6);
    expect(plain.bbox.max[0] - plain.bbox.min[0]).toBeCloseTo(42 * plain.nx - 0.5, 3);
    expect(plain.bbox.max[1] - plain.bbox.min[1]).toBeCloseTo(42 * plain.ny - 0.5, 3);
    expect(plain.depthMarks).toHaveLength(1);
    expect(plain.depthMarks[0]!.top).toBeCloseTo(30.6, 9);
    expect(plain.depthMarks[0]!.floor).toBeCloseTo(20.6, 9);
    expect(toRingEdge(plain.depthMarks[0]!.at, pockets[0]!)).toBeLessThan(1e-6);

    // a well 3 mm deeper, one through the base, and one that misses the pocket
    const wells: Well[] = [
      { kind: 'circle', x, y, d: 10, deeper: 3 }, { kind: 'circle', x, y: y - 14, d: 6, deeper: 2, through: true },
      { kind: 'circle', x: x + 500, y, d: 10, deeper: 2 },
    ];
    const { depthMarks: marks } = await build(params, deps, one(wells));
    expect(marks).toHaveLength(3);
    expect(marks[0]).toEqual(plain.depthMarks[0]);
    expect(marks[1]!.floor).toBeCloseTo(17.6, 9);
    expect('through' in marks[1]!).toBe(false);
    expect(marks[2]).toMatchObject({ floor: 0, through: true });
    for (const q of marks.slice(1)) {
      expect(q.top).toBeCloseTo(30.6, 9);
      expect(inRing(q.at, pockets[0]!)).toBe(true);
    }
    expect(Math.hypot(marks[1]!.at[0] - marks[2]!.at[0], marks[1]!.at[1] - marks[2]!.at[1])).toBeCloseTo(14, 3);
  });

  it('marks no depth for a well the bin has no room to cut, nor for a hidden part', async () => {
    const low = { ...params, u: 3 };
    const full: Layout = { placements: [{ part: 'p1', x: 0, y: 0, rot: 0, ...own, depth: 11.05 }] };
    const [x, y] = slotMiddle((await outline(low, deps, full)).parts[0]!.pocket);
    const welled: Layout = { placements: [{ ...full.placements[0]!, wells: [{ kind: 'circle', x, y, d: 10, deeper: 3 }] }] };
    expect((await build(low, deps, welled)).depthMarks).toHaveLength(1);

    const kd: Deps = { ...deps, presets: kitPresets };
    const kp = { ...params, tool: 'kit', sym: false };
    const both: Layout = { placements: [{ part: 'p1', x: -70, y: 0, rot: 0, ...own }, { part: 'p2', x: 45, y: 0, rot: 0, ...own, depth: 12 }] };
    expect((await build(kp, kd, both)).depthMarks.map((q) => +(q.top - q.floor).toFixed(6))).toEqual([10, 12]);
    const hidden: Layout = { placements: [both.placements[0]!, { ...both.placements[1]!, hidden: true }] };
    expect((await build(kp, kd, hidden)).depthMarks.map((q) => +(q.top - q.floor).toFixed(6))).toEqual([10]);
  });

  it('cuts nothing for a well outside the pocket, and sizes and checks the bin as without it', async () => {
    const far: Well[] = [{ kind: 'rect', x: 500, y: 0, w: 30, h: 30, deeper: 5 }];
    const plain = await build(params, deps, one());
    const welled = await build(params, deps, one(far));
    expect(Math.abs(volume(plain) - volume(welled))).toBeLessThan(1e-6 * volume(plain));
    // a well across the pocket's edge leaves the bin's size and warnings alone too
    const o = await outline(params, deps, one());
    const b = bounds(o.parts[0]!.pocket);
    const across: Well[] = [{ kind: 'rect', x: b.xmax, y: (b.ymin + b.ymax) / 2, w: 60, h: 60, deeper: 5 }];
    const w = await outline(params, deps, one(across));
    expect([w.nx, w.ny, w.w, w.h, w.warnings]).toEqual([o.nx, o.ny, o.w, o.h, o.warnings]);
    expect(w.layout.placements[0]!.wells).toEqual(across);
    const cut = await build(params, deps, one(across));
    expect([cut.nx, cut.ny]).toEqual([plain.nx, plain.ny]);
    expect(volume(plain) - volume(cut)).toBeGreaterThan(100);
  });

  it('places a turned and moved part\'s wells under that part, in a bin sized to fit or locked', async () => {
    const kd: Deps = { ...deps, presets: kitPresets };
    const kp = { ...params, tool: 'kit', sym: false };
    const traced = await outline(kp, kd);
    const [x, y] = slotMiddle(traced.parts[1]!.pocket);
    const wells: Well[] = [{ kind: 'rect', x, y, w: 14, h: 8, deeper: 4 }, { kind: 'circle', x: x + 500, y, d: 10, deeper: 2 }];
    for (const cells of [undefined, [8, 8] as [number, number]]) {
      const layout: Layout = {
        placements: [
          { part: 'p1', x: -70, y: 12, rot: 0, ...own },
          { part: 'p2', x: 45, y: -9, rot: 90, ...own, depth: 12, wells },
        ],
        ...(cells ? { cells } : {}),
      };
      const kit = placeKit(kd.manifold, await kitPresets.get('kit'), kp, layout);
      const bin = binLayout(kit, kp);
      const { pockets, shift } = bin;
      expect(Math.hypot(shift[0], shift[1]) > 1).toBe(!cells);
      const cuts = wellCuts(kd.manifold, kit, bin);
      // the well that misses the pocket is not cut; the other is whole, as deep as its part's pocket and 4 mm more
      expect(cuts).toHaveLength(1);
      expect(cuts[0]).toMatchObject({ depth: 16, below: 12 });
      expect(cuts[0]!.ring).toHaveLength(4);
      for (const q of cuts[0]!.ring) expect(inRing(q, pockets[1]!) || toRingEdge(q, pockets[1]!) < 0.01).toBe(true);
      // turned a quarter: 14 mm across the part is 14 mm along the bin's y
      const cb = bounds(cuts[0]!.ring);
      expect(cb.xmax - cb.xmin).toBeCloseTo(8, 6);
      expect(cb.ymax - cb.ymin).toBeCloseTo(14, 6);
    }
  });

  it('cuts a turned rectangle well as it is turned', async () => {
    const [x, y] = slotMiddle((await outline(params, deps)).parts[0]!.pocket);
    const layout = one([{ kind: 'rect', x, y, w: 6, h: 3, rot: 90, deeper: 3 }]);
    const kit = placeKit(deps.manifold, await diskPresets.get('needlenose'), params, layout);
    const cuts = wellCuts(deps.manifold, kit, binLayout(kit, params));
    expect(cuts).toHaveLength(1);
    // a quarter turn: 6 mm across the well is 6 mm along the bin's y
    const cb = bounds(cuts[0]!.ring);
    expect(cb.xmax - cb.xmin).toBeCloseTo(3, 6);
    expect(cb.ymax - cb.ymin).toBeCloseTo(6, 6);
    // at any other angle it is still all of the rectangle
    const plain = await build(params, deps, one());
    const welled = await build(params, deps, one([{ kind: 'rect', x, y, w: 6, h: 3, rot: 30, deeper: 3 }]));
    expect(Math.abs(volume(plain) - volume(welled) - 18 * 3)).toBeLessThan(1);
    expect(welled.depthMarks).toHaveLength(2);
  });

  it('keeps a well inside the bin\'s walls, even where its pocket sticks out of a locked bin', async () => {
    // a 2 × 5 bin with the needle-nose pushed until its pocket is 3 mm past the bin's right side
    const pocket = (await outline(params, deps, one())).parts[0]!.pocket;
    const pb = bounds(pocket);
    const [, y] = slotMiddle(pocket);
    const half = (42 * 2 - 0.5) / 2;
    const wells: Well[] = [{ kind: 'rect', x: pb.xmax - 8, y, w: 16, h: 8, deeper: 3 }];
    const layout: Layout = { placements: [{ part: 'p1', x: half + 3 - pb.xmax, y: 0, rot: 0, ...own, wells }], cells: [2, 5] };
    const kit = placeKit(deps.manifold, await diskPresets.get('needlenose'), params, layout);
    const bin = binLayout(kit, params);
    expect(Math.max(...bin.pockets[0]!.map((q) => q[0]))).toBeCloseTo(half + 3, 6);
    const cuts = wellCuts(deps.manifold, kit, bin);
    // what is left of the well stops 4.4 mm short of the bin's side: the lip's inset and the least wall
    expect(cuts.length).toBeGreaterThan(0);
    const reach = Math.max(...cuts.flatMap((c) => c.ring.map((q) => q[0])));
    expect(reach).toBeCloseTo(half - 4.4, 6);
    // and the bin still builds
    expect((await build(params, deps, layout)).indices.length).toBeGreaterThan(1000);
  });

  it('does not cut a hidden part\'s wells', async () => {
    const kd: Deps = { ...deps, presets: kitPresets };
    const kp = { ...params, tool: 'kit', sym: false };
    const [x, y] = slotMiddle((await outline(kp, kd)).parts[1]!.pocket);
    const kit = (wells?: Well[]): Layout => ({
      placements: [
        { part: 'p1', x: 0, y: 0, rot: 0, ...own },
        { part: 'p2', x: 0, y: 0, rot: 0, ...own, hidden: true, ...(wells ? { wells } : {}) },
      ],
    });
    const plain = await build(kp, kd, kit());
    const welled = await build(kp, kd, kit([{ kind: 'circle', x, y, d: 10, deeper: 3 }]));
    expect(Math.abs(volume(plain) - volume(welled))).toBeLessThan(1e-6 * volume(plain));
  });
});

/** A strip 10 mm wide and 80 mm long, as a tool of its own. */
const STRIP: Ring = [[-5, -40], [5, -40], [5, 40], [-5, 40]];
const stripPresets: PresetSource = {
  ...diskPresets,
  get: async (id) => {
    if (id !== 'strip') return diskPresets.get(id);
    return {
      ...(await diskPresets.get('stripper')), id: 'strip', outline_mm: STRIP, symmetric_outline_mm: STRIP, symmetry_score: 1,
      symmetry_axis: { deg: 0, offset: 0, centre: [0, 0] },
    };
  },
};

describe('a shadow trim', () => {
  // no finger slot, so the pocket is the tool grown by the clearance; no round-overs, to keep the builds quick
  const params = { ...DEFAULTS, tool: 'stripper', sym: false, slotOn: false, fillet: 0 };
  const laid = (over: Partial<Placement> = {}, p = params): Layout =>
    ({ placements: [{ part: 'p1', x: 0, y: 0, rot: 0, ...settingsFromParams(p), ...over }] });
  /** A shadow 3 mm long, falling along the part's x. */
  const shadow = { mm: 3, deg: 0 };
  const width = (P: Ring) => bounds(P).xmax - bounds(P).xmin;

  it('takes the shadow off the trace and the pocket, on the side it falls to', async () => {
    const r0 = await outline(params, deps, laid());
    const r = await outline(params, deps, laid({ shadow }));
    for (const ring of ['traced', 'tool', 'pocket'] as const) {
      const [b0, b] = [bounds(r0.parts[0]![ring]), bounds(r.parts[0]![ring])];
      expect(b.xmax).toBeCloseTo(b0.xmax - 3, 1);
      expect(b.xmin).toBeCloseTo(b0.xmin, 1);
      // across the shadow only the rounded ends go, where the part is narrower than the shadow is long
      expect(b.ymin - b0.ymin).toBeGreaterThanOrEqual(-0.01);
      expect(b.ymin - b0.ymin).toBeLessThan(1);
      expect(b0.ymax - b.ymax).toBeGreaterThanOrEqual(-0.01);
      expect(b0.ymax - b.ymax).toBeLessThan(1);
    }
    expect(r.parts[0]!.trimmed).toBe(true);
    expect('trimmed' in r0.parts[0]!).toBe(false);
    expect(r.parts[0]!.edited).toBe(false);
    expect(r.layout.placements[0]!.shadow).toEqual(shadow);
  });

  it('makes the symmetric outline, and its axis, from the trimmed trace', async () => {
    const sym = { ...params, tool: 'needlenose', sym: true };
    const r0 = await outline(sym, deps, laid({}, sym));
    const r = await outline(sym, deps, laid({ shadow }, sym));
    const { traced, mirror } = r.parts[0]!;
    expect(mirrorScore(deps.manifold, traced, mirror.centre, mirror.deg, mirror.offset)).toBeGreaterThan(0.99);
    // 3 mm off one side moves the axis about half that way, and the mirrored outline is about 3 mm narrower
    expect(width(traced)).toBeLessThan(width(r0.parts[0]!.traced) - 2);
    expect(width(traced)).toBeGreaterThan(width(r0.parts[0]!.traced) - 4);
    expect(mirror.centre[0]).toBeLessThan(r0.parts[0]!.mirror.centre[0] - 1);
    expect(r.parts[0]!.sheetAxis).toBeDefined();
  });

  it('still cuts the pocket from an edited outline, and reports the trimmed trace', async () => {
    const r0 = await outline(params, deps, laid());
    const trimmed = await outline(params, deps, laid({ shadow }));
    const path = refit(r0.parts[0]!.traced, 0.3);
    const r = await outline(params, deps, laid({ shadow, path }));
    expect(r.parts[0]!.edited).toBe(true);
    expect(hausdorff(r.parts[0]!.tool, toRing(path))).toBeLessThan(0.05);
    expect(r.parts[0]!.traced).toEqual(trimmed.parts[0]!.traced);
    expect(r.parts[0]!.traced).not.toEqual(r0.parts[0]!.traced);
  });

  it('leaves the trace as it was when the trim would leave nothing, and says so', async () => {
    const strip = { ...params, tool: 'strip' };
    const sd = { ...deps, presets: stripPresets };
    const some = await outline(strip, sd, laid({ shadow: { mm: 4, deg: 0 } }));
    expect(some.parts[0]!.trimmed).toBe(true);
    expect(bounds(some.parts[0]!.traced)).toMatchObject({ xmin: -5, xmax: 1, ymin: -40, ymax: 40 });
    const none = await outline(strip, sd, laid({ shadow: { mm: 12, deg: 0 } }));
    expect(none.parts[0]!.trimmed).toBe(false);
    expect(none.parts[0]!.traced).toEqual(STRIP);
    expect(none.parts[0]!.pocket).toEqual((await outline(strip, sd, laid())).parts[0]!.pocket);
  });

  it('makes a trimmed part once for the same outline and shadow', async () => {
    const stripper = await diskPresets.get('stripper');
    const d = { ...deps, presets: { ...diskPresets, get: async () => stripper } };
    const a = await outline(params, d, laid({ shadow }));
    const b = await outline({ ...params, clearance: 1 }, d, laid({ shadow, clearance: 1 }));
    expect(b.parts[0]!.traced).toBe(a.parts[0]!.traced);
    const c = await outline(params, d, laid({ shadow: { mm: 2, deg: 0 } }));
    expect(width(c.parts[0]!.traced)).toBeCloseTo(width(a.parts[0]!.traced) + 1, 1);
  });

  it('builds the bin with the trimmed pocket', async () => {
    const r0 = await outline(params, deps, laid());
    const r = await outline(params, deps, laid({ shadow }));
    // the same bin for both, so only the pocket differs
    const cells: [number, number] = [r0.nx, r0.ny];
    const full = await build(params, deps, { ...laid(), cells });
    const cut = await build(params, deps, { ...laid({ shadow }), cells });
    const less = Math.abs(signedArea(r0.parts[0]!.pocket)) - Math.abs(signedArea(r.parts[0]!.pocket));
    expect(less).toBeGreaterThan(300);
    expect(volume(cut) - volume(full)).toBeCloseTo(less * full.effectiveDepth, -1);
  }, 60_000);
});

describe('a real length', () => {
  // no finger slot, so the pocket is the tool grown by the clearance; no round-overs, to keep the builds quick
  const params = { ...DEFAULTS, tool: 'stripper', sym: false, slotOn: false, fillet: 0 };
  const laid = (over: Partial<Placement> = {}, p = params): Layout =>
    ({ placements: [{ part: 'p1', x: 0, y: 0, rot: 0, ...settingsFromParams(p), ...over }] });
  /** A ring's width and length: the sides of its box along x and y. */
  const size = (P: Ring): [number, number] => [bounds(P).xmax - bounds(P).xmin, bounds(P).ymax - bounds(P).ymin];
  const strip = { ...params, tool: 'strip' };

  it('sizes the trace and the tool to the length, from the part\'s origin, and reports the length it was traced at', async () => {
    const r0 = await outline(params, deps, laid());
    const [w0, l0] = size(r0.parts[0]!.traced);
    const real = Math.round(l0 * 90) / 100;
    const k = real / l0;
    const r = await outline(params, deps, laid({ realLength: real }));
    for (const ring of ['traced', 'tool'] as const) {
      const [w, l] = size(r.parts[0]![ring]);
      expect(l).toBeCloseTo(real, 2);
      expect(w).toBeCloseTo(w0 * k, 2);
    }
    r.parts[0]!.traced.forEach(([x, y], i) => {
      expect(x).toBeCloseTo(r0.parts[0]!.traced[i]![0] * k, 9);
      expect(y).toBeCloseTo(r0.parts[0]!.traced[i]![1] * k, 9);
    });
    expect(r.parts[0]!.tracedLength).toBeCloseTo(l0, 2);
    expect(r0.parts[0]!.tracedLength).toBeCloseTo(l0, 2);
    expect(r.parts[0]!.measure.toolSize[1]).toBeCloseTo(real, 1);
    expect(r.layout.placements[0]!.realLength).toBe(real);
  });

  it('adds the clearance to the sized tool as it is', async () => {
    for (const over of [{}, { realLength: 150 }]) {
      const { tool, pocket } = (await outline(params, deps, laid(over))).parts[0]!;
      expect(size(pocket)[0] - size(tool)[0]).toBeCloseTo(2 * params.clearance, 1);
      expect(size(pocket)[1] - size(tool)[1]).toBeCloseTo(2 * params.clearance, 1);
    }
  });

  it('keeps the tool where it lay on the sheet', async () => {
    const r0 = await outline(params, deps, laid());
    const r = await outline(params, deps, laid({ realLength: 150 }));
    expect(hausdorff(r.parts[0]!.sheetTool, r0.parts[0]!.sheetTool)).toBeLessThan(0.02);
  });

  it('sizes the symmetric outline with its axis', async () => {
    const sym = { ...params, tool: 'needlenose', sym: true };
    const r0 = await outline(sym, deps, laid({}, sym));
    const real = Math.round(r0.parts[0]!.tracedLength * 90) / 100;
    const k = real / r0.parts[0]!.tracedLength;
    const r = await outline(sym, deps, laid({ realLength: real }, sym));
    const { traced, mirror } = r.parts[0]!;
    expect(size(traced)[1]).toBeCloseTo(size(r0.parts[0]!.traced)[1] * k, 2);
    expect(mirror.deg).toBe(r0.parts[0]!.mirror.deg);
    expect(mirror.offset).toBeCloseTo(r0.parts[0]!.mirror.offset * k, 3);
    expect(mirror.centre[0]).toBeCloseTo(r0.parts[0]!.mirror.centre[0] * k, 3);
    expect(mirror.centre[1]).toBeCloseTo(r0.parts[0]!.mirror.centre[1] * k, 3);
    expect(mirrorScore(deps.manifold, traced, mirror.centre, mirror.deg, mirror.offset)).toBeGreaterThan(0.99);
    expect(r.parts[0]!.symmetryScore).toBe(r0.parts[0]!.symmetryScore);
  });

  it('is the length of the trace without its shadow', async () => {
    const sd = { ...deps, presets: stripPresets };
    // 4 mm of shadow off one end leaves 76 mm, which is sized to 38
    const r = await outline(strip, sd, laid({ shadow: { mm: 4, deg: 90 }, realLength: 38 }));
    expect(r.parts[0]!.tracedLength).toBe(76);
    const b = bounds(r.parts[0]!.traced);
    expect([b.xmin, b.xmax, b.ymin, b.ymax].map((v) => Math.round(v * 1000) / 1000)).toEqual([-2.5, 2.5, -20, 18]);
  });

  it('sizes a part no further than half or one and a half times its trace', async () => {
    const sd = { ...deps, presets: stripPresets };
    expect(size((await outline(strip, sd, laid({ realLength: 20 }))).parts[0]!.traced)).toEqual([5, 40]);
    expect(size((await outline(strip, sd, laid({ realLength: 200 }))).parts[0]!.traced)).toEqual([15, 120]);
  });

  it('cuts an edited outline and the wells as the layout has them', async () => {
    const r0 = await outline(params, deps, laid());
    const path = refit(r0.parts[0]!.traced, 0.3);
    const r = await outline(params, deps, laid({ realLength: 150, path }));
    expect(r.parts[0]!.edited).toBe(true);
    expect(hausdorff(r.parts[0]!.tool, toRing(path))).toBeLessThan(0.05);
    expect(size(r.parts[0]!.traced)[1]).toBeCloseTo(150, 2);
    const wells: Well[] = [{ kind: 'circle', x: 0, y: 10, d: 6, deeper: 2 }];
    const kit = placeKit(deps.manifold, await diskPresets.get('stripper'), params, laid({ realLength: 150, wells }));
    expect(kit.layout.placements[0]!.wells).toEqual(wells);
  });

  it('builds the bin with the sized pocket', async () => {
    const r0 = await outline(params, deps, laid());
    const r = await outline(params, deps, laid({ realLength: 150 }));
    // the same bin for both, so only the pocket differs
    const cells: [number, number] = [r0.nx, r0.ny];
    const full = await build(params, deps, { ...laid(), cells });
    const sized = await build(params, deps, { ...laid({ realLength: 150 }), cells });
    const less = Math.abs(signedArea(r0.parts[0]!.pocket)) - Math.abs(signedArea(r.parts[0]!.pocket));
    expect(less).toBeGreaterThan(300);
    expect(volume(sized) - volume(full)).toBeCloseTo(less * full.effectiveDepth, -1);
  }, 60_000);
});
