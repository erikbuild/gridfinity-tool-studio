// ABOUTME: A photo's flash shadow beside a part, which the trace takes for tool: how long it is and which way it falls.
// ABOUTME: Cleaning a stored one, reading one off a drag, and trimming it from the part's outline.
import type { ManifoldToplevel } from 'manifold-3d';
import { ccw, outerRing, signedArea, type Ring, type Vec2 } from './pocket';

/** The shadow a part cast in its photo: `mm` long, falling from the part at `deg` in the part's frame (0 along
 * x, 90 along y: to the right and down as the Outline pane shows the part). */
export interface Shadow {
  mm: number;
  deg: number;
}

/** Least and greatest length of a shadow (mm). */
export const SHADOW_MM: readonly [number, number] = [0.1, 20];

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** `v` as a shadow with its length to 0.1 mm and at most the greatest, and its direction a whole degree from 0
 * to 359; null when it is not a shadow or its length rounds to less than the least. */
export function cleanShadow(v: unknown): Shadow | null {
  if (!v || typeof v !== 'object') {
    return null;
  }
  const q = v as Record<string, unknown>;
  if (!isNum(q.mm) || !isNum(q.deg)) {
    return null;
  }
  const mm = Math.round(Math.min(q.mm, SHADOW_MM[1]) * 10) / 10;
  if (mm < SHADOW_MM[0]) {
    return null;
  }
  return { mm, deg: ((Math.round(q.deg) % 360) + 360) % 360 };
}

/** The shadow that runs from `from` to `to` (part mm), as a drag across it names it; null when they are too
 * close together to be one. The part is shown at `scale` times the size it has in its photo, and the shadow's
 * length is the photo's. */
export function shadowAlong(from: Vec2, to: Vec2, scale = 1): Shadow | null {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  return cleanShadow({ mm: Math.hypot(dx, dy) / scale, deg: (Math.atan2(dy, dx) * 180) / Math.PI });
}

/** A part's outline without the shadow traced with it, in the outline's own winding: every point from which
 * going the shadow's length along it leaves the outline is taken off, so the outline loses that length on the
 * side the shadow falls to and keeps its other side. The largest piece is kept; null when nothing is left. */
export function withoutShadow(m: ManifoldToplevel, ring: Ring, { mm, deg }: Shadow): Ring | null {
  const t = (deg * Math.PI) / 180;
  const dx = mm * Math.cos(t), dy = mm * Math.sin(t);
  // those points are the outline's boundary swept back along the shadow: one parallelogram per edge
  const swept: Ring[] = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const q: Ring = [a, b, [b[0] - dx, b[1] - dy], [a[0] - dx, a[1] - dy]];
    if (Math.abs(signedArea(q)) > 1e-9) {
      swept.push(ccw(q));
    }
  });
  const whole = new m.CrossSection([ccw(ring)], 'Positive');
  const back = new m.CrossSection(swept, 'Positive');
  const left = whole.subtract(back);
  try {
    const kept = outerRing(left);
    if (kept.length < 3) {
      return null;
    }
    return signedArea(ring) > 0 ? kept : kept.reverse();
  } finally {
    for (const x of [whole, back, left]) {
      x.delete();
    }
  }
}
