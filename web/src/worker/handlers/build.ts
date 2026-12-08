// The 3D bin: the kit's pockets for the current parameters and layout, each cut at its own depth into a
// gridfinity bin of the layout's locked size or one that fits them, and the parts' wells cut into their floors.
// With the mesh come its extents and where each cut's depth is marked, for the preview's dimensions.
import { genbin } from '../../geometry/bin';
import { UHT } from '../../geometry/constants';
import { depthMarks } from '../../geometry/depth-marks';
import { effectiveDepth, recess } from '../../geometry/pocket';
import type { Layout } from '../../kit';
import { clampParams, MAX_CELLS, type Params } from '../../params';
import type { Deps } from '../deps';
import { PipelineError, type BuildResult } from '../protocol';
import { binLayout, placeKit, wellCuts } from './placed';

export async function build(raw: Params, { manifold, presets }: Deps, layout?: Layout): Promise<BuildResult> {
  const p = clampParams(raw);
  const kit = placeKit(manifold, await presets.get(p.tool), p, layout);
  const laid = binLayout(kit, p);
  const { nx, ny, pockets } = laid;
  if (nx > MAX_CELLS || ny > MAX_CELLS) {
    throw new PipelineError('too-large', `This tool needs a ${nx}×${ny} bin; the largest is ${MAX_CELLS}×${MAX_CELLS}.`);
  }
  // the pockets first, so the bin's depths are theirs in order; then the wells in their floors
  const cuts = [
    ...pockets.map((ring, i) => ({ ring, depth: kit.visible[i]!.placement.depth })), ...wellCuts(manifold, kit, laid),
  ];
  const bin = genbin(manifold, cuts, nx, ny, p);
  const depths = new Map(kit.visible.map((q, i) => [q, bin.effectiveDepths[i]!]));
  return {
    positions: bin.positions,
    indices: bin.indices,
    effectiveDepth: bin.effectiveDepth,
    effectiveDepths: kit.all.map((q) => depths.get(q) ?? 0),
    nx,
    ny,
    bbox: bin.bbox,
    depthMarks: depthMarks(cuts, bin.effectiveDepths, p.u * UHT - recess(p), (requested) => effectiveDepth(p.u, requested, p)),
  };
}
