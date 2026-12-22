# Plan: HTML5 Animated Banners from Photoshop (`.psd`) Templates

## Goal
Enable **Generate HTML5 banners** (Document Authoring / Edge Delivery Services publication + **Package for CM360**) for `.psd` templates, matching the existing InDesign (`.indd`) HTML5 workflow—including PSD folders **without** a `pagemap.csv` (where every artboard in the PSD becomes an HTML5 banner size).

---

## Why This Is Clean
Everything downstream of rendering is already template-agnostic:
- `actions/generate-idapi-banners/html5.js` converts a per-page manifest (`{ width, height, slices, elements }`) into DA `.ad` block HTML + `variations.json` sheet.
- `actions/generate-idapi-banners/da.js` uploads static PNG slices and HTML pages to `admin.da.live` as the signed-in user and previews them on `admin.hlx.page`.
- `actions/generate-idapi-banners-package.js` & `actions/html5-writeback.js` package any published DA/EDS pages into CM360 ZIPs + GIF previews + storyboards.

We only need to synthesize the same `{ width, height, slices, elements }` manifest + transparent slice PNGs from Photoshop API v2 (`/v2/generate-manifest` + `/v2/create-composite`) and remove the `.psd` HTML5 guards.

---

## Manifest Contract Expected by `html5.js` & `da.js`
For each selected artboard (`pagename = artboard.name`):
```js
manifest[pagename] = {
  width: Number,   // artboardRect.right - artboardRect.left
  height: Number,  // artboardRect.bottom - artboardRect.top
  slices: [
    { name: 'static-0', file: 'static-0.png', z: 0, box: { x: 0, y: 0, w: width, h: height } }
    // ...one entry per non-empty static z-band
  ],
  elements: [
    {
      label: 'header',            // exact CSV column / PSD layer name
      kind: 'text' | 'image',     // text_layer -> 'text', smart_object_layer -> 'image'
      z: Number,                  // back-to-front stack order matching slices
      box: { x, y, w, h },        // artboard-relative px (bounds minus artboardRect.left/top)
      rot: Number,                // optional rotation degrees
      style: {
        // For text:
        font, weight, italic, size, lead, color, align, caps, track,
        // For image:
        fit: 'cover'
      }
    }
  ]
}
```
And `slices` passed into `publishHtml5()` is `Map('<pagename>/static-N.png' -> Buffer or URL)` (update `deps.fetchBuf` or accept a `Buffer` directly so we don't have to re-fetch already downloaded PNG buffers).

---

## Step-by-Step Implementation Plan

### 1. Pure PSD → HTML5 Manifest & Slice Planner (`actions/generate-idapi-banners/psd.js`)
Add pure, unit-testable functions:
1. **`psdHtml5Plan(manifest, selectedArtboards, csvColumns)`**:
   - Walk each selected artboard's layer tree **back-to-front** (note: Photoshop manifest arrays are typically top-to-bottom or bottom-to-top—verify order from a real `/v2/generate-manifest` response on `ae-inyourjeans-template.psd` first!).
   - Classify each visible leaf layer as:
     - **Dynamic** if its `name` matches a CSV column (`csvColumns`, excluding `outputFileName` and click-through columns) AND its type is `text_layer` or `smart_object_layer`.
     - **Static** otherwise (shapes, logos, gradients, overlays, non-CSV text/images).
   - Partition static layers into **contiguous z-bands** separated by dynamic layers (e.g., `static-0` behind `bg-photo`, `static-1` between `bg-photo` and `header`, etc.). Skip empty bands.
   - Extract artboard-relative `box: { x, y, w, h }` from each dynamic layer's `bounds` / `referenceFrame` minus `artboard.rect.{left, top}`.
   - Extract `style` for `text_layer` from `layer.text.characterStyles[0]` and `layer.text.paragraphStyles[0]`:
     - `font` & `weight` & `italic` from `font.postScriptName` (split e.g. `SourceSans3-BoldItalic` → family, weight, italic)
     - `size`, `lead` (`leading`), `track` (`tracking`), `color` (RGB/hex from `fontColor`), `caps` (`fontCaps === 'allCaps'`), `align` (`left` / `center` / `right`)
   - Return `{ manifest, sliceBands }` where each slice band lists `{ bandIndex, name: 'static-N', hideLayerIds: [...] }` (all layer IDs on that artboard NOT belonging to that band, so `/v2/create-composite` renders only that band with a transparent background).

2. **`buildSliceComposite({ sourceUrl, fontUrls, artboards, bandIndex, sliceBands })`**:
   - Builds a `/v2/create-composite` payload that hides all layers outside band `bandIndex` (`{ id, edit: { visible: false } }`) across all artboards that have band `bandIndex`, and requests one `image/png` output per artboard.
   - Total Photoshop API calls for HTML5-only = **1 `/v2/generate-manifest` + `maxBands` (typically 1–2) `/v2/create-composite` calls**, regardless of CSV row count.

### 2. Wire PSD HTML5 into `engine.js`
In `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners/engine.js`:
1. **`inspectInputs()`** (around line 510):
   - Remove the `if (!isPsd(c.template.name))` guard around `html5Folders` / `html5SiteLookup` so PSD folders also discover `html5.json` and return `html5Site`, `html5Path`, `html5Folders`, and `html5FoundAt`.
   - For `html5Pages`: if `pagemapText` exists, parse `html5.pagemapHtml5(pagemapText)`; if no `pagemap.csv` on a PSD, return `html5Pages: []` (with a flag like `html5AllArtboards: true` so the modal knows all PSD artboards will publish).
2. **`renderPsdBatch()`** (around line 807):
   - Accept `writeHtml5`, `html5Only`, `fullVarText`, `state`, `animationStyle`.
   - Support the **fast-path `reuseHtml5FromSite()`** (when `html5Only` and DA pages already exist for another animation style—only when pagemap or known artboard names exist).
   - When `wantHtml5` (`rowOffset === 0 && writeHtml5`):
     - Build `psdHtml5Plan(manifest, selected, csvColumns)`.
     - For each band `0..maxBands-1`, call `psJob(params, tok, '/v2/create-composite', buildSliceComposite(...))` and fetch each transparent PNG buffer into `html5Slices` (`Map('<artboardName>/static-N.png' -> Buffer)`).
     - Synthesize `pagemapTextForHtml5` when `pagemapText` is empty:
       ```csv
       pagenumber,pagename,html5
       1,<artboard1.name>,yes
       2,<artboard2.name>,yes
       ```
     - Call `publishHtml5({ ... })` (enforcing `isAllowedDaOrg(cfg.org, params)` just like the INDD path), with `deps.fetchBuf` returning the `Buffer` directly if already a `Buffer`, else checking `isTrustedSliceUrl(url)`.
   - Skip the per-row composite loop when `html5Only` is true (`batchRows: 0`, so the job completes in one batch).
   - Return `html5: html5Result` in `processBatch()`'s PSD response body (worker already persists `job.html5 = result.body.html5`).

### 3. Remove `.psd` HTML5 Guards in Start Action, Packager, and UI
1. **`actions/generate-idapi-banners/index.js`** (line 114):
   - Remove `if (writeHtml5 && /\.psd$/i.test(template)) return errorResponse(400, ...)`.
2. **`actions/generate-idapi-banners-package.js`** (lines 86-109):
   - When `c.pagemap` is absent on a `.psd` job, derive the synthetic `pagemapText` from `job.html5.pages` (`[{ page }]`) so **Package for CM360** works for no-pagemap PSD HTML5 jobs too!
3. **`web-src/src/components/ModalIndesignBannersGeneration.js`**:
   - Line 340: Remove `|| /\.psd$/i.test(template)` so existing HTML5 jobs are also detected for `.psd` templates.
   - Around lines 530-570: Enable the **Generate HTML5 banners** button for `.psd` templates and display `all PSD artboards` when `estimate.html5Pages` is empty on a no-pagemap PSD.

---

## Live Validation & Test Plan
1. **Inspect a real PSD manifest first:**
   - Run a one-off script against a sample `.psd` in AEM (e.g. `/content/dam/25H2/aeo/ffs automation/ae-inyourjeans-template.psd` on your AEM author environment) calling `/v2/generate-manifest` and inspect the exact JSON shape of `layers`, `artboardRect`, `bounds`, `text.characterStyles`, `text.paragraphStyles`, and layer stacking order (top-to-bottom vs. bottom-to-top).
2. **Unit tests (`test/psd-html5.test.js`):**
   - Z-band slicing (0, 1, 2+ static bands around dynamic layers; hidden layers ignored).
   - Artboard-relative bounding boxes & text style extraction (font, weight, italic, size, leading, tracking, RGB color → hex, caps, alignment).
   - End-to-end `processBatch` with `writeHtml5: '1'` and `skipImages: '1'` on a PSD without `pagemap.csv` → verifies DA slice uploads, `.ad` page HTML, `variations.json` delivery URLs, and EDS preview calls.
   - `generate-idapi-banners-package` on a completed no-pagemap PSD HTML5 job → dispatches CM360 ads using `job.html5.pages`.
3. **Compliance & Regression:**
   - `cd aem-extension && npm run lint && npm test` (verify `security-boundaries.test.js`, `exchange-compliance.test.js`, `preflight-gate-psd.test.js`, and new `psd-html5.test.js` all pass).
4. **Live E2E test:**
   - Deploy to Stage & Production (`aio app deploy --force-build --force-deploy`).
   - Run **Generate HTML5 banners** on `/content/dam/25H2/aeo/ffs automation/ae-inyourjeans-template.psd` and verify the live EDS preview + **Package for CM360**.

---

## Known Nuances to Watch During Implementation
- **Transparent PNG background in `/v2/create-composite`:** Verify whether hiding the artboard background or setting `artboardBackgroundType` / layer visibility produces true alpha transparency in Photoshop API v2 PNG output.
- **CTA button shape layers:** In PSDs, button rectangles are separate shape layers behind text layers—leaving them in the static slice behind the live text works cleanly when button width is fixed; optionally detect an overlapping shape layer directly below a `cta` text layer if dynamic button sizing is needed later.
- **Text bounding box padding:** Photoshop text `bounds` are tight around glyph ink (unlike InDesign text frames); check whether `w` needs a small right-side margin (e.g. +4–8 px or `white-space: nowrap` check) so translated copy (like Korean/Italian in `americaneagle-inyourjeans-variations.csv`) wraps cleanly in CSS.
