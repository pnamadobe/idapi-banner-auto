# Codebase Review & Critique

**Date:** 2026-11-09  
**Scope:** End-to-end review of `scripts/` (ExtendScript), `cloud/` (CLI harnesses), `aem-extension/` (App Builder UI + Runtime actions + Jest test suite), and `docs/`.

---

## 1. Executive Summary & Architectural Strengths

- **Functional core, imperative shell:** Most domain logic in `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners/` (`preflight.js`, `psd.js`, `html5.js`, `images.js`, `classify.js`, `links.js`, `remap.js`, `relations.js`, `package.js`) is factored into pure, dependency-injected modules covered by **27 Jest test suites (269 unit tests)** that run in under 1 second.
- **Two-stage preflight gate:** Validating CSV structure, output names, pagemap, and image references before creating a job (Stage 1), followed by template-level checks inside InDesign (`generate_variations.jsx`) and Photoshop (`runPsdChecks`) on batch 0 before rendering variations (Stage 2), prevents wasted renders and silent layout bugs.
- **Durable batch orchestration:** Splitting CSV rows into small worker batches under the 600-second OpenWhisk activation cap, backed by deterministic job keys (`keyFor`), distributed state locks (`<stateKey>-lock`), stale-queue auto-waking in `generate-idapi-banners-status.js`, and an in-DAM `_idapi-job.json` manifest makes long renders resilient to browser closes and transient failures.
- **Scoped HMAC writeback for CM360 packaging:** `package.js` and `html5-writeback.js` use a short-lived, constant-time verified (`crypto.timingSafeEqual`) HMAC token bound to a single job, run ID, output folder, and expected 3-file tuple per ad so GitHub Actions never holds an AEM credential.

---

## 2. High-Priority Issues (Security & Correctness)

### [x] 2.1 Unauthenticated Web Actions When `AEM_SC_JSON` Is Configured
- **Locations:**
  - `aem-extension/src/aem-assets-assetsview-1/ext.config.yaml:47, 51, 79, 93`
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners/index.js:35-186`
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners/engine.js:185-190`
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners-status.js:24-78`
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners-package.js:32-56`
  - `aem-extension/src/aem-assets-assetsview-1/web-src/src/components/ModalIndesignBannersGeneration.js:239-400`
- **Finding:**
  1. **Publicly exposed worker action:** `generate-idapi-banners-worker` is declared with `web: 'yes'` in `ext.config.yaml:51`, exposing an unauthenticated `/api/v1/web/.../generate-idapi-banners-worker` URL. However, the worker is never called from the browser; it is only invoked internally via the authenticated OpenWhisk REST API (`/api/v1/namespaces/.../actions/...` with `Basic __OW_API_KEY` in `index.js:20`, `worker.js:208`, and `status.js:15`).
  2. **Missing caller authentication / authorization on start, preflight, and status:** Because `require-adobe-auth: true` deployed only `__secured_*` without the public route in this namespace (`ext.config.yaml:43-47`), web actions must validate the caller in-action. While `generate-idapi-banners-package.js:32-56` requires a caller bearer token and verifies `HEAD` access to `job.folder` in AEM with that token, `generate-idapi-banners/index.js` (for `preflight=1` and non-HTML5 modes) and `generate-idapi-banners-status.js` do not require a caller token when `AEM_SC_JSON` or `AEM_DEV_TOKEN` is configured—they immediately use the service credential in `aemContext()` (`engine.js:186-188`). Furthermore, `ModalIndesignBannersGeneration.js` only attaches `Authorization: Bearer <token>` on `html5`, `saveSite`, and `package` calls, sending empty `{}` headers on `inspect()`, `status`, and non-HTML5 `generate()` calls.
  3. **Folder path validation:** `params.folder` should be validated as a normalized `/content/dam/...` path without `..` segments before any AEM call.
