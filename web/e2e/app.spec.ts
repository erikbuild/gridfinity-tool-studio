// End-to-end: presets, the 2D trace, the layout editor, the 3D build and STL export, the upload flow
// (model consent, the tool's name, tracing, persistence across reloads, removal, errors) and a two-part kit from photo to export. The 88 MB model and the onnxruntime wasm are served
// from local copies (web/.cache and node_modules) instead of Hugging Face and jsDelivr.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const MODEL = here('../.cache/model_fp16.onnx');
const ORT_DIST = here('../node_modules/onnxruntime-web/dist/');
const STRIPPER = here('../../assets/presets/stripper.jpg');
const KIT2 = here('../../assets/presets/kit2.jpg');

const cors = { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' };

// The model is too large to hand to route.fulfill (the DevTools pipe caps messages at 100 MB), so the
// Hugging Face request is redirected to this local server instead.
let modelServer: Server;
let modelUrl = '';
test.beforeAll(async () => {
  modelServer = createServer((_req, res) => {
    res.writeHead(200, { ...cors, 'content-type': 'application/octet-stream', 'content-length': statSync(MODEL).size });
    createReadStream(MODEL).pipe(res);
  });
  await new Promise<void>((resolve) => modelServer.listen(0, '127.0.0.1', resolve));
  modelUrl = `http://127.0.0.1:${(modelServer.address() as AddressInfo).port}/model_fp16.onnx`;
});
test.afterAll(() => new Promise<void>((resolve) => modelServer.close(() => resolve())));

/** Serve the model and the onnxruntime files locally. Returns how many model requests were made. */
async function offline(context: BrowserContext): Promise<{ model: number }> {
  const seen = { model: 0 };
  await context.route(/huggingface\.co\/.*model_fp16\.onnx/, (route) => {
    seen.model++;
    return route.fulfill({ status: 302, headers: { ...cors, location: modelUrl } });
  });
  await context.route(/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@[^/]+\/dist\/([^?]+)/, (route) => {
    const file = /\/dist\/([^?]+)/.exec(route.request().url())![1]!;
    const type = file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript';
    return route.fulfill({ status: 200, path: ORT_DIST + file, headers: { ...cors, 'content-type': type } });
  });
  return seen;
}

/** A plain grey PNG (no calibration sheet). */
function plainPng(w = 64, h = 48): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    td.copy(out, 4);
    out.writeUInt32BE(crc(td), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x99);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0; // filter: none
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Load the app and wait until the first preset's trace and bin are shown. */
async function open(page: Page, url = './'): Promise<void> {
  await page.goto(url);
  await expect(page.locator('#tool > option')).toHaveCount(2);
  await expect(page.locator('#cells')).not.toBeEmpty();
  await expect(page.locator('.trace')).toHaveClass(/ready/);
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  await expect(page.locator('#exp')).toHaveText(/Export STL/);
}

/** Pick `file` as a tool's photo, agree to the model download and keep the name the app suggests. */
async function uploadPhoto(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  await page.locator('#upFile').setInputFiles(file);
  await page.locator('#consentYes').click();
  await page.locator('#namingYes').click();
}

/** Opaque pixels drawn on the trace canvas. */
const tracePixels = (page: Page) => page.locator('#flat').evaluate((c: HTMLCanvasElement) => {
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i]! > 0) n++;
  return n;
});

const setSlider = (page: Page, id: string, value: number) => page.locator(`#${id}`).evaluate((el: HTMLInputElement, v) => {
  el.value = String(v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, value);

const pageErrors = (page: Page) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
};

test('presets load and the trace draws', async ({ page }) => {
  const errors = pageErrors(page);
  await open(page);
  await expect(page.locator('#tool > option')).toHaveText(['Groove-joint pliers', 'Stud finder']);
  await expect.poll(() => tracePixels(page)).toBeGreaterThan(10_000);
  // the trace and footprint follow the selected tool
  const before = await page.locator('#pdim').textContent();
  await page.locator('#tool').selectOption('studfinder');
  await expect(page.locator('#pdim')).not.toHaveText(before!);
  await expect(page.locator('#sym')).toBeChecked();
  await expect(page.locator('#symNote')).toBeHidden();
  // the groove-joint pliers aren't symmetric: turning the switch on warns
  await page.locator('#tool').selectOption('groovejoint');
  await expect(page.locator('#sym')).not.toBeChecked();
  await expect(page.locator('#symNote')).toBeHidden();
  await page.locator('#sym').check();
  await expect(page.locator('#symNote')).toBeVisible();
  await expect(page.locator('#rmRow')).toBeHidden();
  expect(errors).toEqual([]);
});

test('changing clearance updates the readout', async ({ page }) => {
  await open(page);
  const before = await page.locator('#pdim').textContent();
  await setSlider(page, 'clearance', 5);
  await expect(page.locator('#clearanceV')).toHaveText('5');
  await expect(page.locator('#pdim')).not.toHaveText(before!);
  const parse = (s: string | null) => s!.match(/[\d.]+/g)!.map(Number);
  const [w0, h0] = parse(before);
  const [w1, h1] = parse(await page.locator('#pdim').textContent());
  // 2.5 mm more clearance on each side: about 5 mm wider and taller
  expect(w1! - w0!).toBeCloseTo(5, 0);
  expect(h1! - h0!).toBeCloseTo(5, 0);
});

test('the bin builds and Export saves a valid binary STL', async ({ page }) => {
  await open(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#exp').click()]);
  expect(download.suggestedFilename()).toBe('gridfinity_groovejoint.stl');
  const stl = readFileSync((await download.path())!);
  const triangles = stl.readUInt32LE(80);
  expect(triangles).toBeGreaterThan(1000);
  expect(stl.length).toBe(84 + 50 * triangles);
  // every vertex is finite and inside a 1x1..8x8 bin
  for (let t = 0; t < triangles; t += 97) {
    for (let k = 0; k < 12; k++) {
      const v = stl.readFloatLE(84 + t * 50 + k * 4);
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThan(8 * 42);
    }
  }
});

test('an uploaded photo is traced, survives a reload and can be removed', async ({ page, context }) => {
  test.skip(!existsSync(MODEL), 'Model not cached: run the unit tests once (npm test) to download web/.cache/model_fp16.onnx');
  const seen = await offline(context);
  const errors = pageErrors(page);
  await open(page);

  // first upload: asks before downloading the model; Cancel downloads nothing
  await page.locator('#upFile').setInputFiles(STRIPPER);
  await expect(page.locator('#consent')).toBeVisible();
  await expect(page.locator('#consentText')).toContainText('88 MB');
  await page.locator('#consentNo').click();
  await expect(page.locator('#consent')).toBeHidden();
  await expect(page.locator('#upMsg')).toHaveText(/cancelled/);
  await expect(page.locator('#upBtn')).toBeEnabled();
  expect(seen.model).toBe(0);

  // agreed to: the tool's name is asked for next, starting as the photo's file name, selected to type over
  const uploaded = page.locator('#tool optgroup[label="Your uploads"] option');
  const name = page.locator('#toolName');
  await page.locator('#upFile').setInputFiles(STRIPPER);
  await page.locator('#consentYes').click();
  await expect(page.locator('#naming')).toBeVisible();
  await expect(name).toHaveValue('stripper');
  await expect(name).toBeFocused();
  expect(await name.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 8]);
  // without a name there is no going on
  await name.fill('   ');
  await expect(page.locator('#namingYes')).toBeDisabled();
  await name.press('Enter');
  await expect(page.locator('#naming')).toBeVisible();
  // Cancel there traces nothing and downloads nothing
  await page.locator('#namingNo').click();
  await expect(page.locator('#naming')).toBeHidden();
  await expect(page.locator('#upMsg')).toHaveText(/cancelled/);
  await expect(page.locator('#upBtn')).toBeEnabled();
  await expect(uploaded).toHaveCount(0);
  expect(seen.model).toBe(0);

  // the download is agreed to by now, so the next photo goes straight to its name; Enter takes what was typed
  await page.locator('#upFile').setInputFiles(STRIPPER);
  await expect(page.locator('#consent')).toBeHidden();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('stripper');
  await page.keyboard.type('1/4" stripper');
  await page.keyboard.press('Enter');
  await expect(page.locator('#naming')).toBeHidden();
  await expect(page.locator('#upBtn')).toBeDisabled();
  await expect(page.locator('#upMsg')).toHaveText(/Added “1\/4" stripper”/, { timeout: 200_000 });
  await expect(page.locator('#upMsg')).toHaveClass(/ok/);
  await expect(page.locator('#upBtn')).toBeEnabled();
  expect(seen.model).toBe(1);
  await expect(uploaded).toHaveText(['1/4" stripper']);
  const id = await uploaded.getAttribute('value');
  await expect(page.locator('#tool')).toHaveValue(id!);
  await expect(page.locator('#rmRow')).toBeVisible();
  await expect(page.locator('#sym')).not.toBeChecked();
  // the stripper on its own sheet, and its bin
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  await expect(page.locator('#exp')).toHaveText(/Export STL/);
  await expect(page.locator('#previewMsg')).toBeEmpty();
  await expect.poll(() => tracePixels(page)).toBeGreaterThan(10_000);
  await page.screenshot({ path: test.info().outputPath('after-upload.png') });
  // its files are named after it, with a dash for what a file name cannot hold
  const [stl] = await Promise.all([page.waitForEvent('download'), page.locator('#exp').click()]);
  expect(stl.suggestedFilename()).toBe('gridfinity_1-4- stripper.stl');
  const [svg] = await Promise.all([page.waitForEvent('download'), page.locator('#expSvg').click()]);
  expect(svg.suggestedFilename()).toBe('trace_1-4- stripper.svg');
  const [toolFile] = await Promise.all([page.waitForEvent('download'), page.locator('#toolSave').click()]);
  expect(toolFile.suggestedFilename()).toBe('1-4- stripper.gridfinity-tool.json');

  // persisted: still in the menu after a reload, and the model isn't downloaded again
  await page.reload();
  await open(page);
  await expect(uploaded).toHaveText(['1/4" stripper']);
  await page.locator('#tool').selectOption(id!);
  await expect(page.locator('#rmRow')).toBeVisible();
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  await expect(page.locator('#exp')).toHaveText(/Export STL/);
  await expect(page.locator('#previewMsg')).toBeEmpty();

  // removal: gone from the menu, the selection falls back to a preset, and it stays gone
  await page.locator('#rmBtn').click();
  await expect(uploaded).toHaveCount(0);
  await expect(page.locator('#tool')).toHaveValue('groovejoint');
  await expect(page.locator('#rmRow')).toBeHidden();
  await expect(page.locator('#upMsg')).toHaveText(/Removed “1\/4" stripper”/);
  await page.reload();
  await open(page);
  await expect(page.locator('#tool > option')).toHaveCount(2);
  expect(seen.model).toBe(1);
  expect(errors).toEqual([]);
});

test('a photo without the calibration sheet shows the no-sheet error', async ({ page, context }) => {
  await offline(context);
  await open(page);
  await uploadPhoto(page, { name: 'plain.png', mimeType: 'image/png', buffer: plainPng() });
  await expect(page.locator('#upMsg')).toHaveClass(/error/, { timeout: 60_000 });
  await expect(page.locator('#upMsg')).toContainText(/marker|sheet/i);
  await expect(page.locator('#upBtn')).toBeEnabled();
  await expect(page.locator('#tool > option')).toHaveCount(2);
});

test('New Tool… heads the Tool section and opens the photo picker', async ({ page }) => {
  await open(page);
  const button = page.locator('#upBtn');
  await expect(button).toHaveText('New Tool…');
  await expect(page.getByText('Upload Photo')).toHaveCount(0);
  // under the Tool heading and above the Saved tool menu, as wide as the card
  const heading = (await page.locator('h2.section', { hasText: /^Tool$/ }).boundingBox())!;
  const menu = (await page.locator('#tool').boundingBox())!;
  const card = (await page.locator('.card:has(#tool)').boundingBox())!;
  const box = (await button.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(heading.y + heading.height);
  expect(box.y + box.height).toBeLessThanOrEqual(menu.y);
  expect(box.x).toBeCloseTo(card.x, 0);
  expect(box.width).toBeCloseTo(card.width, 0);
  expect(box.height).toBeGreaterThanOrEqual(36);
  // it opens the picker for one photo
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
  expect(await chooser.element().getAttribute('id')).toBe('upFile');
  expect(await chooser.element().getAttribute('accept')).toContain('image/*');
  expect(chooser.isMultiple()).toBe(false);
  // whole and in reach on a phone
  await page.setViewportSize({ width: 390, height: 844 });
  const small = (await button.boundingBox())!;
  expect(small.x).toBeGreaterThanOrEqual(0);
  expect(small.x + small.width).toBeLessThanOrEqual(390);
  expect(await button.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  })).toBe(true);
});

test('the credit names who made the app and who extended it, each with a link', async ({ page }) => {
  await open(page);
  const credit = page.locator('.footer.legal.credit');
  await expect(credit).toHaveText('Made by Peter Sauer. Extended by Erik Reynolds');
  const links = credit.locator('a');
  await expect(links).toHaveText(['Peter Sauer', 'Erik Reynolds']);
  // each on a line of its own
  const [made, extended] = [(await links.nth(0).boundingBox())!, (await links.nth(1).boundingBox())!];
  expect(extended.y).toBeGreaterThanOrEqual(made.y + made.height - 1);
  await expect(links.nth(0)).toHaveAttribute('href', 'https://petercsauer.github.io/');
  await expect(links.nth(1)).toHaveAttribute('href', 'https://github.com/erikbuild/gridfinity-tool-studio');
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener');
  }
});

test('the privacy page renders and is linked from the inspector', async ({ page }) => {
  await open(page);
  await page.locator('.footer.legal a[href="privacy.html"]').click();
  await expect(page).toHaveURL(/privacy\.html$/);
  await expect(page.locator('h1')).toHaveText('Privacy');
  await expect(page.locator('body')).toContainText('never uploaded');
  await expect(page.locator('body')).toContainText('Hugging Face');
  await expect(page.locator('body')).toContainText('jsDelivr');
  await expect(page.locator('body')).toContainText('Cloudflare Pages');
  await page.screenshot({ path: test.info().outputPath('privacy.png'), fullPage: true });
});

test('the trace downloads as SVG and DXF in millimetres', async ({ page }) => {
  await open(page);
  await expect(page.locator('#expSvg')).toBeEnabled();
  const [svgDl] = await Promise.all([page.waitForEvent('download'), page.locator('#expSvg').click()]);
  expect(svgDl.suggestedFilename()).toBe('trace_groovejoint.svg');
  const svg = readFileSync((await svgDl.path())!, 'utf8');
  expect(svg).toMatch(/<svg [^>]*width="[\d.]+mm" height="[\d.]+mm"/);
  expect(svg.match(/<path d="M/g)).toHaveLength(2);
  const [dxfDl] = await Promise.all([page.waitForEvent('download'), page.locator('#expDxf').click()]);
  expect(dxfDl.suggestedFilename()).toBe('trace_groovejoint.dxf');
  const dxf = readFileSync((await dxfDl.path())!, 'utf8');
  expect(dxf).toContain('AC1009');
  expect(dxf.match(/\r\nPOLYLINE\r\n/g)).toHaveLength(2);
  expect(dxf.trimEnd().endsWith('EOF')).toBe(true);
});

test('base holes and the lip toggle rebuild the bin and change the deepest pocket', async ({ page }) => {
  await open(page);
  const deepest = async () => +((await page.locator('#depthNote').textContent())!.match(/([\d.]+) mm/)![1]!);
  const d0 = await deepest();
  await expect(page.locator('#holesCorners')).toBeDisabled();
  await page.locator('#holes').selectOption('screw');
  await expect(page.locator('#holesCorners')).toBeEnabled();
  expect(await deepest()).toBeCloseTo(d0 - 1.25, 2); // floor above the 6 mm screw holes
  await page.locator('#lip').uncheck();
  expect(await deepest()).toBeCloseTo(d0 - 1.25 + 4.4, 2);
  await expect(page.locator('#exp')).toHaveText(/Export STL/, { timeout: 60_000 });
  await expect(page.locator('#exp')).toBeEnabled();
  await expect(page.locator('#previewMsg')).toHaveText('');
});

test('the mirror axis shows on the trace only while Symmetric tool is on', async ({ page }) => {
  await open(page);
  await expect(page.locator('#sym')).not.toBeChecked();
  await expect(page.locator('.trace')).not.toHaveClass(/has-axis/);
  await page.locator('#tool').selectOption('studfinder');
  await expect(page.locator('#sym')).toBeChecked();
  await expect(page.locator('.trace')).toHaveClass(/has-axis/);
  await expect(page.locator('.lg-axis')).toBeVisible();
  await page.locator('#sym').uncheck();
  await expect(page.locator('.trace')).not.toHaveClass(/has-axis/);
  await expect(page.locator('.lg-axis')).toBeHidden();
});

test('half-grid feet give half-cell footprints and turn the holes off', async ({ page }) => {
  const errors = pageErrors(page);
  await open(page);
  await page.locator('#tool').selectOption('studfinder');
  await expect(page.locator('#cells')).toHaveText('4×5');
  await page.locator('#holes').selectOption('screw');
  const deepest = async () => +((await page.locator('#depthNote').textContent())!.match(/([\d.]+) mm/)![1]!);
  const withScrews = await deepest();
  await expect(page.locator('#halfGridNote')).toBeHidden();
  await page.locator('#halfGrid').check();
  await expect(page.locator('#cells')).toHaveText('3.5×5');
  await expect(page.locator('#bdim')).toHaveText(/^147×210×/); // 3.5 × 42 − 0.5 = 146.5
  await expect(page.locator('#holes')).toBeDisabled();
  await expect(page.locator('#holesCorners')).toBeDisabled();
  await expect(page.locator('#halfGridNote')).toBeVisible();
  await expect(page.locator('#holesNote')).toBeHidden();
  expect(await deepest()).toBeCloseTo(withScrews + 1.25, 2); // no screw holes, so the usual floor
  await expect(page.locator('#exp')).toHaveText(/Export STL/, { timeout: 60_000 });
  await expect(page.locator('#exp')).toBeEnabled();
  await expect(page.locator('#previewMsg')).toHaveText('');
  await page.locator('#halfGrid').uncheck();
  await expect(page.locator('#cells')).toHaveText('4×5');
  await expect(page.locator('#holes')).toBeEnabled();
  await expect(page.locator('#holesCorners')).toBeEnabled();
  expect(await deepest()).toBeCloseTo(withScrews, 2);
  expect(errors).toEqual([]);
});

test('the pocket and tool sizes show on the trace and under the pocket settings', async ({ page }) => {
  await open(page);
  await expect(page.locator('.trace')).toHaveClass(/has-measure/);
  const dims = page.locator('#pocketDims');
  await expect(dims).toHaveText(/^Pocket [\d.]+ × [\d.]+ mm · tool [\d.]+ × [\d.]+ mm$/);
  const nums = async () => (await dims.textContent())!.match(/[\d.]+/g)!.map(Number);
  const [pw, ph, tw, th] = await nums();
  expect(pw!).toBeGreaterThan(tw!);
  expect(ph!).toBeGreaterThan(th!);
  // the sizes are along the tool's own axes, so rotating the pocket in the bin doesn't change them
  await setSlider(page, 'rot', 30);
  await expect(page.locator('#rotV')).toHaveText('30°');
  await expect(page.locator('#pdim')).not.toHaveText(`${pw}×${ph} mm`);
  expect(await nums()).toEqual([pw, ph, tw, th]);
  await setSlider(page, 'clearance', 4);
  await expect.poll(async () => (await nums())[0]).toBeCloseTo(pw! + 3, 0);
});

/** Record the layout sent with every outline and build request (null when the kit's initial layout is used). */
async function recordOutlines(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { outlines: unknown[]; builds: unknown[] };
    w.outlines = [];
    w.builds = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, msg: { kind?: string; layout?: unknown }, ...rest: never[]) {
      if (msg?.kind === 'outline') w.outlines.push(msg.layout ?? null);
      if (msg?.kind === 'build') w.builds.push(msg.layout ?? null);
      return (post as (...a: unknown[]) => void).call(this, msg, ...rest);
    };
  });
}
type SentPlacement = { x: number; y: number; rot: number; depth: number; clearance: number; hidden?: boolean };
type SentLayout = { placements: SentPlacement[]; cells?: [number, number] } | null;
const lastLayout = (page: Page) => page.evaluate(() => (window as unknown as { outlines: SentLayout[] }).outlines.at(-1) ?? null);
const lastBuild = (page: Page) => page.evaluate(() => (window as unknown as { builds: SentLayout[] }).builds.at(-1) ?? null);
const sentPlacement = async (page: Page) => (await lastLayout(page))?.placements[0];

