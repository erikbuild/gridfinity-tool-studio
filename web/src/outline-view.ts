// The Outline pane: one part's outline as an editable path, over the photo it was traced from. Points sit on
// the outline (squares are corners, circles smooth); the selected point shows its handles. Drag a point, a
// handle or the outline itself; double-click a point to switch it between corner and smooth, or the outline to
// add a point. The traced outline stays drawn faintly and is what the Detail slider and deleting a point refit
// to. An edit that would make the outline cross itself is drawn red and undone when let go. With Symmetric on,
// the outline is a mirrored pair about the part's axis (path/mirror.ts): either side can be edited and the other
// follows; the two points on the axis slide along it. The wheel zooms about the cursor and the zoom buttons zoom in
// steps (zoom.ts); the percentage, or a double-click on an empty spot, fits the part to the pane again. A drag on an
// empty spot pans a zoomed view, and a click there deselects. The part's wells (geometry/well.ts), the deeper spots
// in its pocket's floor, are drawn over the photo: one is added with the buttons, picked with a click, moved by
// its body and resized by the grips it shows while it is picked; a picked rectangle is turned by a round handle
// above it. While a well is picked the part's centre line is drawn: a well dragged near it lands on it, and one
// turned near its angle lies along it or square to it (Alt for neither). While a well is picked the bar holds its
// size, angle and depth instead of the outline's tools, and says when the bin has no room for all of that depth.
// The shadow the flash cast beside the part, which the trace took for tool (geometry/shadow.ts), is trimmed off the
// trace: Trim arms the pane so that the next drag, from the tool's edge to the shadow's, names it, and two fields
// hold its length and direction.
import { bounds, type Ring, type Vec2 } from './geometry/pocket';
import { cleanShadow, shadowAlong, type Shadow } from './geometry/shadow';
import {
  cleanWells, deepenedWell, hitWell, MAX_WELLS, moveWell, newWell, resizeWell, sizedWell, throughWell, turnedWell, wellGrips,
  wellRing, wellRoom, wellTurnHandle, type Well,
} from './geometry/well';
import { AXIS_SCORE, type Placement } from './kit';
import { snapRot } from './layout-view';
import { flatten, flattenCubic, insertAnchor, nearest, nearestOnCubic, segment, straightenSegment, type BezierPath } from './path/bezier';
import { bendSegment, deleteAnchor, isValid, moveAnchor, moveHandle, refit, roundCorner, toggleKind } from './path/edit';
import { FIT } from './path/fit';
import {
  fitHalf, fullFromHalf, halfFromFull, mapAnchor, mirrorBend, mirrorDelete, mirrorInsert, mirrorMoveAnchor, mirrorMoveHandle,
  mirrorRound, mirrorStraighten, mirrorToggle, ontoAxis, type Axis,
} from './path/mirror';
import { lengthScale } from './real-length';
import type { PartTrace } from './worker/protocol';
import { clampZoom, MAX_ZOOM, panned, steppedZoom, wheelFactor, zoomAbout, type Zoom } from './zoom';

/** Pick distances on screen (css px). */
const HIT_POINT = 9;
const HIT_HANDLE = 8;
const HIT_LINE = 7;
/** A picked rectangle well's turn handle: how far beyond the well's edge it sits, its radius and its hit radius
 * (css px). */
const TURN_GAP = 20;
const TURN_R = 5;
const TURN_HIT = 12;
/** A dragged well's middle lands on the centre line from this near it (css px). */
const SNAP_LINE = 6;
/** The fitted view of whatever part is shown: drawing puts its middle on the part. */
const FITTED: Zoom = { k: 1, centre: [0, 0] };

export interface OutlineKit {
  /** The tool id; the fitted outline is made afresh when it or the part changes. */
  tool: string;
  part: PartTrace;
  placement: Placement;
  label: string;
  sheetImage: string;
  sheetBox: [number, number, number, number];
  /** The deepest pocket the bin allows (mm). */
  maxDepth: number;
}

export interface OutlineHooks {
  /** A committed edit: the part's new outline (and whether it is a mirrored pair), or undefined to go back to
   * the traced one. */
  change(path: BezierPath | undefined, said: string, mirrored?: boolean): void;
  /** A committed change to the part's wells. */
  wells(wells: Well[], said: string): void;
  /** A committed change to the shadow trimmed off the part's trace (undefined: none). The part's outline goes
   * back to the trace with it. */
  shadow(shadow: Shadow | undefined, said: string): void;
  undo(redo: boolean): void;
}

type Pick = { kind: 'point'; i: number } | { kind: 'handle'; i: number; side: 'in' | 'out' } | { kind: 'line'; i: number; t: number };

interface Drag {
  pointer: number;
  pick: Pick;
  start: BezierPath;
  startHalf: BezierPath | null;
  from: Vec2;
  moved: boolean;
}

/** A press on an empty spot: dragged, it pans a zoomed view; let go where it went down, it is a click. */
interface Pan {
  pointer: number;
  /** Where the pointer went down (client px), and the view then. */
  from: Vec2;
  start: Zoom;
  moved: boolean;
}

/** A press on a well: dragged by its body it moves, by one of its grips (`grip` its index) it is resized, by its
 * turn handle it turns. */
interface WellDrag {
  pointer: number;
  i: number;
  grip: number | 'turn' | null;
  /** The wells and the pointer (part mm) when it went down, and the pointer now. */
  start: Well[];
  from: Vec2;
  at: Vec2;
  moved: boolean;
  /** Turning: the quarter turn from the centre line the well is held at, or null while it turns freely. */
  held: number | null;
}

/** The line drawn across a shadow to name it: from where the pointer went down to where it is (part mm). */
interface ShadowDrag {
  pointer: number;
  from: Vec2;
  to: Vec2;
}

/** Screen = s * part + o (canvas px). */
interface Xf { s: number; ox: number; oy: number; dpr: number }

/** A number of millimetres without trailing zeros: 2.5, 10, 3.25. */
const trim = (v: number) => String(+v.toFixed(2));
/** A well's size in words. */
const sizeOf = (w: Well) => (w.kind === 'circle' ? `${trim(w.d)} mm across` : `${trim(w.w)} × ${trim(w.h)} mm`);
/** A well's depth in words. */
const depthOf = (w: Well) => (w.through ? 'through the base' : `${trim(w.deeper)} mm deeper`);
/** How far a well is turned (degrees): a circle, and an upright rectangle, not at all. */
const rotOf = (w: Well) => (w.kind === 'rect' && w.rot) || 0;
/** A well in words: its shape, size, angle if it is turned, and depth. */
const describe =(w: Well) => `${w.kind === 'circle' ? 'circle' : 'rectangle'}, ${sizeOf(w)}, ${rotOf(w) ? `turned ${trim(rotOf(w))}°, ` : ''}${depthOf(w)}`;
/** Whether two wells are the same shape, size, place and depth. */
const sameWell = (a: Well, b: Well) => JSON.stringify(a) === JSON.stringify(b);
/** A number field's value; an empty field is not a number. */
const typed = (el: HTMLInputElement) => (el.value.trim() === '' ? NaN : +el.value);
/** Show `v` in a number field; one being typed in keeps what is typed unless `force`. */
const showIn = (el: HTMLInputElement, v: number, force: boolean) => {
  if (force || el !== document.activeElement) el.value = trim(v);
};

