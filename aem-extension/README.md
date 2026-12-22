# InDesign & Photoshop Banner Automation (`aem-banner-automation`)

An Adobe Developer App Builder UI and Runtime extension for **AEM Assets View** (`aem/assets/assetsview/1`) that automates on-brand static, editable, and animated HTML5 banner generation from Adobe InDesign (`.indd`) and Adobe Photoshop (`.psd`) templates using **Adobe Firefly Services** (InDesign API and Photoshop API v2).

---

## Overview & Primary Use Cases

Select an `.indd` or `.psd` template inside a campaign folder in **AEM Assets View** and click **Generate Banners** in the top ActionBar:

1. **Two-Stage Preflight Gate:** Inspects the campaign folder's variations CSV, pagemap CSV, image references, and template structure before rendering—reporting row counts, page/artboard counts, estimated output totals, and any blocking errors (`INPUT_MISSING`, `IMG_MISSING`, `OUTNAME_DUP`, `PSD_COLUMN_UNMATCHED`, `INDD_LABEL_UNMATCHED`, etc.).
2. **Headless Cloud Rendering (InDesign API & Photoshop API v2):** Renders every size × every CSV row headlessly on Adobe's cloud infrastructure without desktop applications.
3. **Four Output Modes:**
   - **Generate banners:** Flattened JPGs for every size × variation row.
   - **Generate banners + editable file:** Flattened JPGs plus an editable `.indd` (with remapped AEM Asset Link references, thumbnail rendition, and multi-page `.pdf` proof) or `.psd` per variation row.
   - **Editable files only:** Editable `.indd` (plus `.pdf` and preview rendition) or `.psd` per variation row without uploading flattened JPGs.
   - **Generate HTML5 banners (InDesign & Photoshop):** Exports live layers and transparent RGBA static z-band PNG slices to Document Authoring / Edge Delivery Services (for `.psd` templates without a `pagemap.csv`, every artboard publishes automatically; `html5.json` cascades from the campaign folder up through `/content/dam/html5.json`) with 6 selectable industry animation choreographies (`editorial`, `luxury`, `kinetic`, `retail`, `wipe`, `minimal`) and one-click **Package for CM360** ZIP/GIF/storyboard packaging.
4. **Durable Batch Orchestration:** Splits large CSVs into small worker batches under Runtime's 600-second activation limit, backed by App Builder State (`@adobe/aio-lib-state`), distributed locks, and an in-DAM `_idapi-job.json` manifest.

---

## Prerequisites

- **Adobe Experience Manager as a Cloud Service (AEM Assets)** with **Assets View** UI Extensibility (`aem/assets/assetsview/1`) enabled for your IMS Organization.
- **Dynamic Media with OpenAPI capabilities** *(required for HTML5 banners)*: Swapped images in `variations.json` are served via AEM Dynamic Media delivery URLs (`delivery-p<program>-e<env>.adobeaemcloud.com`), and those assets must be **approved** in AEM to render in EDS previews and CM360 packages.
- **Adobe Developer App Builder** entitlement in your IMS Organization.
- **Adobe Firefly Services** OAuth Server-to-Server credential with **InDesign API** (for `.indd` templates), **Photoshop API** (for `.psd` templates), or both entitlements.
- **Durable AEM Server-to-Server Credential** (OAuth S2S Client ID & Secret or Cloud Manager Service Credential JSON) with read/write permissions on target `/content/dam` campaign folders.
- **Node.js 22 LTS** and `@adobe/aio-cli` (for local development and deployment from source).

---

## Installation & Configuration (Adobe Exchange)

When acquiring and deploying this application through **Adobe Exchange** (`https://exchange.adobe.com/manage` → **App Builder applications** → **Add Environment**), configure the following customer parameters (defined in `app.config.yaml` under `configSchema`):