test('a part laid out in a bin too short for a pocket is cut to the Depth shown once the bin is taller', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  await setSlider(page, 'u', 1);
  await expect(page.locator('#depthNote')).toHaveText(/too short for a pocket/);
  await expect(page.locator('#depthV')).toHaveText('0');
  // the slider keeps its least depth, and its top is not under it
  await expect(page.locator('#depth')).toHaveValue('3');
  await expect(page.locator('#depth')).toHaveAttribute('max', '3');
  await expect(page.locator('#bdim')).toHaveText(/×7 mm$/);
  // turning the part gives the tool a layout of its own, with the depth its 1U outline was made for
  await setSlider(page, 'rot', 30);
  await page.locator('#rot').dispatchEvent('change');
  await expect.poll(async () => (await sentPlacement(page))?.rot).toBe(30);
  await setSlider(page, 'u', 3);
  await expect(page.locator('#exp')).toHaveText(/Export STL/, { timeout: 60_000 });
  await expect(page.locator('#depthV')).toHaveText('3');
  expect((await lastBuild(page))?.placements[0]?.depth).toBe(3);
  expect(errors).toEqual([]);
});

/** Click around the middle of the layout until a part is hit; returns that point (page px). */
async function grabPart(page: Page): Promise<{ x: number; y: number }> {
  const box = (await page.locator('#plan').boundingBox())!;
  const selected = page.locator('#partList [aria-selected=true]');
  for (let r = 0; r < 240; r += 10) {
    for (let a = 0; a < 360; a += r ? 20 : 360) {
      const x = box.x + box.width / 2 + r * Math.cos((a * Math.PI) / 180);
      const y = box.y + box.height / 2 + r * Math.sin((a * Math.PI) / 180);
      await page.mouse.click(x, y);
      if (await selected.count()) return { x, y };
    }
  }
  throw new Error('no part under the layout centre');
}

/** Hold the selected part's rotation handle a little off its axis (still snapped), screenshot, and let go. */
async function shootSnapped(page: Page, name: string): Promise<void> {
  const box = (await page.locator('#plan').boundingBox())!;
  const [hx, hy] = (await page.locator('#plan').getAttribute('data-handle'))!.split(' ').map(Number);
  const s = Number(await page.locator('#plan').getAttribute('data-scale'));
  await page.mouse.move(box.x + hx!, box.y + hy!);
  await page.mouse.down();
  await page.mouse.move(box.x + hx! + 0.3 * s, box.y + hy!, { steps: 3 }); // about 1.5° at 12 mm or more
  await page.screenshot({ path: test.info().outputPath(name) });
  await page.mouse.up();
}

test('layout: drag and snap', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  // a single tool opens in Trace; its layout is the initial one until it is edited
  await expect(page.locator('#tracePane')).toBeVisible();
  await expect(page.locator('#layoutPane')).toBeHidden();
  expect(await lastLayout(page)).toBeNull();
  await page.locator('#tabLayout').click();
  await expect(page.locator('#tabLayout')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#partList [role=option]')).toHaveText(['Part 1']);

  const s = Number(await page.locator('#plan').getAttribute('data-scale'));
  expect(s).toBeGreaterThan(0);
  const at = await grabPart(page);
  await expect(page.locator('#layoutStatus')).toHaveText(/^Part 1 at 0, 0 mm, 0°$/);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 20 * s, at.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await sentPlacement(page))?.x).toBeGreaterThan(19);
  const pl = (await sentPlacement(page))!;
  expect(pl.x).toBeLessThan(21);
  expect(Math.abs(pl.y)).toBeLessThan(1);
  expect(pl.rot).toBe(0);

  // ] turns it 90° (the bin turns with it), and undo turns it back
  const cells = await page.locator('#cells').textContent();
  const [cx, cy] = cells!.split('×');
  await expect(page.locator('#plan')).toBeFocused();
  await page.keyboard.press(']');
  await expect.poll(async () => (await sentPlacement(page))?.rot).toBe(90);
  await expect(page.locator('#cells')).toHaveText(`${cy}×${cx}`);
  await expect(page.locator('#rotV')).toHaveText('90°');
  await expect(page.locator('#layoutStatus')).toContainText('90°');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await sentPlacement(page))?.rot).toBe(0);
  await expect(page.locator('#cells')).toHaveText(cells!);
  expect((await sentPlacement(page))!.x).toBeCloseTo(pl.x, 6);
  await expect(page.locator('#exp')).toHaveText(/Export STL/, { timeout: 60_000 });
  await expect(page.locator('#exp')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('layout: light and dark', async ({ page }) => {
  for (const theme of ['light', 'dark']) {
    await open(page, `./?theme=${theme}`);
    await page.locator('#tool').selectOption('studfinder');
    await expect(page.locator('#cells')).toHaveText('4×5');
    await page.locator('#tabLayout').click();
    await page.locator('#partList [role=option]').first().click();
    await expect(page.locator('#plan')).not.toHaveAttribute('data-handle', '');
    await shootSnapped(page, `layout-${theme}.png`);
  }
});

test('layout: keys and the part list move a part without dragging', async ({ page }) => {
  await recordOutlines(page);
  await open(page);
  await page.locator('#tabLayout').click();
  await page.locator('#partList [role=option]').first().click();
  await expect(page.locator('#partList [role=option]').first()).toBeFocused();
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await sentPlacement(page))?.y).toBe(10);
  expect((await sentPlacement(page))!.x).toBe(-1);
  await expect(page.locator('#layoutStatus')).toHaveText('Part 1 at -1, 10 mm, 0°');
  // the last part can't be removed; Escape clears the selection
  await page.keyboard.press('Delete');
  await expect(page.locator('#layoutStatus')).toHaveText(/at least one part/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#partList [aria-selected=true]')).toHaveCount(0);
  // the slider turns a laid-out single tool
  await setSlider(page, 'rot', 45);
  await expect.poll(async () => (await sentPlacement(page))?.rot).toBe(45);
});

test('layout persists: a moved upload keeps its placement after a reload', async ({ page, context }) => {
  test.skip(!existsSync(MODEL), 'Model not cached: run the unit tests once (npm test) to download web/.cache/model_fp16.onnx');
  await offline(context);
  await recordOutlines(page);
  await open(page);
  await uploadPhoto(page, STRIPPER);
  await expect(page.locator('#upMsg')).toHaveText(/Added “stripper”/, { timeout: 200_000 });
  const id = await page.locator('#tool').inputValue();
  // built (the button reads Export STL, not Updating…), so its outline is in and the Layout pane shows it: until
  // then the pane still shows the previous tool, and edits go to that tool
  await expect(page.locator('#exp')).toHaveText(/Export STL/, { timeout: 60_000 });
  await page.locator('#tabLayout').click();
  await page.locator('#partList [role=option]').first().click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press(']');
  await expect.poll(async () => (await sentPlacement(page))?.rot).toBe(90);
  const moved = (await sentPlacement(page))!;
  const stored = () => page.evaluate(() => new Promise<{ x: number; rot: number } | null>((resolve) => {
    const rq = indexedDB.open('gridfinity-tool-studio-kits');
    rq.onsuccess = () => {
      const all = rq.result.transaction('uploads').objectStore('uploads').getAll();
      all.onsuccess = () => {
        resolve(all.result[0]?.layout?.placements[0] ?? null);
        rq.result.close();
      };
    };
  }));
  await expect.poll(async () => (await stored())?.rot).toBe(90);

  await page.reload();
  await open(page);
  await page.locator('#tool').selectOption(id);
  await expect.poll(async () => (await sentPlacement(page))?.rot).toBe(90);
  const back = (await sentPlacement(page))!;
  expect(back.x).toBeCloseTo(moved.x, 6);
  expect(back.y).toBeCloseTo(moved.y, 6);
  await expect(page.locator('#rotV')).toHaveText('90°');
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
});

// ---- kits with several parts: a two-part kit stored the way storage.ts keeps an upload (schema 2, in the kits'
// database), made from the stud finder and flush cutter presets at 0.3 scale (so they fit a 3×2 bin),
// photographed 60 mm apart
const KIT = 'kit-e2e';
type PresetJson = {
  outline_mm: number[][]; symmetric_outline_mm: number[][]; crop_mm: number[]; symmetry_score: number;
  symmetry_axis: { deg: number; offset: number; centre: number[] };
};
function kitParts(scale = 0.3) {
  const presets: PresetJson[] = [here('../public/presets/studfinder.json'), here('../../tests/fixtures/web-presets/flushcutter.json')]
    .map((f) => JSON.parse(readFileSync(f, 'utf8')));
  const sc = (P: number[][]) => P.map(([x, y]) => [x! * scale, y! * scale]);
  return presets.map((p, i) => ({
    id: `p${i + 1}`,
    outline: sc(p.outline_mm),
    crop: p.crop_mm.map((v) => v * scale),
    up2sheet: [[1, 0, 80 + 60 * i], [0, 1, 140]],
    symmetry: {
      outline: sc(p.symmetric_outline_mm), score: p.symmetry_score, axisDeg: p.symmetry_axis.deg,
      offset: p.symmetry_axis.offset * scale, centre: sc([p.symmetry_axis.centre])[0],
    },
  }));
}