- **Remediation:**
  - Set `web: 'no'` on `generate-idapi-banners-worker` in `ext.config.yaml` and explicitly document `require-adobe-auth: false` on the remaining browser-facing web actions.
  - Share `userBearer(params)` in `actions/utils.js` (reading `Authorization: Bearer ...` or fallback `params.userToken`) and require caller authentication + AEM folder access verification across `generate-idapi-banners`, `generate-idapi-banners-status`, and `generate-idapi-banners-package`.
  - Update `ModalIndesignBannersGeneration.js` to include the signed-in user's token on all action invocations (`inspect`, `generate` in all modes, and `status`).
  - Update `e2e/generate-idapi-banners.e2e.test.js` and unit tests to cover the in-action 401/403 checks.

### [x] 2.2 Missing URL Encoding on `completeUpload` in `engine.js`
- **Locations:**
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners/engine.js:141`
  - `cloud/aem-render.mjs:160, 174`
- **Finding:** In `engine.js:121`, `initiateUpload` URL-encodes each path segment of `folderDamPath` (`folderDamPath.split('/').map(encodeURIComponent).join('/')`), but `completeUpload` at line 141 interpolates raw `${author}${folderDamPath}.completeUpload.json`. If a campaign folder path contains spaces or special characters, `initiateUpload` and the binary `PUT`s succeed, and `completeUpload` fails.
- **Remediation:** Use segment-encoded paths consistently for both `initiateUpload` and `completeUpload` (matching `html5-writeback.js:57`).

### [x] 2.3 `setField()` in `generate_variations.jsx` Calls `setText()` on Graphic Frames When an Image Is Missing
- **Location:** `scripts/generate_variations.jsx:249-261`
- **Finding:** `setField()` checks `var image = U.shot(value); if (image.exists) { setImage(...); return; } setText(...);`. When running on desktop (where `preflightGate` is off) or in the cloud with `preflightOverride=1`, if a CSV cell for an image frame names a missing file, `setField()` falls through to `setText()` on a `Rectangle` / graphic frame, where `tf.texts[0]` throws and aborts the entire script run.
- **Remediation:** Check whether the target frame is a graphic frame (`resolveImageTarget(frame).graphic` or `frame.constructor.name !== "TextFrame"`) before falling back to `setText()`, and log a missing-image warning instead of crashing.

---

## 3. Medium-Priority Issues (Dead Code, Drift, & Performance)

### [x] 3.1 Superseded / Unreachable HTML5 Slice Delivery Approval Pipeline
- **Locations:**
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners/da.js`
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners-worker.js`
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners-status.js`
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners/index.js`
  - `aem-extension/src/aem-assets-assetsview-1/web-src/src/components/ModalIndesignBannersGeneration.js`
- **Finding:** `publishHtml5()` (`da.js`) writes static PNG slices directly into Document Authoring (`.<page>/static-N.png`) rather than AEM DAM, and returned `delivery: []`. Because `delivery` was always empty, the follow-up worker mode (`params.deliver = 1`, `deliverHtml5`, `approveWhenProcessed`, `waitDelivered`, `<stateKey>-delivery`, status polling, and UI status messages) was never triggered in production.
- **Remediation:** Removed the dead `<stateKey>-delivery` state machine and helpers across `da.js`, `generate-idapi-banners-worker.js`, `generate-idapi-banners-status.js`, `index.js`, `ModalIndesignBannersGeneration.js`, and `test/html5-deliver.test.js`.

### [x] 3.2 Drift & Duplication Across `scripts/`, `cloud/`, and `aem-extension/`
- **Locations:**
  - `cloud/run.mjs:87-230, 360-380, 540-575`
  - `cloud/aem-render.mjs:189-205`
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners/engine.js:354-360`
- **Finding:**
  1. `cloud/run.mjs` still carried the drift listed in `HANDOFF.md` §7 Task A: `parseLib()` scraped `var PAGES` from `brand_lib.jsx` instead of using the pagemap CSV, `computeOutputs()` hardcoded `.png` instead of `.jpg`/`.indd`, `collectInputs()` missed `pagemap.csv` and `overlay_*.png`, and `buildJobPayload()` used an outdated payload shape.
  2. `cloud/aem-render.mjs` had a naive `truncateCsv()` (`split("\n")`) that broke on multi-line quoted CSV fields.
  3. `engine.js:354` (`truncateCsv`) re-implemented a quote-aware character loop instead of reusing `csvRecords()` from `./csv.js`.