export class OutlineView {
  private readonly ctx: CanvasRenderingContext2D;
  private kit: OutlineKit | null = null;
  /** The path shown: the part's edited one, or (until it is edited) one fitted to the trace. */
  private path: BezierPath | null = null;
  private fittedFor = '';
  private tolerance = FIT.tolerance;
  private selected: Pick | null = null;
  private drag: Drag | null = null;
  private invalid = false;
  private xf: Xf = { s: 1, ox: 0, oy: 0, dpr: 1 };
  /** How far the view is magnified past the fitted one, and the part point at the pane's middle. */
  private zoom: Zoom = FITTED;
  private pan: Pan | null = null;
  private image = new Image();
  private imageUrl = '';
  /** Symmetric editing: the part's axis, the outline's half (this.path is it with its mirror) and the half's ring
   * with the axis (what deleting a point refits to). Null when the outline is edited as a whole. */
  private axis: Axis | null = null;
  /** The part the "edited as a whole" message was last given for. */
  private warnedFor = '';
  private half: BezierPath | null = null;
  private halfTrace: Ring | null = null;
  /** The part's wells as shown (a drag's own while it lasts), and the one picked. A picked well and a picked
   * point or stretch of outline exclude each other. */
  private wells: Well[] = [];
  private well: number | null = null;
  private wellDrag: WellDrag | null = null;
  /** Whether the well being dragged is held on the centre line, or along or square to it. */
  private snapped = false;
  /** Naming the part's shadow: whether the next drag draws its line, and that line while it is held. */
  private aiming = false;
  private shadowDrag: ShadowDrag | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly ui: {
    detail: HTMLInputElement; detailValue: HTMLElement; count: HTMLElement; status: HTMLElement;
    kind: HTMLButtonElement; straighten: HTMLButtonElement; remove: HTMLButtonElement; reset: HTMLButtonElement;
    round: HTMLButtonElement; radius: HTMLInputElement;
    zoomOut: HTMLButtonElement; zoomFit: HTMLButtonElement; zoomIn: HTMLButtonElement;
    addCircle: HTMLButtonElement; addRect: HTMLButtonElement;
    /** The bar's two sets of tools: the outline's, and the picked well's (shown in their place). */
    pointTools: HTMLElement; wellTools: HTMLElement;
    /** The picked well's diameter or width (with its "Ø"), the "×" and length a rectangle adds, a rectangle's
     * angle (in the field it has to itself), its depth, and the switch that cuts it through the base instead. */
    wellSize: HTMLInputElement; wellSizeLabel: HTMLElement; wellBy: HTMLElement; wellSize2: HTMLInputElement;
    wellTurn: HTMLInputElement; wellTurnField: HTMLElement;
    wellDeeper: HTMLInputElement; wellThrough: HTMLButtonElement; wellRemove: HTMLButtonElement;
    /** In the top row: how much of the picked well's depth fits, when not all of it does. */
    wellNote: HTMLElement;
    /** The shadow trimmed off the trace: the button that arms the pane to name it, and what is shown only with a
     * trim or while the pane is armed: its length and direction, and the note for a trim that would leave nothing. */
    shadowTrim: HTMLButtonElement; shadowFields: HTMLElement; shadowMm: HTMLInputElement; shadowDeg: HTMLInputElement;
    shadowNote: HTMLElement;
    /** The controls over the top of the pane, which wrap onto more rows when it is narrow. */
    controls: HTMLElement;
  }, private readonly hooks: OutlineHooks) {
    this.ctx = canvas.getContext('2d')!;
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.cancel(e));
    canvas.addEventListener('lostpointercapture', (e) => this.cancel(e));
    canvas.addEventListener('dblclick', (e) => this.double(e));
    canvas.addEventListener('keydown', (e) => this.key(e));
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    ui.zoomOut.addEventListener('click', () => this.zoomTo(steppedZoom(this.zoom.k, -1)));
    ui.zoomIn.addEventListener('click', () => this.zoomTo(steppedZoom(this.zoom.k, 1)));
    ui.zoomFit.addEventListener('click', () => this.zoomTo(1));
    ui.addCircle.addEventListener('click', () => this.addWell('circle'));
    ui.addRect.addEventListener('click', () => this.addWell('rect'));
    ui.wellSize.addEventListener('change', () => this.sizeWell());
    ui.wellSize2.addEventListener('change', () => this.sizeWell());
    ui.wellTurn.addEventListener('change', () => this.turnWell());
    ui.wellDeeper.addEventListener('change', () => this.deepenWell());
    ui.wellThrough.addEventListener('click', () => this.switchThrough());
    ui.wellRemove.addEventListener('click', () => this.removeWell());
    ui.shadowTrim.addEventListener('click', () => this.aim(!this.aiming));
    ui.shadowMm.addEventListener('change', () => this.typeShadow());
    ui.shadowDeg.addEventListener('change', () => this.typeShadow());
    ui.detail.addEventListener('input', () => this.detail(false));
    ui.detail.addEventListener('change', () => this.detail(true));
    ui.kind.addEventListener('click', () => this.toggleSelected());
    ui.straighten.addEventListener('click', () => this.straightenSelected());
    ui.remove.addEventListener('click', () => this.removeSelected());
    ui.round.addEventListener('click', () => this.roundSelected());
    ui.reset.addEventListener('click', () => {
      if (!this.kit?.placement.path) return;
      this.path = null;
      this.fittedFor = '';
      this.selected = null;
      this.hooks.change(undefined, `${this.kit.label}: back to the traced outline.`);
    });
  }

  /** Show a part (null: none). An edit under way keeps its own path. */
  show(kit: OutlineKit | null): void {
    const key = kit ? `${kit.tool}/${kit.part.id}` : '';
    if (key !== (this.kit ? `${this.kit.tool}/${this.kit.part.id}` : '')) {
      this.selected = null;
      this.well = null;
      this.zoom = FITTED;
      // a pan still held belongs to the part that was shown: it ends here, so it cannot move this one's view
      if (this.pan && this.canvas.hasPointerCapture(this.pan.pointer)) this.canvas.releasePointerCapture(this.pan.pointer);
      this.pan = null;
      // and so does a well still held, so it cannot land on this part
      this.dropWellDrag();
      // and a shadow being named was the other part's
      this.aiming = false;
      this.dropShadowDrag();
    }
    this.kit = kit;
    if (kit && kit.sheetImage !== this.imageUrl) {
      this.imageUrl = kit.sheetImage;
      const img = new Image();
      img.onload = () => {
        if (this.image === img) this.draw();
      };
      img.src = kit.sheetImage;
      this.image = img;
    }
    if (!this.drag && !this.wellDrag) this.load(kit, key);
    // an undo or redo can leave fewer points than the selection's index, or fewer wells
    const n = this.path?.anchors.length ?? 0;
    if (this.selected && this.selected.i >= n) this.selected = null;
    if (this.well !== null && this.well >= this.wells.length) this.well = null;
    this.sync();
    this.draw();
  }

  /** The path to edit: a symmetric part's mirrored pair (its edited one, or one fitted to its half), else the edited
   * outline or one fitted to the whole trace. */
  private load(kit: OutlineKit | null, key: string): void {
    this.axis = this.half = this.halfTrace = null;
    this.wells = cleanWells(kit?.placement.wells);
    if (!kit) {
      this.path = null;
      return;
    }
    const pl = kit.placement;
    if (pl.sym && (!pl.path || pl.pathSym)) {
      const fit = this.fittedHalf(key);
      const half = pl.path ? halfFromFull(pl.path) : fit?.half ?? null;
      if (fit && half) {
        this.axis = kit.part.mirror;
        this.half = half;
        this.halfTrace = fit.ring;
        this.path = fullFromHalf(this.axis, half);
        return;
      }
      // said once per part, not on every refresh
      if (this.warnedFor !== key) {
        this.warnedFor = key;
        this.say(pl.path ? 'This outline can no longer be split at its mirror axis, so it is edited as a whole.'
          : 'This outline crosses its mirror axis more than twice, so it is edited as a whole.');
      }
    }
    // an outline edited as a mirrored pair is set aside while Symmetric is off: the trace is edited (and used)
    this.path = (pl.path && !(pl.pathSym && !pl.sym) ? pl.path : null) ?? this.fitted(key);
  }

  /** The traced symmetric outline's half fitted at the slider's tolerance (cached like `fitted`). */
  private fittedHalfFor = '';
  private fittedHalfValue: { half: BezierPath; ring: Ring } | null = null;
  private fittedHalfTrace: Ring | null = null;
  private fittedHalf(key: string): { half: BezierPath; ring: Ring } | null {
    const traced = this.kit!.part.traced;
    const k = `${key}@${this.tolerance}`;
    if (k !== this.fittedHalfFor || traced !== this.fittedHalfTrace) {
      this.fittedHalfValue = fitHalf(this.kit!.part.mirror, traced, this.tolerance);
      this.fittedHalfFor = k;
      this.fittedHalfTrace = traced;
    }
    return this.fittedHalfValue;
  }

  /** The outline fitted to the trace at the slider's tolerance (cached per part, trace and tolerance: the trace
   * changes with Symmetric). */
  private fittedTrace: Ring | null = null;
  private fittedPath: BezierPath | null = null;
  private fitted(key: string): BezierPath {
    const k = `${key}@${this.tolerance}`;
    const traced = this.kit!.part.traced;
    if (k !== this.fittedFor || !this.fittedPath || traced !== this.fittedTrace) {
      this.fittedPath = refit(traced, this.tolerance);
      this.fittedFor = k;
      this.fittedTrace = traced;
    }
    return this.fittedPath;
  }

  private say(text: string): void {
    this.ui.status.textContent = text;
  }

  /** Commit `next` as the part's outline; in symmetric editing, a new half (the outline is it and its mirror). */
  private commit(next: BezierPath | null, said: string, half?: BezierPath): void {
    if (this.axis && half) next = fullFromHalf(this.axis, half);
    if (!next || !isValid(next)) {
      this.say(next ? 'That would make the outline cross itself, so it was left as it was.' : said);
      this.draw();
      return;
    }
    if (this.axis && half) this.half = half;
    this.path = next;
    this.hooks.change(next, said, !!(this.axis && this.half));
    this.say(said);
    this.sync();
    this.draw();
  }

  // ---- the bar: detail slider, point count and buttons
  private detail(commit: boolean): void {
    if (!this.kit) return;
    this.tolerance = +this.ui.detail.value;
    this.ui.detailValue.textContent = `${this.tolerance.toFixed(2)} mm`;
    this.selected = null;
    const fit = this.axis ? fitHalf(this.axis, this.kit.part.traced, this.tolerance) : null;
    const whole = commit && !!this.axis && !fit;
    // the half can't be fitted at this tolerance: the outline is refitted and edited as a whole from now on
    if (whole) this.axis = this.half = this.halfTrace = null;
    const next = fit ? fullFromHalf(this.axis!, fit.half) : refit(this.kit.part.traced, this.tolerance);
    if (commit) {
      if (fit) this.halfTrace = fit.ring;
      this.commit(next, `Refitted within ${this.tolerance.toFixed(2)} mm of the trace: ${next.anchors.length} points.`
        + (whole ? ' At this detail it can\'t be split at its mirror axis, so it is edited as a whole.' : ''), fit?.half);
    } else {
      this.path = next;
      if (fit) this.half = fit.half;
      this.sync();
      this.draw();
    }
  }

  private sync(): void {
    const p = this.path;
    const sel = this.selected;
    this.ui.count.textContent = p ? `${p.anchors.length} points` : '';
    const point = sel && sel.kind !== 'line' ? p?.anchors[sel.i] : undefined;
    this.ui.kind.disabled = !point;
    this.ui.kind.textContent = point?.kind === 'smooth' ? 'Make corner' : 'Make smooth';
    this.ui.straighten.disabled = !sel;
    this.ui.remove.disabled = !point || (p?.anchors.length ?? 0) <= 3;
    this.ui.reset.disabled = !this.kit?.placement.path;
    this.ui.round.disabled = point?.kind !== 'corner';
    this.ui.detail.disabled = !this.kit;
    this.ui.addCircle.disabled = this.ui.addRect.disabled = !this.kit || !p || this.wells.length >= MAX_WELLS;
    this.syncWell(false);
    this.syncShadow(false);
  }

  /** The bar's tools: the picked well's size and depth (the depth off while the well goes through the base), or
   * the outline's when none is picked, and the note on that depth. A field being typed in keeps what is typed
   * unless `force`. A control that goes out of sight while it has the focus hands the focus to the canvas. */
  private syncWell(force: boolean): void {
    const { pointTools, wellTools, wellSize, wellSizeLabel, wellBy, wellSize2, wellTurn, wellTurnField, wellDeeper, wellThrough } = this.ui;
    const w = this.kit && this.well !== null ? this.wells[this.well] : undefined;
    const focused = [pointTools, wellTools].find((el) => el.contains(document.activeElement));
    pointTools.hidden = !!w;
    wellTools.hidden = !w;
    if (focused?.hidden) this.canvas.focus({ preventScroll: true });
    this.syncNote();
    if (!w) return;
    const show = (el: HTMLInputElement, v: number) => showIn(el, v, force);
    const round = w.kind === 'circle';
    wellSizeLabel.hidden = !round;
    wellBy.hidden = wellSize2.hidden = round;
    wellSize.setAttribute('aria-label', round ? 'Well diameter in mm' : 'Well width in mm');
    show(wellSize, round ? w.d : w.w);
    if (!round) show(wellSize2, w.h);
    wellTurnField.hidden = round;
    if (!round) show(wellTurn, rotOf(w));
    show(wellDeeper, w.deeper);
    wellDeeper.disabled = !!w.through;
    wellThrough.setAttribute('aria-pressed', String(!!w.through));
  }

  /** The note in the top row: how much of the picked well's depth fits, when the bin has no room for all of it. */
  private syncNote(): void {
    const w = this.kit && this.well !== null ? this.wells[this.well] : undefined;
    const fit = w ? this.wellFit(w) : null;
    const { wellNote } = this.ui;
    wellNote.hidden = !fit;
    wellNote.textContent = fit?.short ?? '';
    wellNote.title = fit?.full ?? '';
  }

  /** What to say when the bin has no room for all of a well's depth under the part's pocket; null when it has,
   * and for a well through the base, which needs none. */
  private wellFit(w: Well): { short: string; full: string } | null {
    const room = wellRoom(this.kit!.maxDepth, this.kit!.placement.depth);
    if (w.through || w.deeper <= room + 1e-9) return null;
    return room > 0
      ? { short: `Only ${trim(room)} mm fits`, full: `Only ${trim(room)} mm fits under this pocket. Raise Height or lower Depth.` }
      : { short: 'No room under this pocket', full: 'This pocket is as deep as the bin allows, so the well is not cut. Raise Height or lower Depth.' };
  }

  // ---- zoom
  /** Magnify the view to `k`, keeping the part point `at` (default: the pane's middle) where it is. */
  private zoomTo(k: number, at: Vec2 = this.zoom.centre): void {
    this.zoom = zoomAbout(this.zoom, at, k);
    this.draw();
  }

  private wheel(e: WheelEvent): void {
    if (!this.path) return;
    e.preventDefault();
    if (this.drag || this.pan || this.wellDrag || this.shadowDrag) return;
    this.zoomTo(this.zoom.k * wheelFactor(e.deltaY, e.deltaMode, e.ctrlKey), this.toPart(e));
  }

  /** The zoom buttons: the percentage, and which of them the magnification leaves in use. One that goes out of
   * use while it has the focus hands the focus to the canvas. */
  private syncZoom(): void {
    const { zoomOut, zoomFit, zoomIn } = this.ui;
    const on = !!this.kit && !!this.path;
    const k = this.zoom.k;
    const pct = `${Math.round(k * 100)}%`;
    zoomFit.textContent = pct;
    zoomFit.setAttribute('aria-label', `Zoom ${pct}. Fit to pane`);
    const focused = [zoomOut, zoomFit, zoomIn].find((b) => b === document.activeElement);
    zoomOut.disabled = zoomFit.disabled = !on || k <= 1;
    zoomIn.disabled = !on || k >= MAX_ZOOM;
    if (focused?.disabled) this.canvas.focus({ preventScroll: true });
  }

  // ---- wells
  /** Commit `next` as the part's wells. */
  private commitWells(next: Well[], said: string): void {
    this.wells = next;
    this.hooks.wells(next, said);
    this.say(said);
    this.sync();
    this.draw();
  }

  /** A well of `kind` added at the middle of the view and picked; the canvas takes the focus, so keys act on it. */
  private addWell(kind: Well['kind']): void {
    if (!this.kit || !this.path || this.wells.length >= MAX_WELLS) return;
    const w = newWell(kind, this.zoom.centre, bounds(this.kit.part.pocket), this.wells);
    this.selected = null;
    this.well = this.wells.length;
    this.canvas.focus({ preventScroll: true });
    this.commitWells([...this.wells, w], `${kind === 'circle' ? 'Circle' : 'Rectangle'} well added: ${sizeOf(w)}, ${trim(w.deeper)} mm deeper.`);
  }

  /** Commit a change to the picked well. */
  private editWell(edit: (w: Well) => Well, said: (w: Well, i: number) => string): void {
    const i = this.well;
    const w = i === null ? undefined : this.wells[i];
    if (i === null || !w || !this.kit) return;
    const next = edit(w);
    // an edit that leaves the well as it was is no step to undo
    if (sameWell(next, w)) return;
    this.commitWells(this.wells.map((q, k) => (k === i ? next : q)), said(next, i));
  }

  /** The size fields were changed: the picked well takes them, and they show what it kept. */
  private sizeWell(): void {
    this.editWell((w) => sizedWell(w, typed(this.ui.wellSize), typed(this.ui.wellSize2)), (w, i) => `Well ${i + 1}: ${sizeOf(w)}.`);
    this.syncWell(true);
  }

  /** The angle field was changed: the picked rectangle takes it, and the field shows what it kept. */
  private turnWell(): void {
    this.editWell((w) => turnedWell(w, typed(this.ui.wellTurn)), (w, i) => `Well ${i + 1} turned to ${trim(rotOf(w))}°.`);
    this.syncWell(true);
  }

  /** What a change to the picked well's depth is reported as: the depth, and what of it does not fit. */
  private saidDepth(w: Well, i: number): string {
    const fit = this.wellFit(w);
    return `Well ${i + 1}: ${depthOf(w)}.${fit ? ` ${fit.full}` : ''}`;
  }

  private deepenWell(): void {
    this.editWell((w) => deepenedWell(w, typed(this.ui.wellDeeper)), (w, i) => this.saidDepth(w, i));
    this.syncWell(true);
  }

  /** The picked well goes through the base, or back to its own floor. */
  private switchThrough(): void {
    this.editWell((w) => throughWell(w, !w.through), (w, i) => this.saidDepth(w, i));
    this.syncWell(true);
  }

  private removeWell(): void {
    const i = this.well;
    if (i === null || !this.wells[i]) return;
    this.well = null;
    this.commitWells(this.wells.filter((_, k) => k !== i), `Well ${i + 1} removed.`);
  }

  /** The well under `at` (part mm), or the picked well's grip there. */
  private wellAt(at: Vec2): { i: number; grip: number | null } | null {
    return hitWell(this.wells, at, this.well, (HIT_HANDLE * this.xf.dpr) / this.xf.s);
  }

  /** The line wells snap to, drawn while one is picked: the mirror axis the outline is edited about, else the
   * axis the part snaps by in the Layout pane (its mirror axis when it is symmetric enough, else an upright line
   * through the same centre). */
  private guide(): Axis | null {
    const part = this.kit?.part;
    if (this.axis || !part) return this.axis;
    return part.symmetryScore >= AXIS_SCORE ? part.mirror : { deg: part.axisDeg, offset: 0, centre: part.mirror.centre };
  }

  /** The picked well's turn handle (part mm): null unless a rectangle is picked. */
  private turnHandle(): Vec2 | null {
    const w = this.well === null ? undefined : this.wells[this.well];
    return w ? wellTurnHandle(w, (TURN_GAP * this.xf.dpr) / this.xf.s) : null;
  }

  /** The picked well's turn handle as drawn: where it is, and the middle of the well's edge its stem starts from.
   * While it is dragged past a quarter turn the well's angle folds back, and the handle stays on the pointer's
   * side of the well. */
  private turnHandleShown(): { at: Vec2; from: Vec2 } | null {
    const w = this.well === null ? undefined : this.wells[this.well];
    const at = this.turnHandle();
    const from = w && wellTurnHandle(w, 0);
    if (!w || !at || !from) return null;
    const wd = this.wellDrag;
    const across = wd?.grip === 'turn' && (at[0] - w.x) * (wd.at[0] - w.x) + (at[1] - w.y) * (wd.at[1] - w.y) < 0;
    const flip = (q: Vec2): Vec2 => (across ? [2 * w.x - q[0], 2 * w.y - q[1]] : q);
    return { at: flip(at), from: flip(from) };
  }

  /** Whether `at` (part mm) is on the picked well's turn handle. */
  private onTurnHandle(at: Vec2): boolean {
    const h = this.turnHandle();
    return !!h && (Math.hypot(at[0] - h[0], at[1] - h[1]) * this.xf.s) / this.xf.dpr <= TURN_HIT;
  }

  /** The well a drag holds, as the drag leaves it with the pointer where it is: moved, resized or turned. Unless
   * `free`, a moved well's middle lands on the centre line when it comes near, and a turned one lies along the
   * line or square to it when it comes near that; `snapped` says whether it is held so. */
  private draggedWell(wd: WellDrag, free: boolean): Well {
    const w = wd.start[wd.i]!;
    const guide = this.guide();
    this.snapped = false;
    if (wd.grip === 'turn') {
      const angle = (q: Vec2) => (Math.atan2(q[1] - w.y, q[0] - w.x) * 180) / Math.PI;
      const s = snapRot(rotOf(w) + angle(wd.at) - angle(wd.from), -(guide?.deg ?? 0), wd.held, free);
      wd.held = s.snapped;
      this.snapped = s.snapped !== null;
      return turnedWell(w, s.rot);
    }
    if (wd.grip !== null) return resizeWell(w, wd.grip, wd.at);
    const to: Vec2 = [w.x + wd.at[0] - wd.from[0], w.y + wd.at[1] - wd.from[1]];
    const on = guide && !free ? ontoAxis(guide, to) : null;
    const near = !!on && (Math.hypot(on[0] - to[0], on[1] - to[1]) * this.xf.s) / this.xf.dpr <= SNAP_LINE;
    const next = moveWell(w, near ? on! : to, bounds(this.kit!.part.pocket));
    // a well the pocket's box keeps off the line is not on it
    this.snapped = near && Math.hypot(next.x - on![0], next.y - on![1]) < 0.01;
    return next;
  }

  /** Let go of a well still held, without committing where it was dragged to. */
  private dropWellDrag(): void {
    const d = this.wellDrag;
    if (!d) return;
    this.wellDrag = null;
    this.snapped = false;
    if (this.canvas.hasPointerCapture(d.pointer)) this.canvas.releasePointerCapture(d.pointer);
  }

  // ---- the shadow trimmed off the trace
  /** The shadow trimmed off the shown part's trace, if any. */
  private shadow(): Shadow | null {
    return cleanShadow(this.kit?.placement.shadow);
  }

  /** How many times the size it has in its photo the shown part is: a shadow's length is the photo's. */
  private photoScale(): number {
    const kit = this.kit;
    return kit ? lengthScale(kit.part.tracedLength, kit.placement.realLength) : 1;
  }

  /** The shadow's controls: which are in use, its length and direction (no length without one), whether the pane
   * is armed to name it, and the note for a trim that would leave nothing of the trace. The fields are out of the
   * way while there is no trim and none is being named; one that goes while it has the focus hands the focus to
   * the canvas. */
  private syncShadow(force: boolean): void {
    const { shadowTrim, shadowFields, shadowMm, shadowDeg, shadowNote } = this.ui;
    const on = !!this.kit && !!this.path;
    const s = this.shadow();
    const focused = shadowFields.contains(document.activeElement);
    shadowFields.hidden = !s && !this.aiming;
    if (focused && shadowFields.hidden) this.canvas.focus({ preventScroll: true });
    showIn(shadowMm, s?.mm ?? 0, force);
    showIn(shadowDeg, s?.deg ?? 0, force);
    shadowTrim.disabled = shadowMm.disabled = !on;
    shadowDeg.disabled = !on || !s;
    shadowTrim.setAttribute('aria-pressed', String(this.aiming));
    shadowNote.hidden = !s || this.kit?.part.trimmed !== false;
    this.canvas.classList.toggle('aiming', this.aiming);
  }

  /** Arm the pane, so that the next drag names the part's shadow, or let go of it again. The canvas takes the
   * focus, so Escape lets go. */
  private aim(on: boolean): void {
    if (on && (!this.kit || !this.path)) return;
    this.aiming = on;
    this.dropShadowDrag();
    if (on) {
      this.selected = null;
      this.well = null;
      this.canvas.focus({ preventScroll: true });
    }
    this.say(on ? 'Drag from the tool\'s edge to the edge of its shadow. Zoom in first for a finer aim. Escape cancels.' : '');
    this.sync();
    this.draw();
  }

  /** Commit `next` as the shadow trimmed off the part's trace (null: none), which names it: the pane is no longer
   * armed. The outline goes back to the trace, which is the trimmed one once it is made. */
  private commitShadow(next: Shadow | null): void {
    const kit = this.kit;
    const now = this.shadow();
    // a change that leaves the shadow as it was is no step to undo
    if (kit && (next?.mm !== now?.mm || next?.deg !== now?.deg)) {
      const said = `${kit.label}: ${next ? `shadow trimmed, ${trim(next.mm)} mm at ${next.deg}°` : 'shadow trim removed'}.`
        + (kit.placement.path ? ' The outline is back to the trace.' : '');
      this.selected = null;
      this.aiming = false;
      this.hooks.shadow(next ?? undefined, said);
      this.say(said);
    }
    this.sync();
    this.draw();
  }

  /** The fields were changed: the shadow takes them (an empty field keeps its value, and no length is no shadow),
   * and they show what was kept. */
  private typeShadow(): void {
    const now = this.shadow();
    const mm = typed(this.ui.shadowMm), deg = typed(this.ui.shadowDeg);
    this.commitShadow(cleanShadow({ mm: Number.isNaN(mm) ? now?.mm ?? 0 : mm, deg: Number.isNaN(deg) ? now?.deg ?? 0 : deg }));
    this.syncShadow(true);
  }

  /** Let go of a shadow's line still held, without committing it; the fields show the part's shadow again. */
  private dropShadowDrag(): void {
    const d = this.shadowDrag;
    if (!d) return;
    this.shadowDrag = null;
    if (this.canvas.hasPointerCapture(d.pointer)) this.canvas.releasePointerCapture(d.pointer);
    this.syncShadow(true);
  }

  // ---- edits on the selection (buttons and keys)
  private pointIndex(): number | null {
    return this.selected && this.selected.kind !== 'line' ? this.selected.i : null;
  }

  private toggleSelected(): void {
    const i = this.pointIndex();
    if (i === null || !this.path) return;
    if (this.axis && this.half) {
      const half = mirrorToggle(this.axis, this.half, i);
      this.commit(null, `Point ${i + 1} is now ${fullFromHalf(this.axis, half).anchors[i]!.kind}.`, half);
      return;
    }
    const next = toggleKind(this.path, i);
    this.commit(next, `Point ${i + 1} is now ${next.anchors[i]!.kind}.`);
  }

  /** Straighten the selected segment, or the one after the selected point. */
  private straightenSelected(): void {
    if (!this.selected || !this.path) return;
    const i = this.selected.i;
    if (this.axis && this.half) this.commit(null, `Segment ${i + 1} is straight.`, mirrorStraighten(this.axis, this.half, i));
    else this.commit(straightenSegment(this.path, i), `Segment ${i + 1} is straight.`);
  }

  private roundSelected(): void {
    const i = this.pointIndex();
    if (i === null || !this.path || this.path.anchors[i]!.kind !== 'corner') return;
    const r = Math.min(20, Math.max(0.5, +this.ui.radius.value || 2));
    const m = this.axis && this.half ? mirrorRound(this.axis, this.half, i, r) : null;
    const { path: next, radius } = m ? { path: null, radius: m.radius } : roundCorner(this.path, i, r);
    if (!radius) {
      this.say(m ? `Point ${i + 1} is on the mirror axis or barely turns, so it isn't rounded.` : `Point ${i + 1} barely turns, so there is no corner to round.`);
      return;
    }
    this.selected = null;
    const used = +radius.toFixed(2);
    this.commit(next, used < r - 0.005 ? `Point ${i + 1} rounded to ${used} mm, as much as its sides allow.` : `Point ${i + 1} rounded to ${r} mm.`, m?.half);
  }

  /** A point added on the selected segment where it was picked, or halfway along the one after the selected
   * point; the shape doesn't change. */
  private addPoint(): void {
    const sel = this.selected;
    if (!sel || !this.path) {
      this.say('Pick a point or a stretch of the outline first, or double-click the outline where a point should go.');
      return;
    }
    this.insertAt(sel.i, sel.kind === 'line' ? sel.t : 0.5);
  }

  /** A point added on segment i at t (and its mirror, in symmetric editing), then selected. */
  private insertAt(i: number, t: number): void {
    if (!this.path) return;
    if (this.axis && this.half) {
      const { half, index } = mirrorInsert(this.axis, this.half, i, t);
      this.selected = { kind: 'point', i: index };
      this.commit(null, `Point added, and its mirror: ${2 * half.anchors.length - 2} points.`, half);
      return;
    }
    const { path, index } = insertAnchor(this.path, i, t);
    this.selected = { kind: 'point', i: index };
    this.commit(path, `Point added: ${path.anchors.length} points.`);
  }

  private removeSelected(): void {
    const i = this.pointIndex();
    if (i === null || !this.path || !this.kit) return;
    if (this.path.anchors.length <= 3) {
      this.say('An outline needs at least three points.');
      return;
    }
    if (this.axis && this.half && this.halfTrace) {
      const half = mirrorDelete(this.axis, this.half, i, this.halfTrace);
      if (!half) {
        const { j } = mapAnchor(this.half.anchors.length, i);
        this.say(j === 0 || j === this.half.anchors.length - 1 ? 'The points on the mirror axis stay; drag one along the axis to move it.'
          : 'Each half needs at least one point between the two on the mirror axis.');
        return;
      }
      this.selected = null;
      this.commit(null, `Point ${i + 1} and its mirror removed; the outline was refitted to the trace there.`, half);
      return;
    }
    this.selected = null;
    this.commit(deleteAnchor(this.path, i, this.kit.part.traced), `Point ${i + 1} removed; the outline was refitted to the trace there.`);
  }

  // ---- keyboard
  private key(e: KeyboardEvent): void {
    const p = this.path;
    if (!p) return;
    // while a well is held, keys wait: one that changed the wells would leave the drag holding a well that is gone
    if (this.wellDrag) {
      e.preventDefault();
      return;
    }
    // and while a shadow's line is held, so it is let go on the part and in the view it was begun in
    if (this.shadowDrag) {
      e.preventDefault();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const n = p.anchors.length;
    const i = this.pointIndex();
    const wi = this.well;
    if (mod && e.key.toLowerCase() === 'z') {
      this.hooks.undo(e.shiftKey);
    } else if (mod) {
      return;
    } else if (e.key === 'Tab') {
      // step through the points and then the wells, then let focus move on
      const m = this.wells.length;
      const from = i ?? (wi === null ? null : n + wi);
      const j = from === null ? (e.shiftKey ? n + m - 1 : 0) : from + (e.shiftKey ? -1 : 1);
      if (j < 0 || j >= n + m) return;
      const w = this.wells[j - n];
      this.selected = w ? null : { kind: 'point', i: j };
      this.well = w ? j - n : null;
      // a zoomed view follows what is picked, so it is never picked out of sight
      if (this.zoom.k > 1) this.zoom = { ...this.zoom, centre: w ? [w.x, w.y] : p.anchors[j]!.p };
      this.say(w ? `Well ${j - n + 1} of ${m}: ${describe(w)}.` : `Point ${j + 1} of ${n}, ${p.anchors[j]!.kind}.`);
      this.sync();
      this.draw();
    } else if (e.key === 'Escape' && this.aiming) {
      this.aim(false);
    } else if (e.key === 'Escape') {
      if (!this.selected && this.well === null) return;
      this.selected = null;
      this.well = null;
      this.sync();
      this.draw();
    } else if (e.key.startsWith('Arrow') && (i !== null || wi !== null)) {
      const d = e.shiftKey ? 1 : 0.1;
      const [dx, dy] = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key] ?? [0, 0];
      if (i === null) {
        this.editWell((w) => moveWell(w, [w.x + dx!, w.y + dy!], bounds(this.kit!.part.pocket)), (_w, k) => `Well ${k + 1} moved.`);
      } else {
        const a = p.anchors[i]!.p;
        const to: Vec2 = [a[0] + dx!, a[1] + dy!];
        if (this.axis && this.half) this.commit(null, `Point ${i + 1} moved.`, mirrorMoveAnchor(this.axis, this.half, i, to, false));
        else this.commit(moveAnchor(p, i, to, false), `Point ${i + 1} moved.`);
      }
    } else if ((e.key === 'Delete' || e.key === 'Backspace' || e.key === 'd' || e.key === 'D') && (i !== null || wi !== null)) {
      if (i === null) this.removeWell();
      else this.removeSelected();
    } else if (e.key === 'a' || e.key === 'A') {
      this.addPoint();
    } else if (e.key === '-' || e.key === '_' || e.key === '=' || e.key === '+') {
      // less detail (a looser fit, fewer points) or more
      const el = this.ui.detail;
      const step = +el.step || 0.05;
      const v = Math.min(+el.max, Math.max(+el.min, +el.value + (e.key === '-' || e.key === '_' ? step : -step)));
      if (v === +el.value) return;
      el.value = String(+v.toFixed(2));
      this.detail(true);
    } else if (e.key === 'c' || e.key === 'C') {
      this.toggleSelected();
    } else if (e.key === 's' || e.key === 'S') {
      this.straightenSelected();
    } else if (e.key === 'r' || e.key === 'R') {
      this.roundSelected();
    } else {
      return;
    }
    e.preventDefault();
  }

  // ---- pointer
  private toScreen([x, y]: Vec2): Vec2 {
    return [this.xf.ox + x * this.xf.s, this.xf.oy + y * this.xf.s];
  }

  private toPart(e: { clientX: number; clientY: number }): Vec2 {
    const r = this.canvas.getBoundingClientRect();
    const sx = (e.clientX - r.left) * this.xf.dpr, sy = (e.clientY - r.top) * this.xf.dpr;
    return [(sx - this.xf.ox) / this.xf.s, (sy - this.xf.oy) / this.xf.s];
  }

  /** What is under `at` (part mm): the selected point's handles first, then points, then the outline. */
  private pick(at: Vec2): Pick | null {
    const p = this.path;
    if (!p) return null;
    const px = (mm: number) => (mm * this.xf.s) / this.xf.dpr;
    const d = (a: Vec2) => px(Math.hypot(a[0] - at[0], a[1] - at[1]));
    const i = this.pointIndex();
    if (i !== null) {
      const a = p.anchors[i]!;
      for (const side of ['in', 'out'] as const) {
        const h = side === 'in' ? a.hin : a.hout;
        if (Math.hypot(h[0], h[1]) > 1e-9 && d([a.p[0] + h[0], a.p[1] + h[1]]) <= HIT_HANDLE) return { kind: 'handle', i, side };
      }
    }
    let best: Pick | null = null, bestD = HIT_POINT;
    p.anchors.forEach((a, k) => {
      if (d(a.p) <= bestD) { bestD = d(a.p); best = { kind: 'point', i: k }; }
    });
    if (best) return best;
    const r = nearest(p, at, 24);
    return px(r.dist) <= HIT_LINE ? { kind: 'line', i: r.seg, t: r.t } : null;
  }

  private down(e: PointerEvent): void {
    if (this.drag || this.pan || this.wellDrag || this.shadowDrag || !e.isPrimary || e.button !== 0 || !this.path) return;
    e.preventDefault();
    this.canvas.focus({ preventScroll: true });
    const at = this.toPart(e);
    // while the pane is armed to name a shadow, a press anywhere begins its line
    if (this.aiming) {
      this.shadowDrag = { pointer: e.pointerId, from: at, to: at };
      this.canvas.setPointerCapture(e.pointerId);
      this.draw();
      return;
    }
    // the picked well's turn handle and grips come before the outline, a well's body after it
    const well = this.onTurnHandle(at) ? { i: this.well!, grip: 'turn' as const } : this.wellAt(at);
    const hit = well && well.grip !== null ? null : this.pick(at);
    if (!hit && well) {
      this.selected = null;
      this.well = well.i;
      this.wellDrag = { pointer: e.pointerId, i: well.i, grip: well.grip, start: this.wells, from: at, at, moved: false, held: null };
      this.canvas.setPointerCapture(e.pointerId);
      this.sync();
      this.draw();
      return;
    }
    if (!hit) {
      this.pan = { pointer: e.pointerId, from: [e.clientX, e.clientY], start: this.zoom, moved: false };
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }
    this.well = null;
    if (hit.kind !== 'handle') this.selected = hit.kind === 'line' ? { ...hit } : hit;
    this.drag = { pointer: e.pointerId, pick: hit, start: this.path, startHalf: this.half, from: at, moved: false };
    this.canvas.setPointerCapture(e.pointerId);
    this.sync();
    this.draw();
  }

  private move(e: PointerEvent): void {
    const pan = this.pan;
    if (pan && e.pointerId === pan.pointer) {
      const dx = e.clientX - pan.from[0], dy = e.clientY - pan.from[1];
      if (!pan.moved && Math.hypot(dx, dy) < 2) return;
      pan.moved = true;
      const mm = this.xf.dpr / this.xf.s;
      this.zoom = panned(pan.start, [dx * mm, dy * mm]);
      this.draw();
      return;
    }
    const sd = this.shadowDrag;
    if (sd && e.pointerId === sd.pointer) {
      sd.to = this.toPart(e);
      // the fields give the line's length and direction while it is held, and so does the status
      const s = shadowAlong(sd.from, sd.to, this.photoScale());
      showIn(this.ui.shadowMm, s?.mm ?? 0, true);
      showIn(this.ui.shadowDeg, s?.deg ?? 0, true);
      this.say(s ? `Shadow: ${trim(s.mm)} mm at ${s.deg}°.` : '');
      this.draw();
      return;
    }
    const wd = this.wellDrag;
    if (wd && e.pointerId === wd.pointer) {
      const to = this.toPart(e);
      if (!wd.moved && Math.hypot(to[0] - wd.from[0], to[1] - wd.from[1]) * this.xf.s / this.xf.dpr < 2) return;
      wd.moved = true;
      wd.at = to;
      const next = this.draggedWell(wd, e.altKey);
      this.wells = wd.start.map((q, k) => (k === wd.i ? next : q));
      this.draw();
      return;
    }
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    const at = this.toPart(e);
    if (!d.moved && Math.hypot(at[0] - d.from[0], at[1] - d.from[1]) * this.xf.s / this.xf.dpr < 2) return;
    d.moved = true;
    const pk = d.pick;
    const s = d.start;
    const to: Vec2 = pk.kind === 'point' ? [s.anchors[pk.i]!.p[0] + at[0] - d.from[0], s.anchors[pk.i]!.p[1] + at[1] - d.from[1]] : at;
    if (this.axis && d.startHalf) {
      const h = d.startHalf;
      this.half = pk.kind === 'point' ? mirrorMoveAnchor(this.axis, h, pk.i, to, !e.altKey)
        : pk.kind === 'handle' ? mirrorMoveHandle(this.axis, h, pk.i, pk.side, to, e.altKey)
          : mirrorBend(this.axis, h, pk.i, pk.t, to);
      this.path = fullFromHalf(this.axis, this.half);
    } else {
      this.path = pk.kind === 'point' ? moveAnchor(s, pk.i, to, !e.altKey)
        : pk.kind === 'handle' ? moveHandle(s, pk.i, pk.side, to, e.altKey)
          : bendSegment(s, pk.i, pk.t, to);
    }
    this.invalid = !isValid(this.path);
    this.say(this.invalid ? 'The outline would cross itself; let go to put it back.' : '');
    this.draw();
  }

  private up(e: PointerEvent): void {
    const pan = this.pan;
    if (pan && e.pointerId === pan.pointer) {
      this.pan = null;
      if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
      if (!pan.moved) {
        // a click on an empty spot
        this.selected = null;
        this.well = null;
        this.sync();
        this.draw();
      }
      return;
    }
    const sd = this.shadowDrag;
    if (sd && e.pointerId === sd.pointer) {
      this.dropShadowDrag();
      const s = shadowAlong(sd.from, this.toPart(e), this.photoScale());
      if (!s) {
        // a press that never moved, or barely: the pane stays armed for another go
        this.say('That is too short to be a shadow. Drag from the tool\'s edge to the edge of its shadow.');
        this.draw();
        return;
      }
      // a line the same as the part's shadow changes nothing, and still ends the naming
      this.aiming = false;
      this.commitShadow(s);
      return;
    }
    const wd = this.wellDrag;
    if (wd && e.pointerId === wd.pointer) {
      const onLine = this.snapped;
      this.dropWellDrag();
      // a press that never moved only picked the well, and a drag back to where it began changed nothing
      const now = this.wells[wd.i]!;
      const said = wd.grip === 'turn' ? `Well ${wd.i + 1} turned to ${trim(rotOf(now))}°${wd.held === null ? '' : `, ${wd.held % 180 === 0 ? 'along' : 'square to'} the centre line`}.`
        : wd.grip === null ? `Well ${wd.i + 1} moved${onLine ? ' onto the centre line' : ''}.` : `Well ${wd.i + 1}: ${sizeOf(now)}.`;
      if (wd.moved && !sameWell(now, wd.start[wd.i]!)) this.commitWells(this.wells, said);
      else this.draw();
      return;
    }
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    this.drag = null;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    const next = this.path!;
    const nextHalf = this.half;
    const bad = this.invalid;
    this.invalid = false;
    if (!d.moved) {
      this.draw();
      return;
    }
    this.path = d.start;
    this.half = d.startHalf;
    if (bad) {
      this.say('The outline would have crossed itself, so it was put back.');
      this.draw();
      return;
    }
    const pk = d.pick;
    this.commit(next, pk.kind === 'point' ? `Point ${pk.i + 1} moved.` : pk.kind === 'handle' ? `Point ${pk.i + 1}'s curve changed.` : `Segment ${pk.i + 1} bent.`,
      this.axis ? nextHalf ?? undefined : undefined);
  }

  private cancel(e: PointerEvent): void {
    const pan = this.pan;
    if (pan && e.pointerId === pan.pointer) {
      this.pan = null;
      this.zoom = pan.start;
      this.draw();
      return;
    }
    const wd = this.wellDrag;
    if (wd && e.pointerId === wd.pointer) {
      this.wellDrag = null;
      this.snapped = false;
      this.wells = wd.start;
      this.draw();
      return;
    }
    const sd = this.shadowDrag;
    if (sd && e.pointerId === sd.pointer) {
      this.shadowDrag = null;
      this.syncShadow(true);
      this.draw();
      return;
    }
    const d = this.drag;
    if (!d || e.pointerId !== d.pointer) return;
    this.drag = null;
    this.invalid = false;
    this.path = d.start;
    this.half = d.startHalf;
    this.draw();
  }

  private double(e: MouseEvent): void {
    // while the pane is armed to name a shadow, presses are its line's
    if (!this.path || this.aiming) return;
    const at = this.toPart(e);
    // as for a press, the picked well's turn handle and grips come before the outline, and a well's body after it
    if (this.onTurnHandle(at)) return;
    const well = this.wellAt(at);
    if (well && well.grip !== null) return;
    const hit = this.pick(at);
    if (hit?.kind === 'point') {
      this.selected = hit;
      this.well = null;
      this.toggleSelected();
    } else if (hit?.kind === 'line') {
      const c = segment(this.path, hit.i);
      this.well = null;
      this.insertAt(hit.i, nearestOnCubic(c, at).t);
    } else if (!hit && !well) {
      // an empty spot: back to the fitted view
      this.zoomTo(1);
    }
  }

  // ---- drawing
  draw(): void {
    const { canvas, ctx } = this;
    const r = canvas.parentElement!.getBoundingClientRect();
    const dpr = devicePixelRatio;
    canvas.width = r.width * dpr;
    canvas.height = r.height * dpr;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const kit = this.kit, path = this.path;
    if (!kit || !path) {
      canvas.dataset.points = canvas.dataset.wells = '[]';
      canvas.dataset.well = canvas.dataset.shadow = '';
      canvas.dataset.aiming = 'false';
      this.syncZoom();
      return;
    }
    // fit the trace and the pocket to the pane, leaving room for the bar
    const pts: Ring = [...kit.part.traced, ...kit.part.pocket, ...path.anchors.map((a) => a.p)];
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    // the room at the top is the controls' own, with a gap: 96 px for one row of them (and while the pane is hidden)
    const pad = 36 * dpr, bottom = 112 * dpr, top = Math.max(96, this.ui.controls.getBoundingClientRect().bottom - r.top + 16) * dpr;
    if (!this.drag && !this.wellDrag) {
      const fit = Math.max(1e-6, Math.min((W - 2 * pad) / (x1 - x0 || 1), (H - top - bottom) / (y1 - y0 || 1)));
      // magnified about the zoom's middle, which sits at the middle of that room; at 100% this is the fitted view
      this.zoom = clampZoom(this.zoom, { xmin: x0, ymin: y0, xmax: x1, ymax: y1 });
      const s = fit * this.zoom.k, [cx, cy] = this.zoom.centre;
      this.xf = { s, ox: W / 2 - cx * s, oy: top + (H - top - bottom) / 2 - cy * s, dpr };
    }
    this.syncZoom();
    const { s, ox, oy } = this.xf;
    const cs = getComputedStyle(document.documentElement);
    const cTool = cs.getPropertyValue('--trace-tool').trim() || '#0a84ff';
    const cPocket = cs.getPropertyValue('--trace-pocket').trim() || '#ff3b30';
    const line = (P: Ring, close = true) => {
      ctx.beginPath();
      P.forEach(([x, y], k) => (k ? ctx.lineTo(ox + x * s, oy + y * s) : ctx.moveTo(ox + x * s, oy + y * s)));
      if (close) ctx.closePath();
    };
    // the photo, mapped from sheet mm into the part frame
    const img = this.image;
    if (img.complete && img.naturalWidth) {
      const [[a, b, c], [d, e, f]] = kit.part.measure.up2sheet;
      const det = a * e - b * d;
      // part = M^-1 (sheet - t); sheet = box origin + image px * (box size / image size)
      const [bx0, by0, bx1, by1] = kit.sheetBox;
      const kx = (bx1 - bx0) / img.naturalWidth, ky = (by1 - by0) / img.naturalHeight;
      const ia = e / det, ib = -b / det, id = -d / det, ie = a / det;
      const tx = -(ia * c + ib * f), ty = -(id * c + ie * f);
      ctx.save();
      ctx.globalAlpha = 0.5;
      // screen = s * (Minv * (k * px + box0) + t') + o
      ctx.setTransform(s * ia * kx, s * id * kx, s * ib * ky, s * ie * ky,
        ox + s * (ia * bx0 + ib * by0 + tx), oy + s * (id * bx0 + ie * by0 + ty));
      ctx.drawImage(img, 0, 0);
      ctx.restore();
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // the pocket (as last built) and the trace
    line(kit.part.pocket);
    ctx.fillStyle = 'rgba(255,59,48,.08)';
    ctx.fill();
    ctx.lineWidth = 1 * dpr;
    ctx.strokeStyle = cPocket;
    ctx.globalAlpha = 0.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
    line(kit.part.traced);
    ctx.setLineDash([4 * dpr, 3 * dpr]);
    ctx.lineWidth = 1 * dpr;
    ctx.strokeStyle = 'rgba(29,29,31,.55)';
    ctx.stroke();
    ctx.setLineDash([]);
    // the centre line, across the part: the mirror axis in symmetric editing, and what wells snap to while one is
    // picked; solid while the well being dragged is held to it
    const guide = this.axis || this.well !== null ? this.guide() : null;
    let guideAt: [Vec2, Vec2] | null = null;
    if (guide) {
      const a = guide;
      const dir: Vec2 = [-Math.sin((a.deg * Math.PI) / 180), Math.cos((a.deg * Math.PI) / 180)];
      const o: Vec2 = [a.centre[0] + Math.cos((a.deg * Math.PI) / 180) * a.offset, a.centre[1] + Math.sin((a.deg * Math.PI) / 180) * a.offset];
      const reach = Math.hypot(x1 - x0, y1 - y0);
      guideAt = [o, [o[0] + dir[0] * 10, o[1] + dir[1] * 10]];
      line([[o[0] - dir[0] * reach, o[1] - dir[1] * reach], [o[0] + dir[0] * reach, o[1] + dir[1] * reach]], false);
      ctx.setLineDash(this.snapped ? [] : [7 * dpr, 4 * dpr]);
      ctx.lineWidth = (this.snapped ? 2 : 1.5) * dpr;
      ctx.strokeStyle = cs.getPropertyValue('--trace-axis').trim() || '#34c759';
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // the wells: each outlined whole, and filled where it lies in the pocket (the part of it that is cut), more
    // heavily when it is cut through the base
    const cWell = cs.getPropertyValue('--trace-well').trim() || '#ff9500';
    this.wells.forEach((w, k) => {
      const ring = wellRing(w);
      ctx.save();
      line(kit.part.pocket);
      ctx.clip();
      line(ring);
      ctx.globalAlpha = w.through ? 0.4 : 0.18;
      ctx.fillStyle = cWell;
      ctx.fill();
      ctx.restore();
      line(ring);
      ctx.lineWidth = (k === this.well ? 2.5 : 1.5) * dpr;
      ctx.strokeStyle = cWell;
      ctx.stroke();
    });
    // the path, with the selected segment heavier
    line(flatten(path, 0.05 / Math.max(1e-6, s / dpr / 4)).points);
    ctx.lineWidth = 4 * dpr;
    ctx.strokeStyle = 'rgba(255,255,255,.8)';
    ctx.stroke();
    ctx.lineWidth = 2 * dpr;
    ctx.strokeStyle = this.invalid ? cPocket : cTool;
    ctx.stroke();
    const sel = this.selected;
    if (sel?.kind === 'line') {
      const c = segment(path, sel.i);
      line([...flattenCubic(c, 0.05), c[3]], false);
      ctx.lineWidth = 4 * dpr;
      ctx.strokeStyle = this.invalid ? cPocket : cTool;
      ctx.stroke();
    }
    // the selected point's handles
    const i = this.pointIndex();
    if (i !== null && path.anchors[i]) {
      const a = path.anchors[i]!;
      for (const h of [a.hin, a.hout]) {
        if (Math.hypot(h[0], h[1]) < 1e-9) continue;
        const [px, py] = this.toScreen(a.p), [hx, hy] = this.toScreen([a.p[0] + h[0], a.p[1] + h[1]]);
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(hx, hy);
        ctx.lineWidth = 1 * dpr;
        ctx.strokeStyle = cTool;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(hx, hy, 3.5 * dpr, 0, 2 * Math.PI);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.stroke();
      }
    }
    // the points: squares are corners, circles smooth; the selected one filled
    path.anchors.forEach((a, k) => {
      const [x, y] = this.toScreen(a.p);
      const r0 = 4 * dpr;
      ctx.beginPath();
      if (a.kind === 'corner') ctx.rect(x - r0, y - r0, 2 * r0, 2 * r0);
      else ctx.arc(x, y, r0, 0, 2 * Math.PI);
      ctx.fillStyle = k === i ? cTool : '#fff';
      ctx.fill();
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = cTool;
      ctx.stroke();
    });
    // the picked well's turn handle and grips, over everything else as they are picked before everything else
    const picked = this.well === null ? undefined : this.wells[this.well];
    const turn = this.turnHandleShown();
    if (picked && turn) {
      line([turn.from, turn.at], false);
      ctx.lineWidth = 1 * dpr;
      ctx.strokeStyle = cWell;
      ctx.stroke();
      const [x, y] = this.toScreen(turn.at);
      ctx.beginPath();
      ctx.arc(x, y, TURN_R * dpr, 0, 2 * Math.PI);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = cWell;
      ctx.stroke();
    }
    for (const g of picked ? wellGrips(picked) : []) {
      const [x, y] = this.toScreen(g);
      const r0 = 3.5 * dpr;
      ctx.beginPath();
      ctx.rect(x - r0, y - r0, 2 * r0, 2 * r0);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 1.5 * dpr;
      ctx.strokeStyle = cWell;
      ctx.stroke();
    }
    // the line of a shadow being named, with a dot where it began
    const sd = this.shadowDrag;
    if (sd) {
      line([sd.from, sd.to], false);
      ctx.lineWidth = 4 * dpr;
      ctx.strokeStyle = 'rgba(255,255,255,.8)';
      ctx.stroke();
      ctx.lineWidth = 2 * dpr;
      ctx.strokeStyle = cTool;
      ctx.stroke();
      const [x, y] = this.toScreen(sd.from);
      ctx.beginPath();
      ctx.arc(x, y, 3 * dpr, 0, 2 * Math.PI);
      ctx.fillStyle = cTool;
      ctx.fill();
    }
    canvas.parentElement!.classList.add('ready');
    canvas.dataset.scale = String(s / dpr);
    canvas.dataset.zoom = String(+this.zoom.k.toFixed(3));
    // the points on screen (css px), for tests: written once the transform is known
    canvas.dataset.points = JSON.stringify(path.anchors.map((a) => this.toScreen(a.p).map((v) => +(v / dpr).toFixed(1))));
    canvas.dataset.origin = JSON.stringify([ox / dpr, oy / dpr]);
    // and the wells' middles, grips and angles, whether each goes through the base, the picked rectangle's turn
    // handle, and which well is picked
    const css = (q: Vec2) => this.toScreen(q).map((v) => +(v / dpr).toFixed(1));
    canvas.dataset.wells = JSON.stringify(this.wells.map((w, k) => ({
      at: css([w.x, w.y]), grips: wellGrips(w).map(css), through: !!w.through, rot: rotOf(w), turn: k === this.well && turn ? css(turn.at) : null,
    })));
    canvas.dataset.well = this.well === null ? '' : String(this.well);
    // the centre line while it is drawn (two of its points and its angle), and whether a dragged well is held to it
    canvas.dataset.guide = guide && guideAt ? JSON.stringify({ at: guideAt.map(css), deg: guide.deg }) : '';
    canvas.dataset.snapped = String(this.snapped);
    canvas.dataset.mirrored = String(!!this.axis);
    // the shadow trimmed off the trace, and whether the pane is armed to name one
    const shadow = this.shadow();
    canvas.dataset.shadow = shadow ? JSON.stringify(shadow) : '';
    canvas.dataset.aiming = String(this.aiming);
  }
}