/** Store the two-part kit (its parts at `scale`) in IndexedDB, reload, and select it. */
async function openKit(page: Page, scale = 0.3): Promise<void> {
  await open(page); // the app has made its store
  await page.evaluate(async ({ id, parts }) => {
    const sheetViewJpeg = await (await fetch('presets/studfinder-sheet.jpg')).blob();
    const now = Date.now();
    const record = {
      id, label: 'Two-part kit', sym: false, parts, sheetViewJpeg, sheetBox: [10.68, 14.68, 205.22, 264.72],
      schema: 2, created: now, used: now,
    };
    await new Promise<void>((resolve, reject) => {
      const rq = indexedDB.open('gridfinity-tool-studio-kits');
      rq.onerror = () => reject(rq.error);
      rq.onsuccess = () => {
        const tx = rq.result.transaction('uploads', 'readwrite');
        tx.objectStore('uploads').put(record, id);
        tx.oncomplete = () => {
          rq.result.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, { id: KIT, parts: kitParts(scale) });
  await page.reload();
  await open(page);
  await page.locator('#tool').selectOption(KIT);
  await expect(page.locator('#layoutPane')).toBeVisible();
  await expect(page.locator('#partList [role=option]')).toHaveText(['Part 1', 'Part 2']);
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
}

/** Each visible part's pivot on the layout canvas (page px), in layout order. */
async function partsOnScreen(page: Page): Promise<{ x: number; y: number }[]> {
  const box = (await page.locator('#plan').boundingBox())!;
  const parts = (await page.locator('#plan').getAttribute('data-parts'))!;
  return parts.split(', ').map((s) => {
    const [, x, y] = s.split(' ');
    return { x: box.x + Number(x), y: box.y + Number(y) };
  });
}

/** Scroll the inspector to the pocket settings, for a screenshot. */
const showPocketSettings = (page: Page) => page.locator('.section-row').evaluate((el) => el.scrollIntoView({ block: 'start' }));

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, hold?: () => Promise<void>) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await hold?.();
  await page.mouse.up();
}

test('kit part settings: a depth for one part, a clearance for all, and the mixed state', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await openKit(page);
  const depths = async () => (await lastBuild(page))?.placements.map((pl) => pl.depth);
  await expect(page.locator('#scopeText')).toHaveText('All parts (2)');
  await expect(page.locator('#scopeClear')).toBeHidden();
  await expect(page.locator('#rot')).toBeDisabled(); // parts turn one at a time
  await expect(page.locator('#pocketDims')).toBeEmpty();

  // part 2 alone
  await page.locator('#partList [role=option]').nth(1).click();
  await expect(page.locator('#scopeText')).toHaveText('Part 2');
  await expect(page.locator('#rot')).toBeEnabled();
  await expect(page.locator('#pocketDims')).toHaveText(/^Pocket [\d.]+ × [\d.]+ mm · tool [\d.]+ × [\d.]+ mm$/);
  await setSlider(page, 'depth', 8);
  await expect(page.locator('#depthV')).toHaveText('8');
  await expect.poll(depths).toEqual([10, 8]);
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  await expect(page.locator('#depthNote')).toHaveText(/Cut depths: part 1 10 mm, part 2 8 mm\.$/);
  await expect(page.locator('#depth').locator('..')).not.toHaveClass(/mixed/);
  await showPocketSettings(page);
  await page.screenshot({ path: test.info().outputPath('inspector-part.png') });

  // nothing selected: both parts, whose depths differ
  await page.locator('#scopeClear').click();
  await expect(page.locator('#scopeText')).toHaveText('All parts (2)');
  await expect(page.locator('#depthV')).toHaveText('Mixed');
  await expect(page.locator('#depth').locator('..')).toHaveClass(/mixed/);
  await expect(page.locator('#depth')).toHaveAttribute('aria-valuetext', 'Mixed');
  await expect(page.locator('#clearanceV')).toHaveText('2.5');
  await setSlider(page, 'clearance', 1);
  await expect.poll(async () => (await lastBuild(page))?.placements.map((pl) => pl.clearance)).toEqual([1, 1]);
  expect(await depths()).toEqual([10, 8]);
  await expect(page.locator('#depthV')).toHaveText('Mixed');
  expect(errors).toEqual([]);
});

test('kit bin size: locked at 3×2, a part dragged out sticks out', async ({ page }) => {
  await recordOutlines(page);
  await openKit(page);
  // without finger slots (for both parts) the small parts fit a 3×2 bin
  await page.locator('#slotOn').uncheck();
  await expect(page.locator('#cells')).toHaveText('3×2');
  await expect(page.locator('#autoSize')).toBeChecked();
  await expect(page.locator('#cellsX')).toBeDisabled();
  const auto = (await page.locator('#cells').textContent())!.split('×').map(Number);
  await page.locator('#autoSize').uncheck();
  await expect.poll(async () => (await lastLayout(page))?.cells).toEqual(auto);
  await expect(page.locator('#cellsX')).toBeEnabled();
  for (const [id, n] of [['cellsX', '3'], ['cellsY', '2']]) {
    await page.locator(`#${id}`).fill(n!);
    await page.locator(`#${id}`).dispatchEvent('change');
  }
  await expect(page.locator('#cells')).toHaveText('3×2');
  await expect.poll(async () => (await lastLayout(page))?.cells).toEqual([3, 2]);
  await expect(page.locator('#layoutWarnings li')).toHaveCount(0);

  // part 1 dragged 60 mm left, past the bin's side
  const s = Number(await page.locator('#plan').getAttribute('data-scale'));
  const [p1] = await partsOnScreen(page);
  await drag(page, p1!, { x: p1!.x - 60 * s, y: p1!.y });
  await expect(page.locator('#layoutWarnings li')).toHaveText(['Part 1 sticks out of the locked 3×2 bin.']);
  await expect(page.locator('#layoutWarnings')).toBeVisible();
  await expect(page.locator('#partList li.warned')).toHaveText(['Part 1']);
  await expect(page.locator('#partList li.warned')).toBeVisible();
  await expect(page.locator('#cells')).toHaveText('3×2');

  // auto again: the bin grows to fit
  await page.locator('#autoSize').check();
  await expect(page.locator('#layoutWarnings li')).toHaveCount(0);
  await expect(page.locator('#cells')).not.toHaveText('3×2');
  await expect(page.locator('#cellsX')).toBeDisabled();
});

test('kit warnings: parts dragged together will merge, and a hidden part comes back', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await openKit(page);
  // different depths, so with nothing selected the inspector shows Mixed
  await page.locator('#partList [role=option]').nth(1).click();
  await setSlider(page, 'depth', 8);
  await expect.poll(async () => (await lastBuild(page))?.placements.map((pl) => pl.depth)).toEqual([10, 8]);

  // part 2 onto part 1: ringed as too close while held, then the worker's warning
  const [p1, p2] = await partsOnScreen(page);
  await drag(page, p2!, { x: p1!.x + 6, y: p1!.y }, async () => {
    await expect(page.locator('#plan')).toHaveAttribute('data-close', /p1/);
  });
  await expect(page.locator('#layoutWarnings li')).toHaveText(['Parts 1 and 2 overlap; their pockets will merge.']);
  await expect(page.locator('#partList li.warned')).toHaveCount(2);
  await expect(page.locator('#plan')).toHaveAttribute('data-close', '');
  await expect(page.locator('#exp')).toHaveText(/Export STL/, { timeout: 60_000 });
  await expect(page.locator('#exp')).toBeEnabled();
  await expect(page.locator('#previewMsg')).toBeEmpty();
  await page.keyboard.press('Escape');
  await expect(page.locator('#scopeText')).toHaveText('All parts (2)');
  await expect(page.locator('#depthV')).toHaveText('Mixed');
  await showPocketSettings(page);
  await page.screenshot({ path: test.info().outputPath('inspector-mixed.png') });

  // hide part 1, then restore it from Hidden parts
  await page.locator('#partList [role=option]').first().click();
  await page.keyboard.press('Delete');
  await expect(page.locator('#partList [role=option]')).toHaveText(['Part 2']);
  await expect(page.locator('#hiddenParts')).toBeVisible();
  await expect(page.locator('#layoutWarnings li')).toHaveCount(0);
  await expect.poll(async () => (await lastBuild(page))?.placements.map((pl) => !!pl.hidden)).toEqual([true, false]);
  await page.getByRole('button', { name: 'Restore part 1' }).click();
  await expect(page.locator('#partList [role=option]')).toHaveText(['Part 1', 'Part 2']);
  await expect(page.locator('#hiddenParts')).toBeHidden();
  await expect.poll(async () => (await lastBuild(page))?.placements.map((pl) => !!pl.hidden)).toEqual([false, false]);
  expect(errors).toEqual([]);
});

/** A downloaded binary STL's triangle count, after checking its size and that every sampled vertex is finite
 * and inside an 8×8 bin. */
function checkStl(stl: Buffer): number {
  const triangles = stl.readUInt32LE(80);
  expect(stl.length).toBe(84 + 50 * triangles);
  for (let t = 0; t < triangles; t += 97) {
    for (let k = 0; k < 12; k++) {
      const v = stl.readFloatLE(84 + t * 50 + k * 4);
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThan(8 * 42);
    }
  }
  return triangles;
}

test('kit flow: a two-part photo is arranged, exported as STL and SVG, and kept', async ({ page, context }) => {
  test.skip(!existsSync(MODEL), 'Model not cached: run the unit tests once (npm test) to download web/.cache/model_fp16.onnx');
  const errors = pageErrors(page);
  await offline(context);
  await recordOutlines(page);
  await open(page);

  // the composite photo (scripts/make_kit_photo.py): the flush cutter and the needle-nose pliers
  await uploadPhoto(page, KIT2);
  await expect(page.locator('#upMsg')).toHaveText(/Added “kit2” with 2 parts/, { timeout: 200_000 });
  const id = await page.locator('#tool').inputValue();
  await expect(page.locator('#layoutPane')).toBeVisible();
  await expect(page.locator('#partList [role=option]')).toHaveText(['Part 1', 'Part 2']);
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });

  // part 2 dragged 30 mm left (part 1 stays), then turned 90° with ]
  const s = Number(await page.locator('#plan').getAttribute('data-scale'));
  const [a1, a2] = await partsOnScreen(page);
  // a point on part 2's pocket: its pivot (the pocket's centroid) can fall between a pliers' handles
  let at = a2!;
  for (let r = 0, found = false; !found; r += 4) {
    expect(r).toBeLessThan(200);
    for (let k = 0; k < 360 && !found; k += r ? 30 : 360) {
      at = { x: a2!.x + r * Math.cos((k * Math.PI) / 180), y: a2!.y + r * Math.sin((k * Math.PI) / 180) };
      await page.mouse.click(at.x, at.y);
      found = (await page.locator('#scopeText').textContent()) === 'Part 2';
    }
  }
  await drag(page, at, { x: at.x - 30 * s, y: at.y });
  await expect.poll(async () => (await lastLayout(page))?.placements.length).toBe(2);
  const [b1, b2] = await partsOnScreen(page);
  const s2 = Number(await page.locator('#plan').getAttribute('data-scale')); // the view refits after a drag
  expect((b2!.x - b1!.x) / s2 - (a2!.x - a1!.x) / s).toBeCloseTo(-30, 0);
  expect((b2!.y - b1!.y) / s2 - (a2!.y - a1!.y) / s).toBeCloseTo(0, 0);
  const dragged = (await lastLayout(page))!.placements;
  await expect(page.locator('#plan')).toBeFocused();
  await page.keyboard.press(']');
  const turned = dragged[1]!.rot + 90 > 180 ? dragged[1]!.rot - 270 : dragged[1]!.rot + 90; // in (-180, 180], as kit.ts keeps angles
  await expect.poll(async () => (await lastLayout(page))?.placements[1]!.rot).toBeCloseTo(turned, 6);
  const arranged = (await lastLayout(page))!.placements;
  expect(arranged[0]).toEqual(dragged[0]);
  await expect(page.locator('#exp')).toHaveText(/Export STL/, { timeout: 60_000 });
  await expect(page.locator('#exp')).toBeEnabled();
  await expect(page.locator('#previewMsg')).toBeEmpty();
  await page.screenshot({ path: test.info().outputPath('kit-layout.png') });

  // the bin as a valid binary STL
  const [stlDl] = await Promise.all([page.waitForEvent('download'), page.locator('#exp').click()]);
  expect(stlDl.suggestedFilename()).toBe('gridfinity_kit2.stl');
  expect(checkStl(readFileSync((await stlDl.path())!))).toBeGreaterThan(1000);

  // the arrangement as SVG and DXF: a path per part in the tool and pocket layers, and the bin's outline
  const [svgDl] = await Promise.all([page.waitForEvent('download'), page.locator('#expSvg').click()]);
  expect(svgDl.suggestedFilename()).toBe('trace_kit2.svg');
  const svg = readFileSync((await svgDl.path())!, 'utf8');
  expect(svg.match(/<path id="tool-p\d+"/g)).toEqual(['<path id="tool-p1"', '<path id="tool-p2"']);
  expect(svg.match(/<path id="pocket-p\d+"/g)).toEqual(['<path id="pocket-p1"', '<path id="pocket-p2"']);
  expect(svg).toMatch(/<g id="bin" inkscape:groupmode="layer"[^>]*>\s*<path d="M[^"]+"\/>/);
  const [dxfDl] = await Promise.all([page.waitForEvent('download'), page.locator('#expDxf').click()]);
  const dxf = readFileSync((await dxfDl.path())!, 'utf8');
  expect([...dxf.matchAll(/\r\nPOLYLINE\r\n {2}8\r\n(\w+)\r\n/g)].map((m) => m[1])).toEqual(['TOOL', 'TOOL', 'POCKET', 'POCKET', 'BIN']);

  // the Trace pane: both parts as photographed, part 2 highlighted with its dimensions; clicking part 1
  // selects it there, in the part list and in the inspector
  await page.locator('#tabTrace').click();
  await expect(page.locator('#flat')).toHaveAttribute('data-selected', 'p2');
  await expect(page.locator('.trace')).toHaveClass(/has-measure/);
  await page.screenshot({ path: test.info().outputPath('kit-trace.png') });
  const box = (await page.locator('#flat').boundingBox())!;
  let hit = '';
  for (let y = 0.2; y < 0.8 && hit !== 'p1'; y += 0.02) {
    for (let x = 0.3; x < 0.8 && hit !== 'p1'; x += 0.04) {
      await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
      hit = (await page.locator('#flat').getAttribute('data-selected')) ?? '';
    }
  }
  expect(hit).toBe('p1');
  await expect(page.locator('#partList [aria-selected=true]')).toHaveText('Part 1');
  await expect(page.locator('#scopeText')).toHaveText('Part 1');
  await expect(page.locator('.trace')).toHaveClass(/has-measure/);

  // reloaded: the arrangement is back
  const stored = () => page.evaluate((key) => new Promise<number | null>((resolve) => {
    const rq = indexedDB.open('gridfinity-tool-studio-kits');
    rq.onsuccess = () => {
      const one = rq.result.transaction('uploads').objectStore('uploads').get(key);
      one.onsuccess = () => {
        resolve(one.result?.layout?.placements[1]?.rot ?? null);
        rq.result.close();
      };
    };
  }), id);
  await expect.poll(stored).toBeCloseTo(turned, 6);
  await page.reload();
  await open(page);
  await page.locator('#tool').selectOption(id);
  await expect.poll(async () => (await lastLayout(page))?.placements[1]?.rot).toBeCloseTo(turned, 6);
  const back = (await lastLayout(page))!.placements;
  for (const i of [0, 1]) {
    expect(back[i]!.x).toBeCloseTo(arranged[i]!.x, 6);
    expect(back[i]!.y).toBeCloseTo(arranged[i]!.y, 6);
    expect(back[i]!.rot).toBeCloseTo(arranged[i]!.rot, 6);
  }
  await expect(page.locator('#layoutPane')).toBeVisible();
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  expect(errors).toEqual([]);
});

type SentPath = { anchors: { p: [number, number]; kind: string }[] };
const sentPath = async (page: Page) => ((await sentPlacement(page)) as (SentPlacement & { path?: SentPath }) | undefined)?.path;
const outlinePoints = async (page: Page) => {
  const box = (await page.locator('#outlineCanvas').boundingBox())!;
  const pts = JSON.parse((await page.locator('#outlineCanvas').getAttribute('data-points')) ?? '[]') as [number, number][];
  return pts.map(([x, y]) => ({ x: box.x + x, y: box.y + y }));
};
const pointCount = async (page: Page) => Number((await page.locator('#outlineCount').textContent())!.split(' ')[0]);

test('outline: fit, edit points, undo and reset to the trace', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlinePane')).toBeVisible();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  const n0 = await pointCount(page);
  expect(n0).toBeGreaterThan(5);
  // nothing is sent until the outline is edited
  expect((await sentPath(page)) ?? null).toBeNull();

  // a point picked, then deleted: the part's outline now has one point fewer
  let pts = await outlinePoints(page);
  await page.mouse.click(pts[2]!.x, pts[2]!.y);
  await expect(page.locator('#outlineRemove')).toBeEnabled();
  await page.keyboard.press('d');
  await expect(page.locator('#outlineCount')).toHaveText(`${n0 - 1} points`);
  // A adds one after the selected point (the one now in its place), and undo takes it away again
  await page.mouse.click(pts[2]!.x, pts[2]!.y);
  await page.keyboard.press('a');
  await expect(page.locator('#outlineCount')).toHaveText(`${n0} points`);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('#outlineCount')).toHaveText(`${n0 - 1} points`);
  await expect.poll(async () => (await sentPath(page))?.anchors.length).toBe(n0 - 1);
  await expect(page.locator('#sym')).toBeDisabled();

  // a point dragged 3 mm right moves it in the part's outline
  const s = Number(await page.locator('#outlineCanvas').getAttribute('data-scale'));
  pts = await outlinePoints(page);
  const before = (await sentPath(page))!.anchors[4]!.p;
  await page.mouse.move(pts[4]!.x, pts[4]!.y);
  await page.mouse.down();
  await page.mouse.move(pts[4]!.x + 3 * s, pts[4]!.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await sentPath(page))!.anchors[4]!.p[0]).toBeCloseTo(before[0] + 3, 0);

  // double-click switches a point between corner and smooth; undo switches it back
  const kind0 = (await sentPath(page))!.anchors[4]!.kind;
  pts = await outlinePoints(page);
  await page.mouse.dblclick(pts[4]!.x, pts[4]!.y);
  await expect.poll(async () => (await sentPath(page))!.anchors[4]!.kind).not.toBe(kind0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await sentPath(page))!.anchors[4]!.kind).toBe(kind0);
  await page.screenshot({ path: test.info().outputPath('outline-light.png') });

  // a corner rounded with R: it becomes two smooth points joined by an arc
  // (one of the fitted outline's own corners: a point that turns)
  pts = await outlinePoints(page);
  let corner = -1;
  for (let k = 0; k < pts.length && corner < 0; k++) {
    await page.mouse.click(pts[k]!.x, pts[k]!.y);
    if ((await page.locator('#outlineKind').textContent()) === 'Make smooth') corner = k;
  }
  expect(corner).toBeGreaterThanOrEqual(0);
  await expect(page.locator('#outlineRound')).toBeEnabled();
  await page.locator('#outlineRadius').fill('1');
  const n1 = await pointCount(page);
  await page.locator('#outlineRound').click();
  await expect(page.locator('#outlineStatus')).toContainText(/rounded to [\d.]+ mm/);
  await expect.poll(() => pointCount(page)).toBe(n1 + 1);
  await expect.poll(async () => (await sentPath(page))?.anchors.length).toBe(n1 + 1);

  // minus refits with less detail (the slider moves with it), then the slider all the way: fewer points
  const n2 = await pointCount(page);
  await page.locator('#outlineCanvas').focus();
  await page.keyboard.press('-');
  await expect(page.locator('#outlineDetail')).toHaveValue('0.35');
  await page.locator('#outlineDetail').evaluate((el: HTMLInputElement) => {
    el.value = '1';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect.poll(() => pointCount(page)).toBeLessThan(n2);
  await expect.poll(async () => (await sentPath(page))?.anchors.length).toBe(await pointCount(page));

  // back to the trace: no path is sent, and Symmetric applies again
  await page.locator('#outlineReset').click();
  await expect.poll(async () => (await sentPath(page)) ?? null).toBeNull();
  await expect(page.locator('#sym')).toBeEnabled();
  await expect(page.locator('#exp')).toHaveText(/Export STL/, { timeout: 60_000 });
  expect(errors).toEqual([]);
});

test('the finger slot shortens down to a round hole, or moves to the tip', async ({ page }) => {
  const errors = pageErrors(page);
  await open(page);
  const width = async () => Number((await page.locator('#pdim').textContent())!.split('×')[0]);
  await expect(page.locator('#pdim')).toHaveText(/×/);
  const full = await width();
  await setSlider(page, 'slotSpan', 0);
  await expect(page.locator('#slotSpanV')).toHaveText('Circle');
  await expect.poll(width).toBeLessThan(full - 5);
  const circle = await width();
  await setSlider(page, 'slotSpan', 0.5);
  await expect(page.locator('#slotSpanV')).toHaveText('50');
  await expect.poll(width).toBeGreaterThan(circle);
  // at the tip: no slot across, so narrower still than half a slot; Other end becomes available
  await page.locator('#slotTipBtn').click();
  await expect(page.locator('#slotTipBtn')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#slotSpan')).toBeDisabled();
  await expect(page.locator('#slotFlipBtn')).toBeEnabled();
  await page.locator('#slotFlipBtn').click();
  await expect(page.locator('#slotFlipBtn')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#slotAcross').click();
  await expect(page.locator('#slotSpan')).toBeEnabled();
  await expect(page.locator('#exp')).toHaveText(/Export STL/, { timeout: 60_000 });
  expect(errors).toEqual([]);
});

test('Arrange packs a kit into the fewest cells, one undo step', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await openKit(page);
  // pile the parts on each other, then arrange them apart
  const pts = await partsOnScreen(page);
  await drag(page, pts[1]!, pts[0]!);
  await expect(page.locator('#layoutWarnings li')).not.toHaveCount(0);
  await expect.poll(async () => (await lastLayout(page)) !== null).toBe(true);
  const piled = await lastLayout(page);
  await page.locator('#arrangeBtn').click();
  await expect(page.locator('#layoutStatus')).toHaveText(/^Arranged to fit a [\d.]+×[\d.]+ bin\.$/);
  await expect(page.locator('#layoutWarnings li')).toHaveCount(0);
  const [nx, ny] = (await page.locator('#layoutStatus').textContent())!.match(/([\d.]+)×([\d.]+)/)!.slice(1).map(Number);
  await expect(page.locator('#cells')).toHaveText(`${nx}×${ny}`);
  // every part's axis along x or y
  for (const pl of (await lastLayout(page))!.placements) expect(Math.abs(((pl.rot % 90) + 90) % 90 - 45)).toBeGreaterThan(40);
  await page.locator('#plan').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => JSON.stringify((await lastLayout(page))?.placements.map((q) => [q.x, q.y]))).toBe(JSON.stringify(piled!.placements.map((q) => [q.x, q.y])));
  expect(errors).toEqual([]);
});