- **Remediation:** Refactored `engine.js:truncateCsv` to reuse `csvRecords()`, made `cloud/aem-render.mjs:truncateCsv` quote-aware, and updated `cloud/run.mjs` to discover the pagemap CSV, brand overlays, fonts in `cloud/fonts`, JPG + INDD outputs, and the verified `/v3/capability` execution payload.

### [x] 3.3 Sequential Network I/O in `engine.js`
- **Locations:** `engine.js:264-295` (`inspectInputs`), `engine.js:378-389` (`stageInputs`), `engine.js:544-556`, `engine.js:709-727`
- **Finding:** Within a single worker batch (600s Runtime limit), all DAM input downloads (`aemDownload`) executed sequentially, and `inspectInputs()` downloaded the entire `.psd`/`.indd` template binary on every preflight check even when not needed. Meanwhile, file/binary writes (`stageInputs` via Adobe I/O Files TVM and `aemUpload` / `uploadRendition` to AEM JCR/Oak) must remain strictly sequential to avoid TVM rate limits, memory spikes, and AEM JCR/Oak `409 Conflict` errors on parent folder/asset nodes.
- **Remediation:** Added `mapConcurrent()` (`READ_CONCURRENCY = 4`, matching `probeImages`) for read-only AEM `GET` downloads of images and fonts, made `inspectInputs()` skip downloading the template binary unless an `.indd` has unresolved bare image refs, freed `staged` buffers immediately after `stageInputs()` in `processBatch()`, and kept all file/binary writes (`stageInputs`, `aemUpload`, `completeOne`, `attachPreview`) strictly sequential.

### [x] 3.4 ExtendScript `parameters` Escaped-Quote Parsing & `computeRoot()` Order
- **Locations:**
  - `scripts/brand_lib.jsx:112-127`
  - `scripts/generate_variations.jsx:168-179, 281-291`
- **Finding:**
  1. `paramFlag()` in `generate_variations.jsx:287` handles escaped quotes (`\\?"`) in `app.scriptArgs.get("parameters")`, whereas `writeIndd` (line 170), `writePdf` (line 178), and `workingFolder` (`brand_lib.jsx:115`) use unescaped quote regexes.
  2. `computeRoot()` in `brand_lib.jsx:120` checks the hardcoded fallback `CONFIG.projectRoot` (`<local-project-root>`) *before* deriving the root from `$.fileName`, causing local runs in `idapi-banner-auto` to read/write the sibling repo unless `BRAND_PROJECT_ROOT` is set.
- **Remediation:** Used `paramFlag("writeIndd", writeIndd)` and `paramFlag("writePdf", writePdf)` in `generate_variations.jsx`, allowed optional escaped quotes on `workingFolder` in `brand_lib.jsx`, and checked `$.fileName` before `CONFIG.projectRoot` in `computeRoot()`.

---

## 4. Low-Priority / Polish & Hygiene

