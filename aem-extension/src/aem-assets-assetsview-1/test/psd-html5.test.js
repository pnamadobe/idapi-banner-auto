/*
 * PSD -> HTML5 animated banners:
 * - Pure z-band slice planning, artboard-relative boxes, and V2 text style extraction (psd.js)
 * - End-to-end inspectInputs + processBatch on a no-pagemap PSD with writeHtml5=1 & skipImages=1
 * - generate-idapi-banners-package on a completed no-pagemap PSD HTML5 job
 */
const mockFilesDelete = jest.fn(async () => {})
const mockStateStore = new Map()
jest.mock('@adobe/aio-sdk', () => ({
  Core: { Logger: () => ({ debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }) }
}))
jest.mock('@adobe/aio-lib-files', () => ({
  init: async () => ({
    write: async () => {},
    generatePresignURL: async (remote) => `https://files.example/${remote}`,
    delete: (...args) => mockFilesDelete(...args)
  })
}))
jest.mock('@adobe/aio-lib-state', () => ({
  init: async () => ({
    get: async (k) => (mockStateStore.has(k) ? { value: mockStateStore.get(k) } : undefined),
    put: async (k, v) => { mockStateStore.set(k, v) },
    delete: async (k) => { mockStateStore.delete(k) }
  })
}))

const psd = require('../actions/generate-idapi-banners/psd')
const { inspectInputs, processBatch, html5SiteLookup } = require('../actions/generate-idapi-banners/engine')
const packageAction = require('../actions/generate-idapi-banners-package')

const AUTHOR = 'https://author-p1-e1.adobeaemcloud.com'
const FOLDER = '/content/dam/acme/aeo-campaign'
const HTML5_JSON = JSON.stringify({ DA_ORG: 'acme-org', DA_SITE: 'banner-ads' })
const CSV = 'outputFileName,header,subhead,bg-photo,clickthrough\nv1,LIVE YOUR LIFE,In Your Jeans,hero-1.png,https://example.com/1\nv2,FIND YOUR FIT,New Denim,hero-2.png,https://example.com/2\n'

function makeSampleManifest () {
  return {
    document: { width: 1200, height: 600 },
    layers: [
      {
        id: 100,
        name: '300x250',
        type: 'artboard',
        typeAttributes: {
          artboard: { artboardRect: { left: 100, top: 50, right: 400, bottom: 300 } }
        },
        layers: [
          // Intentionally out of index order to verify back-to-front sorting by `index`
          {
            id: 106,
            name: 'logo-badge',
            type: 'pixel_layer',
            index: 6,
            visible: true,
            bounds: { left: 110, top: 60, right: 170, bottom: 90 }
          },
          {
            id: 105,
            name: 'subhead',
            type: 'text_layer',
            index: 5,
            visible: true,
            bounds: { left: 120, top: 180, right: 340, bottom: 210 },
            text: {
              content: 'In Your Jeans',
              frame: { type: 'point' },
              characterStyles: [{
                font: { postScriptName: 'SourceSans3-SemiBoldItalic', isAvailable: true },
                fontSize: 16,
                lineHeight: 20,
                letterSpacing: 15,
                capsOption: 'normal_caps',
                fontColor: { rgb: { red: 32768, green: 32768, blue: 32768 } }
              }],
              paragraphAttributes: [{ alignment: 'center' }]
            }
          },
          {
            id: 104,
            name: 'header',
            type: 'text_layer',
            index: 4,
            visible: true,
            rotation: -3.5,
            bounds: { left: 120, top: 110, right: 360, bottom: 165 },
            text: {
              content: 'LIVE YOUR LIFE',
              frame: { type: 'area', bounds: { left: 115, top: 105, right: 385, bottom: 170 } },
              characterStyles: [{
                font: { postScriptName: 'SourceSans3-Bold', isAvailable: true },
                fontSize: 28,
                lineHeight: 32,
                capsOption: 'all_caps',
                fontColor: { rgb: { red: 32768, green: 0, blue: 16384 } }
              }],
              paragraphAttributes: [{ alignment: 'left' }]
            }
          },
          {
            id: 103,
            name: 'scrim',
            type: 'gradient_layer',
            index: 3,
            visible: true,
            bounds: { left: 100, top: 50, right: 400, bottom: 300 }
          },
          {
            id: 102,
            name: 'bg-photo',
            type: 'smart_object_layer',
            index: 2,
            visible: true,
            // Overhangs artboard left/right: should clamp to [0..300, 0..250]
            compositeFrame: { absolute: { left: 80, top: 50, right: 440, bottom: 300 } }
          },
          {
            id: 101,
            name: 'bg-fill',
            type: 'solid_color_layer',
            index: 1,
            visible: true,
            bounds: { left: 100, top: 50, right: 400, bottom: 300 }
          },
          {
            id: 107,
            name: 'hidden-guide',
            type: 'shape_layer',
            index: 7,
            visible: false,
            bounds: { left: 100, top: 50, right: 400, bottom: 300 }
          },
          {
            id: 108,
            name: 'hidden-group',
            type: 'group_layer',
            index: 8,
            visible: false,
            children: [
              { id: 109, name: 'header', type: 'text_layer', index: 9, visible: true }
            ]
          }
        ]
      },
      {
        id: 200,
        name: '728x90',
        type: 'artboard',
        typeAttributes: {
          artboard: { artboardRect: { left: 500, top: 50, right: 1228, bottom: 140 } }
        },
        layers: [
          {
            id: 201,
            name: 'bg-photo',
            type: 'smart_object_layer',
            visible: true,
            bounds: { left: 500, top: 50, right: 1228, bottom: 140 }
          },
          {
            id: 202,
            name: 'copy-group',
            type: 'group_layer',
            visible: true,
            children: [
              {
                id: 203,
                name: 'header',
                type: 'text_layer',
                visible: true,
                bounds: { left: 520, top: 65, right: 820, bottom: 120 },
                text: {
                  content: 'LIVE YOUR LIFE',
                  characterStyles: [{ font: { postScriptName: 'Arial-BoldMT' }, fontSize: 22, fontColor: { rgb: { red: 255, green: 255, blue: 255 } } }],
                  paragraphStyles: [{ alignment: 'right' }]
                }
              }
            ]
          }
        ]
      }
    ]
  }
}