test('outline: undoing an added last point leaves the pane working', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  const n = await pointCount(page);
  // the last point, then a point after it (selected, the new last one), then undo: fewer points than the
  // selection's index
  await page.locator('#outlineCanvas').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('a');
  await expect(page.locator('#outlineCount')).toHaveText(`${n + 1} points`);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('#outlineCount')).toHaveText(`${n} points`);
  // keys and clicks still work
  await page.keyboard.press('ArrowLeft');
  const pts = await outlinePoints(page);
  await page.mouse.click(pts[1]!.x, pts[1]!.y);
  await expect(page.locator('#outlineRemove')).toBeEnabled();
  expect(errors).toEqual([]);
});

const zoomOf = async (page: Page) => Number(await page.locator('#outlineCanvas').getAttribute('data-zoom'));
const scaleOf = async (page: Page) => Number(await page.locator('#outlineCanvas').getAttribute('data-scale'));
/** A spot on the outline canvas more than 40 px from the outline and clear of the pane's bars. */
const emptySpot = async (page: Page) => {
  const box = (await page.locator('#outlineCanvas').boundingBox())!;
  const pts = await outlinePoints(page);
  const segDist = (x: number, y: number, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
  };
  let best = { x: 0, y: 0, d: -1 };
  for (let x = box.x + 60; x < box.x + box.width - 60; x += 40) {
    for (let y = box.y + 140; y < box.y + box.height - 160; y += 40) {
      const d = Math.min(...pts.map((p, i) => segDist(x, y, p, pts[(i + 1) % pts.length]!)));
      if (d > best.d) best = { x, y, d };
    }
  }
  expect(best.d).toBeGreaterThan(40);
  return best;
};

test('outline: zoom about the cursor, in steps, and back to fit', async ({ page }) => {
  const errors = pageErrors(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  const s0 = await scaleOf(page);
  expect(await zoomOf(page)).toBe(1);
  await expect(page.locator('#outlineZoomFit')).toHaveText('100%');
  await expect(page.locator('#outlineZoomFit')).toBeDisabled();
  await expect(page.locator('#outlineZoomOut')).toBeDisabled();
  await expect(page.locator('#outlineZoomIn')).toBeEnabled();

  // the wheel zooms about the cursor: the point under it stays put, the others spread from it
  const p0 = await outlinePoints(page);
  await page.mouse.move(p0[4]!.x, p0[4]!.y);
  await page.mouse.wheel(0, -300); // exp(300 * 0.002) = 1.822
  await expect.poll(() => zoomOf(page)).toBeCloseTo(1.822, 2);
  expect(await scaleOf(page)).toBeCloseTo(s0 * 1.822, 1);
  const p1 = await outlinePoints(page);
  expect(Math.abs(p1[4]!.x - p0[4]!.x)).toBeLessThan(1);
  expect(Math.abs(p1[4]!.y - p0[4]!.y)).toBeLessThan(1);
  expect(Math.abs((p1[0]!.x - p1[4]!.x) - (p0[0]!.x - p0[4]!.x) * 1.822)).toBeLessThan(1.5);
  await expect(page.locator('#outlineZoomFit')).toHaveText('182%');

  // a trackpad pinch arrives as a wheel event with Control held
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -20); // exp(20 * 0.01) = 1.2214
  await page.keyboard.up('Control');
  await expect.poll(() => zoomOf(page)).toBeCloseTo(2.226, 2);

  // the percentage fits the outline again, and hands focus to the canvas as it disables itself
  await page.locator('#outlineZoomFit').click();
  expect(await zoomOf(page)).toBe(1);
  expect(await scaleOf(page)).toBeCloseTo(s0, 3);
  const p2 = await outlinePoints(page);
  expect(Math.abs(p2[4]!.x - p0[4]!.x)).toBeLessThan(0.5);
  await expect(page.locator('#outlineCanvas')).toBeFocused();

  // the buttons step through the levels; a double-click on an empty spot fits
  await page.locator('#outlineZoomIn').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('150%');
  await page.locator('#outlineZoomIn').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('200%');
  const spot = await emptySpot(page);
  await page.mouse.dblclick(spot.x, spot.y);
  await expect(page.locator('#outlineZoomFit')).toHaveText('100%');
  for (let i = 0; i < 6; i++) await page.locator('#outlineZoomIn').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('800%');
  await expect(page.locator('#outlineZoomIn')).toBeDisabled();
  await page.locator('#outlineZoomOut').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('600%');

  // another tool starts fitted
  await page.locator('#tool').selectOption('studfinder');
  await expect.poll(() => zoomOf(page)).toBe(1);
  await expect(page.locator('#outlineZoomFit')).toHaveText('100%');
  expect(errors).toEqual([]);
});

/** Index of the outline point nearest the middle of the canvas, where a zoomed view shows it clear of the bars. */
const middlePoint = async (page: Page) => {
  const box = (await page.locator('#outlineCanvas').boundingBox())!;
  const pts = await outlinePoints(page);
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const far = (p: { x: number; y: number }) => Math.hypot(p.x - cx, p.y - cy);
  let best = 0;
  pts.forEach((p, i) => { if (far(p) < far(pts[best]!)) best = i; });
  expect(Math.abs(pts[best]!.x - cx)).toBeLessThan(box.width / 2 - 60);
  expect(Math.abs(pts[best]!.y - cy)).toBeLessThan(box.height / 2 - 160);
  return best;
};

test('outline: pan a zoomed view, edit in it, and keep it through a rebuild and a resize', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  const canvas = page.locator('#outlineCanvas');
  const drag = async (from: { x: number; y: number }, dx: number, dy: number) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
    await page.mouse.up();
  };

  // at fit there is nothing to pan
  let p0 = await outlinePoints(page);
  await drag(await emptySpot(page), -40, 25);
  let p1 = await outlinePoints(page);
  expect(Math.abs(p1[0]!.x - p0[0]!.x)).toBeLessThan(0.5);

  // zoomed, a drag on an empty spot moves the outline with the pointer
  await page.locator('#outlineZoomIn').click();
  await page.locator('#outlineZoomIn').click();
  p0 = await outlinePoints(page);
  await drag(await emptySpot(page), -40, 25);
  p1 = await outlinePoints(page);
  expect(p1[0]!.x - p0[0]!.x).toBeCloseTo(-40, 0);
  expect(p1[0]!.y - p0[0]!.y).toBeCloseTo(25, 0);

  // a pan keeps the selected point; a click on an empty spot lets it go
  const picked = await middlePoint(page);
  await page.mouse.click(p1[picked]!.x, p1[picked]!.y);
  await expect(page.locator('#outlineRemove')).toBeEnabled();
  await drag(await emptySpot(page), 20, 0);
  await expect(page.locator('#outlineRemove')).toBeEnabled();
  const spot = await emptySpot(page);
  await page.mouse.click(spot.x, spot.y);
  await expect(page.locator('#outlineRemove')).toBeDisabled();

  // a point dragged 3 mm right in the zoomed, panned view moves 3 mm in the part's outline
  const s = await scaleOf(page);
  const box = (await canvas.boundingBox())!;
  const [ox] = JSON.parse((await canvas.getAttribute('data-origin'))!) as [number, number];
  const m = await middlePoint(page);
  const pts = await outlinePoints(page);
  const beforeMm = (pts[m]!.x - box.x - ox) / s;
  await drag(pts[m]!, 3 * s, 0);
  await expect.poll(async () => (await sentPath(page))?.anchors[m]?.p[0]).toBeCloseTo(beforeMm + 3, 0);
  // the rebuild that follows leaves the zoom alone
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  expect(await zoomOf(page)).toBe(2);

  // the wheel is ignored while a point is dragged
  const held = (await outlinePoints(page))[await middlePoint(page)]!;
  await page.mouse.move(held.x, held.y);
  await page.mouse.down();
  await page.mouse.move(held.x + 10, held.y, { steps: 2 });
  await page.mouse.wheel(0, -300);
  expect(await zoomOf(page)).toBe(2);
  await page.mouse.up();

  // a resize keeps the zoom
  await page.setViewportSize({ width: 1100, height: 800 });
  // wait until the pane has been redrawn at its new size
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => Math.abs(c.width / devicePixelRatio - c.getBoundingClientRect().width))).toBeLessThan(1);
  expect(await zoomOf(page)).toBe(2);
  await expect(page.locator('#outlineZoomFit')).toHaveText('200%');

  // a cancelled pan puts the view back where it started
  await page.evaluate(() => {
    document.getElementById('outlineCanvas')!.addEventListener('pointerdown',
      (e) => { (window as unknown as { pid: number }).pid = e.pointerId; }, { once: true });
  });
  const r0 = await outlinePoints(page);
  const away = await emptySpot(page);
  await page.mouse.move(away.x, away.y);
  await page.mouse.down();
  await page.mouse.move(away.x - 40, away.y + 25, { steps: 4 });
  const pid = await page.evaluate(() => (window as unknown as { pid: number }).pid);
  await canvas.dispatchEvent('pointercancel', { pointerId: pid, isPrimary: true });
  const r1 = await outlinePoints(page);
  expect(Math.abs(r1[0]!.x - r0[0]!.x)).toBeLessThan(0.5);
  await page.mouse.up();
  expect(errors).toEqual([]);
});