| Field Title | Environment Key | Required | Description |
| :--- | :--- | :---: | :--- |
| **Firefly Services Client ID** | `FFS_CLIENT_ID` | **Yes** | OAuth Server-to-Server Client ID with InDesign API, Photoshop API, or both entitlements. |
| **Firefly Services Client Secret** | `FFS_CLIENT_SECRET` | **Yes** | OAuth Server-to-Server Client Secret for Firefly Services (`secret: true`). |
| **IMS Organization ID** | `FFS_ORG_ID` | **Yes** | Your Adobe IMS Organization ID (e.g., `XXXXX@AdobeOrg`). |
| **InDesign Capability Execute URL** | `INDESIGN_EXECUTE_URL` | Optional | Pre-registered InDesign capability URL; if omitted, the extension registers and caches the capability automatically on first run. |
| **Default AEM Author URL** | `AEM_AUTHOR_URL` | **Yes** | Default AEM as a Cloud Service Author URL (e.g., `https://author-p12345-e67890.adobeaemcloud.com`). |
| **Allowed AEM Author URLs / Programs** | `ALLOWED_AEM_AUTHORS` | Optional | Comma-separated list of allowed AEM Author URLs, hosts, or program prefixes (e.g., `p12345`). |
| **Allowed Caller IMS Organization IDs** | `ALLOWED_IMS_ORGS` | Optional | Comma-separated list of allowed caller Adobe IMS Organization IDs (e.g., `XXXXX@AdobeOrg`). |
| **AEM OAuth Server-to-Server Client ID** | `AEM_OAUTH_CLIENT_ID` | **Yes*** | OAuth S2S Client ID for durable AEM DAM background access. |
| **AEM OAuth Server-to-Server Client Secret** | `AEM_OAUTH_CLIENT_SECRET` | **Yes*** | OAuth S2S Client Secret for durable AEM DAM background access (`secret: true`). |
| **AEM Service Credential JSON** | `AEM_SC_JSON` | Optional | Base64-encoded AEM Cloud Manager Technical Account JSON fallback (`secret: true`). |
| **Shared DAM Fonts Path** | `AEM_FONTS_PATH` | Optional | Default DAM folder containing shared brand fonts (defaults to `/content/dam/fonts`). |
| **Assets View Tenant Handle** | `ASSETS_VIEW_TENANT` | Optional | The `@tenant` slug in Assets View URLs (`@yourorg`) if not auto-detected from host metadata. |
| **State Storage Region** | `AIO_STATE_REGION` | Optional | Data residency region for job state storage: `amer` (default), `emea`, `apac`, or `aus`. |
| **PSD Hero Frame Aspect Ratio** | `PSD_HERO_FRAME_ASPECT` | Optional | Aspect ratio (`width/height`) of the photo frame in PSD templates (defaults to `2.4709`; `0` covers visible area only). |
| **Allowed Document Authoring Organizations** | `ALLOWED_DA_ORGS` | Optional | Comma-separated list of allowed Document Authoring org slugs for HTML5 publication (e.g., `my-brand-org`). |
| **Allowed GitHub Packaging Repositories** | `ALLOWED_GITHUB_REPOS` | Optional | Comma-separated list of allowed GitHub repositories (`owner/repo` or `owner/*`) for CM360 packaging dispatch. |
| **GitHub Dispatch Token** | `GITHUB_DISPATCH_TOKEN` | Optional | Fine-grained PAT with `actions:write` / `contents:read` on your EDS packaging repository (`secret: true`, for CM360 packaging). |
| **CM360 Writeback HMAC Secret** | `HTML5_WRITEBACK_SECRET` | Optional | Random secret (`>= 32` chars) shared with your packaging workflow (`secret: true`, for CM360 packaging). |

After deploying in Adobe Exchange, open **AEM Extension Manager** (`https://experience.adobe.com/aem/extension-manager`), select your target AEM Program and Environment, and toggle **InDesign & Photoshop Banner Automation** (`idapi-banners`) **On**.

---

## Security, Data Handling & Disclaimer

> **Disclaimer:** This extension is provided as a reference accelerator and demonstration application for non-critical creative automation workflows. Review your organization's security, access-control, and data-residency requirements before deploying in production environments.