beforeEach(() => {
  mockFilesDelete.mockClear()
  mockStateStore.clear()
  jest.spyOn(global, 'setTimeout').mockImplementation((fn) => { fn(); return 0 })
})
afterEach(() => jest.restoreAllMocks())

describe('PSD -> HTML5 pure planner (psd.js)', () => {
  test('parsePostScriptFont splits family, weight, and italic', () => {
    expect(psd.parsePostScriptFont('SourceSans3-BoldItalic')).toEqual({ font: 'Source Sans 3', weight: 'Bold', italic: true })
    expect(psd.parsePostScriptFont('Poppins-SemiBold')).toEqual({ font: 'Poppins', weight: 'SemiBold', italic: false })
    expect(psd.parsePostScriptFont('ArialMT')).toEqual({ font: 'Arial', weight: '', italic: false })
    expect(psd.parsePostScriptFont('Arial-BoldMT')).toEqual({ font: 'Arial', weight: 'Bold', italic: false })
    expect(psd.parsePostScriptFont('Inter-Italic')).toEqual({ font: 'Inter', weight: '', italic: true })
  })

  test('rgbToHex handles both V2 [0..32768] and [0..255] RGB ranges', () => {
    expect(psd.rgbToHex({ rgb: { red: 32768, green: 32768, blue: 32768 } })).toBe('#ffffff')
    expect(psd.rgbToHex({ rgb: { red: 32768, green: 0, blue: 16384 } })).toBe('#ff0080')
    expect(psd.rgbToHex({ rgb: { red: 0, green: 0, blue: 0 } })).toBe('#000000')
    expect(psd.rgbToHex({ rgb: { red: 17, green: 34, blue: 51 } })).toBe('#112233')
  })

  test('psdHtml5Plan partitions contiguous static z-bands, ignores hidden layers, and extracts boxes + styles', () => {
    const manifest = makeSampleManifest()
    const selected = psd.artboardsFromManifest(manifest)
    const plan = psd.psdHtml5Plan(manifest, selected, ['outputFileName', 'header', 'subhead', 'bg-photo'])

    // 300x250 has 3 static bands: static-0 (bg-fill), static-1 (scrim), static-2 (logo-badge)
    const p300 = plan.manifest['300x250']
    expect(p300.width).toBe(300)
    expect(p300.height).toBe(250)
    expect(p300.slices.map((s) => ({ name: s.name, z: s.z }))).toEqual([
      { name: 'static-0', z: 0 },
      { name: 'static-1', z: 2 },
      { name: 'static-2', z: 5 }
    ])
    expect(p300.elements.map((e) => ({ label: e.label, kind: e.kind, z: e.z }))).toEqual([
      { label: 'bg-photo', kind: 'image', z: 1 },
      { label: 'header', kind: 'text', z: 3 },
      { label: 'subhead', kind: 'text', z: 4 }
    ])
    // Overhanging smart object preserves its unclamped designer bounds relative to artboard (100,50)
    // so the HTML5 `.ad` container (`overflow: hidden`) clips it identically to the PSD artboard.
    expect(p300.elements[0].box).toEqual({ x: -20, y: 0, w: 360, h: 250 })
    expect(p300.elements[0].style).toEqual({ fit: 'cover' })
    // Area text uses frame.bounds relative to artboard (100,50)
    expect(p300.elements[1].box).toEqual({ x: 15, y: 55, w: 270, h: 65 })
    expect(p300.elements[1].rot).toBe(-3.5)
    expect(p300.elements[1].style).toEqual({
      font: 'Source Sans 3',
      weight: 'Bold',
      size: 28,
      lead: 32,
      color: '#ff0080',
      caps: true
    })
    // Point text gets +6px right margin
    expect(p300.elements[2].box).toEqual({ x: 20, y: 130, w: 226, h: 30 })
    expect(p300.elements[2].style).toEqual({
      font: 'Source Sans 3',
      weight: 'SemiBold',
      italic: true,
      size: 16,
      lead: 20,
      color: '#ffffff',
      align: 'center',
      track: 15
    })

    // 728x90 has 0 static bands (all layers are dynamic, including nested group child `header`)
    const p728 = plan.manifest['728x90']
    expect(p728.width).toBe(728)
    expect(p728.height).toBe(90)
    expect(p728.slices).toEqual([])
    expect(p728.elements.map((e) => e.label)).toEqual(['bg-photo', 'header'])
    expect(p728.elements[1].style).toEqual({ font: 'Arial', weight: 'Bold', size: 22, color: '#ffffff', align: 'right' })

    expect(plan.maxBands).toBe(3)
  })

  test('fontsFromPsdBuffer extracts ASCII and UTF-16BE PostScript font names and filters AdobeInvisFont', () => {
    const utf16 = Buffer.from([0xfe, 0xff, 0x00, 0x53, 0x00, 0x6f, 0x00, 0x75, 0x00, 0x72, 0x00, 0x63, 0x00, 0x65]) // "Source"
    const buf = Buffer.concat([
      Buffer.from('8BPS... /FontSet [ << /Name (SourceSerif4Roman-Regular) >> << /Name (AdobeInvisFont) >> << /Name (', 'latin1'),
      utf16,
      Buffer.from(') >> ] ... /FontSet [ << /Name (MyriadPro-Regular) >> ]', 'latin1')
    ])
    expect(psd.fontsFromPsdBuffer(buf)).toEqual(['SourceSerif4Roman-Regular', 'Source', 'MyriadPro-Regular'])
    expect(psd.isBuiltinPsFont('MyriadPro-Regular')).toBe(true)
    expect(psd.isBuiltinPsFont('SourceSerif4Roman-Regular')).toBe(false)
  })

  test('pickSubstituteFont selects the closest typographic match from available AEM fonts', () => {
    const aemFonts = [
      'Lato-Regular.ttf',
      'Lato-Bold.ttf',
      'Lato-BoldItalic.ttf',
      'Lora-VariableFont_wght.ttf',
      'Lora-Italic-VariableFont_wght.ttf',
      'Oswald-VariableFont_wght.ttf',
      'KaushanScript-Regular.ttf',
      'joystix monospace.otf',
      'SourceSans3-Bold.otf'
    ]
    // Missing serif (SourceSerif4Roman-Regular) -> picks Lora-Regular (upright serif), not Arial or Lato
    expect(psd.pickSubstituteFont('SourceSerif4Roman-Regular', aemFonts).postScriptName).toBe('Lora-Regular')
    // Missing italic serif -> picks Lora-Italic
    expect(psd.pickSubstituteFont('Garamond-Italic', aemFonts).postScriptName).toBe('Lora-Italic')
    // Missing condensed -> picks Oswald-Regular
    expect(psd.pickSubstituteFont('HelveticaNeue-CondensedBold', aemFonts).postScriptName).toBe('Oswald-Regular')
    // Missing sans bold italic -> picks Lato-BoldItalic
    expect(psd.pickSubstituteFont('ProximaNova-BoldItalic', aemFonts).postScriptName).toBe('Lato-BoldItalic')
    // Missing same-family sans -> strongly prefers SourceSans3-Bold
    expect(psd.pickSubstituteFont('SourceSans3-SemiBold', aemFonts).postScriptName).toBe('SourceSans3-Bold')
    // Missing script -> picks KaushanScript-Regular
    expect(psd.pickSubstituteFont('BrushScriptMT', aemFonts).postScriptName).toBe('KaushanScript-Regular')
    // Missing monospace -> picks joystix-monospace
    expect(psd.pickSubstituteFont('FiraCode-Regular', aemFonts).postScriptName).toBe('joystix-monospace')
    // Fallback when no staged fonts exist
    expect(psd.pickSubstituteFont('SourceSerif4Roman-Regular', []).postScriptName).toBe('Georgia')
  })

  test('makeArtboardsTransparent patches artboardBackgroundType descriptors to 3 (Transparent) without mutating input', () => {
    const prefix = Buffer.from('...artb...artboardBackgroundTypelong', 'ascii')
    const v1 = Buffer.alloc(4); v1.writeInt32BE(1, 0) // White
    const mid = Buffer.from('...next...artboardBackgroundTypelong', 'ascii')
    const v4 = Buffer.alloc(4); v4.writeInt32BE(4, 0) // Custom color
    const src = Buffer.concat([prefix, v1, mid, v4])
    const patched = psd.makeArtboardsTransparent(src)
    expect(patched.length).toBe(src.length)
    // Original buffer untouched
    expect(src.readInt32BE(prefix.length)).toBe(1)
    expect(src.readInt32BE(prefix.length + 4 + mid.length)).toBe(4)
    // Patched copy has 3 (Transparent) for both artboards
    expect(patched.readInt32BE(prefix.length)).toBe(3)
    expect(patched.readInt32BE(prefix.length + 4 + mid.length)).toBe(3)
  })

  test('buildSliceComposite hides non-band layers with V2 isVisible:false and requests PNG outputs only for artboards with that band', () => {
    const manifest = makeSampleManifest()
    const selected = psd.artboardsFromManifest(manifest)
    const plan = psd.psdHtml5Plan(manifest, selected, ['header', 'subhead', 'bg-photo'])

    const band0 = psd.buildSliceComposite({
      sourceUrl: 'https://files.example/tpl.psd',
      fontUrls: ['https://files.example/font.ttf'],
      bandIndex: 0,
      sliceBands: plan.sliceBands
    })
    // Only 300x250 has static-0 (728x90 has 0 static bands)
    expect(band0.outputs).toHaveLength(1)
    expect(band0.outputs[0]).toEqual({
      destination: { validityPeriod: 3600 },
      mediaType: 'image/png',
      layers: [{ id: 100, shouldIncludeChildren: true }],
      cropMode: 'layer_bounds'
    })
    // Band 0 keeps layer 101 (bg-fill) visible and hides 102, 103, 104, 105, 106 (not hidden layers 107/108)
    const hiddenIds = band0.edits.layers.map((e) => e.id).sort((a, b) => a - b)
    expect(hiddenIds).toEqual([102, 103, 104, 105, 106])
    expect(band0.edits.layers.every((e) => e.operation && e.operation.type === 'edit' && e.isVisible === false)).toBe(true)
    expect(band0.edits.layers.find((e) => e.id === 103).type).toBe('layer')
    expect(band0.edits.layers.find((e) => e.id === 106).type).toBe('layer')
    expect(band0.edits.layers.find((e) => e.id === 102).type).toBe('smart_object_layer')
    expect(band0.edits.layers.find((e) => e.id === 104).type).toBe('text_layer')
  })
})