test('outline: Tab keeps the point it picks in view when zoomed', async ({ page }) => {
  const errors = pageErrors(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  for (let i = 0; i < 6; i++) await page.locator('#outlineZoomIn').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('800%');
  const canvas = page.locator('#outlineCanvas');
  await canvas.focus();
  const box = (await canvas.boundingBox())!;
  const n = await pointCount(page);
  let middle: { x: number; y: number } | null = null;
  for (let i = 0; i < n; i++) {
    await page.keyboard.press('Tab');
    await expect(page.locator('#outlineStatus')).toHaveText(new RegExp(`^Point ${i + 1} of ${n}`));
    const p = (await outlinePoints(page))[i]!;
    // every point, the outermost ones too, comes to the same spot in the middle of the pane
    middle ??= p;
    expect(Math.abs(p.x - middle.x)).toBeLessThan(1.5);
    expect(Math.abs(p.y - middle.y)).toBeLessThan(1.5);
  }
  expect(Math.abs(middle!.x - (box.x + box.width / 2))).toBeLessThan(box.width / 6);
  expect(Math.abs(middle!.y - (box.y + box.height / 2))).toBeLessThan(box.height / 6);
  expect(errors).toEqual([]);
});

test('outline: zooming out of a panned view keeps the point under the cursor', async ({ page }) => {
  const errors = pageErrors(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  // the outline's lowest point brought to the middle at 400%: a view panned to the end of the part
  const fit = await outlinePoints(page);
  const low = fit.reduce((best, p, i) => (p.y > fit[best]!.y ? i : best), 0);
  for (let i = 0; i < 4; i++) await page.locator('#outlineZoomIn').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('400%');
  await page.locator('#outlineCanvas').focus();
  for (let i = 0; i <= low; i++) await page.keyboard.press('Tab');
  await expect(page.locator('#outlineStatus')).toHaveText(new RegExp(`^Point ${low + 1} of `));
  const before = (await outlinePoints(page))[low]!;
  await page.mouse.move(before.x, before.y);
  await page.mouse.wheel(0, 100); // exp(-100 * 0.002): 400% to 327%
  await expect.poll(() => zoomOf(page)).toBeCloseTo(3.275, 2);
  const after = (await outlinePoints(page))[low]!;
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  expect(errors).toEqual([]);
});

test('outline: a pan held while the tool changes leaves the next tool fitted', async ({ page }) => {
  const errors = pageErrors(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  await page.locator('#outlineZoomIn').click();
  await page.locator('#outlineZoomIn').click();
  const spot = await emptySpot(page);
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await page.mouse.move(spot.x - 30, spot.y, { steps: 3 });
  // the tool changes under the held pointer (from the keyboard, say)
  await page.locator('#tool').selectOption('studfinder');
  await expect.poll(() => zoomOf(page)).toBe(1);
  await page.mouse.move(spot.x - 60, spot.y, { steps: 3 });
  expect(await zoomOf(page)).toBe(1);
  await page.mouse.up();
  expect(await zoomOf(page)).toBe(1);
  expect(errors).toEqual([]);
});

test('outline: in a narrow window the zoom buttons stay in the pane and the outline clears the controls', async ({ page }) => {
  const errors = pageErrors(page);
  // narrow enough that the controls take two rows, and short enough that the part is fitted to the pane's height
  await page.setViewportSize({ width: 1200, height: 560 });
  await openKit(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  const pane = (await page.locator('#outlinePane').boundingBox())!;
  for (const id of ['outlineZoomOut', 'outlineZoomFit', 'outlineZoomIn']) {
    const b = (await page.locator(`#${id}`).boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(pane.x);
    expect(b.x + b.width).toBeLessThanOrEqual(pane.x + pane.width);
  }
  // the fitted outline starts below the controls, however many rows they take
  const rows = (await page.locator('.outline-top').boundingBox())!;
  const pts = await outlinePoints(page);
  expect(Math.min(...pts.map((p) => p.y))).toBeGreaterThan(rows.y + rows.height);
  await page.locator('#outlineZoomIn').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('150%');
  await page.locator('#outlineZoomOut').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('100%');
  await page.locator('#outlineZoomIn').click();
  await page.locator('#outlineZoomFit').click();
  await expect(page.locator('#outlineZoomFit')).toHaveText('100%');
  expect(errors).toEqual([]);
});

test('a kit\'s Mixed controls don\'t carry over to a tool without a layout of its own', async ({ page }) => {
  const errors = pageErrors(page);
  await openKit(page);
  // part 2 without a finger slot: with no part selected, Grab slot is Mixed
  await page.locator('#partList [role=option]').nth(1).click();
  await page.locator('#slotTipBtn').click();
  await page.locator('#slotOn').uncheck();
  await page.locator('#scopeClear').click();
  await expect(page.locator('#slotOn')).toHaveClass(/mixed/);
  await expect(page.locator('#slotTipBtn')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#slotAcross')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#clearanceV')).not.toHaveText('Mixed');
  // a preset takes the inspector's own values again: its finger slot is on and nothing reads Mixed
  await page.locator('#tool').selectOption('groovejoint');
  await expect(page.locator('#slotOn')).toBeChecked();
  await expect(page.locator('#slotAcross')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#slotSpan')).toBeEnabled();
  await expect(page.locator('#slotOn')).not.toHaveClass(/mixed/);
  for (const id of ['clearanceV', 'slotDV', 'slotFracV', 'slotSpanV', 'depthV']) await expect(page.locator(`#${id}`)).not.toHaveText('Mixed');
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  expect(errors).toEqual([]);
});

test('an upload saved by the single-tool version is carried over, and left for that version', async ({ page }) => {
  const errors = pageErrors(page);
  await open(page);
  // a schema-1 record in the old database, as the single-tool version saved it
  const p = JSON.parse(readFileSync(here('../../tests/fixtures/web-presets/stripper.json'), 'utf-8'));
  await page.evaluate(async (p) => {
    const sheetViewJpeg = await (await fetch('presets/studfinder-sheet.jpg')).blob();
    const record = {
      id: 'up-legacy1', label: 'Old stripper', sym: false, outline: p.outline_mm, crop: p.crop_mm, up2sheet: p.up2sheet,
      symmetry: { outline: p.symmetric_outline_mm, score: p.symmetry_score, axisDeg: 0, offset: 0 },
      sheetViewJpeg, sheetBox: p.sheet_box_mm, schema: 1, created: 1, used: 1,
    };
    await new Promise<void>((resolve, reject) => {
      const rq = indexedDB.open('gridfinity-tool-studio');
      rq.onupgradeneeded = () => rq.result.createObjectStore('uploads');
      rq.onerror = () => reject(rq.error);
      rq.onsuccess = () => {
        const tx = rq.result.transaction('uploads', 'readwrite');
        tx.objectStore('uploads').put(record, record.id);
        tx.oncomplete = () => { rq.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, p);
  await page.reload();
  await open(page);
  // it is in the menu, and builds
  await expect(page.locator('#tool optgroup[label="Your uploads"] option')).toHaveText(['Old stripper']);
  await page.locator('#tool').selectOption('up-legacy1');
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  // the old database still has it as it was, so an old tab still open keeps working (and deletes nothing)
  const keys = (db: string) => page.evaluate((db) => new Promise<{ key: string; schema: unknown }[]>((resolve, reject) => {
    const rq = indexedDB.open(db);
    rq.onerror = () => reject(rq.error);
    rq.onsuccess = () => {
      const all = rq.result.transaction('uploads').objectStore('uploads').getAll();
      const ks = rq.result.transaction('uploads').objectStore('uploads').getAllKeys();
      all.onsuccess = () => ks.onsuccess = () => {
        resolve((ks.result as string[]).map((key, i) => ({ key, schema: (all.result[i] as { schema: unknown }).schema })));
        rq.result.close();
      };
    };
  }), db);
  expect(await keys('gridfinity-tool-studio')).toEqual([{ key: 'up-legacy1', schema: 1 }]);
  expect(await keys('gridfinity-tool-studio-kits')).toEqual([{ key: 'up-legacy1', schema: 2 }]);
  // removing it removes it from both, so it isn't carried over again
  await page.locator('#rmBtn').click();
  await expect(page.locator('#tool optgroup[label="Your uploads"] option')).toHaveCount(0);
  await expect.poll(() => keys('gridfinity-tool-studio')).toEqual([]);
  await page.reload();
  await open(page);
  await expect(page.locator('#tool optgroup[label="Your uploads"] option')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a pane picked before the tool\'s outline comes back stays picked', async ({ page }) => {
  const errors = pageErrors(page);
  // outline answers from the worker arrive 1.5 s late (a slow machine)
  await page.addInitScript(() => {
    const add = Worker.prototype.addEventListener;
    Worker.prototype.addEventListener = function (this: Worker, type: string, fn: EventListenerOrEventListenerObject, ...rest: never[]) {
      if (type !== 'message' || typeof fn !== 'function') return add.call(this, type, fn, ...rest);
      return add.call(this, type, (e: Event) => {
        const kind = (e as MessageEvent<{ kind?: string; ok?: boolean }>).data?.kind;
        if (kind === 'outline') setTimeout(() => fn.call(this, e), 1500);
        else fn.call(this, e);
      }, ...rest);
    } as typeof Worker.prototype.addEventListener;
  });
  await open(page);
  // a single tool opens in Trace once its outline is in; picking Layout before then holds
  await page.locator('#tool').selectOption('studfinder');
  await page.locator('#tabLayout').click();
  await page.waitForTimeout(3000);
  await expect(page.locator('#layoutPane')).toBeVisible();
  await expect(page.locator('#tabLayout')).toHaveAttribute('aria-selected', 'true');
  expect(errors).toEqual([]);
});

test('outline: a symmetric part is edited as a mirrored pair', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  await page.locator('#tool').selectOption('studfinder');
  await expect(page.locator('#sym')).toBeChecked();
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCanvas')).toHaveAttribute('data-mirrored', 'true');
  const n = await pointCount(page);
  expect(n % 2).toBe(0);
  // drag point 3 by 3 mm: its mirror image (point n - 3) moves by as much
  const s = Number(await page.locator('#outlineCanvas').getAttribute('data-scale'));
  const before = await outlinePoints(page);
  await page.mouse.move(before[3]!.x, before[3]!.y);
  await page.mouse.down();
  await page.mouse.move(before[3]!.x + 3 * s, before[3]!.y + 1 * s, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await sentPlacement(page) as { pathSym?: boolean } | undefined)?.pathSym).toBe(true);
  const after = await outlinePoints(page);
  await page.mouse.click(after[3]!.x, after[3]!.y);
  await page.screenshot({ path: test.info().outputPath('outline-mirrored.png') });
  const moved = (k: number) => Math.hypot(after[k]!.x - before[k]!.x, after[k]!.y - before[k]!.y) / s;
  expect(moved(3)).toBeGreaterThan(2.5);
  expect(Math.abs(moved(n - 3) - moved(3))).toBeLessThan(0.2);
  expect(moved(5)).toBeLessThan(0.05);
  // still symmetric: Symmetric stays on and can be turned off
  await expect(page.locator('#sym')).toBeEnabled();
  // with Symmetric off it is edited as a whole, and then Symmetric no longer applies to it
  await page.locator('#sym').uncheck();
  await expect(page.locator('#outlineCanvas')).toHaveAttribute('data-mirrored', 'false');
  const pts = await outlinePoints(page);
  await page.mouse.click(pts[3]!.x, pts[3]!.y);
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await sentPlacement(page) as { pathSym?: boolean } | undefined)?.pathSym ?? false).toBe(false);
  await expect(page.locator('#sym')).toBeDisabled();
  expect(errors).toEqual([]);
});

// ---- wells: deeper spots in a part's pocket floor, placed in the Outline pane
type SentWell = { kind: string; x: number; y: number; d?: number; w?: number; h?: number; deeper: number; through?: true };
/** The wells of placement `i` in the layout last sent with an outline request. */
const sentWells = async (page: Page, i = 0) =>
  ((await lastLayout(page))?.placements[i] as (SentPlacement & { wells?: SentWell[] }) | undefined)?.wells;
/** Each well's centre and grips on the outline canvas (page px). */
const wellsOnScreen = async (page: Page) => {
  const box = (await page.locator('#outlineCanvas').boundingBox())!;
  const wells = JSON.parse((await page.locator('#outlineCanvas').getAttribute('data-wells')) ?? '[]') as { at: [number, number]; grips: [number, number][] }[];
  const px = ([x, y]: [number, number]) => ({ x: box.x + x, y: box.y + y });
  return wells.map((w) => ({ at: px(w.at), grips: w.grips.map(px) }));
};
const selectedWell = (page: Page) => page.locator('#outlineCanvas').getAttribute('data-well');
/** The pocket's width and length (mm), as the inspector lists them. */
const pocketSize = async (page: Page) => (await page.locator('#pocketDims').textContent())!.match(/[\d.]+/g)!.slice(0, 2).map(Number) as [number, number];
const undo = async (page: Page) => {
  await page.locator('#outlineCanvas').focus();
  await page.keyboard.press('ControlOrMeta+z');
};

test('outline: a well is added, moved and resized, and undo takes each step back', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  await expect(page.locator('#outlineAddCircle')).toBeEnabled();
  await expect(page.locator('#outlineAddRect')).toBeEnabled();
  expect((await sentWells(page)) ?? null).toBeNull();
  expect(await wellsOnScreen(page)).toEqual([]);
  expect(await selectedWell(page)).toBe('');

  // a circle appears in the middle of the view, picked
  await page.locator('#outlineAddCircle').click();
  await expect.poll(async () => (await wellsOnScreen(page)).length).toBe(1);
  expect(await selectedWell(page)).toBe('0');
  await expect(page.locator('#outlineStatus')).toHaveText('Circle well added: 10 mm across, 2 mm deeper.');
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  const made = (await sentWells(page))![0]!;
  expect(made).toMatchObject({ kind: 'circle', d: 10, deeper: 2 });

  // dragged by its middle onto the left end of the finger slot, where the pocket is clear of the outline
  const s = await scaleOf(page);
  const [pw, ph] = await pocketSize(page);
  const to = { x: made.x - pw / 2 + 10.5, y: made.y - 0.1 * ph };
  let wells = await wellsOnScreen(page);
  await drag(page, wells[0]!.at, { x: wells[0]!.at.x + (to.x - made.x) * s, y: wells[0]!.at.y + (to.y - made.y) * s });
  await expect.poll(async () => Math.abs((await sentWells(page))![0]!.x - to.x)).toBeLessThan(0.5);
  expect(Math.abs((await sentWells(page))![0]!.y - to.y)).toBeLessThan(0.5);
  expect((await sentWells(page))![0]!.d).toBe(10);
  const moved = (await sentWells(page))![0]!;

  // its first grip dragged 3 mm further out: 16 mm across, about the same centre
  wells = await wellsOnScreen(page);
  expect(wells[0]!.grips).toHaveLength(4);
  await drag(page, wells[0]!.grips[0]!, { x: wells[0]!.grips[0]!.x + 3 * s, y: wells[0]!.grips[0]!.y });
  await expect.poll(async () => Math.abs((await sentWells(page))![0]!.d! - 16)).toBeLessThan(1);
  expect((await sentWells(page))![0]).toMatchObject({ x: moved.x, y: moved.y });

  // a rectangle, added where the circle first was and picked instead of it
  await page.locator('#outlineAddRect').click();
  await expect.poll(async () => (await sentWells(page))?.length).toBe(2);
  expect(await selectedWell(page)).toBe('1');
  expect((await sentWells(page))![1]).toMatchObject({ kind: 'rect', x: made.x, y: made.y, w: 12, h: 8, deeper: 2 });
  await expect(page.locator('#outlineStatus')).toHaveText('Rectangle well added: 12 × 8 mm, 2 mm deeper.');
  // its far corner dragged out: the near corner stays where it is
  wells = await wellsOnScreen(page);
  await drag(page, wells[1]!.grips[2]!, { x: wells[1]!.grips[2]!.x + 4 * s, y: wells[1]!.grips[2]!.y + 2 * s });
  await expect.poll(async () => Math.abs((await sentWells(page))![1]!.w! - 16)).toBeLessThan(1);
  const r = (await sentWells(page))![1]!;
  expect(Math.abs(r.h! - 10)).toBeLessThan(1);
  expect(r.x - r.w! / 2).toBeCloseTo(made.x - 6, 2);
  expect(r.y - r.h! / 2).toBeCloseTo(made.y - 4, 2);

  // picking: a well, a point of the outline, an empty spot, Escape
  wells = await wellsOnScreen(page);
  await page.mouse.click(wells[0]!.at.x, wells[0]!.at.y);
  expect(await selectedWell(page)).toBe('0');
  const pts = await outlinePoints(page);
  await page.mouse.click(pts[2]!.x, pts[2]!.y);
  expect(await selectedWell(page)).toBe('');
  await expect(page.locator('#outlineRemove')).toBeEnabled();
  await page.mouse.click(wells[0]!.at.x, wells[0]!.at.y);
  expect(await selectedWell(page)).toBe('0');
  await expect(page.locator('#outlineRemove')).toBeDisabled();
  const spot = await emptySpot(page);
  await page.mouse.click(spot.x, spot.y);
  expect(await selectedWell(page)).toBe('');
  await page.mouse.click(wells[1]!.at.x, wells[1]!.at.y);
  expect(await selectedWell(page)).toBe('1');
  await page.keyboard.press('Escape');
  expect(await selectedWell(page)).toBe('');
  // none of that picking changed anything
  expect((await sentWells(page))![1]).toEqual(r);

  // undo takes back the rectangle's resize, the rectangle, the circle's resize, its move, and the circle
  await undo(page);
  await expect.poll(async () => (await sentWells(page))?.[1]?.w).toBe(12);
  await undo(page);
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  expect((await wellsOnScreen(page)).length).toBe(1);
  await undo(page);
  await expect.poll(async () => (await sentWells(page))![0]!.d).toBe(10);
  await undo(page);
  await expect.poll(async () => (await sentWells(page))![0]!.x).toBe(made.x);
  await undo(page);
  await expect.poll(async () => (await sentWells(page)) ?? null).toBeNull();
  expect(await wellsOnScreen(page)).toEqual([]);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  expect((await sentWells(page))![0]).toEqual(made);

  // a double-click on a well leaves a zoomed view as it is (on an empty spot it fits the view)
  await page.locator('#outlineZoomIn').click();
  await page.locator('#outlineZoomIn').click();
  expect(await zoomOf(page)).toBe(2);
  wells = await wellsOnScreen(page);
  await page.mouse.dblclick(wells[0]!.at.x, wells[0]!.at.y);
  expect(await zoomOf(page)).toBe(2);
  expect(await selectedWell(page)).toBe('0');
  // a well is added at the middle of the view: Tab brings point 1 there, and the new well lands on it
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(page.locator('#outlineStatus')).toHaveText(/^Point 1 of/);
  const first = (await outlinePoints(page))[0]!;
  await page.locator('#outlineAddRect').click();
  await expect.poll(async () => (await wellsOnScreen(page)).length).toBe(2);
  const added = (await wellsOnScreen(page))[1]!;
  expect(Math.hypot(added.at.x - first.x, added.at.y - first.y)).toBeLessThan(1.5);
  await page.screenshot({ path: test.info().outputPath('outline-wells.png') });
  expect(errors).toEqual([]);
});

test('outline: a rectangle well is turned by its handle or its field, and snaps to the centre line', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  const canvas = page.locator('#outlineCanvas');
  const status = page.locator('#outlineStatus');
  const field = page.locator('#outlineWellTurn');
  type P = { x: number; y: number };
  /** Each well's middle, angle and turn handle on the canvas (page px), and the centre line: two of its points
   * and its angle; null while it is not drawn. */
  const drawn = async () => {
    const box = (await canvas.boundingBox())!;
    const px = ([x, y]: [number, number]): P => ({ x: box.x + x, y: box.y + y });
    const wells = JSON.parse((await canvas.getAttribute('data-wells')) ?? '[]') as { at: [number, number]; rot: number; turn: [number, number] | null }[];
    const g = await canvas.getAttribute('data-guide');
    const line = g ? JSON.parse(g) as { at: [[number, number], [number, number]]; deg: number } : null;
    return {
      wells: wells.map((w) => ({ at: px(w.at), rot: w.rot, turn: w.turn && px(w.turn) })),
      line: line && { a: px(line.at[0]), b: px(line.at[1]), deg: line.deg },
    };
  };
  /** How far `q` is from the line through `a` and `b` (px). */
  const off = (q: P, { a, b }: { a: P; b: P }) => Math.abs((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y);
  /** The handle dragged to where it stands when the well is turned to `deg`, with Alt held if `free`. */
  const turnTo = async (deg: number, free = false, hold?: () => Promise<void>) => {
    const { at, turn } = (await drawn()).wells[0]!;
    const r = Math.hypot(turn!.x - at.x, turn!.y - at.y), t = (deg * Math.PI) / 180;
    if (free) await page.keyboard.down('Alt');
    await drag(page, turn!, { x: at.x + r * Math.sin(t), y: at.y - r * Math.cos(t) }, hold);
    if (free) await page.keyboard.up('Alt');
  };
  const rot = async () => (await drawn()).wells[0]!.rot;
  const sentRot = async () => ((await sentWells(page))?.[0] as (SentWell & { rot?: number }) | undefined)?.rot ?? 0;

  // Symmetric is off and no well is picked: no centre line
  await expect(canvas).toHaveAttribute('data-mirrored', 'false');
  expect((await drawn()).line).toBeNull();

  // a rectangle, made long so its handle is far from its middle: upright, its handle above it, the line drawn
  await page.locator('#outlineAddRect').click();
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  await page.locator('#outlineWellSize2').fill('40');
  await page.locator('#outlineWellSize2').press('Enter');
  await expect.poll(async () => (await sentWells(page))![0]!.h).toBe(40);
  await expect(field).toBeVisible();
  await expect(field).toHaveValue('0');
  let d = await drawn();
  expect(d.wells[0]!.rot).toBe(0);
  expect(Math.abs(d.wells[0]!.turn!.x - d.wells[0]!.at.x)).toBeLessThan(0.5);
  expect(d.wells[0]!.turn!.y).toBeLessThan(d.wells[0]!.at.y - 20 * (await scaleOf(page)));
  expect(d.line).not.toBeNull();
  const axis = d.line!.deg;
  expect(Math.abs(axis)).toBeLessThan(10);
  const snapped = Math.round(axis * 100) / 100;

  // turned freely, well away from the line's angle
  await turnTo(40);
  expect(Math.abs(await rot() - 40)).toBeLessThan(1.5);
  await expect(status).toHaveText(/^Well 1 turned to [\d.]+°\.$/);
  await expect.poll(sentRot).toBe(await rot());
  await expect(field).toHaveValue(String(await rot()));

  // let go within a few degrees of the line, it lies along it; the line is drawn solid while it is held there
  await turnTo(axis + 3, false, async () => expect(canvas).toHaveAttribute('data-snapped', 'true'));
  expect(await rot()).toBe(snapped);
  await expect(canvas).toHaveAttribute('data-snapped', 'false');
  await expect(status).toHaveText(`Well 1 turned to ${snapped}°, along the centre line.`);
  await expect.poll(sentRot).toBe(snapped);

  // with Alt it turns freely there
  await turnTo(axis + 3, true, async () => expect(canvas).toHaveAttribute('data-snapped', 'false'));
  expect(await rot()).not.toBe(snapped);
  expect(Math.abs(await rot() - (axis + 3))).toBeLessThan(1.5);
  const free = await rot();

  // and it snaps square to the line as well
  await turnTo(axis + 87);
  expect(await rot()).toBe(Math.round((axis + 90 > 90 ? axis - 90 : axis + 90) * 100) / 100);
  await expect(status).toHaveText(/^Well 1 turned to -?[\d.]+°, square to the centre line\.$/);

  // undo stands it as it was before, and a typed angle is taken as typed
  await undo(page);
  await expect.poll(rot).toBe(free);
  await expect.poll(sentRot).toBe(free);
  await page.mouse.click((await drawn()).wells[0]!.at.x, (await drawn()).wells[0]!.at.y);
  await field.fill('25');
  await field.press('Enter');
  await expect.poll(sentRot).toBe(25);
  await expect(status).toHaveText('Well 1 turned to 25°.');
  expect(await rot()).toBe(25);
  await field.fill('130');
  await field.press('Enter');
  await expect(field).toHaveValue('-50');
  await expect.poll(sentRot).toBe(-50);

  // moved 5 mm off the line with the keys, which do not snap
  const s = await scaleOf(page);
  await canvas.focus();
  for (let k = 0; k < 5; k++) await page.keyboard.press('Shift+ArrowRight');
  d = await drawn();
  const away = off(d.wells[0]!.at, d.line!);
  expect(away).toBeGreaterThan(3 * s);
  // dragged to within 3 px of the line with Alt held, it stays where it is put
  const side = d.wells[0]!.at.x > (d.line!.a.x + d.line!.b.x) / 2 ? 1 : -1;
  await page.keyboard.down('Alt');
  await drag(page, d.wells[0]!.at, { x: d.wells[0]!.at.x - side * (away - 3), y: d.wells[0]!.at.y }, async () => expect(canvas).toHaveAttribute('data-snapped', 'false'));
  await page.keyboard.up('Alt');
  d = await drawn();
  expect(off(d.wells[0]!.at, d.line!)).toBeGreaterThan(1.5);
  expect(off(d.wells[0]!.at, d.line!)).toBeLessThan(5);
  await expect(status).toHaveText('Well 1 moved.');
  // without Alt, a drag that ends as near puts its middle on the line
  await drag(page, d.wells[0]!.at, { x: d.wells[0]!.at.x + side * 6, y: d.wells[0]!.at.y + 9 });
  d = await drawn();
  expect(off(d.wells[0]!.at, d.line!)).toBeGreaterThan(5);
  const near = off(d.wells[0]!.at, d.line!);
  await drag(page, d.wells[0]!.at, { x: d.wells[0]!.at.x - side * (near - 3), y: d.wells[0]!.at.y }, async () => expect(canvas).toHaveAttribute('data-snapped', 'true'));
  d = await drawn();
  expect(off(d.wells[0]!.at, d.line!)).toBeLessThan(0.2);
  await expect(status).toHaveText('Well 1 moved onto the centre line.');
  await page.screenshot({ path: test.info().outputPath('outline-well-turned.png') });

  // a circle has no angle: no handle and no field
  await page.locator('#outlineAddCircle').click();
  await expect.poll(async () => (await sentWells(page))?.length).toBe(2);
  await expect(field).toBeHidden();
  d = await drawn();
  expect(d.wells[1]!.turn).toBeNull();
  expect(d.wells[0]!.turn).toBeNull();
  await page.locator('#outlineWellRemove').click();
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);

  // nothing picked, the line goes; with Symmetric on it is there as the outline's mirror axis
  await canvas.focus();
  await page.keyboard.press('Escape');
  await expect(canvas).toHaveAttribute('data-guide', '');
  await page.locator('#sym').check();
  await expect(canvas).toHaveAttribute('data-mirrored', 'true');
  await expect(canvas).not.toHaveAttribute('data-guide', '');
  // that axis is tilted, and the rectangle snaps to its tilt
  d = await drawn();
  const tilt = d.line!.deg;
  expect(Math.abs(tilt)).toBeGreaterThan(0.5);
  await page.mouse.click(d.wells[0]!.at.x, d.wells[0]!.at.y);
  await expect.poll(() => selectedWell(page)).toBe('0');
  await turnTo(tilt - 3);
  expect(await rot()).toBe(tilt);
  await expect(status).toHaveText(`Well 1 turned to ${tilt}°, along the centre line.`);
  await expect.poll(sentRot).toBe(tilt);
  expect(errors).toEqual([]);
});

test('outline: a well drag held while the part changes does not land on the next part', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await openKit(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  await expect(page.locator('#outlineParts [aria-selected=true]')).toHaveText('Part 1');
  await page.locator('#outlineAddCircle').click();
  await expect.poll(async () => (await sentWells(page, 0))?.length).toBe(1);
  const before = (await sentWells(page, 0))![0]!;
  const [well] = await wellsOnScreen(page);
  // the well is held and dragged, and the part changes under the held pointer (from the keyboard)
  await page.mouse.move(well!.at.x, well!.at.y);
  await page.mouse.down();
  await page.mouse.move(well!.at.x + 20, well!.at.y + 10, { steps: 4 });
  await page.locator('#outlineParts [aria-selected=true]').evaluate((el: HTMLElement) => el.focus());
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#outlineParts [aria-selected=true]')).toHaveText('Part 2');
  await expect.poll(() => wellsOnScreen(page)).toEqual([]);
  await page.mouse.move(well!.at.x + 50, well!.at.y + 30, { steps: 4 });
  await page.mouse.up();
  await page.mouse.move(well!.at.x + 60, well!.at.y + 30);
  // part 2 has no well, and part 1's is where it was before the drag
  await page.waitForTimeout(400);
  expect(await wellsOnScreen(page)).toEqual([]);
  expect((await sentWells(page, 1)) ?? null).toBeNull();
  expect((await sentWells(page, 0))![0]).toEqual(before);
  await page.locator('#outlineParts [role=option]').first().click();
  await expect.poll(async () => (await wellsOnScreen(page)).length).toBe(1);
  const again = (await wellsOnScreen(page))[0]!;
  expect(Math.hypot(again.at.x - well!.at.x, again.at.y - well!.at.y)).toBeLessThan(1);
  expect(errors).toEqual([]);
});

/** Type a value into a number field and commit it with Enter. */
const fillField = async (page: Page, id: string, value: string) => {
  await page.locator(`#${id}`).fill(value);
  await page.keyboard.press('Enter');
};

test('outline: a selected well is sized and deepened by its fields, and by keys', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  // with no well picked the bar holds the outline's own tools
  await expect(page.locator('#outlineKind')).toBeVisible();
  await expect(page.locator('#outlineWellRemove')).toBeHidden();

  // a picked circle: its diameter and depth take the tools' place
  await page.locator('#outlineAddCircle').click();
  await expect(page.locator('#outlineWellRemove')).toBeVisible();
  await expect(page.locator('#outlineKind')).toBeHidden();
  await expect(page.locator('#outlineReset')).toBeHidden();
  await expect(page.locator('#outlineWellSize')).toHaveValue('10');
  await expect(page.locator('#outlineWellSize')).toHaveAttribute('aria-label', 'Well diameter in mm');
  await expect(page.locator('#outlineWellSizeL')).toBeVisible();
  await expect(page.locator('#outlineWellSize2')).toBeHidden();
  await expect(page.locator('#outlineWellDeeper')).toHaveValue('2');
  await fillField(page, 'outlineWellSize', '8');
  await expect.poll(async () => (await sentWells(page))?.[0]?.d).toBe(8);
  await expect(page.locator('#outlineStatus')).toHaveText('Well 1: 8 mm across.');
  // out of range is brought within it, and the field shows what was kept; an empty field changes nothing
  await fillField(page, 'outlineWellSize', '999');
  await expect.poll(async () => (await sentWells(page))![0]!.d).toBe(200);
  await expect(page.locator('#outlineWellSize')).toHaveValue('200');
  await fillField(page, 'outlineWellSize', '');
  await expect(page.locator('#outlineWellSize')).toHaveValue('200');
  // nothing changed, so nothing was added to undo: one undo takes back the 200
  await undo(page);
  await expect.poll(async () => (await sentWells(page))![0]!.d).toBe(8);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await sentWells(page))![0]!.d).toBe(200);
  await fillField(page, 'outlineWellSize', '8');
  await expect.poll(async () => (await sentWells(page))![0]!.d).toBe(8);

  // deeper than the bin has room for: a 3U bin leaves 1.05 mm under a 10 mm pocket, and none under its deepest
  await expect(page.locator('#outlineWellNote')).toHaveText('Only 1.05 mm fits');
  await fillField(page, 'outlineWellDeeper', '4');
  await expect.poll(async () => (await sentWells(page))![0]!.deeper).toBe(4);
  await expect(page.locator('#outlineStatus')).toHaveText('Well 1: 4 mm deeper. Only 1.05 mm fits under this pocket. Raise Height or lower Depth.');
  await expect(page.locator('#outlineWellNote')).toHaveText('Only 1.05 mm fits');
  await expect(page.locator('#outlineWellNote')).toHaveAttribute('title', 'Only 1.05 mm fits under this pocket. Raise Height or lower Depth.');
  await fillField(page, 'outlineWellDeeper', '1');
  await expect(page.locator('#outlineWellNote')).toHaveText('');
  await expect(page.locator('#outlineStatus')).toHaveText('Well 1: 1 mm deeper.');
  await fillField(page, 'outlineWellDeeper', '4');
  await setSlider(page, 'depth', 11.5);
  await expect(page.locator('#outlineWellNote')).toHaveText('No room under this pocket');
  await setSlider(page, 'depth', 10);
  await expect(page.locator('#outlineWellNote')).toHaveText('Only 1.05 mm fits');
  await setSlider(page, 'u', 5);
  await expect(page.locator('#outlineWellNote')).toHaveText('');
  await expect(page.locator('#outlineWellNote')).toHaveAttribute('title', '');

  // a picked rectangle has a width and a length
  await page.locator('#outlineAddRect').click();
  await expect(page.locator('#outlineWellSize')).toHaveValue('12');
  await expect(page.locator('#outlineWellSize')).toHaveAttribute('aria-label', 'Well width in mm');
  await expect(page.locator('#outlineWellSizeL')).toBeHidden();
  await expect(page.locator('#outlineWellSize2')).toBeVisible();
  await expect(page.locator('#outlineWellSize2')).toHaveValue('8');
  await fillField(page, 'outlineWellSize2', '20');
  await expect.poll(async () => (await sentWells(page))?.[1]?.h).toBe(20);
  expect((await sentWells(page))![1]!.w).toBe(12);
  await expect(page.locator('#outlineStatus')).toHaveText('Well 2: 12 × 20 mm.');

  // keys: Escape lets go, Shift+Tab from nothing picks the last well, arrows nudge it
  await page.locator('#outlineCanvas').focus();
  await page.keyboard.press('Escape');
  expect(await selectedWell(page)).toBe('');
  await expect(page.locator('#outlineKind')).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  expect(await selectedWell(page)).toBe('1');
  await expect(page.locator('#outlineStatus')).toHaveText('Well 2 of 2: rectangle, 12 × 20 mm, 2 mm deeper.');
  const at = (await sentWells(page))![1]!;
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await sentWells(page))![1]!.x).toBeCloseTo(at.x + 1, 6);
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => (await sentWells(page))![1]!.y).toBeCloseTo(at.y + 0.1, 6);
  // Tab past the last well moves on; back on the canvas, Shift+Tab steps to the well before
  await page.keyboard.press('Tab');
  await expect(page.locator('#outlineCanvas')).not.toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#outlineCanvas')).toBeFocused();
  expect(await selectedWell(page)).toBe('1');
  await page.keyboard.press('Shift+Tab');
  expect(await selectedWell(page)).toBe('0');
  await expect(page.locator('#outlineStatus')).toHaveText('Well 1 of 2: circle, 8 mm across, 4 mm deeper.');
  // and Shift+Tab before the first well is the last point of the outline; Tab comes back
  const n = await pointCount(page);
  await page.keyboard.press('Shift+Tab');
  expect(await selectedWell(page)).toBe('');
  await expect(page.locator('#outlineStatus')).toHaveText(new RegExp(`^Point ${n} of ${n},`));
  await page.keyboard.press('Tab');
  expect(await selectedWell(page)).toBe('0');

  // D removes the picked well (undo brings it back), and so does Delete well, which hands the focus to the canvas
  await page.keyboard.press('d');
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  expect((await sentWells(page))![0]!.kind).toBe('rect');
  expect(await selectedWell(page)).toBe('');
  await expect(page.locator('#outlineStatus')).toHaveText('Well 1 removed.');
  await expect(page.locator('#outlineKind')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await sentWells(page))?.length).toBe(2);
  await page.keyboard.press('Shift+Tab');
  expect(await selectedWell(page)).toBe('1');
  await page.locator('#outlineWellRemove').focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  expect((await sentWells(page))![0]!.kind).toBe('circle');
  await expect(page.locator('#outlineCanvas')).toBeFocused();
  await expect(page.locator('#outlineWellRemove')).toBeHidden();

  // undoing the well that is picked lets go of it: the outline's tools come back
  await page.locator('#outlineAddRect').click();
  await expect.poll(async () => (await sentWells(page))?.length).toBe(2);
  expect(await selectedWell(page)).toBe('1');
  await expect(page.locator('#outlineWellRemove')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  expect(await selectedWell(page)).toBe('');
  await expect(page.locator('#outlineWellRemove')).toBeHidden();
  await expect(page.locator('#outlineKind')).toBeVisible();
  expect(errors).toEqual([]);
});

/** Volume (mm³) and bounding box of a binary STL. */
function stlSolid(stl: Buffer): { volume: number; min: number[]; max: number[] } {
  const triangles = stl.readUInt32LE(80);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let volume = 0;
  for (let t = 0; t < triangles; t++) {
    const v = [0, 1, 2].map((k) => [0, 1, 2].map((c) => stl.readFloatLE(84 + t * 50 + 12 + (k * 3 + c) * 4)));
    const [a, b, c] = v as [number[], number[], number[]];
    volume += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
    for (const q of v) q.forEach((x, k) => { min[k] = Math.min(min[k]!, x); max[k] = Math.max(max[k]!, x); });
  }
  return { volume, min, max };
}

test('a well deepens the exported bin under the part and nowhere else', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  const save = async () => {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.locator('#exp').click()]);
    const stl = readFileSync((await download.path())!);
    checkStl(stl);
    return stlSolid(stl);
  };
  // 5U leaves 15 mm under the 10 mm pocket
  await setSlider(page, 'u', 5);
  const cells = await page.locator('#cells').textContent();
  const plain = await save();
  expect(plain.volume).toBeGreaterThan(100_000);

  // a 10 mm round well on the middle of the finger slot (10% of the pocket's length above its middle), 3 mm deeper
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  await page.locator('#outlineAddCircle').click();
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  const s = await scaleOf(page);
  const [, ph] = await pocketSize(page);
  const [well] = await wellsOnScreen(page);
  await drag(page, well!.at, { x: well!.at.x, y: well!.at.y - 0.1 * ph * s });
  await fillField(page, 'outlineWellDeeper', '3');
  await expect.poll(async () => (await sentWells(page))![0]!.deeper).toBe(3);
  await expect(page.locator('#outlineWellNote')).toHaveText('');
  const welled = await save();

  // the 64-sided circle it is cut as, 3 mm down: nothing else about the bin changes
  const disc = 32 * 25 * Math.sin((2 * Math.PI) / 64);
  expect(Math.abs(plain.volume - welled.volume - disc * 3)).toBeLessThan(0.02 * disc * 3);
  for (const k of [0, 1, 2]) {
    expect(welled.min[k]).toBeCloseTo(plain.min[k]!, 3);
    expect(welled.max[k]).toBeCloseTo(plain.max[k]!, 3);
  }
  await expect(page.locator('#cells')).toHaveText(cells!);
  expect(errors).toEqual([]);
});

