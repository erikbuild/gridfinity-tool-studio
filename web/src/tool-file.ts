// ABOUTME: Tool files: an uploaded tool with its layout and the bin's settings as one JSON file, to keep outside
// ABOUTME: the browser and open again. Packing one, reading one back (or saying why not), and the names they get.
import type { Layout } from './kit';
import { clampParams, DEFAULTS, type Params } from './params';
import { migrate, SCHEMA } from './storage';
import type { UploadResult } from './worker/protocol';

/** What marks a file as one of these, and the version of its shape. */
const FORMAT = 'gridfinity-tool-studio/tool';
const VERSION = 1;
/** A file larger than this (bytes) is not a saved tool, and is not read. */
export const MAX_TOOL_FILE = 25 * 1024 * 1024;
/** The longest name an opened tool keeps. */
const MAX_LABEL = 60;

/** The settings of the whole bin, which no part has for itself. */
export type BinSettings = Pick<Params, 'u' | 'fillet' | 'bfillet' | 'holes' | 'holesCorners' | 'lip' | 'halfGrid'>;

/** A tool as it comes out of a file: an upload with the layout it was saved with. */
export type OpenedTool = UploadResult & { layout: Layout };

/** Why a file was not opened, as the sentence to show. */
export class ToolFileError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** The bin's own settings among `p`. */
export function binSettings(p: Params): BinSettings {
  const { u, fillet, bfillet, holes, holesCorners, lip, halfGrid } = p;
  return { u, fillet, bfillet, holes, holesCorners, lip, halfGrid };
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/** The bytes `s` holds as base64, or null when it is not base64. */
function fromBase64(s: unknown): Uint8Array<ArrayBuffer> | null {
  if (typeof s !== 'string') {
    return null;
  }
  try {
    return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Whether `bytes` begin as a JPEG does. */
const isJpeg = (bytes: Uint8Array) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

/** `tool` with `layout` and the bin's settings as a file. The id the tool has in this browser stays out of it. */
export async function packTool(tool: UploadResult, layout: Layout, bin: BinSettings, now = new Date()): Promise<Blob> {
  const { label, sym, parts, sheetBox, sheetViewJpeg } = tool;
  const file = {
    format: FORMAT,
    version: VERSION,
    saved: now.toISOString(),
    bin,
    tool: { schema: SCHEMA, label, sym, parts, sheetBox, layout, sheetJpeg: toBase64(new Uint8Array(await sheetViewJpeg.arrayBuffer())) },
  };
  return new Blob([JSON.stringify(file)], { type: 'application/json' });
}

/** The tool in `file`, given `id`, and the bin settings saved with it (within their limits). Throws a
 * ToolFileError when the file is not a tool file, is another version's, or cannot be read. */
export async function unpackTool(file: Blob, id: string): Promise<{ tool: OpenedTool; bin: BinSettings }> {
  if (file.size > MAX_TOOL_FILE) {
    throw new ToolFileError('That file is too big to be a saved tool.');
  }
  let held: unknown;
  try {
    held = JSON.parse(await file.text());
  } catch {
    held = null;
  }
  if (!isObj(held) || held.format !== FORMAT) {
    throw new ToolFileError('That file is not a tool saved by Gridfinity Tool Studio.');
  }
  if (held.version !== VERSION) {
    throw new ToolFileError('That tool file was saved by a version of the app this one can\'t open.');
  }
  const damaged = (what: string) => new ToolFileError(`That tool file is damaged: its ${what} can't be read.`);
  if (!isObj(held.tool)) {
    throw damaged('tool');
  }
  const { sheetJpeg, ...record } = held.tool;
  const image = fromBase64(sheetJpeg);
  if (!image || !isJpeg(image)) {
    throw damaged('sheet image');
  }
  const stored = migrate({ ...record, id, sheetViewJpeg: new Blob([image], { type: 'image/jpeg' }) });
  if (!stored) {
    throw damaged('tool');
  }
  const { label, sym, parts, sheetBox, sheetViewJpeg, layout } = stored;
  if (!layout) {
    throw damaged('layout');
  }
  if (!isObj(held.bin)) {
    throw damaged('bin settings');
  }
  return {
    tool: { id, label: label.trim().slice(0, MAX_LABEL) || 'Tool', sym, parts, sheetBox, sheetViewJpeg, layout },
    bin: binSettings(clampParams({ ...DEFAULTS, ...held.bin })),
  };
}

/** `label`, or `label` with the first number from 2 that makes it a name none of `taken` has: "crimper (2)". */
export function freeLabel(label: string, taken: readonly string[]): string {
  if (!taken.includes(label)) {
    return label;
  }
  const base = label.replace(/ \(\d+\)$/, '');
  for (let n = 2; ; n++) {
    const next = `${base} (${n})`;
    if (!taken.includes(next)) {
      return next;
    }
  }
}

/** The name a tool's file is saved under. */
export function toolFileName(label: string): string {
  const safe = label.replace(/[/\\:*?"<>|\x00-\x1f]/g, '-').trim();
  return `${safe || 'tool'}.gridfinity-tool.json`;
}