### Data Destinations & Token Handling
- **Core Rendering (100% Adobe First-Party):** Campaign inputs (templates, CSVs, images, fonts) are staged temporarily to your organization's **Adobe I/O Files** storage (1-hour presigned GET URLs, deleted automatically after each batch) and processed by **Adobe Firefly Services** (`indesign.adobe.io` / `photoshop-api.adobe.io`). Endpoint URLs, IMS token endpoints (`ims-*.adobelogin.com`), and status polling URLs are strictly allowlisted to Adobe HTTPS hosts. When generating editable `.indd` files with remapped AEM Asset Links, the AEM token (`x-aem-token`) is sent exclusively to the verified Adobe InDesign API `/v3/remap-links` endpoint and is never logged or persisted.
- **Per-User Access Verification:** Every web action validates the signed-in caller's IMS bearer token, optional `ALLOWED_IMS_ORGS`, and AEM DAM read access (`HEAD`) on the campaign folder. Any template-linked DAM asset outside the campaign folder is verified against the initiating user's own token before job start and pinned to the server-side job record so the background worker never fetches restricted assets on behalf of an unauthorized caller.
- **Optional HTML5 Publication (Adobe DA / EDS):** Disabled unless a campaign folder contains `html5.json` and the user chooses HTML5 output. Writes to `admin.da.live` and previews on `admin.hlx.page` execute strictly with the signed-in user's own IMS token (never stored in state or AEM) and can be restricted via `ALLOWED_DA_ORGS`.
- **Optional CM360 Packaging (External — GitHub Actions):** Disabled unless `GITHUB_DISPATCH_TOKEN` and `HTML5_WRITEBACK_SECRET` are configured and the user clicks **Package for CM360**. Dispatches only to `api.github.com` for repositories permitted by `ALLOWED_GITHUB_REPOS`. GitHub Actions never receives an AEM credential; writeback is authorized by a 2-hour HMAC-SHA256 token scoped to one run, one output folder, and the exact 3-file tuple per ad.

---

## Local Development & Source Deployment

1. Copy `.env.dist` (or `.env.example`) to `.env` and populate your workspace, Firefly Services, and AEM credentials:
   ```bash
   cp .env.dist .env
   ```
2. Install dependencies and run validation checks:
   ```bash
   npm install
   npm test
   npm run lint
   ```
3. Run or deploy the application using the Adobe I/O CLI:
   - `aio app run` — start local UI development server (`https://localhost:9080` by default)
   - `aio app dev` — run both UI and Runtime actions locally
   - `aio app test` — run unit tests
   - `aio app test --e2e` — run end-to-end tests
   - `aio app deploy` — build and deploy Runtime actions and static UI assets to CDN
   - `aio app pack` — package the extension into `dist/app.zip` for Adobe Developer Distribution

---

## Architecture & Runtime Actions

### Long-Running Render Orchestration

The `generate-idapi-banners` action is a durable job launcher, not a blocking synchronous HTTP call. It stores a 7-day job record in App Builder State and queues `generate-idapi-banners-worker`. Each worker activation renders a bounded batch of CSV rows (default 2, capped at 10), then queues the next worker before returning. This keeps every activation well below Runtime's 600-second limit and ensures closing the AEM modal never cancels an active job.

- **`generate-idapi-banners` (`web: 'yes'`):** Validates the signed-in caller's bearer token, checks `ALLOWED_IMS_ORGS`, verifies caller `HEAD` read access to the target DAM folder, runs Stage-1 preflight inspection, and creates/queues the durable job.
- **`generate-idapi-banners-worker` (`web: 'no'`, 2048 MB, concurrency 1):** Non-web background worker invoked only via the authenticated OpenWhisk REST API. Stages inputs to `@adobe/aio-lib-files`, executes the InDesign API or Photoshop API v2, verifies uploaded DAM assets via `HEAD`, attaches INDD previews and AEM relations, and writes `_idapi-job.json` into `<folder>/output/`.
- **`generate-idapi-banners-status` (`web: 'yes'`):** Returns durable job progress by `jobId` or `folder` after verifying caller authentication and DAM folder access. Automatically wakes stalled queued workers after 45 seconds.
- **`generate-idapi-banners-package` (`web: 'yes'`):** Dispatches the CM360 HTML5 packaging workflow with a short-lived HMAC writeback token.
- **`html5-writeback` (`web: 'yes'`):** POST-only writeback endpoint authenticated via constant-time HMAC verification (`crypto.timingSafeEqual`), scoped to a single job, run ID, output folder, and expected 3-file tuple (`<ad>.zip`, `<ad>_preview.gif`, `<ad>_storyboard.jpg`).