test('Through cuts a well out of the bin\'s underside, where a well with a floor has no room', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  const save = async () => {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.locator('#exp').click()]);
    const stl = readFileSync((await download.path())!);
    checkStl(stl);
    return stlSolid(stl);
  };
  /** Whether each well is drawn as one cut through the base. */
  const drawnThrough = async () =>
    (JSON.parse((await page.locator('#outlineCanvas').getAttribute('data-wells')) ?? '[]') as { through: boolean }[]).map((w) => w.through);
  // 3U with the pocket as deep as it goes: 11.05 mm, on the bin's lowest floor
  await setSlider(page, 'depth', 11.5);
  const plain = await save();

  // a 10 mm round well on the middle of the finger slot: with a floor of its own it is not cut
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  await page.locator('#outlineAddCircle').click();
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  const s = await scaleOf(page);
  const [, ph] = await pocketSize(page);
  const [well] = await wellsOnScreen(page);
  await drag(page, well!.at, { x: well!.at.x, y: well!.at.y - 0.1 * ph * s });
  await expect(page.locator('#outlineWellNote')).toHaveText('No room under this pocket');
  const through = page.locator('#outlineWellThrough');
  await expect(through).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#outlineWellDeeper')).toBeEnabled();
  expect(await drawnThrough()).toEqual([false]);
  const floored = await save();
  expect(Math.abs(plain.volume - floored.volume)).toBeLessThan(1e-3);

  // Through: the well keeps its depth for later, and the note that it has no room goes
  await through.click();
  await expect.poll(async () => (await sentWells(page))![0]!.through).toBe(true);
  expect((await sentWells(page))![0]!.deeper).toBe(2);
  await expect(through).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#outlineWellDeeper')).toBeDisabled();
  await expect(page.locator('#outlineWellDeeper')).toHaveValue('2');
  await expect(page.locator('#outlineStatus')).toHaveText('Well 1: through the base.');
  await expect(page.locator('#outlineWellNote')).toHaveText('');
  expect(await drawnThrough()).toEqual([true]);
  // the 64-sided circle through the 0.8 mm floor and the 4.75 mm feet (less where it crosses a gap between feet)
  const holed = await save();
  await page.screenshot({ path: test.info().outputPath('outline-through-well.png') });
  const disc = 32 * 25 * Math.sin((2 * Math.PI) / 64);
  expect(plain.volume - holed.volume).toBeGreaterThan(disc * 0.8 * 0.98);
  expect(plain.volume - holed.volume).toBeLessThan(disc * 5.55 * 1.02);
  for (const k of [0, 1, 2]) {
    expect(holed.min[k]).toBeCloseTo(plain.min[k]!, 3);
    expect(holed.max[k]).toBeCloseTo(plain.max[k]!, 3);
  }

  // Tab reads it out as it is
  await page.locator('#outlineCanvas').focus();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#outlineStatus')).toHaveText('Well 1 of 1: circle, 10 mm across, through the base.');
  await expect(through).toHaveAttribute('aria-pressed', 'true');

  // off again: its own floor, as deep as before, which this bin has no room for
  await through.click();
  await expect.poll(async () => (await sentWells(page))![0]!.through).toBeUndefined();
  expect((await sentWells(page))![0]!.deeper).toBe(2);
  await expect(through).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#outlineWellDeeper')).toBeEnabled();
  await expect(page.locator('#outlineStatus')).toHaveText('Well 1: 2 mm deeper. This pocket is as deep as the bin allows, so the well is not cut. Raise Height or lower Depth.');
  await expect(page.locator('#outlineWellNote')).toHaveText('No room under this pocket');
  expect(await drawnThrough()).toEqual([false]);

  // each press is a step to undo
  await undo(page);
  await expect.poll(async () => (await sentWells(page))![0]!.through).toBe(true);
  await expect(through).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#outlineWellDeeper')).toBeDisabled();
  await undo(page);
  await expect.poll(async () => (await sentWells(page))![0]!.through).toBeUndefined();
  await expect(through).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

// ---- dimensions in the 3D preview: the bin's size and the depth of each pocket and well
/** The dimension labels over the preview, in the order they are drawn. */
const dimLabels = (page: Page) => page.locator('#dimLayer .dim-label').allTextContents();

