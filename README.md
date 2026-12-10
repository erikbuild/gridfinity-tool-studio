# Gridfinity Tool Studio

Turn a phone photo of a hand tool into a 3D‑printable [gridfinity](https://gridfinity.xyz) bin with a tool‑shaped pocket.
It runs entirely in your browser: **https://gridfinitytools.com** (also at https://gridfinity-tool-studio.pages.dev)

![Gridfinity Tool Studio](docs/screenshot.png)

1. **Print** the calibration sheet (Letter or A4, linked in the app) at 100 % / Actual Size.
2. **Photograph** the tool lying flat on it, from straight above, flash on.
3. Choose **New Tool…**, pick the photo and give the tool a name, then tune the pocket, finger slot, bin height,
   depth and edge rounding, and watch the bin update in 3D.
4. **Export STL** and print.

The four corner markers on the sheet give exact real‑world scale and remove perspective, so the pocket is
measured in millimetres, not guessed. The tool is cut out of the photo with an AI background‑removal model,
which handles shiny metal and black handles that simple thresholding misses. Two built‑in demo tools (groove‑joint
pliers and a stud finder) let you try it without a photo.

## Privacy

Your photos never leave your device: sheet detection, background removal, tracing and the 3D bin all run in
the browser. Uploaded tools are kept only in this browser's storage (the newest 20), and you can remove them
in the app. A tool you save to a file is a download to your own device. The first upload asks before downloading the background‑removal model (about 88 MB) from Hugging
Face; the engine that runs it (onnxruntime) comes from jsDelivr. Both are cached by the browser. There are no
analytics scripts, accounts or cookies; the app only counts a few steps anonymously (upload, export) by
requesting an empty file from the site. Details: [web/privacy.html](web/privacy.html).

## Taking a good photo

- Print the sheet at **100 % / Actual Size** (no "fit to page"). Check the 100 mm bar with a ruler.
- Lay the tool flat. **It's fine if it's bigger than the grid** or hangs off the paper, as long as it doesn't
  cover a corner marker and is fully in the photo.
- Hold the camera **level**, straight above the sheet, with the **flash on**. A thick tool traces too big, and
  less so from further up with the camera zoomed in on the sheet (see
  [Giving a part its real length](#giving-a-part-its-real-length)).
- **iPhone:** Settings › Camera › **Grid** on, then line up the two crosshairs in the Camera app before shooting.
- Keep all **4 corner markers** visible. Photos without the whole sheet are rejected.

JPEG, PNG and HEIC (iPhone) photos all work. The first upload takes longer while the model downloads; later
uploads reuse the cached copy. Browsers with WebGPU run the model on the GPU; others fall back to WebAssembly,
which takes some seconds per photo.

## Several parts in one photo

Lay a kit's parts on the sheet together (say a meter and its probes), a finger's width apart, and upload one
photo: each part is traced on its own and gets its own pocket in one bin. The **Layout** pane shows the bin from
above. Drag a part to move it, or its round handle to turn it; the part's axis snaps to 0° and 90° (hold Alt
or Option to turn freely). With the canvas or the part list focused, arrow keys move the selected part (Shift
for 10 mm), `[` and `]` turn it 90°, D or Delete hides it (restore it under Hidden parts), and Cmd/Ctrl+Z undoes.
Select a part (in the Layout pane, its part list or the Trace pane) and Symmetric tool, Clearance, Rotation,
Depth and the finger slot apply to it alone; with none selected they apply to all of them. The finger slot's
**Length** shortens it about the middle down to a round hole, and **At tip** puts a round hole at the part's
narrower end instead (an antenna's tip; **Other end** moves it to the other one).
**Arrange** packs the parts into the fewest grid cells, each upright or on its side and far enough apart that
no wall is flagged (one undo step). The bin grows to fit the parts, or turn off **Auto size** to fix its size in cells. Overlapping pockets merge
and walls thinner than 1.2 mm are flagged, but neither stops the build. The arrangement is saved with the upload.

## Fixing an outline

Straight edges the trace wobbles along (a box's sides) are made straight when a photo is traced. For anything
else, the **Outline** pane shows the selected part's outline over its photo as a path of points: squares are
corners, circles smooth. Drag a point, the outline itself (it bends through the cursor), or a selected point's
handles; double-click a point to switch it between corner and smooth, or the outline to add a point. Delete
removes a point and refits that stretch to the trace, **Straighten** (S) makes a segment straight, **Round
corner** (R) rounds a corner to the radius beside it, and **Detail** refits the whole outline with fewer or more
points. Scroll over the outline to zoom in on the cursor, up to 800 %. The **−** and **+** buttons in the top row
zoom in steps, and the percentage between them (or a double-click on an empty spot) fits the outline to the pane
again. Drag an empty spot to pan a zoomed view. Hold Alt or Option while dragging to stop straight edges snapping level, or to break a smooth point's
handles apart. Keys (with the outline focused): **D** delete, **A** add a point, **C** corner/smooth, **S**
straighten, **R** round, **−**/**+** less or more detail, Tab to step through points, arrows to nudge (Shift for
1 mm), Cmd/Ctrl+Z to undo. An edit that would make the outline cross itself is undone when let go. The edited outline is
used for the pocket and the exports, saved with the layout, and undone with Cmd/Ctrl+Z; **Reset to trace** goes
back to the traced one. With **Symmetric tool** on, the outline is edited as a mirrored pair about the part's
axis (drawn dashed): edit either side and the other follows, and the two points on the axis slide along it. An
outline edited with Symmetric off no longer takes Symmetric until it is reset.

## Giving a part its real length

The sheet tells the app the scale of the paper, not of what stands above it. A thick tool's raised edges are
nearer the lens than the paper is, so they land further out in the photo and the tool traces too big: a thick
crimper that measures 194.5 mm came out at 208.3 mm in a photo taken from close up. Shooting from higher lessens
this and does not remove it.

So measure the tool and type its length into **Real length**, under **Real size** in the inspector. The field
starts with the length the part was traced at; the note under it then gives both, as in "Traced at 208.3 mm,
sized to 194.5 mm (93.4%)". The whole part is scaled by that one ratio, about its own middle: the trace, its
symmetric version, and any wells and outline edits already made on it. Clearance, the finger slot and depths stay
the millimetres they are. **As traced**, or an empty field, takes the real length off again.

- The length is the longer side of the box around the trace, with any trimmed shadow left out, so measure the
  tool end to end the same way.
- It belongs to one part: in a kit, pick the part first.
- A length under half or over one and a half times the traced one is refused.
- An uploaded tool's part that has no real length yet has its card ringed, as a reminder. Typing the traced
  length as it stands confirms it.
- One ratio fits a tool whose edges are all about as high. Where they are not (a thin head on thick grips), the
  ratio that is right for the length is slightly off elsewhere; the clearance usually covers it.

The real length is saved with the layout and in a tool file, and applies to every pane, the 3D preview and every
export.

## Trimming a flash shadow

The flash sits beside the lens, so a thick tool casts a hard, dark band along one side of itself, and the trace
can take that band for tool. The pocket is then too wide on that side. In the **Outline** pane, zoom in on a
corner of the tool where the shadow shows, press **Trim** under Shadow, and drag from the tool's edge to the edge
of its shadow. The traced outline loses that much on that side, all along the part, and the pocket follows; the
side away from the shadow stays where it is. Two fields then sit beside Trim with the shadow's length in mm and
its direction in degrees (0° is to the right in the pane, 90° down), to fine-tune what the drag set; they also
show while Trim is pressed, so a trim can be typed instead of dragged. A length of 0 puts the shadow back, and
Escape lets go of Trim.

The trim takes the same length everywhere. A real shadow is longer beside the taller parts of a tool, so pick the
length that suits most of it and fix the rest by hand. Trim first, then edit: changing the trim puts an edited
outline back to the trace (Cmd/Ctrl+Z undoes both together). A trim longer than the part is wide would leave
nothing, so it is not made, and "Too long" beside the fields says so. The trim belongs to its part, is saved with
the layout, and applies to the Trace and Layout panes, the 3D preview and every export.

## Making the pocket deeper at one spot

Some tools have something sticking out of their back: a pivot bolt, an adjusting wheel, a lever. A **well** makes
the pocket deeper just there, so the tool lies flat. In the **Outline** pane, **+ Circle** or **+ Rectangle** adds
one at the middle of the view. Drag it over the spot in the photo and drag one of its square grips to resize it, or
type its size in the fields under the outline. **Deeper** is how far below the pocket's floor it is cut. A well
belongs to its part: it turns and moves with it in the layout, is saved with it, and is undone with Cmd/Ctrl+Z.

A rectangle can be turned: while it is picked, drag the round handle above it, or type its angle in the **°**
field (0° is upright, and a positive angle turns it clockwise). While a well is picked the part's centre line is
drawn as a dashed green line: the tool's mirror axis, or an upright line through its middle when the tool is not
symmetric enough to have one. Turned to within a few degrees of that line, a rectangle lies exactly along it or
square to it, and a well dragged close to the line lands with its middle on it. The line is drawn solid while the
well is held there. Hold Alt or Option while dragging to turn or place it freely. A typed angle and the arrow
keys never snap.

Only the part of a well inside the pocket is cut (that part is tinted), so a well never changes the bin's size or
its outside. The bin's floor limits a well as it limits a pocket: when the bin has no room for all of its depth,
a note in the top row says how much fits, and raising **Height** or lowering **Depth** makes room. A well keeps its
full size down to a flat floor, whatever **Bottom round** is set to, so what you measured fits.

**Through** cuts the picked well out of the bin's underside instead: a hole from the pocket's floor straight down
through the bin's floor and feet. It needs no room under the pocket, so it works where the pocket is already as
deep as the bin allows, and it gives 5.55 mm more than the lowest floor does. The well keeps its **Deeper** value
for when Through is turned off again. Two things to watch: a through well that lands on a magnet or screw hole
swallows it, and a closed ring of through wells cuts loose whatever it encloses.

Keys, with the outline focused: Tab goes on from the last point through the wells, arrows nudge the picked well
(Shift for 1 mm), **D** or Delete removes it. A part can have up to 12 wells. They show in
the 3D preview and the STL, not in the Layout or Trace panes or the SVG and DXF exports.

## Saving a tool to a file

An uploaded tool lives in this browser's storage, which keeps the newest 20 and is emptied when the site's data
is cleared. To keep one for good, or to come back to it later, select it and choose **Save…** in the Tool card.
That downloads one file, `<tool name>.gridfinity-tool.json`, holding the straightened sheet image, each part's
trace, the layout (positions, pocket settings, real lengths, edited outlines, wells and shadow trims) and the bin's own settings
(height, round-overs, base holes, lip and half grid).

**Open…** reads such a file and adds its tool to the list as it was saved, without tracing it again and without
the AI model, and puts the bin's settings back. Opening never replaces a tool already in the list: the opened one
is a tool of its own, and if its name is taken it gets a number, as in "crimper (2)". It is kept in the browser
like any upload. The two built-in tools are always there and cannot be saved. The file holds the sheet image the
app keeps, not your original photo.

## What you can tune

| Setting | What it does |
|---|---|
| Symmetric tool | Mirror‑averages the outline about the tool's own axis for a clean, even cutout |
| Clearance | Gap between the tool and the pocket wall |
| Rotation | Rotates the cutout inside the bin |
| Finger slot | A rounded grab slot across the tool: diameter and position along its length |
| Height | Bin height in gridfinity units (7 mm each) |
| Depth | How deep the tool pocket is |
| Top fillet | Rounded lead‑in at the pocket opening |
| Bottom round | Rounds the pocket floor into the walls |
| Real length | The length the tool itself measures; the part's trace is scaled to it, since a photo makes a thick tool look bigger than it is |
| Shadow trim | Takes the flash's shadow off one side of a part's traced outline: its length and direction, set by a drag across it (Outline pane) |
| Wells | Deeper spots in a part's pocket floor, each a circle or a rectangle, for whatever sticks out of the tool's back; a rectangle can be turned, and wells snap to the part's centre line; **Through** makes one a hole out of the bin's underside (Outline pane) |
| Holes | Base holes per gridfinity cell corner: 6×2 mm magnets (6.5 × 2.4 mm), M3 screws (3 × 6 mm) or both |
| Corners only | Puts the holes only at the bin's four outer corners |
| Stacking lip | The rim that lets bins stack; off gives a flat top and 4.4 mm more pocket depth |
| Half-grid feet | One foot per 21 mm half cell, so the footprint grows in half cells (1.5, 2.5… units). The bin still sits on a standard 42 mm baseplate; base holes are off, since they don't fit on the smaller feet |

Bins use the standard gridfinity 42 mm grid, base profile and stacking lip, and the footprint grows in whole
cells (or half cells, with half-grid feet) to fit the pocket. Screw holes raise the lowest pocket floor to
6.8 mm so the pocket can't break into them. The 3D preview keeps your camera angle between rebuilds;
double‑click it to re‑frame.

The trace shows the pocket's width and length as dimension lines, measured along the tool's own axes. The
pocket and tool sizes are also listed under the Pocket settings.

The 3D preview shows the bin's own dimensions: its length, width and height along its outside, and an upright
line in each pocket and each well giving the depth that was cut there. A well's depth is measured from the
pocket's opening, so a well 3 mm deeper than a 10 mm pocket reads 13 mm; a well cut through the base reads
"through", and a well the bin had no room to cut has no line. The lines are drawn over the bin, so one inside a
pocket is in sight from any angle. **Dimensions**, beside the preview's caption, turns them off and on; they are
on whenever the app is opened.

**Trace outline › SVG / DXF** saves the traced outline and the pocket (clearance plus finger slot) at 1:1 in
millimetres, on separate layers, for laser‑cutting foam inserts or drawing your own bin in CAD. A kit with
several parts is saved as arranged, one outline per part, with the bin's outer edge on a layer of its own. DXF is R12,
which AutoCAD, Fusion, Onshape and LightBurn all open; DWG isn't offered because it's a closed format.

The app asks for a tool's name when its photo is picked, before it traces anything. The field starts as the
photo's file name, so Enter keeps that and typing replaces it. The name is how the tool is listed under
**Saved tool**, and its files are named after it: `gridfinity_<tool name>.stl`, `trace_<tool name>.svg` and
`.dxf`, and `<tool name>.gridfinity-tool.json`, with a dash for any character a file name can't hold.

## How it works

The app in `web/` is a static site (Vite + TypeScript). The UI is `web/index.html`, `web/src/styles.css` and
`web/src/main.ts`; the pipeline runs in a Web Worker (`web/src/worker/`).

1. **Decode:** JPEG/PNG through the browser, HEIC through heic-to, a current libheif build (`web/src/vision/decode.ts`).
2. **Sheet:** ArUco markers (OpenCV.js, 4×4 dictionary) → homography to sheet millimetres
   (`web/src/vision/sheet.ts`).
3. **Cut‑out:** IS‑Net (fp16 ONNX, onnxruntime‑web on WebGPU or WASM) on the perspective‑corrected page, then
   again on a tight crop around the tool for precise edges (`web/src/vision/segment.ts`).
4. **Outline:** largest contour → smoothing spline → straightened to the tool's long axis, optionally
   mirror‑averaged (`outline.ts`, `smooth.ts`, `symmetry.ts`).
5. **Pocket:** offset for clearance, plus a stadium‑shaped finger slot (`web/src/geometry/pocket.ts`).
6. **Bin:** [manifold](https://github.com/elalish/manifold) (WebAssembly) builds the gridfinity feet, body and
   stacking lip, and subtracts the pocket with stepped round‑overs, so the STL is always watertight
   (`web/src/geometry/bin.ts`). Three.js draws the preview.

The Python package in `src/gts/` is the reference implementation the browser port was checked against; the
JSON fixtures in `tests/fixtures/` pin the two to the same results. Base holes, the lip toggle, half-grid feet,
kits (several parts in one photo), the Layout pane, edge straightening and the Outline pane exist only in the
browser app.

## Developing the web app

Needs Node 22 or newer.

```sh
cd web
npm ci
npm run dev          # http://localhost:5173
npm test             # unit tests (vitest)
npm run typecheck
npm run build        # → web/dist
npm run e2e          # end-to-end tests (Playwright) against the production build
```

- The unit tests that run the model download it once (~88 MB) to `web/.cache/` (gitignored) and skip when
  offline. The upload end‑to‑end test reuses that file and skips if it isn't there.
- `npm run e2e` uses the system Google Chrome by default. Set `CHROME_PATH` to another Chrome, or
  `PW_BUNDLED_CHROMIUM=1` to use Playwright's Chromium after `npx playwright install chromium`.
- `vite dev`/`vite preview` send no cross‑origin isolation headers, so onnxruntime runs single‑threaded
  locally. The deployed site sets them.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full workflow.

## Python reference and command‑line tools

Optional: you don't need Python to use or develop the web app. Requires Python 3.11 or newer. Use a virtual
environment (Homebrew's Python refuses global `pip install`):

```sh
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python -m pytest -q
```

- The command‑line tracer uses [rembg](https://github.com/danielgatis/rembg), which downloads the IS‑Net model
  (~180 MB) to `~/.rembg/models/` on first use (older rembg versions: `~/.u2net/`). The tests don't need it.
- HEIC photos need the optional `pip install pillow-heif`; otherwise convert them to JPEG first.
- Run the scripts with `python -I` (isolated mode).

| Path | Purpose |
|---|---|
| `src/gts/` | The reference pipeline as a package: sheet detection, tracing, pocket geometry, bin |
| `src/sheetgen.py` | Regenerates the calibration sheet PDFs, preview and `sheet_markers.json` in `assets/sheet/` (tracked files): `python -I src/sheetgen.py letter` or `a4` |
| `src/analyze_rembg.py` | Traces one photo of your own: `python -I src/analyze_rembg.py photo.jpg` → mask and overlay in `out/` |
| `src/holder.py` | Builds the pockets of the four fixture tools from `assets/presets/` into `out/` (run this first) |
| `src/gridfinity_bin.py`, `src/stl_block.py`, `src/pack.py` | Then: a gridfinity bin STL, a simple test‑print block, or a multi‑tool baseplate layout, from the pockets in `out/` |
| `src/gf_build_all.py`, `src/gf_build.py`, `src/gridfinity.fs.tmpl`, `src/onshape.py` | Builds the bins as a parametric Onshape FeatureScript feature. Needs an Onshape API key in `~/.onshape_key` and an existing document's ids in `/tmp/gf_onshape.json` |
| `scripts/make_preset_assets.py` | Turns a photo on the sheet into a demo tool's files in `assets/presets/`: `python -I scripts/make_preset_assets.py photo.jpg <tool>` (add the tool to `TOOLS`, `SYM_DEFAULT` and `PRESET_REGIONS` in `src/gts/constants.py` first) |
| `scripts/build_presets.py` | Writes the web app's demo presets and sheet PDFs (`web/public/`), and the fixture tools' presets for the web tests (`tests/fixtures/web-presets/`) |
| `scripts/make_fixtures.py` | Writes the parity fixtures in `tests/fixtures/` from the reference |
| `assets/presets/` | The two demo tools (`groovejoint`, `studfinder`) and the four tools the parity fixtures are made from (`needlenose`, `combopliers`, `flushcutter`, `stripper`): photo (`<tool>.jpg`), rectified image (`<tool>_rect.png`) and mask (`<tool>_mask.png`) |
| `assets/sheet/` | Calibration sheet PDFs, preview and `sheet_markers.json` (marker positions in mm) |
| `docs/design-spec.md` | Design spec for the UI |

The command‑line tools write their generated files to `out/`, which is not tracked. `src/sheetgen.py` is the
exception: it overwrites the tracked sheet files in `assets/sheet/` (then run `scripts/build_presets.py` to
copy them into the web app).

## License

MIT, see [LICENSE](LICENSE). Third‑party notices, including the caveat on the AI model weights, are in
[NOTICE](NOTICE).