describe('PSD HTML5 E2E (no pagemap.csv) + CM360 packager', () => {
  test('inspectInputs + processBatch publish all PSD artboards to DA/EDS with 0 per-row composites, and packager dispatches CM360 ads', async () => {
    const manifest = makeSampleManifest()
    const daWrites = []
    const edsPreviews = []
    const compositeBodies = []
    const githubDispatches = []

    const files = {
      [`${FOLDER}/ae-inyourjeans-template.psd`]: 'PSD_BYTES',
      [`${FOLDER}/variations.csv`]: CSV,
      [`${FOLDER}/hero-1.png`]: 'PNG1',
      [`${FOLDER}/hero-2.png`]: 'PNG2',
      [`${FOLDER}/html5.json`]: HTML5_JSON
    }
    const entity = (name) => ({ properties: { name }, class: ['asset'] })
    const ok = (body) => ({
      ok: true,
      status: 200,
      headers: { get: () => '' },
      json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
      arrayBuffer: async () => Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    })

    let compIdx = 0
    global.fetch = jest.fn(async (url, opts = {}) => {
      url = String(url)
      if (url.startsWith(`${AUTHOR}/api/assets/acme/aeo-campaign.json`)) {
        if (opts.method === 'HEAD') return { ok: true, status: 200 }
        return ok({ entities: ['ae-inyourjeans-template.psd', 'variations.csv', 'hero-1.png', 'hero-2.png', 'html5.json'].map(entity) })
      }
      if (url.startsWith(`${AUTHOR}/api/assets/`)) return { ok: false, status: 404 }
      if (url.endsWith('/jcr:content/metadata.json')) return ok({ 'dam:status': 'approved' })
      if (url.startsWith(AUTHOR)) {
        const pathKey = decodeURIComponent(url.slice(AUTHOR.length))
        if (files[pathKey] !== undefined) return ok(files[pathKey])
        if (pathKey.endsWith('.json')) {
          const asset = pathKey.replace(/\.json$/, '')
          return ok({ 'jcr:uuid': `uuid-${asset.split('/').pop()}` })
        }
        return { ok: false, status: 404 }
      }
      if (url === 'https://ims-na1.adobelogin.com/ims/token/v3') return ok({ access_token: 'ps-tok' })
      if (url.endsWith('/v2/generate-manifest')) {
        return { status: 202, text: async () => JSON.stringify({ statusUrl: 'https://photoshop-api.adobe.io/status/manifest' }) }
      }
      if (url === 'https://photoshop-api.adobe.io/status/manifest') {
        return ok({ status: 'succeeded', result: { outputs: [{ destination: { url: 'https://photoshop-api.adobe.io/out/manifest.json' } }] } })
      }
      if (url === 'https://photoshop-api.adobe.io/out/manifest.json') return ok(JSON.stringify(manifest))
      if (url.endsWith('/v2/create-composite')) {
        const parsed = JSON.parse(opts.body)
        compositeBodies.push(parsed)
        const id = ++compIdx
        return { status: 202, text: async () => JSON.stringify({ statusUrl: `https://photoshop-api.adobe.io/status/comp-${id}` }) }
      }
      if (url.startsWith('https://photoshop-api.adobe.io/status/comp-')) {
        const id = Number(url.split('comp-')[1])
        const outCount = compositeBodies[id - 1].outputs.length
        return ok({
          status: 'succeeded',
          result: {
            outputs: Array.from({ length: outCount }, (_, k) => ({ destination: { url: `https://photoshop-api.adobe.io/out/comp-${id}-${k}.png` } }))
          }
        })
      }
      if (url.startsWith('https://photoshop-api.adobe.io/out/comp-')) {
        return ok(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      }
      if (url.startsWith('https://admin.da.live/source/')) {
        if (!opts.method || opts.method === 'GET') return { ok: false, status: 404 }
        if (opts.method === 'PUT') {
          daWrites.push({ url, body: Buffer.isBuffer(opts.body) ? opts.body.toString('utf8') : String(opts.body || '') })
          return { ok: true, status: 201 }
        }
      }
      if (url.startsWith('https://admin.hlx.page/preview/')) {
        edsPreviews.push(url)
        return { ok: true, status: 200, headers: { get: () => '' } }
      }
      if (url === 'https://api.github.com/repos/acme-org/banner-ads/dispatches') {
        githubDispatches.push(JSON.parse(opts.body))
        return { ok: true, status: 204 }
      }
      throw new Error(`unexpected fetch ${opts.method || 'GET'} ${url}`)
    })

    const baseParams = {
      AEM_DEV_TOKEN: 'aem-tok',
      aemAuthorUrl: AUTHOR,
      folder: FOLDER,
      template: 'ae-inyourjeans-template.psd',
      FFS_CLIENT_ID: 'ffs-id',
      FFS_CLIENT_SECRET: 'ffs-secret',
      IMS_ENDPOINT: 'https://ims-na1.adobelogin.com/ims/token/v3',
      PS_API_BASE: 'https://photoshop-api.adobe.io',
      ALLOWED_DA_ORGS: 'acme-org',
      ALLOWED_GITHUB_REPOS: 'acme-org/banner-ads',
      daUserToken: 'user-ims-tok'
    }

    // 1. Stage-1 preflight detects html5.json and marks html5AllArtboards=true for no-pagemap PSD
    const pf = await inspectInputs(baseParams)
    expect(pf.ok).toBe(true)
    expect(pf.html5AllArtboards).toBe(true)
    expect(pf.html5Site).toBe('acme-org/banner-ads')
    expect(pf.html5Path).toBe('/ae-inyourjeans-template')
    expect(pf.html5FoundAt).toBe(FOLDER)

    // 2. processBatch with writeHtml5=1 & skipImages=1 renders 3 static slice composites (0 per-row composites)
    const job = {
      stateKey: `idapi-job-${'a'.repeat(48)}`,
      jobId: 'a'.repeat(48),
      folder: FOLDER,
      template: 'ae-inyourjeans-template.psd',
      aemAuthorUrl: AUTHOR,
      outputFolder: `${FOLDER}/output`,
      outputs: [],
      status: 'running',
      animationStyle: 'editorial'
    }
    mockStateStore.set(job.stateKey, JSON.stringify(job))
    const res = await processBatch({ ...baseParams, writeHtml5: '1', skipImages: '1', animationStyle: 'editorial' }, job, await require('@adobe/aio-lib-state').init())
    expect(res.statusCode).toBe(200)
    expect(res.body.batchRows).toBe(0)
    // 3 slice bands on 300x250, 0 on 728x90 -> 3 /v2/create-composite calls total (all image/png)
    expect(compositeBodies).toHaveLength(3)
    expect(compositeBodies.every((b) => b.outputs.every((o) => o.mediaType === 'image/png'))).toBe(true)
    // Both artboards published to DA & previewed on EDS
    expect(res.body.html5.pages.map((p) => p.page)).toEqual(['300x250', '728x90'])
    expect(res.body.html5.pages[0].rows).toBe(2)
    // DA writes: variations.json + 3 static PNG slices + 2 HTML pages = 6 PUTs
    expect(daWrites.some((w) => w.url.endsWith('/ae-inyourjeans-template/editorial/assets/variations.json'))).toBe(true)
    expect(daWrites.filter((w) => /300x250-static-[012]\.png$/.test(w.url))).toHaveLength(3)
    const page300Write = daWrites.find((w) => w.url.endsWith('/ae-inyourjeans-template/editorial/300x250.html'))
    expect(page300Write).toBeTruthy()
    expect(page300Write.body).toContain('300x250')
    expect(page300Write.body).toContain('static-0')
    expect(page300Write.body).toContain('{header}')
    expect(page300Write.body).toContain('&quot;Source Sans 3&quot; Bold 28/32 #ff0080 caps')
    expect(edsPreviews).toHaveLength(3) // variations.json + 300x250 + 728x90

    // 3. Package for CM360 on the completed no-pagemap PSD HTML5 job
    job.status = 'completed'
    job.html5 = res.body.html5
    mockStateStore.set(job.stateKey, JSON.stringify(job))
    const pkgRes = await packageAction.main({
      ...baseParams,
      __ow_headers: { authorization: 'Bearer user-ims-tok' },
      jobId: job.jobId,
      GITHUB_DISPATCH_TOKEN: 'gh-tok',
      HTML5_WRITEBACK_SECRET: 's'.repeat(40),
      HTML5_WRITEBACK_URL: 'https://test-ns.adobeioruntime.net/api/v1/web/aem-assets-assetsview-1/html5-writeback'
    })
    expect(pkgRes.statusCode).toBe(202)
    expect(pkgRes.body.ads).toBe(4) // 2 artboards x 2 rows
    expect(githubDispatches).toHaveLength(1)
    expect(githubDispatches[0].client_payload.ads.map((a) => `${a.page}:${a.row}`)).toEqual([
      '300x250:v1',
      '300x250:v2',
      '728x90:v1',
      '728x90:v2'
    ])
  })

  test('html5SiteLookup cascades all the way up to /content/dam/html5.json (Assets root)', async () => {
    global.fetch = jest.fn(async (url) => {
      url = String(url)
      if (url === `${AUTHOR}/content/dam/html5.json`) {
        return { ok: true, status: 200, arrayBuffer: async () => Buffer.from(HTML5_JSON) }
      }
      return { ok: false, status: 404 }
    })
    const found = await html5SiteLookup(AUTHOR, 'tok', '/content/dam/25H2/aeo/ffs automation')
    expect(found.foundAt).toBe('/content/dam')
    expect(found.text).toBe(HTML5_JSON)
    expect(found.checked).toEqual([
      '/content/dam/25H2/aeo/ffs automation',
      '/content/dam/25H2/aeo',
      '/content/dam/25H2',
      '/content/dam'
    ])
  })
})