### [x] 4.1 ESLint Errors & Outdated E2E Test
- **Locations:**
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners/da.js:151:49` (`no-empty` on `catch (e) {}`)
  - `aem-extension/src/aem-assets-assetsview-1/e2e/generate-idapi-banners.e2e.test.js:12:7` (`no-unused-vars` on `packagejson`, plus outdated comment/assertion about `require-adobe-auth`)
- **Remediation:** Fixed both ESLint errors so `npm run lint` exits 0, and aligned the E2E test with in-action auth.

### [x] 4.2 Verbose Selection Logging & Dead Debug Fields in UI
- **Locations:**
  - `aem-extension/src/aem-assets-assetsview-1/web-src/src/components/ExtensionRegistration.js:58, 60`
  - `aem-extension/src/aem-assets-assetsview-1/web-src/src/components/ModalIndesignBannersGeneration.js:432-434`
- **Finding:** `ExtensionRegistration.js` logs `JSON.stringify(context)` and `JSON.stringify(resourceSelection)` on every selection change in Assets View, and `ModalIndesignBannersGeneration.js` references `job.count`, `job.rawSelection`, and `job.rawContext` which `readJob()` never populates.
- **Remediation:** Remove noisy `console.log` calls in `getActions` and clean up the dead debug fields in the modal.

### [x] 4.3 HTML5 CM360 Zip Packaging Latency (Noted During Live Testing)
- **Locations:**
  - `banner-ads` `.github/workflows/package.yml`, `tools/package/run.mjs`, & `tools/package/lib.mjs`
  - `aem-extension/src/aem-assets-assetsview-1/actions/html5-writeback.js`
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners/renditions.js`
  - `aem-extension/src/aem-assets-assetsview-1/actions/generate-idapi-banners/relations.js`
- **Finding:** End-to-end CM360 zip generation took a long time across size × row combinations due to ~36 sequential AEM HTTP round-trips per ad inside `html5-writeback.js`, globally serialized `initiate` + binary `PUT` uploads in `banner-ads/tools/package/run.mjs`, 60 separate IPC calls to decode GIF frames plus duplicate storyboard screenshots, repeated `deflateRawSync`/`crc32` on cached slice buffers across budget steps and rows, and uncached Playwright Chromium installs in GitHub Actions.
- **Remediation:** Parallelized `initiateOne`, `completeOne`, `finishAd`, `attachPreview` (5 renditions concurrently), and `applyPlan` in `idapi-banner-auto`; moved `initiate` and parallel binary `uploadParts` outside `serial()`, batch-decoded GIF frames in one `tool.evaluate()` call, deduplicated storyboard screenshots, cached `ad.css` and `backup` reads, memoized `zip()` deflate/CRC in a `WeakMap`, raised default `PACKAGE_CONCURRENCY` to 4, and added npm + Playwright browser caching in `banner-ads/.github/workflows/package.yml`.

---

## 5. Adobe Exchange / Developer Distribution Pre-Submission Audit & Testing Batteries

Cross-referenced against Adobe Developer Distribution (`dd-utils-service`), Extension Quality Platform (EQP), `DEVPLT-803` Malware & Vulnerability Scanning (Trivy, ClamAV, YARA), and the App Builder Submission Guidelines:

### [x] 5.1 Undeclared `js-yaml` Dependency & Unused Starter-Kit Dependencies (`npm-check` Gate)
- **Finding:** `js-yaml` was imported in `hooks/post-deploy.js` and `test/exchange-compliance.test.js` without being declared in `aem-extension/package.json` (`PKG ERR` in `npx npm-check`), while unused starter-kit packages (`@adobe/exc-app`, `@react-spectrum/list`, `@spectrum-icons/workflow`, `node-html-parser`, `react-router-dom`) inflated `node_modules` and introduced `react-router` CVEs.
- **Remediation:** Declared `"js-yaml": "^4.1.1"` in `dependencies`, replaced `react-router-dom` in `App.js` with a lightweight `resolveHashRoute` hash router, removed unused packages, and expanded `PKG-04` to check imports across `actions/`, `hooks/`, `web-src/`, and `test/`.

