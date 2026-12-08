// ABOUTME: Draws a bin's dimensions in the 3D preview: lines that turn with the bin and show through it,
// ABOUTME: and labels kept over the canvas at the points they belong to.
import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import type { Dimensions } from './dimensions';

/** Width of the lines (css px), and how far above its point a depth's label sits (in label heights). */
const LINE_WIDTH = 1.5;
const DEPTH_LABEL_LIFT = 1.3;

export class DimensionOverlay {
  /** The lines and labels, in the bin's own millimetres (Z up): to be added to whatever places the bin. */
  readonly group = new THREE.Group();
  private readonly labels: CSS2DRenderer;
  private readonly material = new LineMaterial({
    linewidth: LINE_WIDTH, depthTest: false, depthWrite: false, transparent: true, opacity: 0.75, fog: false, toneMapped: false,
  });
  private lines: LineSegments2 | null = null;
  private count = 0;

  /** `layer` is an element over the preview's canvas, of its size, that the labels are put in. */
  constructor(private readonly layer: HTMLElement) {
    this.labels = new CSS2DRenderer({ element: layer });
  }

  /** How many lines are drawn now. */
  get lineCount(): number {
    return this.group.visible ? this.count : 0;
  }

  get visible(): boolean {
    return this.group.visible;
  }

  set visible(on: boolean) {
    this.group.visible = on;
    this.layer.hidden = !on;
  }

  /** Replace what is drawn with `d`. */
  show(d: Dimensions): void {
    this.group.clear();
    this.lines?.geometry.dispose();
    this.lines = null;
    this.count = d.segments.length;
    if (d.segments.length) {
      const geometry = new LineSegmentsGeometry().setPositions(d.segments.flat(2));
      this.lines = new LineSegments2(geometry, this.material);
      // after the bin and its shadows, so the lines show through them
      this.lines.renderOrder = 10;
      this.group.add(this.lines);
    }
    for (const l of d.labels) {
      const el = document.createElement('div');
      el.className = `dim-label ${l.kind}`;
      el.textContent = l.text;
      const label = new CSS2DObject(el);
      label.position.set(...l.at);
      if (l.kind === 'depth') label.center.set(0.5, DEPTH_LABEL_LIFT);
      this.group.add(label);
    }
  }

  /** The lines' colour. */
  set colour(c: THREE.ColorRepresentation) {
    this.material.color.set(c);
  }

  /** Match the canvas's size (css px). */
  resize(width: number, height: number): void {
    this.labels.setSize(width, height);
  }

  /** Put the labels where their points are in `camera`'s view of `scene`. */
  render(scene: THREE.Scene, camera: THREE.Camera): void {
    this.labels.render(scene, camera);
  }
}
