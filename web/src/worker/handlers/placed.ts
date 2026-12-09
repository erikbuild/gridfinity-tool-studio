// A kit's pockets: each part's tool and pocket made in its own upright frame with its own settings, then
// turned and moved into the bin by its placement. Shared by the outline and build handlers.
import type { ManifoldToplevel } from 'manifold-3d';
import type { PocketCut } from '../../geometry/bin';
import { LIP_INSET, MIN_WALL } from '../../geometry/constants';
import { binSize, bounds, footprint, makePocket, ringsInside, type Ring, type Vec2 } from '../../geometry/pocket';
import { withoutShadow, type Shadow } from '../../geometry/shadow';
import { wellInPocket } from '../../geometry/well';
import { placeRing, resolveLayout, type Layout, type Part, type Placement } from '../../kit';
import { clamp, MAX_CELLS, type Params } from '../../params';
import { checkRing, toRing } from '../../path/ring';
import { lengthScale, sizedPart, tracedLength } from '../../real-length';
import { symmetrize } from '../../vision/symmetry';
import { partsOf, type PresetData } from '../presets';
import { PipelineError } from '../protocol';

export interface PlacedPart {
  /** The part, as traced without its placement's shadow, at its placement's real length. */
  part: Part;
  placement: Placement;
  /** The length the part was traced at, without its shadow (mm). */
  tracedLength: number;
  /** With a shadow on the placement: whether it was trimmed off the part (not when that would leave nothing). */
  trimmed?: boolean;
  /** The outline as traced (or its symmetric version), part frame. */
  traced: Ring;
  /** Whether the outline used is the user's edited one. */
  edited: boolean;
  /** Tool and pocket in the part frame. */
  tool: Ring;
  pocket: Ring;
  /** The same placed in the bin (mm). */
  placedTool: Ring;
  placedPocket: Ring;
}

export interface PlacedKit {
  layout: Layout;
  /** Every placement whose part is in the kit, hidden ones included, in layout order. */
  all: PlacedPart[];
  /** The ones that get a pocket. */
  visible: PlacedPart[];
}

/** What trimming a shadow off an outline left, by that outline: for each, the shadow last asked of it, with the
 * trimmed outline and its symmetry (null when nothing was left). So only a change of shadow trims again, and
 * searches for the symmetry again. */
const trims = new WeakMap<Ring, { shadow: Shadow; left: Pick<Part, 'outline' | 'symmetry'> | null }>();

/** `part` as it would have been traced without `shadow`: its outline with the shadow trimmed off, and the
 * symmetry of what is left. Null when nothing would be left. */
function unshadowed(m: ManifoldToplevel, part: Part, shadow: Shadow): Part | null {
  let trim = trims.get(part.outline);
  if (!trim || trim.shadow.mm !== shadow.mm || trim.shadow.deg !== shadow.deg) {
    const outline = withoutShadow(m, part.outline, shadow);
    trim = { shadow, left: outline ? { outline, symmetry: symmetrize(m, outline) } : null };
    trims.set(part.outline, trim);
  }
  return trim.left && { ...part, ...trim.left };
}

/** Make and place the pockets of `preset`'s parts for `layout` (or its initial layout). */
export function placeKit(m: ManifoldToplevel, preset: PresetData, p: Params, requested?: Layout): PlacedKit {
  const parts = partsOf(preset);
  const byId = new Map(parts.map((q) => [q.id, q]));
  const layout = resolveLayout(parts, p, requested);
  const all = layout.placements.map((pl): PlacedPart => {
    const whole = byId.get(pl.part)!;
    const cut = pl.shadow ? unshadowed(m, whole, pl.shadow) : null;
    const asTraced = cut ?? whole;
    const length = tracedLength(asTraced.outline);
    const part = sizedPart(asTraced, lengthScale(length, pl.realLength));
    const traced = pl.sym ? part.symmetry.outline : part.outline;
    // an edited outline that wouldn't make a sound pocket (the editor doesn't let one through) is ignored, and so
    // is one edited as a mirrored pair while Symmetric is off (it comes back when Symmetric is turned on again)
    const ring = pl.path && !(pl.pathSym && !pl.sym) ? toRing(pl.path) : null;
    const edited = !!ring && checkRing(ring).ok;
    const { tool, pocket } = makePocket(m, edited ? ring! : traced, pl);
    return {
      part, placement: pl, tracedLength: length, ...(pl.shadow ? { trimmed: !!cut } : {}), traced, edited, tool, pocket,
      placedTool: placeRing(tool, pl), placedPocket: placeRing(pocket, pl),
    };
  });
  const visible = all.filter((q) => !q.placement.hidden);
  if (!visible.length) throw new PipelineError('invalid', 'Every part is hidden; show at least one to make a bin.');
  return { layout, all, visible };
}

/** What moves the pockets so their combined bounding box is centred on the origin, as the bin's are. */
function centring(rings: readonly Ring[]): Vec2 {
  const b = bounds(rings.flat());
  return [-(b.xmin + b.xmax) / 2, -(b.ymin + b.ymax) / 2];
}

const moved = (P: Ring, [dx, dy]: Vec2): Ring => P.map(([x, y]): Vec2 => [x + dx, y + dy]);

export interface BinLayout {
  nx: number;
  ny: number;
  /** Whether the size is the layout's locked `cells`. */
  locked: boolean;
  /** The visible pockets where they are cut (mm, bin centred on the origin). */
  pockets: Ring[];
  /** What the placed pockets were moved by to lie there: nothing in a locked bin. */
  shift: Vec2;
}

/** The bin for a kit: a locked size as given (whole cells, or half cells with half-grid feet, at most
 * MAX_CELLS) with the placements as bin coordinates; else the pockets' footprint with them centred. */
export function binLayout(kit: PlacedKit, p: Params): BinLayout {
  const placed = kit.visible.map((q) => q.placedPocket);
  const { cells } = kit.layout;
  if (cells) {
    const step = p.halfGrid ? 0.5 : 1;
    const n = (v: number) => clamp(Math.round((Number.isFinite(v) ? v : 1) / step) * step, step, MAX_CELLS);
    return { nx: n(cells[0]), ny: n(cells[1]), locked: true, pockets: placed, shift: [0, 0] };
  }
  const [nx, ny] = footprint(placed, p.fillet, p.halfGrid);
  const shift = centring(placed);
  return { nx, ny, locked: false, pockets: placed.map((P) => moved(P, shift)), shift };
}

/** A well's cut stays this far inside the bin's outer wall (mm), as a pocket's opening does: the lip's inset and
 * the least wall. */
const WELL_WALL = LIP_INSET + MIN_WALL;

/** The visible parts' wells as cuts where they lie in `bin`: of each well the pieces inside its part's pocket
 * and inside the bin's walls (a pocket can stick out of a locked bin), cut from that pocket's floor down by the
 * well's own `deeper`, or through the bin's base. */
export function wellCuts(m: ManifoldToplevel, kit: PlacedKit, { nx, ny, shift }: Pick<BinLayout, 'nx' | 'ny' | 'shift'>): PocketCut[] {
  const hx = binSize(nx) / 2 - WELL_WALL, hy = binSize(ny) / 2 - WELL_WALL;
  const interior: Ring = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]];
  return kit.visible.flatMap(({ placement: pl, pocket }) => (pl.wells ?? []).flatMap((w) =>
    wellInPocket(m, w, pocket)
      .flatMap((ring) => ringsInside(m, moved(placeRing(ring, pl), shift), interior))
      .map((ring): PocketCut => ({ ring, depth: pl.depth + w.deeper, below: pl.depth, through: !!w.through }))));
}