### [x] 5.2 Trivy / `npm audit` Transitive CVE Remediation (`DEVPLT-803`)
- **Finding:** `@adobe/aio-sdk` pulled in transitive `uuid < 11.1.1` (`GHSA-w5hq-g745-h8pq`, CVSS 7.5) and `minimatch < 11.0.1` (`GHSA-g3hv-75wg-m249`), while `react-router-dom` pulled in `react-router < 7.18.0` (`GHSA-337j-9hxr-rhxg`, CVSS 6.1).
- **Remediation:** Added `overrides` for `"uuid": "^11.1.1"` and `"@swagger-api/apidom-reference": { "minimatch": "^11.0.8" }` in `aem-extension/package.json` and removed `react-router-dom`, reducing critical, high, and moderate vulnerabilities in `npm audit` to **0** (enforced by `PKG-10`).

### [x] 5.3 1:1 Config Schema, Action Inputs, and `env.dist` Parity (`PKG-07`)
- **Finding:** `ext.config.yaml` referenced 8 `$ENV_VAR` inputs not present in `app.config.yaml` (`configSchema`), including `ALLOWED_IMS_ORGS` and `PSD_HERO_FRAME_ASPECT`.
- **Remediation:** Added `ALLOWED_IMS_ORGS` and `PSD_HERO_FRAME_ASPECT` to `app.config.yaml` (`configSchema`) and `docs/EXCHANGE-ADMIN-GUIDE.md`, removed unmapped dev-only `$VAR` bindings from `ext.config.yaml`, added `aem-extension/env.dist` and `.env.dist`, and added `PKG-07` to enforce 1:1 parity across all configuration files and documentation.

### [x] 5.4 Version, `deploy.yaml` APIs, Documentation & Standalone `dist/app.zip` Test Execution (`PKG-08`..`PKG-13`, `UI-01`..`UI-07`)
- **Finding:**
  1. `extension-manifest.json` had `"version": "0.0.1"` while `package.json` and `deploy.yaml` had `"1.0.0"`, and `deploy.yaml` inside `dist/app.zip` only listed `InDesignApiSDK` without `PhotoshopApis`.
  2. `aem-extension/README.md` contained starter-kit boilerplate (`Welcome to my Adobe I/O Application!`) and `../docs/...` links that broke inside `dist/app.zip`.
  3. When `dist/app.zip` was extracted standalone outside the git monorepo (as EQP and Exchange reviewers do), `.babelrc` and `.eslintrc.json` dotfiles were stripped by `aio app pack`, and `PKG-03`/`PKG-05` failed because `.git` and `../scripts/` did not exist.
  4. `exchange-compliance.test.js` contained plaintext forbidden identifiers, and several test files (`da.test.js`, `html5.test.js`, `html5-auth.test.js`, `package.test.js`, `site.test.js`) plus `ModalIndesignBannersGeneration.js` contained customer-specific template/folder names and personal account URLs.
- **Remediation:**
  - Synced `extension-manifest.json` to `1.0.0`, updated `package.json` metadata (`description`, `author`, `engines.node: ">=22"`), embedded `"babel"` and `"eslintConfig"` in `package.json`, and updated `.github/workflows/*.yml` to Node `22` (`PKG-08`, `PKG-12`).
  - Bound `PhotoshopApis` alongside `InDesignApiSDK` in `deploy.yaml` (`PKG-13`).
  - Rewrote `aem-extension/README.md` to be self-contained with zero starter-kit boilerplate or broken relative links (`PKG-09`).
  - Base64-encoded the forbidden pattern list in `exchange-compliance.test.js`, sanitized all test fixtures and UI links, and made `PKG-03` and `PKG-05` work seamlessly both in the git monorepo and inside a standalone extracted `dist/app.zip`.
  - Added `test/web-ui.test.js` (`UI-01`..`UI-07`) covering `App.js` hash routing, `actionWebInvoke`, `ExtensionRegistration.js` host context & template selection, and `ModalIndesignBannersGeneration.js` auth headers and Web Crypto SHA-256 job ID parity.