### Two-Stage Preflight Rules

The same brand-agnostic preflight rules (`actions/generate-idapi-banners/preflight.js`) run in the modal (`preflight=1`) and authoritatively in the start action:

| Area | Errors (block start with HTTP 422 unless overridden) | Warnings |
| :--- | :--- | :--- |
| **Inputs** | `INPUT_MISSING` (template / variations CSV / pagemap missing) | — |
| **CSV shape** | `CSV_NO_ROWS`, `CSV_HEADER_EMPTY`, `CSV_HEADER_DUP`, `CSV_RAGGED` | `CSV_BOM`, `CELL_EMPTY`, `VOLUME_HIGH` |
| **Output names** | `OUTNAME_EMPTY`, `OUTNAME_UNSAFE`, `OUTNAME_DUP` | `OUTNAME_COLUMN_CASE` |
| **Images** | `IMG_MISSING`, `IMG_CASE_ONLY`, `IMG_AMBIGUOUS`, `IMG_INVALID`, `IMG_EMPTY`, `IMG_TEXT_MISSING` | `IMG_IN_TEXT`, `IMG_UNREADABLE`, `IMG_UNCHECKED`, `IMG_NOT_IMAGE` |
| **Pagemap** | `PAGEMAP_EMPTY`, `PAGEMAP_BAD`, `PAGEMAP_DUP`, `PAGEMAP_COUNT` | `PAGEMAP_BLANK_NAME` |
| **PSD template (Stage 2)** | `PSD_NO_ARTBOARDS`, `PSD_PAGEMAP_MISSING`, `PSD_NO_SELECTION`, `PSD_COLUMN_UNMATCHED`, `PSD_IMAGE_IN_TEXT_LAYER`, `PSD_FONT_MISSING` (offers upload instructions or 1-click **Generate with substitute font** using closest AEM font match) | `PSD_TEXT_IN_IMAGE_LAYER`, `PSD_FONT_MISSING` (when `substituteFonts=1`) |
| **INDD template (Stage 2)** | `INDD_LABEL_UNMATCHED`, `INDD_IMG_MISSING`, `INDD_PAGEMAP_COUNT`, `INDD_PAGENAME_DUP`, `INDD_FONT_MISSING`, `INDD_LINK_MISSING` | `INDD_FONT_UNKNOWN` |

### Template & Pagemap Contract

1. **InDesign (`.indd`) Templates:**
   - One page per output size.
   - Assign **Script Labels** (**Window > Utilities > Script Label** on the actual image or text frame—not Paragraph Styles or layer names) matching the variations CSV column headers exactly.
   - `outputFileName` is reserved for output file naming (`<pageName>_<outputFileName>.jpg`) and does not require a frame.
2. **Photoshop (`.psd`) Templates:**
   - One artboard per output size. If a `pagemap.csv` is present, artboard names must match `pagename` in the pagemap; if `pagemap.csv` is omitted, every artboard in the PSD is rendered/published automatically.
   - Text layers and Smart Objects named identically to the variations CSV column headers across all artboards.
   - Supports flat JPGs, editable PSDs, and animated HTML5 banners (opaque artboard backgrounds are automatically patched to transparent on the staged copy for RGBA slice export).
   - Missing fonts stop Stage-2 preflight with `PSD_FONT_MISSING` and offer either uploading the `.ttf`/`.otf` font to `/content/dam/fonts` (or `<folder>/fonts`) or clicking **Generate with substitute font** (auto-selecting the closest typographic match from staged AEM fonts via embedded OpenType PostScript names).
3. **Pagemap CSV (`*pagemap*.csv`):**
   ```csv
   pagenumber,pagename
   1,WEB_LEADERBOARD_1000x320
   2,WEB_HP_SLIDER_1440x500
   ```
4. **Image References & Fonts:**
   - CSV image cells may reference bare filenames in the campaign folder (`hero.jpg`) or relative subfolder paths (`/hero-images/a.jpg`, `components/logos/b.png`).
   - Brand fonts (`.otf`, `.ttf`, `.ttc`, `.woff2`) are staged into `template/Document Fonts/` from the shared `AEM_FONTS_PATH` (`/content/dam/fonts`) plus any optional per-job `<folder>/fonts` subfolder.