test('preview: dimensions give the bin\'s size and each pocket\'s and well\'s depth, and the button hides them', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  const button = page.locator('#dimsBtn');
  const lines = () => page.locator('#three').getAttribute('data-dimension-lines');
  // on from the start: the bin's length, width and height, then the 10 mm pocket
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  const [nx, ny] = (await page.locator('#cells').textContent())!.split('×').map(Number) as [number, number];
  const across = [`${42 * nx - 0.5} mm`, `${42 * ny - 0.5} mm`];
  await expect.poll(() => dimLabels(page)).toEqual([...across, '21 mm', '10 mm']);
  // three lines for each size, and three for the pocket's depth
  expect(await lines()).toBe('12');
  await expect(page.locator('#dimLayer .dim-label').first()).toBeVisible();
  // the labels lie over the preview without taking its pointer: the bin still turns under them
  const over = await page.locator('#dimLayer .dim-label').last().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.id;
  });
  expect(over).toBe('three');

  // a taller bin, and a well 3 mm deeper on the finger slot: its depth is from the pocket's opening
  await setSlider(page, 'u', 5);
  await expect.poll(() => dimLabels(page)).toEqual([...across, '35 mm', '10 mm']);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  await page.locator('#outlineAddCircle').click();
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  const s = await scaleOf(page);
  const [, ph] = await pocketSize(page);
  const [well] = await wellsOnScreen(page);
  await drag(page, well!.at, { x: well!.at.x, y: well!.at.y - 0.1 * ph * s });
  await fillField(page, 'outlineWellDeeper', '3');
  await expect.poll(() => dimLabels(page)).toEqual([...across, '35 mm', '10 mm', '13 mm']);
  expect(await lines()).toBe('15');
  await page.screenshot({ path: test.info().outputPath('preview-dimensions.png') });
  // through the base, it says so
  await page.locator('#outlineWellThrough').click();
  await expect.poll(() => dimLabels(page)).toEqual([...across, '35 mm', '10 mm', 'through']);

  // the button takes them all away, and brings them back
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#dimLayer')).toBeHidden();
  expect(await lines()).toBe('0');
  // a rebuild while they are off leaves them off
  await setSlider(page, 'u', 4);
  await expect(page.locator('#bdim')).toHaveText(/×28 mm$/);
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  await expect(page.locator('#dimLayer')).toBeHidden();
  expect(await lines()).toBe('0');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => dimLabels(page)).toEqual([...across, '28 mm', '10 mm', 'through']);
  await expect(page.locator('#dimLayer .dim-label').first()).toBeVisible();
  expect(await lines()).toBe('15');

  // they are on again after a reload
  await button.click();
  await page.reload();
  await expect(page.locator('#dimsBtn')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await dimLabels(page)).length).toBeGreaterThanOrEqual(4);
  expect(errors).toEqual([]);
});

test('a kit part keeps its wells through a reload', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await openKit(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  await expect(page.locator('#outlineParts [aria-selected=true]')).toHaveText('Part 1');
  await page.locator('#outlineAddRect').click();
  await expect.poll(async () => (await sentWells(page, 0))?.length).toBe(1);
  await fillField(page, 'outlineWellDeeper', '3.5');
  await expect.poll(async () => (await sentWells(page, 0))![0]!.deeper).toBe(3.5);
  const saved = (await sentWells(page, 0))![0]!;
  // the other part has none of its own
  await page.locator('#outlineParts [role=option]').nth(1).click();
  await expect(page.locator('#outlineParts [aria-selected=true]')).toHaveText('Part 2');
  await expect.poll(() => wellsOnScreen(page)).toEqual([]);
  await expect(page.locator('#outlineWellRemove')).toBeHidden();
  // the layout is saved half a second after its last change
  await page.waitForTimeout(700);
  await page.reload();
  await open(page);
  await page.locator('#tool').selectOption(KIT);
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineParts [aria-selected=true]')).toHaveText('Part 1');
  await expect.poll(async () => (await wellsOnScreen(page)).length).toBe(1);
  await expect.poll(async () => (await sentWells(page, 0))?.[0]).toEqual(saved);
  expect((await sentWells(page, 1)) ?? null).toBeNull();
  expect(errors).toEqual([]);
});

test('an Outline edit made before the next tool\'s outline arrives changes neither tool', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  // outline and build requests can be held back, as a slow worker would hold them
  await page.addInitScript(() => {
    const w = window as unknown as { hold: boolean; held: (() => void)[] };
    w.hold = false;
    w.held = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, msg: { kind?: string }, ...rest: never[]) {
      const send = () => (post as (...a: unknown[]) => void).call(this, msg, ...rest);
      if (w.hold && (msg?.kind === 'outline' || msg?.kind === 'build')) w.held.push(send);
      else send();
    };
  });
  await open(page);
  // a tool opens in the Trace pane, so the Outline pane is picked again after each change of tool
  const showOutline = async () => {
    await page.locator('#tabOutline').click();
    await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  };
  const count = () => page.locator('#outlineCount').textContent();
  // the pliers get a rectangle, the stud finder a circle
  await showOutline();
  const pliers = await count();
  await page.locator('#outlineAddRect').click();
  await expect.poll(async () => (await sentWells(page))?.map((w) => w.kind)).toEqual(['rect']);
  await page.locator('#tool').selectOption('studfinder');
  await expect(page.locator('#tracePane')).toBeVisible();
  await showOutline();
  const finder = await count();
  expect(finder).not.toBe(pliers);
  await page.locator('#outlineAddCircle').click();
  await expect.poll(async () => (await sentWells(page))?.map((w) => w.kind)).toEqual(['circle']);
  await expect(page.locator('#exp')).toHaveText(/Export STL/, { timeout: 60_000 });

  // back to the pliers, whose outline is slow to come: the pane still shows the stud finder, and gets an edit
  await page.evaluate(() => { (window as unknown as { hold: boolean }).hold = true; });
  await page.locator('#tool').selectOption('groovejoint');
  expect(await count()).toBe(finder);
  await page.locator('#outlineAddRect').click();
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const w = window as unknown as { hold: boolean; held: (() => void)[] };
    w.hold = false;
    w.held.splice(0).forEach((send) => send());
  });
  // each tool still has its own well and nothing of the other's
  await expect(page.locator('#tracePane')).toBeVisible();
  await showOutline();
  await expect(page.locator('#outlineCount')).toHaveText(pliers!);
  await expect.poll(async () => (await sentWells(page))?.map((w) => w.kind)).toEqual(['rect']);
  await expect.poll(async () => (await wellsOnScreen(page)).length).toBe(1);
  await page.locator('#tool').selectOption('studfinder');
  await expect(page.locator('#outlineCount')).toHaveText(finder!);
  await showOutline();
  await expect.poll(async () => (await sentWells(page))?.map((w) => w.kind)).toEqual(['circle']);
  await expect.poll(async () => (await wellsOnScreen(page)).length).toBe(1);
  expect(errors).toEqual([]);
});

test('outline: keys wait while a well is held', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  await page.locator('#outlineAddCircle').click();
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  const s = await scaleOf(page);
  // D while the only well is being resized: the well stays, and the resize lands when it is let go
  let grip = (await wellsOnScreen(page))[0]!.grips[0]!;
  await drag(page, grip, { x: grip.x + 3 * s, y: grip.y }, () => page.keyboard.press('d'));
  await expect.poll(async () => Math.abs(((await sentWells(page))?.[0]?.d ?? 0) - 16)).toBeLessThan(1);
  expect((await sentWells(page))!.length).toBe(1);
  const sixteen = (await sentWells(page))![0]!.d!;
  // undo while it is being resized again: the resize lands, and the steps before it are still there to undo
  grip = (await wellsOnScreen(page))[0]!.grips[0]!;
  await drag(page, grip, { x: grip.x + 2 * s, y: grip.y }, () => page.keyboard.press('ControlOrMeta+z'));
  await expect.poll(async () => Math.abs(((await sentWells(page))?.[0]?.d ?? 0) - 20)).toBeLessThan(1);
  await undo(page);
  await expect.poll(async () => (await sentWells(page))?.[0]?.d).toBe(sixteen);
  await undo(page);
  await expect.poll(async () => (await sentWells(page))?.[0]?.d).toBe(10);
  expect(errors).toEqual([]);
});

test('outline: a double-click on a picked well\'s grip leaves the outline under it alone', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  const n = await pointCount(page);
  // the middle of the outline's longest stretch between two points: a double-click there adds a point
  const pts = await outlinePoints(page);
  let k = 0;
  const len = (i: number) => Math.hypot(pts[(i + 1) % pts.length]!.x - pts[i]!.x, pts[(i + 1) % pts.length]!.y - pts[i]!.y);
  pts.forEach((_, i) => { if (len(i) > len(k)) k = i; });
  const mid = { x: (pts[k]!.x + pts[(k + 1) % pts.length]!.x) / 2, y: (pts[k]!.y + pts[(k + 1) % pts.length]!.y) / 2 };
  await page.mouse.dblclick(mid.x, mid.y);
  await expect(page.locator('#outlineCount')).toHaveText(`${n + 1} points`);
  await undo(page);
  await expect(page.locator('#outlineCount')).toHaveText(`${n} points`);
  // a circle moved so that its first grip lies on that spot
  await page.locator('#outlineAddCircle').click();
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  const s = await scaleOf(page);
  const [well] = await wellsOnScreen(page);
  const made = (await sentWells(page))![0]!;
  await drag(page, well!.at, { x: mid.x - 5 * s, y: mid.y });
  await expect.poll(async () => {
    const g = (await wellsOnScreen(page))[0]!.grips[0]!;
    return Math.hypot(g.x - mid.x, g.y - mid.y);
  }).toBeLessThan(1.5);
  // (the move has reached the layout that is sent)
  await expect.poll(async () => (await sentWells(page))![0]!.x).not.toBe(made.x);
  const before = (await sentWells(page))![0]!;
  // the grip is what both presses pick, so the double-click is the grip's: no point is added under it
  await page.mouse.dblclick(mid.x, mid.y);
  await page.waitForTimeout(300);
  await expect(page.locator('#outlineCount')).toHaveText(`${n} points`);
  expect(await selectedWell(page)).toBe('0');
  await expect(page.locator('#outlineWellRemove')).toBeVisible();
  expect((await sentWells(page))![0]).toEqual(before);
  expect(errors).toEqual([]);
});

test('outline: the note that a well does not fit stays in sight in a narrow pane', async ({ page }) => {
  const errors = pageErrors(page);
  // the narrowest window with the panes side by side, then one where they are stacked
  await page.setViewportSize({ width: 1110, height: 800 });
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  await page.locator('#outlineAddRect').click();
  const note = page.locator('#outlineWellNote');
  for (const size of [{ width: 1110, height: 800 }, { width: 600, height: 900 }]) {
    await page.setViewportSize(size);
    await expect(note).toBeVisible();
    await expect(note).toHaveText('Only 1.05 mm fits');
    const pane = (await page.locator('#outlinePane').boundingBox())!;
    const b = (await note.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(pane.x);
    expect(b.x + b.width).toBeLessThanOrEqual(pane.x + pane.width);
    expect(b.y + b.height).toBeLessThanOrEqual(pane.y + pane.height);
    // and the outline is fitted below the rows of controls, the note's included
    const rows = (await page.locator('.outline-top').boundingBox())!;
    await expect.poll(async () => Math.min(...(await outlinePoints(page)).map((q) => q.y))).toBeGreaterThan(rows.y + rows.height);
  }
  // a well that fits has no note
  await page.locator('#outlineWellDeeper').fill('1');
  await page.keyboard.press('Enter');
  await expect(note).toBeHidden();
  expect(errors).toEqual([]);
});

// ---- the shadow trim: the flash shadow a trace took for tool, taken off the part's outline in the Outline pane
type SentShadow = { mm: number; deg: number };
/** The shadow of placement `i` in the layout last sent with an outline request. */
const sentShadow = async (page: Page, i = 0) =>
  ((await lastLayout(page))?.placements[i] as (SentPlacement & { shadow?: SentShadow }) | undefined)?.shadow;

test('outline: a shadow is trimmed by a drag and by its fields, and undo takes it back', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  const canvas = page.locator('#outlineCanvas');
  const status = page.locator('#outlineStatus');
  const trim = page.locator('#outlineShadowTrim');
  const mm = page.locator('#outlineShadowMm');
  const deg = page.locator('#outlineShadowDeg');
  // no trim to begin with, so its fields are out of the way
  await expect(trim).toBeEnabled();
  await expect(trim).toHaveAttribute('aria-pressed', 'false');
  await expect(mm).toBeHidden();
  await expect(deg).toBeHidden();
  await expect(page.locator('#outlineShadowNote')).toBeHidden();
  expect((await sentShadow(page)) ?? null).toBeNull();
  const [width] = await pocketSize(page);
  const controls = async () => (await page.locator('#outlineTop').boundingBox())!.height;
  const rows = await controls();

  // Trim arms the canvas and shows the fields (no length, and no direction to set); Escape lets go of it again
  await trim.click();
  await expect(trim).toHaveAttribute('aria-pressed', 'true');
  await expect(canvas).toHaveAttribute('data-aiming', 'true');
  await expect(status).toContainText('Drag from the tool\'s edge to the edge of its shadow.');
  await expect(mm).toHaveValue('0');
  await expect(deg).toBeDisabled();
  await canvas.focus();
  await page.keyboard.press('Escape');
  await expect(trim).toHaveAttribute('aria-pressed', 'false');
  await expect(canvas).toHaveAttribute('data-aiming', 'false');
  await expect(mm).toBeHidden();

  // armed, a drag names the shadow wherever it starts, here on one of the outline's points: 3 mm to the right
  await trim.click();
  const s = await scaleOf(page);
  const from = (await outlinePoints(page))[2]!;
  await drag(page, from, { x: from.x + 3 * s, y: from.y }, async () => {
    // while the line is held the fields give its length and direction, and nothing is sent yet
    await expect.poll(async () => Math.abs(Number(await mm.inputValue()) - 3)).toBeLessThanOrEqual(0.3);
    await expect(deg).toHaveValue('0');
    expect((await sentShadow(page)) ?? null).toBeNull();
  });
  await expect.poll(async () => (await sentShadow(page))?.deg).toBe(0);
  const dragged = (await sentShadow(page))!.mm;
  expect(Math.abs(dragged - 3)).toBeLessThanOrEqual(0.3);
  await expect(trim).toHaveAttribute('aria-pressed', 'false');
  await expect(mm).toHaveValue(String(dragged));
  await expect(deg).toBeEnabled();
  await expect(deg).toHaveValue('0');
  await expect(status).toHaveText(`Part 1: shadow trimmed, ${dragged} mm at 0°.`);
  await expect(canvas).toHaveAttribute('data-shadow', JSON.stringify({ mm: dragged, deg: 0 }));
  // the outline does not move for the fields, nor for the note of a well that is too deep, picked on a trimmed part
  expect(await controls()).toBe(rows);
  await page.locator('#outlineAddCircle').click();
  await expect(page.locator('#outlineWellNote')).toHaveText('Only 1.05 mm fits');
  expect(await controls()).toBe(rows);
  await undo(page);
  await expect(page.locator('#outlineWellNote')).toBeHidden();
  // the point it started on was not dragged, so nothing was edited: the pocket is the trimmed trace's, narrower
  expect((await sentPath(page)) ?? null).toBeNull();
  await expect.poll(async () => Math.abs(width - (await pocketSize(page))[0] - dragged)).toBeLessThan(0.6);
  await page.screenshot({ path: test.info().outputPath('outline-shadow.png') });

  // the fields change it: out of range is brought within it, and an empty field changes nothing
  await fillField(page, 'outlineShadowMm', '2');
  await expect.poll(async () => (await sentShadow(page)) ?? null).toEqual({ mm: 2, deg: 0 });
  await expect(status).toHaveText('Part 1: shadow trimmed, 2 mm at 0°.');
  await fillField(page, 'outlineShadowDeg', '90');
  await expect.poll(async () => (await sentShadow(page)) ?? null).toEqual({ mm: 2, deg: 90 });
  await expect(status).toHaveText('Part 1: shadow trimmed, 2 mm at 90°.');
  await fillField(page, 'outlineShadowMm', '99');
  await expect.poll(async () => (await sentShadow(page)) ?? null).toEqual({ mm: 20, deg: 90 });
  await expect(mm).toHaveValue('20');
  await fillField(page, 'outlineShadowDeg', '-90');
  await expect.poll(async () => (await sentShadow(page)) ?? null).toEqual({ mm: 20, deg: 270 });
  await expect(deg).toHaveValue('270');
  await fillField(page, 'outlineShadowMm', '');
  await expect(mm).toHaveValue('20');
  // nothing changed, so nothing was added to undo: undo steps back through the changes, and redo forward
  await undo(page);
  await expect.poll(async () => (await sentShadow(page)) ?? null).toEqual({ mm: 20, deg: 90 });
  await expect(deg).toHaveValue('90');
  await undo(page);
  await expect.poll(async () => (await sentShadow(page)) ?? null).toEqual({ mm: 2, deg: 90 });
  await expect(mm).toHaveValue('2');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await sentShadow(page)) ?? null).toEqual({ mm: 20, deg: 90 });

  // an edited outline gives way to the trimmed trace (here one refitted with the Detail slider), in one undo step
  await page.locator('#outlineDetail').evaluate((el: HTMLInputElement) => {
    el.value = '1';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect.poll(async () => (await sentPath(page)) ?? null).not.toBeNull();
  await fillField(page, 'outlineShadowMm', '2.5');
  await expect.poll(async () => (await sentShadow(page))?.mm).toBe(2.5);
  expect((await sentPath(page)) ?? null).toBeNull();
  await expect(status).toHaveText('Part 1: shadow trimmed, 2.5 mm at 90°. The outline is back to the trace.');
  await undo(page);
  await expect.poll(async () => (await sentPath(page)) ?? null).not.toBeNull();
  expect((await sentShadow(page))?.mm).toBe(20);

  // a length of 0 removes the trim, and its fields go
  await fillField(page, 'outlineShadowMm', '0');
  await expect.poll(async () => (await lastLayout(page)) !== null && !(await sentShadow(page))).toBe(true);
  await expect(status).toHaveText('Part 1: shadow trim removed. The outline is back to the trace.');
  await expect(mm).toBeHidden();
  await expect(deg).toBeHidden();
  await expect(canvas).toHaveAttribute('data-shadow', '');
  // typed rather than dragged: Trim brings the fields, and a length typed into them is a trim to the right
  await trim.click();
  await fillField(page, 'outlineShadowMm', '1.5');
  await expect.poll(async () => (await sentShadow(page)) ?? null).toEqual({ mm: 1.5, deg: 0 });
  await expect(trim).toHaveAttribute('aria-pressed', 'false');
  await expect(deg).toBeEnabled();
  await undo(page);
  await expect.poll(async () => (await lastLayout(page)) !== null && !(await sentShadow(page))).toBe(true);
  await expect.poll(async () => Math.abs((await pocketSize(page))[0] - width)).toBeLessThan(0.05);
  await expect(page.locator('#exp')).toHaveText(/Export STL/, { timeout: 60_000 });
  expect(errors).toEqual([]);
});

