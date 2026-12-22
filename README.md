# 🎨 Banner Automation — on-brand static and HTML5 banners (InDesign **and** Photoshop templates)

**One template. One CSV. Every size, every variation — rendered automatically, perfectly on-brand.**

Turn a single InDesign template and a row of content into a *complete* set of
production-ready banners — every ad size, every localized variant — without a
designer ever touching InDesign. It runs **headless in the cloud** on the Adobe
InDesign API: no desktop app, no manual export, no workstation in the loop — a
whole campaign's worth of on-brand banners, rendered on demand.

> **New: animated HTML5 banners from InDesign (`.indd`) *and* Photoshop (`.psd`) templates.**
> **Generate HTML5 banners** in the Generate Banners dialog turns either template into live, animated ads: one Edge Delivery Services page per
> size (or per PSD artboard — no `pagemap.csv` required for PSDs), previewable for every variation, then packaged as **CM360-ready zips** with a GIF preview and a
> storyboard. No HTML authoring and no second design file. *(Requires **AEM Dynamic Media with OpenAPI capabilities** enabled, with swapped campaign images **approved** in AEM.)* See
> [HTML5 banners and CM360 zips](#html5-banners-and-cm360-zips).

| [![aem and id api banners](https://img.youtube.com/vi/2BmTsjDteeo/maxresdefault.jpg)](https://youtu.be/2BmTsjDteeo) | [![html5 banner ads](https://img.youtube.com/vi/fjDVE1Uv6iY/maxresdefault.jpg)](https://youtu.be/fjDVE1Uv6iY) |
|---|---|
| [aem and id api banners](https://youtu.be/2BmTsjDteeo) | [html5 banner ads](https://youtu.be/fjDVE1Uv6iY) |

> **Works with InDesign (`.indd`) and Photoshop (`.psd`) templates.** Select either in
> AEM Assets View and click **Generate Banners** — InDesign templates render on the
> Adobe InDesign API, Photoshop templates on the Adobe Photoshop API (v2). See
> [Photoshop (PSD) templates](#photoshop-psd-templates).

> **Disclaimer & Data Handling:** Provided as a reference accelerator and demonstration solution for non-critical creative automation workflows. Core rendering uses first-party Adobe services only (AEM CS, temporary Adobe I/O Files staging, and Adobe Firefly Services InDesign/Photoshop APIs). Optional HTML5 publishing uses Adobe DA/EDS under the signed-in user's token, and optional CM360 packaging dispatches to a customer-configured GitHub Actions repository using a short-lived, run-scoped HMAC writeback token (never an AEM credential). See [`aem-extension/README.md`](aem-extension/README.md#security-data-handling--disclaimer) for full security controls.

![Banners rendered from one template — multiple placements, English and Spanish headlines, and two campaign versions](examples/showcase-hero.jpg)

<sub>Every banner above came from **one** InDesign template + a spreadsheet of variations — different placements, English/Spanish headlines, and multiple campaign versions. All output is brand-neutral sample content.</sub>

---

## The problem this kills

Every campaign needs the *same* creative in a dozen shapes: leaderboard,
skyscraper, square, story, half-page, mobile banner… now multiply that by each
market, each headline, each hero image, each city. That's **hundreds of
hand-crafted files** per launch.

Today that means a designer in InDesign, resizing frames, re-flowing copy,
swapping images, and re-exporting — for hours — while the brand team waits. It's
slow, it doesn't scale, and every manual step is a chance to drift off-brand.

## The fix

```
   your InDesign template          your content (CSV)
   (the brand, locked in)          headline, city, hero, filename
            │                              │
            └──────────────┬───────────────┘
                           ▼
                 ┌───────────────────┐
                 │   Banner Auto      │   drives InDesign programmatically
                 │  generate_*.jsx    │   — the brand template is the source of truth
                 └───────────────────┘
                           ▼
        every size × every variation, on-brand
        rendered as JPG + editable INDD — in seconds, unattended
        and, for html5 pages, animated HTML5 ads + CM360 zips
```

- **The template holds the design.** Colors, type, spacing, logo lockups,
  grid — all governed by one InDesign file. Change the template, and *every*
  output updates. No copy-paste, no drift. The set of sizes is defined in the
  template, so any org can run **as many layout variations as it needs** —
  nothing here is fixed to a particular count.
- **The CSV holds the content.** One row per variation: headline, city, hero
  image, output name. Add a row → get a full size-set for it.
- **The script does the work.** It lays out every size for every row, places the
  right imagery, fits the copy, and exports — deterministically, every time.

## Why InDesign, in addition to Photoshop

This same automation already exists in Photoshop, and Photoshop is superb at
image compositing. But a banner is, at its core, a **typographic layout
problem** — and that is exactly what InDesign is built to solve. Photoshop is a
raster image editor; InDesign is a professional page-layout and publishing
application. When copy has to fit, wrap, and stay on-brand across dozens of
sizes, that distinction is decisive.

**Superior text handling — the deciding factor**

- **A publication-grade text engine.** InDesign's paragraph composer, hyphenation
  and justification, optical kerning, baseline grids, and full OpenType control
  produce typesetting quality that Photoshop's type tool is not designed to match.
- **Overset detection.** An InDesign text frame *knows* when copy doesn't fit, so
  the automation can catch an over-long headline and flag it instead of silently
  shipping a broken layout. Photoshop has no equivalent notion of text that
  "doesn't fit."
- **Predictable copy-fitting.** Auto-sizing text frames and precise fitting rules
  mean headlines scale into their allotted space consistently across every size.

**A layout tool, purpose-built for this work**

- **Native multi-size documents.** However many banner sizes you need are simply
  that many pages — each with its own geometry — in a single document. That is
  InDesign's natural model; Photoshop leans on artboards, which are a weaker fit
  for distinct page sizes.
- **Centralized paragraph and character styles.** Brand typography is defined once
  and applied everywhere; change a style and every instance updates in lockstep.
- **Frame-based image fitting.** Placing artwork into defined frames (fill
  proportionally, auto-fit) is a first-class layout operation — precisely the
  banner use case.
- **Vector-first and resolution-independent.** Text and vector artwork stay crisp
  at any output size, rather than being baked into a fixed-resolution raster comp.

**Built for data-driven production**

- **Data Merge is a native InDesign capability.** "One template + one data source →
  many variations" is a canonical InDesign workflow, not a bolt-on.
- **Preflight for automated QA.** InDesign can validate a layout — missing fonts,
  overset text, low-resolution links — giving the pipeline built-in quality checks.
- **A truly editable deliverable.** The output `.indd` is a structured layout a
  designer can reopen and refine, not a flattened image — and its swapped images
  are live [AEM Asset Link](#editable-indds-keep-aem-asset-link-references)
  references back to the source assets in AEM.

> **In short:** Photoshop paints pixels; InDesign composes pages — and a banner is
> a page.

That said, plenty of design teams already live in Photoshop, so **Photoshop (`.psd`)
templates are supported too** — one artboard per size, layers named after the CSV
columns. Pick InDesign when copy-fitting and editable layouts matter most; pick
Photoshop when your templates are already built there. Details in
[Photoshop (PSD) templates](#photoshop-psd-templates).

## The vision: one click, right inside AEM

The endgame is a **"Generate Banners" button in Adobe Experience Manager Assets.**

> A marketer opens an AEM folder that holds a template, a variations CSV, and the
> campaign images. They click **Generate Banners**. Moments later the finished,
> on-brand banners appear back in that same folder — ready to publish.

No design bottleneck. No tool handoff. No ticket queue. **Content velocity at
scale, with the brand guaranteed by the template.** The folder *is* the job:
drop in the ingredients, click once, collect the results.

```mermaid
flowchart LR
    A[Marketer selects<br/>an AEM folder] --> B[Clicks<br/>Generate Banners]
    B --> C[App Builder<br/>Runtime action]
    C --> D[Adobe InDesign API<br/>renders headlessly]
    D --> E[Banners written<br/>back to AEM]
    E --> F[Ready to publish 🚀]
```

---

## Why the approach is nice

- **Cloud-rendered and deterministic.** `generate_variations.jsx` runs headless
  on the Adobe InDesign API and resolves its own working directory, so the same
  job produces the same banners every time — no workstation, no manual setup,
  nothing to babysit.
- **Folder-as-key convention.** A job is just a folder: the `*template*.indd` or
  `*template*.psd`, a variations CSV, a `*pagemap*` CSV, the images, and an `output/` folder. No
  config files, no database — the layout *is* the contract.
- **Cloud-native & serverless.** No InDesign or Photoshop desktop to install or babysit.
  Rendering happens on Adobe's infrastructure and scales with the work.
- **Governed by design, not by discipline.** On-brand output isn't a review
  step you hope people follow — it's a property of the template they can't
  bypass.
- **Static and HTML5 from one source.** The same `.indd` or `.psd` drives the JPG/PNG set and the animated HTML5 set,
  so display and rich-media ads never drift apart.
- **Zero dependencies.** The cloud harness is a single Node ≥ 18 file: no npm
  install, no supply chain, easy to audit and drop anywhere.

---

## How it works

| Layer | What it does |
|------|--------------|
| **`scripts/generate_variations.jsx`** | The engine. Reads the CSV, lays out every configured size per row, places hero/lockup art, fits copy, exports JPG + INDD. |
| **`scripts/brand_lib.jsx`** | Shared library: size definitions, fonts, defaults, and the working-dir resolver the cloud job relies on. |
| **`scripts/build_template.jsx`** | Generates the master template from spec, so the design itself is reproducible. |
| **`cloud/run.mjs`** | The harness. Authenticates to Adobe IMS, registers the script as an InDesign *capability*, uploads inputs, runs the job, polls, and retrieves outputs. |
| **AEM Assets View extension** | The one-click UI: an Action Bar button that hands the selected folder to an App Builder Runtime action, which calls the InDesign API and writes results back to AEM. |

### Pipeline phases

```
Phase 1  Rendering engine       ✅  proven — one template + CSVs → the full size-set
Phase 2  Cloud rendering        ✅  headless render on the Adobe InDesign API
Phase 3  AEM one-click          ✅  "Generate Banners" in Assets View → render → write back
```

---

## See it in action

![The same template rendered across every placement shape, in English and Spanish](examples/showcase-collage.jpg)

*One template, rendered across every placement — leaderboard, billboard, half-page,
med-rectangle, app card, social feed, story — in English and Spanish, in multiple
campaign versions. Change the template once and all of these regenerate.*

👉 **Want to build your own?** The [**examples/**](examples/README.md) folder is a
complete, brand-neutral walkthrough: author your template, write the variations
CSV and pagemap CSV, render, and collect the output — with the sample files used
above.

## Quick start

Drive the Adobe InDesign API from the cloud harness (Node ≥ 18, zero deps):

```bash
node cloud/run.mjs --dry-run      # assemble & print the exact plan — no credentials needed
node cloud/run.mjs --check-auth   # fetch an IMS token and report
node cloud/run.mjs --ping         # reachability probe against the InDesign API
node cloud/run.mjs --register     # register the script as an InDesign capability
node cloud/run.mjs --submit       # full run: auth → upload → execute → poll → download
```

Start with `--dry-run`: it writes `cloud/_dryrun/{inputs,outputs,job-payload}.json`
so you can see *exactly* what would be sent before a single credential is used.
See [`cloud/README.md`](cloud/README.md) for setup and the storage seam.

## The folder contract

A campaign folder contains everything a job needs — nothing more:

```
your-campaign/
├── brand-template.indd        # the design (filename contains "template") — or brand-template.psd
├── variations.csv             # one row per banner variation
├── pagemap.csv                # size/page mapping (filename contains "pagemap")
├── hero-1.jpg, hero-2.jpg …   # imagery referenced by the CSV
└── output/                    # rendered JPG + INDD/PSD land here
```

Drop in the ingredients, run one command (or click one button in AEM) — collect
the results.

**Images can live in subfolders.** Keep the job folder tidy by sorting images into folders
(`hero-images/`, `components/logos/`, …) and refer to them from the CSV by path, where a leading
`/` means the job folder itself:

```csv
outputFileName,headline,hero,logo
spring-en,Spring is here,/hero-images/meadow.jpg,components/logos/brand.png
```

A bare name (`meadow.jpg`) still works: it is looked up in the job folder, then by name in its
subfolders (if two different files share that name, the job stops and asks for a path). References
cannot leave the job folder, and `output/` and `fonts/` are never searched. This works for both
InDesign and Photoshop templates; the render sees each image under a flat name, so two files called
`logo.png` in different folders are both fine.

**Several templates in one folder is fine.** In AEM, the template you *select* is the
one that runs, whether it is an `.indd` or a `.psd`; each template gets its own job, and
the button appears only when exactly one template is selected. (From the command line,
the first file named `*template*.indd|psd` is used.)

### What to generate

The Generate Banners dialog offers four choices for both InDesign (`.indd`) and Photoshop (`.psd`) templates:

| Button | You get |
|---|---|
| **Generate banners** | The flattened JPGs only (one per page/artboard per variation). |
| **Generate banners + editable file** | The JPGs **and** one editable file per variation: an `.indd` (with its multi-page PDF and a preview) or a `.psd`. |
| **Editable files only** | Just the editable `.indd` (plus its PDF and AEM preview) or `.psd`, with **no flattened images** uploaded. |
| **Generate HTML5 banners** | Animated HTML5 ads (`.indd` and `.psd`): one EDS page per `html5` size (or every artboard on a `.psd` without a pagemap) with a preview link per variation, then **Package for CM360** for zips, GIF previews and storyboards. See [HTML5 banners and CM360 zips](#html5-banners-and-cm360-zips). |

Each choice is its own job, so you can run images first and editable files later without them blocking each other.
For InDesign, the page images are still rendered (the first page becomes the `.indd`'s AEM preview) but not uploaded;
for Photoshop, the JPG outputs are not requested at all, which is faster.

### Where results land

Results go to `<folder>/output`. If that folder already has assets, the run goes into a
datetime-stamped subfolder instead (`output/2026-10-22_171540`, UTC), so earlier results
are never mixed with or overwritten by a new run. The modal links straight to the output
folder in Assets View once the job starts (set `ASSETS_VIEW_TENANT`, see
[SETUP.md](SETUP.md)), and celebrates when the job completes. 🎉

### Editable INDDs keep AEM Asset Link references

When you choose **+ editable InDesign**, each generated `.indd` links its swapped
images back to the source assets in AEM — the same **Adobe Asset Link** placed
links a designer gets by placing from AEM — not to temporary files from the render.

How it works:

1. **Swapped images come from AEM.** An image the CSV names is taken from the job
   folder, or — if it isn't there — from the template's own AEM Asset Link
   references (matched by filename, same AEM author host only).
2. **Render.** The InDesign API downloads those images as local copies, so the
   render itself works.
3. **Remap.** After the render, each saved `.indd` is passed to the InDesign
   **Remap Links** API, which rewrites the local links to
   `aems://<author-host>/content/dam/...`, the form Asset Link writes. The remapped
   INDD is what lands in `output/`.

Opening the file:

- The links resolve in InDesign when the **Adobe Asset Link** panel is signed in to
  the same AEM environment. Without it, InDesign reports them as missing links.
- Only the images the CSV swaps are remapped. Other links keep whatever the template
  had (for example a local logo path, which resolves only on the machine that has it).
- Missing links are relinked at open by filename, if that file is in the job folder,
  so cloud renders still show static art such as a lockup.
- If a remap fails, the job still succeeds and that `.indd` keeps local links; the
  reason is logged and returned as `remapWarnings`.
- JPG outputs are unaffected.

### Photoshop (PSD) templates

A Photoshop template works like an InDesign one, with **layer names in place of Script
Labels**:

- **One artboard per size (`pagemap.csv` optional).** Name each artboard for its banner size
  (`WEB_LEADERBOARD_1000x320`, `300x250`, …). If a `pagemap.csv` is present, only the listed
  artboards are rendered in pagemap order; if omitted, **every artboard in the PSD** is rendered
  automatically (for both flat JPG/PSD runs and HTML5 banners).
- **Layer name = CSV column.** A **text layer** named `headline` takes the `headline`
  column; a **smart object** named `hero` takes the image file named in the `hero` column.
  Use the same layer names on every artboard. Static layers (backgrounds, shapes, bars)
  are left alone, and hidden layers stay hidden. A line break in a cell becomes a paragraph
  break in the text layer.
- **Output.** One JPG per artboard per row (`<artboard>_<outputFileName>.jpg`). With
  **+ editable file**, one `.psd` per row too (all artboards), embedded smart objects. With
  **Generate HTML5 banners**, static layers are automatically partitioned into transparent RGBA
  z-band PNG slices around dynamic text and smart-object layers (even if the PSD's artboards use
  opaque white or custom background fills) and published to Document Authoring / EDS.
- **Fonts & smart substitution.** Put the fonts the template uses in the shared `/content/dam/fonts`
  folder or the job's `fonts/` subfolder and publish them. If a font is missing, Stage-2 preflight
  (`PSD_FONT_MISSING`) stops before rendering, identifies the missing font(s) and affected layers,
  and lets the user either upload the `.ttf`/`.otf` font to AEM or click **Generate with substitute font**
  to render immediately using the closest typographic match from available AEM fonts (matched by
  serif/sans/condensed/script/mono category, weight, italic, and family, using each font's embedded
  OpenType PostScript name).
- **Hero photos.** A full-bleed smart object (its frame spans the artboard width) is
  cover-fitted like an InDesign photo frame: scaled to cover a wide frame anchored at the left,
  so the left of the photo stays prominent, then cropped by the artboard. The frame's shape is
  `PSD_HERO_FRAME_ASPECT` (width/height of the photo frame in your matching InDesign template;
  default `2.4709`; `0` = cover only the visible area). If the hero has a content band below it
  (a layer named `band`), the photo stops where the band starts. The hero's layer mask, if it has
  one, stays where the template put it, so use a mask to mark the visible area.
- **Needs** the Photoshop API (v2, Firefly Services) on the same Developer Console
  credential as the InDesign API — see [SETUP.md](SETUP.md).

Limits to know about: PSD text is replaced as-is (no copy-fit or overset detection), and a
shape behind a text layer (such as a highlight bar) does not resize to fit new copy — size
it for your longest value. The editable PSD embeds its images, so it carries no in-file AEM
links; the AEM relations below record the connection instead. Design notes, API settings
and what was learned getting the framing to match InDesign are in
[docs/PSD-DESIGN.md](docs/PSD-DESIGN.md).

### Previews for generated INDDs in AEM

AEM builds an `.indd`'s thumbnail from a page preview that desktop InDesign embeds when it saves. The
InDesign API is a headless InDesign Server and embeds none, so a generated `.indd` would show a generic
icon in Assets View. After uploading each INDD, the job therefore attaches the first pagemap page's
rendered JPG as the asset's standard renditions (`cq5dam.thumbnail.*`, `cq5dam.web.*`, `cq5dam.zoom.*`)
through the Assets Author API, so the INDD shows what it looks like in the grid and the preview panel.
If this fails (for example the credential may not call the experimental rendition API) the job still
succeeds and the reason is returned as `renditionWarnings`. Generated PSDs and JPGs need nothing:
AEM thumbnails those itself.

### A multi-page PDF per INDD

Choosing **+ editable file** on an InDesign template also exports one multi-page PDF per variation
(`<outputFileName>.pdf`, every page/size in one file, using the *Smallest File Size* preset). It is uploaded
next to the `.indd` and related to it as a *derived* asset, so it appears in the INDD's Asset Relations
panel; open it in Assets View to flip through all the sizes at once in the PDF viewer.

### Relations in AEM

Assets View shows only explicit asset **relations**, not the automatic Asset Link
references, so after the INDDs are uploaded the job creates them through the AEM
Assets Author API (`/adobe/assets/{id}/relations`):

- **Template → INDD (or PSD):** each generated editable file is a *derived* asset of the job's
  template, so its Asset Relations panel shows the template as its source.
- **INDD/PSD ↔ images:** each INDD and the source images it links (the swapped images and
  other staged art such as the lockup) are related as *Other*, in both directions.

Existing relations are skipped, so reruns that overwrite the same output names are
safe. If the relation calls fail (for example the AEM credential isn't allowed to use
the Assets Author API), the job still succeeds and the reason is returned as
`relationWarnings`; the response also reports `relationsCreated`.

---

## HTML5 banners and CM360 zips

**An InDesign (`.indd`) or Photoshop (`.psd`) template is now enough to ship animated HTML5 banners.**
The same template that produces static JPGs can also produce **animated HTML5 ads**:

- **InDesign (`.indd`):** Pages marked `html5` in the page map are exported by the InDesign API as live layers (labelled text and images) over transparent PNG slices.
- **Photoshop (`.psd`):** Each selected artboard (or every artboard when no `pagemap.csv` is present) is analyzed via Photoshop API v2 `/v2/generate-manifest`: dynamic text and smart-object layers become live HTML5 elements with extracted typography/bounding boxes, and contiguous static layers are rendered as true RGBA transparent z-band PNG slices (automatically patching opaque artboard backgrounds to transparent on the staged copy).
- **Dynamic Media requirement:** Animated HTML5 banners require **Dynamic Media with OpenAPI capabilities** enabled on your AEM as a Cloud Service environment, and any swapped campaign images referenced in the variations CSV must be **approved** in AEM so Dynamic Media delivers them (`delivery-p<program>-e<env>.adobeaemcloud.com`). Unapproved assets return 404 in the live EDS preview.
- **Site configuration (`html5.json`):** Place `html5.json` in the campaign folder, any parent folder, or the Assets root (`/content/dam/html5.json`) — the nearest `html5.json` wins, so a root or brand-level config cascades down to every subfolder unless overridden.
- **Animation styles & CM360 packaging:** In the HTML5 confirmation dialog, choose from 6 whole-banner **Animation styles** (`editorial`, `luxury`, `kinetic`, `retail`, `wipe`, `minimal`). The extension writes one Edge Delivery Services page per size and a `variations.json` sheet (with Dynamic Media delivery URLs for approved AEM images) into Document Authoring under `/<template>/<style>`, so every size × row has a live preview URL. **Package for CM360** then runs a GitHub Actions workflow in your site repo that builds a CM360-ready zip, a GIF preview and a storyboard for each ad, and writes them back to `output/html5/cm360`.

* [docs/HTML5-HOW-IT-WORKS.md](docs/HTML5-HOW-IT-WORKS.md): requirements, template rules, the render, the EDS
  pages, variations, packaging, and issue codes.
* [docs/HTML5-SETUP.md](docs/HTML5-SETUP.md): one-time site setup (repo from
  [`banner-ads`](https://github.com/pnamadobe/banner-ads), Code Sync, DA site, `html5.json`).

## Set up your own environment

- **Installing from Adobe Exchange (Enterprise Admins):** Follow **[docs/EXCHANGE-ADMIN-GUIDE.md](docs/EXCHANGE-ADMIN-GUIDE.md)** to acquire the app on Adobe Exchange, configure your environment parameters (`configSchema`), and enable the extension per AEM environment in AEM Extension Manager (zero CLI or code setup required).
- **Deploying from source (Developers):** Standing this up in your own Developer Console project — InDesign API entitlement → OAuth credential → presigned storage → AEM → the Assets View extension — is documented step by step in **[SETUP.md](SETUP.md)**, with a filled-in `.env` template and a troubleshooting table for the common gotchas.

## Long-render orchestration

The AEM extension starts a durable job in App Builder State and processes the variations CSV in small worker batches. Each worker invocation stays below the 600-second Runtime activation cap and queues the next batch, so closing the modal or browser does not cancel a render. A deterministic job key prevents duplicate starts, a state lock prevents concurrent workers, and completed output names are skipped on retries. See [`aem-extension/README.md`](aem-extension/README.md) for deployment and status-action details.

## AEM Assets View preview

The modal preflight shows the selected template, job folder, CSV row count,
template page count, and estimated output totals before starting a render. It also
lists any problems it found (missing or mistyped images, duplicate or unsafe output
names, a pagemap that does not match the template, and so on) and blocks generation
until they are fixed or explicitly overridden. For `.indd` templates the first batch also
checks, inside InDesign, that every CSV column has a Script Label, fonts and links resolve and
every image the CSV names exists (these checks need the capability script re-registered, see
`SETUP.md` Part 6). See the Preflight section of
[`aem-extension/README.md`](aem-extension/README.md).

![Generate Banners modal showing render estimates](docs/images/idapi-banners-modal.png)

## Status & roadmap

The full pipeline works end to end. The rendering engine, the cloud harness (IMS
auth, capability registration, job orchestration), a headless render on the live
InDesign API, and the one-click AEM experience are all in place: a **"Generate
Banners"** action in AEM Assets View hands the selected folder to an App Builder
Runtime action, which renders on the InDesign API and writes the results back into
the folder's `output/`.

- [x] Reproducible template generation
- [x] Full size-set rendering (one template → every placement)
- [x] Cloud harness: IMS auth, capability registration, job orchestration
- [x] Headless cloud render on the Adobe InDesign API
- [x] App Builder Runtime action + presigned storage + AEM read/write-back
- [x] AEM Assets View "Generate Banners" extension
- [x] Photoshop (`.psd`) templates via the Adobe Photoshop API (v2) — layer-name contract, optional `pagemap.csv`, editable PSDs, AEM relations, smart missing-font substitution
- [x] Timestamped output subfolders, output-folder link, selected-template handling
- [x] Animated HTML5 banners from InDesign (`.indd`) and Photoshop (`.psd`) templates — transparent z-band slices, cascading `html5.json` (including `/content/dam/html5.json`), EDS pages per size, variations, CM360 zips with GIF preview and storyboard

## Built with

Adobe InDesign · Adobe InDesign API and Adobe Photoshop API (Firefly Services) · ExtendScript · Adobe IMS
· Node.js · Adobe Experience Manager · App Builder / Adobe I/O Runtime · Edge Delivery Services and
Document Authoring · GitHub Actions

---

*Brand- and size-agnostic by design — bring your own template, fonts, content,
and as many layout variations as you need.*