test('a kit part keeps its shadow trim through a reload, and is told when a trim leaves nothing', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  // parts 15 and 17 mm wide
  await openKit(page, 0.2);
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  await expect(page.locator('#outlineParts [aria-selected=true]')).toHaveText('Part 1');
  const note = page.locator('#outlineShadowNote');
  // longer than the part is wide: nothing would be left, so the trace stays and the pane says so
  await page.locator('#outlineShadowTrim').click();
  await fillField(page, 'outlineShadowMm', '20');
  await expect.poll(async () => (await sentShadow(page, 0)) ?? null).toEqual({ mm: 20, deg: 0 });
  await expect(note).toBeVisible();
  await expect(note).toHaveText('Too long');
  await fillField(page, 'outlineShadowMm', '2');
  await expect.poll(async () => (await sentShadow(page, 0)) ?? null).toEqual({ mm: 2, deg: 0 });
  await expect(note).toBeHidden();
  // the other part has no trim of its own
  await page.locator('#outlineParts [role=option]').nth(1).click();
  await expect(page.locator('#outlineParts [aria-selected=true]')).toHaveText('Part 2');
  await expect(page.locator('#outlineShadowMm')).toBeHidden();
  // the layout is saved half a second after its last change
  await page.waitForTimeout(700);
  await page.reload();
  await open(page);
  await page.locator('#tool').selectOption(KIT);
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineParts [aria-selected=true]')).toHaveText('Part 1');
  await expect(page.locator('#outlineShadowMm')).toHaveValue('2');
  await expect(page.locator('#outlineShadowDeg')).toHaveValue('0');
  await expect.poll(async () => (await sentShadow(page, 0)) ?? null).toEqual({ mm: 2, deg: 0 });
  expect((await sentShadow(page, 1)) ?? null).toBeNull();
  expect(errors).toEqual([]);
});

// ---- real size: a part's length as measured on the tool itself, which its trace is sized to
/** The real length of placement `i` in the layout last sent with an outline request. */
const sentRealLength = async (page: Page, i = 0) =>
  ((await lastLayout(page))?.placements[i] as (SentPlacement & { realLength?: number }) | undefined)?.realLength;
/** The tool's width and length (mm), as the inspector lists them under the pocket's. */
const toolSize = async (page: Page) => (await page.locator('#pocketDims').textContent())!.match(/[\d.]+/g)!.slice(2, 4).map(Number) as [number, number];

test('a part is sized to its real length, with its wells and its edited outline, and undo takes it back', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  const field = page.locator('#realLength');
  const note = page.locator('#realLengthNote');
  const clear = page.locator('#realLengthClear');
  const save = async () => {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.locator('#exp').click()]);
    const stl = readFileSync((await download.path())!);
    checkStl(stl);
    return stlSolid(stl);
  };
  // the field starts with the length the part was traced at; a built-in tool does not ask for its real length
  await expect(field).toBeEnabled();
  const traced = Number(await field.inputValue());
  const [tw0, tl0] = await toolSize(page);
  expect(Math.abs(traced - tl0)).toBeLessThan(1.5);
  await expect(note).toHaveText(`Traced at ${traced} mm long. A photo makes a thick tool look bigger than it is: measure the tool and type its real length.`);
  await expect(note).not.toHaveClass(/warn/);
  await expect(clear).toBeHidden();
  await expect(page.locator('#realSize')).not.toHaveClass(/ask/);
  expect((await sentRealLength(page)) ?? null).toBeNull();
  const pdim = await page.locator('#pdim').textContent();
  const asTraced = await save();
  await page.locator('#realSize').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('real-size-unset.png') });

  // a well moved off the part's middle and a point taken off the outline: both drawn on the part as it was traced
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  await page.locator('#outlineAddCircle').click();
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  const made = (await sentWells(page))![0]!;
  const s = await scaleOf(page);
  const [, ph] = await pocketSize(page);
  const [on] = await wellsOnScreen(page);
  await drag(page, on!.at, { x: on!.at.x, y: on!.at.y - 0.1 * ph * s });
  await expect.poll(async () => made.y - (await sentWells(page))![0]!.y).toBeGreaterThan(5);
  const well = (await sentWells(page))![0]!;
  const pts = await outlinePoints(page);
  await page.mouse.click(pts[2]!.x, pts[2]!.y);
  await page.keyboard.press('d');
  await expect.poll(async () => (await sentPath(page))?.anchors.length ?? 0).toBeGreaterThan(2);
  const path = (await sentPath(page))!;
  const [tw1, tl1] = await toolSize(page);

  // four fifths of the traced length: the trace, the well and the outline all shrink by that
  const real = Math.round(traced * 8) / 10;
  const k = real / traced;
  await fillField(page, 'realLength', String(real));
  await expect.poll(async () => (await sentRealLength(page)) ?? null).toBe(real);
  const sizedWell = (await sentWells(page))![0]!;
  expect(sizedWell.x).toBeCloseTo(well.x * k, 1);
  expect(sizedWell.y).toBeCloseTo(well.y * k, 1);
  expect(sizedWell.d).toBeCloseTo(well.d! * k, 1);
  expect(sizedWell.deeper).toBe(well.deeper);
  const sizedPath = (await sentPath(page))!;
  expect(sizedPath.anchors).toHaveLength(path.anchors.length);
  sizedPath.anchors.forEach((a, i) => {
    expect(a.p[0]).toBeCloseTo(path.anchors[i]!.p[0] * k, 0);
    expect(a.p[1]).toBeCloseTo(path.anchors[i]!.p[1] * k, 0);
  });
  await expect(field).toHaveValue(String(real));
  await expect(clear).toBeVisible();
  await expect(note).toHaveText(new RegExp(`^Traced at ${traced} mm, sized to ${real} mm \\(80(\\.\\d)?%\\)\\.$`));
  await expect.poll(async () => Math.abs((await toolSize(page))[1] - tl1 * k)).toBeLessThan(0.3);
  expect(Math.abs((await toolSize(page))[0] - tw1 * k)).toBeLessThan(0.3);
  expect(tl1 * k).toBeLessThan(tl0 - 20);
  expect(tw1 * k).toBeLessThan(tw0 - 5);
  await expect(page.locator('#pdim')).not.toHaveText(pdim!);
  // and so does the bin that is exported
  const sized = await save();
  for (const c of [0, 1]) expect(sized.max[c]! - sized.min[c]!).toBeLessThanOrEqual(asTraced.max[c]! - asTraced.min[c]! + 0.001);
  expect(Math.abs(sized.volume - asTraced.volume)).toBeGreaterThan(1000);
  await page.locator('#realSize').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('real-size-set.png') });

  // undo takes the length, the well and the outline back in one step
  await undo(page);
  await expect.poll(async () => (await sentRealLength(page)) ?? null).toBeNull();
  expect((await sentWells(page))![0]).toEqual(well);
  expect((await sentPath(page))!).toEqual(path);
  await expect(field).toHaveValue(String(traced));
  await expect(clear).toBeHidden();

  // a length the trace cannot be sized to is refused: the field goes back and the note gives the range
  await fillField(page, 'realLength', String(Math.round(traced * 2)));
  await expect(note).toHaveText(/^A real length for this trace is between [\d.]+ and [\d.]+ mm\.$/);
  await expect(note).toHaveClass(/warn/);
  await expect(field).toHaveValue(String(traced));
  expect((await sentRealLength(page)) ?? null).toBeNull();

  // set again, As traced puts the part and what was drawn on it back
  await fillField(page, 'realLength', String(real));
  await expect.poll(async () => (await sentRealLength(page)) ?? null).toBe(real);
  await expect(note).not.toHaveClass(/warn/);
  await clear.click();
  await expect.poll(async () => (await sentRealLength(page)) ?? null).toBeNull();
  const back = (await sentWells(page))![0]!;
  expect(back.x).toBeCloseTo(well.x, 2);
  expect(back.y).toBeCloseTo(well.y, 2);
  expect(back.d).toBeCloseTo(well.d!, 2);
  await expect(field).toHaveValue(String(traced));
  await expect(clear).toBeHidden();

  // an empty field is no real length either
  await fillField(page, 'realLength', String(real));
  await expect.poll(async () => (await sentRealLength(page)) ?? null).toBe(real);
  await fillField(page, 'realLength', '');
  await expect.poll(async () => (await sentRealLength(page)) ?? null).toBeNull();
  await expect(field).toHaveValue(String(traced));

  // a shadow named by a drag is kept in the photo's millimetres: 6 mm across a part at four fifths its traced
  // size is 7.5 mm of the photo
  await fillField(page, 'realLength', String(real));
  await expect.poll(async () => (await sentRealLength(page)) ?? null).toBe(real);
  await page.locator('#outlineShadowTrim').click();
  const zoom = await scaleOf(page);
  const from = (await outlinePoints(page))[2]!;
  await drag(page, from, { x: from.x + 6 * zoom, y: from.y });
  await expect.poll(async () => (await sentShadow(page))?.mm ?? 0).toBeGreaterThan(0);
  expect(Math.abs((await sentShadow(page))!.mm - 6 / k)).toBeLessThanOrEqual(0.5);
  expect(errors).toEqual([]);
});

test('an uploaded kit asks for each part\'s real length, one part at a time, and keeps it through a reload', async ({ page }) => {
  const errors = pageErrors(page);
  await recordOutlines(page);
  await openKit(page);
  const field = page.locator('#realLength');
  const note = page.locator('#realLengthNote');
  const card = page.locator('#realSize');
  // with several parts and none picked there is no one length to give
  await expect(field).toBeDisabled();
  await expect(field).toHaveValue('');
  await expect(note).toHaveText('Select a part to set its real length.');
  await expect(card).toHaveClass(/ask/);
  // the picked part's traced length; an uploaded tool asks for the real one
  await page.locator('#partList [role=option]').nth(0).click();
  await expect(field).toBeEnabled();
  await expect(note).toHaveText(/^Traced at [\d.]+ mm long\./);
  await expect(note).toHaveClass(/warn/);
  await expect(card).toHaveClass(/ask/);
  const traced = Number(await field.inputValue());
  expect(traced).toBeGreaterThan(20);
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('real-size-ask.png') });
  const real = Math.round(traced * 9.5) / 10;
  await fillField(page, 'realLength', String(real));
  await expect.poll(async () => (await sentRealLength(page, 0)) ?? null).toBe(real);
  expect((await sentRealLength(page, 1)) ?? null).toBeNull();
  await expect(note).toHaveText(new RegExp(`^Traced at ${traced} mm, sized to ${real} mm \\(95(\\.\\d)?%\\)\\.$`));
  await expect(note).not.toHaveClass(/warn/);
  await expect(card).not.toHaveClass(/ask/);
  // the other part has none of its own yet
  await page.locator('#partList [role=option]').nth(1).click();
  await expect(note).toHaveText(/^Traced at [\d.]+ mm long\./);
  await expect(card).toHaveClass(/ask/);
  await expect(page.locator('#realLengthClear')).toBeHidden();
  expect(Number(await field.inputValue())).not.toBe(real);
  // the layout is saved half a second after its last change
  await page.waitForTimeout(700);
  await page.reload();
  await open(page);
  await page.locator('#tool').selectOption(KIT);
  await expect(page.locator('#exp')).toBeEnabled({ timeout: 60_000 });
  await page.locator('#partList [role=option]').nth(0).click();
  await expect(field).toHaveValue(String(real));
  await expect(page.locator('#realLengthClear')).toBeVisible();
  await expect.poll(async () => (await sentRealLength(page, 0)) ?? null).toBe(real);
  expect(errors).toEqual([]);
});

// ---- tool files: an uploaded tool with its layout and the bin's settings, saved to a file and opened again
test('a tool is saved to a file and opened again as it was, without tracing it again', async ({ page, context }) => {
  test.skip(!existsSync(MODEL), 'Model not cached: run the unit tests once (npm test) to download web/.cache/model_fp16.onnx');
  const seen = await offline(context);
  const errors = pageErrors(page);
  await recordOutlines(page);
  await open(page);
  const save = page.locator('#toolSave');
  const msg = page.locator('#upMsg');
  const uploaded = page.locator('#tool optgroup[label="Your uploads"] option');
  const built = () => expect(page.locator('#exp')).toHaveText(/Export STL/, { timeout: 60_000 });
  const volume = async () => {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.locator('#exp').click()]);
    const stl = readFileSync((await download.path())!);
    checkStl(stl);
    return stlSolid(stl).volume;
  };
  const openFile = (name: string, buffer: Buffer) => page.locator('#toolFile').setInputFiles({ name, mimeType: 'application/json', buffer });

  // a built-in tool is always there, so there is nothing to save
  await expect(save).toBeDisabled();
  await expect(page.locator('#toolOpen')).toBeEnabled();

  // an upload, in a 5U bin without a lip, with a well
  await uploadPhoto(page, STRIPPER);
  await expect(msg).toHaveText(/Added “stripper”/, { timeout: 200_000 });
  await built();
  await expect(save).toBeEnabled();
  await setSlider(page, 'u', 5);
  await page.locator('#lip').uncheck();
  await page.locator('#tabOutline').click();
  await expect(page.locator('#outlineCount')).toHaveText(/^\d+ points$/);
  await page.locator('#outlineAddCircle').click();
  await expect.poll(async () => (await sentWells(page))?.length).toBe(1);
  const well = (await sentWells(page))![0]!;
  await built();
  const before = await volume();

  // saved: a file named after the tool, holding the bin's settings and the layout with its well
  const [file] = await Promise.all([page.waitForEvent('download'), save.click()]);
  expect(file.suggestedFilename()).toBe('stripper.gridfinity-tool.json');
  const saved = readFileSync((await file.path())!);
  const held = JSON.parse(saved.toString('utf-8')) as { tool: { layout: { placements: { wells?: SentWell[] }[] } } };
  expect(held).toMatchObject({ format: 'gridfinity-tool-studio/tool', version: 1, bin: { u: 5, lip: false }, tool: { label: 'stripper' } });
  expect(held.tool.layout.placements[0]!.wells).toEqual([well]);
  await expect(msg).toHaveText('Saved “stripper” to a file.');

  // the tool removed, and the bin back at 3U with its lip
  await page.locator('#rmBtn').click();
  await expect(uploaded).toHaveCount(0);
  await expect(save).toBeDisabled();
  await setSlider(page, 'u', 3);
  await page.locator('#lip').check();

  // opened: the tool is back and selected, as it was saved, and the model was not asked for again
  await openFile('stripper.gridfinity-tool.json', saved);
  await expect(msg).toHaveText('Opened “stripper” from its file.');
  await expect(msg).toHaveClass(/ok/);
  await expect(uploaded).toHaveText(['stripper']);
  expect(await page.locator('#tool').inputValue()).toMatch(/^up-[0-9a-f]{8}$/);
  expect(seen.model).toBe(1);
  await expect(page.locator('#u')).toHaveValue('5');
  await expect(page.locator('#uV')).toHaveText('5U');
  await expect(page.locator('#lip')).not.toBeChecked();
  await expect.poll(() => sentWells(page)).toEqual([well]);
  await expect(save).toBeEnabled();
  await built();
  const after = await volume();
  expect(Math.abs(after - before)).toBeLessThan(1e-6 * before);

  // opened again while it is in the list: a second tool, told apart by its name
  await openFile('stripper.gridfinity-tool.json', saved);
  await expect(msg).toHaveText('Opened “stripper (2)” from its file.');
  await expect(uploaded).toHaveText(['stripper', 'stripper (2)']);

  // a file that is not a tool file is refused and adds nothing
  await openFile('layout.json', Buffer.from('{"placements": []}'));
  await expect(msg).toHaveText('That file is not a tool saved by Gridfinity Tool Studio.');
  await expect(msg).toHaveClass(/error/);
  await expect(uploaded).toHaveCount(2);

  // both are kept in this browser
  await page.reload();
  await open(page);
  await expect(uploaded).toHaveText(['stripper', 'stripper (2)']);
  expect(seen.model).toBe(1);
  expect(errors).toEqual([]);
});
