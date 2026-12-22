/*
 * Photoshop (PSD) template support — pure helpers; no I/O.
 *
 * A PSD template is a document with one artboard per banner size. Layers are
 * matched to CSV columns by *layer name* (the PSD analogue of an InDesign Script
 * Label): a text layer named "headline" takes the "headline" column, a smart
 * object named "hero" takes the image file named in the "hero" column. The same
 * names repeat on every artboard, so edits address layers by id from the manifest.
 *
 * Rendering uses Photoshop API v2 (POST /v2/create-composite): one call per CSV
 * row applies every edit and emits one JPEG per artboard.
 */

const { IMAGE_RE } = require('./links')

// Split one CSV record (RFC-4180, may contain quoted line breaks) into cells.
function splitRecord (rec) {
  const cells = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < rec.length; i++) {
    const ch = rec[i]
    if (quoted) {
      if (ch === '"' && rec[i + 1] === '"') { cell += '"'; i++ } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { cells.push(cell); cell = '' } else cell += ch
  }
  cells.push(cell)
  return cells
}

// records: array of CSV record strings (header first) -> [{ column: value }]
function rowsFromRecords (records) {
  if (!records.length) return []
  const header = splitRecord(records[0]).map((h) => h.trim())
  return records.slice(1).map((rec) => {
    const cells = splitRecord(rec)
    const row = {}
    header.forEach((h, i) => { if (h) row[h] = cells[i] == null ? '' : cells[i] })
    return row
  })
}

// Pagemap records -> ordered artboard names ("pagenumber,pagename").
function pagemapNames (records) {
  return rowsFromRecords(records)
    .sort((a, b) => Number(a.pagenumber) - Number(b.pagenumber))
    .map((r) => String(r.pagename || '').trim())
    .filter(Boolean)
}

// Manifest -> [{ id, name, layers: Map(name -> { id, type }) }] for each top-level artboard.
// Layer names repeat across artboards, so the Map is per artboard. Nested groups are searched.
function artboardsFromManifest (manifest) {
  const flat = (layers, into) => {
    for (const l of layers || []) {
      if (l.type === 'group_layer' || l.type === 'artboard') flat(l.layers || l.children, into)
      else if (!into.has(l.name)) into.set(l.name, { id: l.id, type: l.type, frame: l.referenceFrame || null })
    }
    return into
  }
  return (manifest.layers || []).filter((l) => l.type === 'artboard').map((a) => {
    const layers = flat(a.layers || a.children, new Map())
    const rect = a.typeAttributes && a.typeAttributes.artboard && a.typeAttributes.artboard.artboardRect
    const band = layers.get('band')
    return {
      id: a.id,
      name: a.name,
      layers,
      rect: rect ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } : null,
      // Layouts with a content band below the photo (tall/square sizes): the photo area ends where it starts.
      bandTop: band && band.frame ? band.frame.top : null
    }
  })
}

// Keep only artboards listed in the pagemap (in pagemap order). A pagemap name with no
// matching artboard is reported, not silently dropped.
function selectArtboards (artboards, names) {
  const byName = new Map(artboards.map((a) => [a.name, a]))
  const selected = []
  const missing = []
  for (const n of names) { if (byName.has(n)) selected.push(byName.get(n)); else missing.push(n) }
  return { selected, missing }
}

const isImageCell = (v) => IMAGE_RE.test(String(v || '').trim())

// Which CSV columns drive which layers, for preflight: columns with a same-named
// layer on at least one selected artboard.
function mapColumns (columns, artboards) {
  const layerKinds = new Map()
  for (const a of artboards) for (const [name, l] of a.layers) if (!layerKinds.has(name)) layerKinds.set(name, l.type)
  const text = []
  const image = []
  const unmatched = []
  for (const c of columns) {
    const kind = layerKinds.get(c)
    if (kind === 'text_layer') text.push(c)
    else if (kind === 'smart_object_layer') image.push(c)
    else if (c !== 'outputFileName') unmatched.push(c)
  }
  return { text, image, unmatched }
}

// Pixel size of a PNG or JPEG from its header; null if unrecognised.
function imageSize (buf) {
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue }
      const marker = buf[i + 1]
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) }
      i += 2 + buf.readUInt16BE(i + 2)
    }
  }
  return null
}

// The photo frame a designer would draw for a visible area: a box of aspect `frameAspect` that
// covers the area, left-aligned and vertically centred. When it is wider than the area, the
// right-hand side is cropped, so the LEFT of the photo stays prominent (matches the InDesign
// template, whose hero frames are all the same wide aspect and extend past the page).
function heroFrame (area, frameAspect) {
  const W = area.right - area.left
  const H = area.bottom - area.top
  const width = W / H >= frameAspect ? W : H * frameAspect
  const height = W / H >= frameAspect ? W / frameAspect : H
  const top = area.top + (H - height) / 2
  return { left: area.left, top, right: area.left + width, bottom: top + height }
}

// Cover-fit transform for a full-bleed smart-object layer (the hero): scale the photo uniformly to
// cover `target` (the photo frame), centred on it; the artboard crops the overflow.
// Requires smartObject.autoResize:false (the layer's canvas becomes the photo's native size, so the
// custom dimension is exactly the photo's displayed size; the default autoResize would CROP the
// photo to the placeholder canvas's aspect first) and an unlinked pixel mask (otherwise the mask
// scales with the layer and the photo bleeds past the template's visible area).
// Offsets are top-left document coordinates. Verified live against InDesign renders of the same photos.
function coverTransform (target, size) {
  const W = target.right - target.left
  const H = target.bottom - target.top
  const s = Math.max(W / size.width, H / size.height)
  const width = size.width * s
  const height = size.height * s
  return {
    dimension: { width: Math.round(width), height: Math.round(height) },
    offset: { horizontal: Math.round(target.left + W / 2 - width / 2), vertical: Math.round(target.top + H / 2 - height / 2) }
  }
}

const psdOutputName = (row, index) => `${String(row.outputFileName || `row${index + 1}`).trim()}.psd`
const outputName = (artboard, row, index) => `${artboard.name}_${String(row.outputFileName || `row${index + 1}`).trim()}.jpg`

// Built-in system/Adobe fonts always available on Photoshop API v2 workers (not flagged as missing in Stage-1).
const BUILTIN_PS_FONT_RE = /^(myriadpro|minionpro|arial|helvetica|times|timesnewroman|georgia|courier|couriernew|verdana|tahoma|trebuchet|impact|comicsans|calibri|cambria|segoe|symbol|webdings|wingdings)(?:$|[-_]|mt$|psmt$)/i
const isBuiltinPsFont = (name) => BUILTIN_PS_FONT_RE.test(String(name || '').replace(/\s+/g, ''))

// Fast Stage-1 font scan directly from a PSD binary buffer (reads ASCII/UTF-16BE `/FontSet`
// entries inside Photoshop `TySh` text blocks; zero API calls, <1s).
function fontsFromPsdBuffer (buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 32) return []
  const s = buf.toString('latin1')
  const fonts = new Set()
  const re = /\/FontSet\s*\[([\s\S]*?)\]/g
  let m
  while ((m = re.exec(s))) {
    const block = m[1]
    const nr = /\/Name\s*\(([^)]+)\)/g
    let nm
    while ((nm = nr.exec(block))) {
      let raw = nm[1]
      if (raw.startsWith('\xfe\xff')) {
        let u = ''
        for (let i = 2; i + 1 < raw.length; i += 2) u += String.fromCharCode((raw.charCodeAt(i) << 8) | raw.charCodeAt(i + 1))
        raw = u
      }
      raw = raw.replace(/[^\x20-\x7e]/g, '').trim()
      if (raw && raw !== 'AdobeInvisFont') fonts.add(raw)
    }
  }
  return [...fonts]
}

// Read the embedded PostScript font name (OpenType `name` table, nameID 6) from a .ttf or .otf buffer.
// Returns '' if the buffer is not a recognised TrueType/OpenType font.
function fontPostScriptName (buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return ''
  const numTables = buf.readUInt16BE(4)
  if (!numTables || 12 + numTables * 16 > buf.length) return ''
  let nameOffset = 0
  let nameLength = 0
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16
    if (buf.toString('ascii', off, off + 4) === 'name') {
      nameOffset = buf.readUInt32BE(off + 8)
      nameLength = buf.readUInt32BE(off + 12)
      break
    }
  }
  if (!nameOffset || nameOffset + 6 > buf.length || nameOffset + nameLength > buf.length) return ''
  const count = buf.readUInt16BE(nameOffset + 2)
  const stringOffset = nameOffset + buf.readUInt16BE(nameOffset + 4)
  let fallback = ''
  for (let i = 0; i < count; i++) {
    const rec = nameOffset + 6 + i * 12
    if (rec + 12 > buf.length) break
    const platformId = buf.readUInt16BE(rec)
    const nameId = buf.readUInt16BE(rec + 6)
    if (nameId !== 6) continue
    const len = buf.readUInt16BE(rec + 8)
    const strOff = stringOffset + buf.readUInt16BE(rec + 10)
    if (strOff + len > buf.length) continue
    if (platformId === 1) {
      const s = buf.toString('latin1', strOff, strOff + len).trim()
      if (s) return s
    } else if (platformId === 3 && len % 2 === 0) {
      let s = ''
      for (let j = 0; j < len; j += 2) s += String.fromCharCode(buf.readUInt16BE(strOff + j))
      if (s.trim()) fallback = s.trim()
    }
  }
  return fallback
}

const WEIGHT_MAP = {
  thin: 100,
  hairline: 100,
  extralight: 200,
  ultralight: 200,
  light: 300,
  regular: 400,
  roman: 400,
  normal: 400,
  book: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  ultrabold: 800,
  black: 900,
  heavy: 900
}

function classifyFontStyle (name) {
  const base = String(name || '').replace(/\.(otf|ttf|ttc|woff2?|dfont)$/i, '').trim()
  const lower = base.toLowerCase()
  const isVariable = /variablefont|\[.*\]/i.test(base)
  let category = 'sans'
  if (/mono|code|courier|consolas|menlo|inconsolata|jetbrains|joystix/i.test(lower)) category = 'mono'
  else if (/script|brush|hand|cursive|pacifico|lobster|kaushan|marck|dancing|sacramento|callig/i.test(lower)) category = 'script'
  else if (/serif|garamond|caslon|baskerville|bodoni|times|georgia|merriweather|lora|playfair|cambria|palatino|didot|minion|charter|bitter|crimson|spectral|rockwell|slab/i.test(lower)) category = 'serif'
  else if (/cond|narrow|compressed|oswald|bebas|impact|anton|archivo/i.test(lower)) category = 'condensed'

  const italic = /(italic|oblique|\bit\b)/i.test(base)
  let weight = 400
  for (const [k, w] of Object.entries(WEIGHT_MAP)) {
    if (new RegExp(`(?:^|[-_\\s])${k}(?:italic|oblique|mt|psmt|ps|$|[-_\\s])`, 'i').test(base)) {
      weight = w
      break
    }
  }
  const familyKey = base
    .replace(/[-_]?variablefont.*$/i, '')
    .split(/[-_]/)[0]
    .replace(/(roman|psmt|mt|ps)$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
  return { category, weight, italic, familyKey, isVariable }
}

function inferredPostScriptName (fileName) {
  const stem = String(fileName || '').replace(/\.(otf|ttf|ttc|woff2?|dfont)$/i, '').trim()
  if (/variablefont/i.test(stem)) {
    const italic = /italic/i.test(stem)
    const fam = stem.replace(/[-_]?(italic[-_]?)?variablefont.*$/i, '').replace(/\s+/g, '')
    return `${fam}-${italic ? 'Italic' : 'Regular'}`
  }
  return stem.replace(/\s+/g, '-')
}

// Pick the closest available substitute font from staged AEM fonts for a missing PostScript font name.
// `availableFonts` accepts either file name strings or `{ fileName, postScriptName }` entries.
function pickSubstituteFont (missingFontName, availableFonts = []) {
  const target = classifyFontStyle(missingFontName)
  const candidates = (availableFonts || [])
    .map((f) => (typeof f === 'string'
      ? { fileName: f, postScriptName: inferredPostScriptName(f) }
      : { fileName: f.fileName || '', postScriptName: f.postScriptName || inferredPostScriptName(f.fileName) }))
    .filter((c) => c.postScriptName && /\.(otf|ttf)$/i.test(c.fileName || '.ttf'))

  let best = null
  let bestScore = -Infinity
  for (const c of candidates) {
    const style = classifyFontStyle(c.postScriptName || c.fileName)
    let score = 0
    if (style.category === target.category) score += 100
    else if ((target.category === 'condensed' && style.category === 'sans') || (target.category === 'sans' && style.category === 'condensed')) score += 40
    if (target.familyKey && style.familyKey && (style.familyKey === target.familyKey || style.familyKey.startsWith(target.familyKey) || target.familyKey.startsWith(style.familyKey))) {
      score += 50
    }
    score += style.italic === target.italic ? 25 : -25
    score += style.isVariable ? 15 : Math.max(0, 20 - Math.abs(target.weight - style.weight) / 25)
    if (!style.isVariable && style.weight === target.weight) score += 5
    if (score > bestScore) {
      bestScore = score
      best = { postScriptName: c.postScriptName, fileName: c.fileName, category: style.category }
    }
  }
  if (best && bestScore >= 60) return best
  const sysFallback = { serif: 'Georgia', mono: 'Courier', script: 'ArialMT', condensed: 'ArialMT', sans: 'ArialMT' }[target.category] || 'ArialMT'
  return { postScriptName: sysFallback, fileName: '', category: target.category }
}

function buildFontOptions (fontUrls, missingFontStrategy = 'fail', defaultFontPostScriptName = '') {
  const opts = {
    additionalFonts: (fontUrls || []).map((url) => ({ source: { url } })),
    missingFontStrategy: missingFontStrategy === 'use_default' ? 'use_default' : 'fail'
  }
  if (defaultFontPostScriptName) opts.defaultFontPostScriptName = defaultFontPostScriptName
  return opts
}

// One create-composite request body for one CSV row.
//   sourceUrl: presigned URL of the PSD; fontUrls: [url]; imageUrl(name) -> presigned URL
function buildComposite ({ sourceUrl, fontUrls = [], artboards, row, imageUrl, imageDims = () => null, heroFrameAspect = 0, includePsd = false, includeJpegs = true, validityPeriod = 3600, missingFontStrategy = 'fail', defaultFontPostScriptName = '' }) {
  const layers = []
  for (const a of artboards) {
    for (const [name, l] of a.layers) {
      const value = row[name]
      if (value == null || value === '') continue
      if (l.type === 'text_layer') {
        layers.push({ id: l.id, type: 'text_layer', operation: { type: 'edit' }, text: { content: String(value).replace(/\r?\n/g, '\r') } })
      } else if (l.type === 'smart_object_layer' && isImageCell(value)) {
        const file = String(value).trim().split('/').pop()
        const size = imageDims(file)
        const edit = { id: l.id, type: 'smart_object_layer', operation: { type: 'edit' }, smartObject: { smartObjectFile: { source: { url: imageUrl(file) } } } }
        // Band-layout hero layers (artboard has a `band` layer and a full-bleed `hero` smart object)
        // are cover-fitted to match the companion InDesign template; all other smart objects keep
        // Photoshop API v2's native smart-object placement inside the designer's frame.
        const r = a.rect
        const fullBleed = size && l.frame && r && a.bandTop != null && /^hero$/i.test(name) && l.frame.left <= r.left && l.frame.right >= r.right
        if (fullBleed) {
          const area = { left: r.left, top: r.top, right: r.right, bottom: a.bandTop != null ? a.bandTop : r.bottom }
          const target = heroFrameAspect > 0 ? heroFrame(area, heroFrameAspect) : area
          edit.smartObject.autoResize = false
          edit.pixelMask = { isLinked: false }
          edit.transformMode = 'custom'
          edit.transform = coverTransform(target, size)
        }
        layers.push(edit)
      }
    }
  }
  return {
    image: { source: { url: sourceUrl } },
    fontOptions: buildFontOptions(fontUrls, missingFontStrategy, defaultFontPostScriptName),
    edits: { layers },
    outputs: (includeJpegs ? artboards : []).map((a) => ({
      destination: { validityPeriod },
      mediaType: 'image/jpeg',
      layers: [{ id: a.id, shouldIncludeChildren: true }],
      cropMode: 'layer_bounds'
    })).concat(includePsd ? [{ destination: { validityPeriod }, mediaType: 'image/vnd.adobe.photoshop' }] : []) // editable PSD (all artboards) is always last
  }
}

// ---- PSD -> HTML5 manifest & z-band slice planner ----

const VALID_EDIT_TYPES = new Set(['layer', 'text_layer', 'adjustment_layer', 'smart_object_layer', 'group_layer', 'solid_color_layer'])
const editLayerType = (manifestType) => (VALID_EDIT_TYPES.has(manifestType) ? manifestType : 'layer')

// Return a copy of a PSD buffer with every artboard's `artboardBackgroundType` descriptor
// patched to 3 (Transparent) so Photoshop API v2 exports true RGBA transparent PNG slices
// even when the designer left artboards on White (1), Black (2), or Custom Color (4).
// Pure 4-byte in-place integer patch (no byte offsets change); never mutates the input buffer.
function makeArtboardsTransparent (psdBuf) {
  const out = Buffer.from(psdBuf)
  const needle = Buffer.from('artboardBackgroundTypelong', 'ascii')
  let pos = 0
  while ((pos = out.indexOf(needle, pos)) !== -1) {
    const valOffset = pos + needle.length
    if (valOffset + 4 <= out.length) out.writeInt32BE(3, valOffset)
    pos = valOffset + 4
  }
  return out
}

// Split a PostScript font name (e.g. "SourceSans3-BoldItalic", "Arial-BoldMT", "ArialMT")
// into { font, weight, italic } for the HTML5 ad block.
function parsePostScriptFont (psName) {
  const raw = String(psName || '').trim()
  if (!raw) return { font: '', weight: '', italic: false }
  const dash = raw.indexOf('-')
  let rawFamily = dash > 0 ? raw.slice(0, dash) : raw
  const suffix = dash > 0 ? raw.slice(dash + 1) : ''
  rawFamily = rawFamily.replace(/(PSMT|MT|PS)$/, '')
  const font = rawFamily
    .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim()
  const italic = /(italic|oblique)/i.test(suffix)
  const weight = suffix
    .replace(/(italic|oblique|psmt|mt|ps)/gi, '')
    .replace(/[^a-z]/gi, '')
    .trim()
  return { font, weight, italic }
}

// Convert Photoshop API v2 fontColor (RGB in [0..32768] or [0..255]) to #rrggbb.
function rgbToHex (fontColor) {
  if (!fontColor || typeof fontColor !== 'object') return ''
  let r, g, b
  if (fontColor.rgb && typeof fontColor.rgb === 'object') {
    const c = fontColor.rgb
    r = c.red != null ? c.red : c.r
    g = c.green != null ? c.green : c.g
    b = c.blue != null ? c.blue : c.b
  } else if (Array.isArray(fontColor.components) && fontColor.components.length >= 3) {
    r = fontColor.components[0]
    g = fontColor.components[1]
    b = fontColor.components[2]
  }
  if (![r, g, b].every((v) => typeof v === 'number' && Number.isFinite(v))) return ''
  const max = Math.max(r, g, b)
  const scale = max > 255 ? 255 / 32768 : 1
  const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v * scale))).toString(16).padStart(2, '0')
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`
}

// Extract HTML5 text style from a Photoshop API v2 text_layer manifest node.
function extractTextStyle (layer) {
  const t = (layer && layer.text) || {}
  const cs = (Array.isArray(t.characterStyles) && t.characterStyles[0]) || {}
  const psList = t.paragraphAttributes || t.paragraphStyles
  const ps = (Array.isArray(psList) && psList[0]) || {}
  const psName = (cs.font && typeof cs.font === 'object' ? cs.font.postScriptName : (typeof cs.font === 'string' ? cs.font : '')) || cs.fontName || ''
  const parsed = parsePostScriptFont(psName)
  const weight = parsed.weight || (cs.syntheticBold ? 'Bold' : '')
  const italic = Boolean(parsed.italic || cs.syntheticItalic)
  const size = Number(cs.fontSize) || 0
  const lead = Number(cs.lineHeight != null ? cs.lineHeight : cs.leading) || 0
  const track = Number(cs.letterSpacing != null ? cs.letterSpacing : cs.tracking) || 0
  const color = rgbToHex(cs.fontColor)
  const caps = /^all_?caps$/i.test(String(cs.capsOption || cs.fontCaps || ''))
  const rawAlign = String(ps.alignment || '').toLowerCase()
  const align = rawAlign.includes('center') ? 'center' : (rawAlign.includes('right') ? 'right' : 'left')
  const style = {}
  if (parsed.font) style.font = parsed.font
  if (weight) style.weight = weight
  if (italic) style.italic = true
  if (size > 0) style.size = size
  if (lead > 0) style.lead = lead
  if (color) style.color = color
  if (align !== 'left') style.align = align
  if (caps) style.caps = true
  if (track) style.track = track
  return style
}

function validRect (r) {
  return Boolean(r && typeof r === 'object' && [r.left, r.top, r.right, r.bottom].every((n) => typeof n === 'number' && Number.isFinite(n)))
}

function nonEmptyRect (r) {
  return Boolean(validRect(r) && r.right > r.left && r.bottom > r.top)
}

function layerBox (layer, abRect) {
  const abW = Math.max(0, abRect.right - abRect.left)
  const abH = Math.max(0, abRect.bottom - abRect.top)
  const isText = layer.type === 'text_layer'
  const frame = isText && layer.text && layer.text.frame
  const isAreaText = Boolean(frame && frame.type === 'area' && nonEmptyRect(frame.bounds))
  let rect = null
  if (isAreaText) {
    rect = frame.bounds
  } else if (isText) {
    rect = [layer.bounds, layer.compositeFrame && layer.compositeFrame.absolute, layer.referenceFrame].find(nonEmptyRect) || null
  } else {
    // Prefer the unclamped smart-object bounds (`referenceFrame` / `bounds`) over `compositeFrame.absolute`
    // (which Photoshop clips to the artboard), so overhanging photos keep their exact designer crop and
    // center point while the HTML5 `.ad` container (`overflow: hidden`) clips cleanly at the artboard edge.
    rect = [layer.referenceFrame, layer.bounds, layer.compositeFrame && layer.compositeFrame.absolute].find(nonEmptyRect) || null
  }
  if (!rect) return { x: 0, y: 0, w: abW, h: abH }
  const x = rect.left - abRect.left
  const y = rect.top - abRect.top
  let w = Math.max(0, rect.right - rect.left)
  const h = Math.max(0, rect.bottom - rect.top)
  if (isText && !isAreaText && w > 0) {
    // Photoshop point-text bounds are tight around glyph ink; add a small right margin so CSS doesn't wrap early.
    w = Math.min(Math.max(0, abW - x), w + 6)
  }
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) }
}

// Plan the HTML5 manifest ({ width, height, slices, elements }) and static z-band slice jobs
// for each selected artboard in a Photoshop API v2 manifest.
function psdHtml5Plan (manifest, selectedArtboards, csvColumns) {
  const dynamicCols = new Set(
    [...(csvColumns || [])].map((c) => String(c || '').trim()).filter((c) => c && c !== 'outputFileName')
  )
  const rawArtboards = (manifest && manifest.layers || []).filter((l) => l.type === 'artboard')
  const byId = new Map(rawArtboards.map((a) => [a.id, a]))
  const byName = new Map(rawArtboards.map((a) => [a.name, a]))
  const docW = Number(manifest && manifest.document && manifest.document.width) || 0
  const docH = Number(manifest && manifest.document && manifest.document.height) || 0

  const html5Manifest = {}
  const sliceBands = []
  let maxBands = 0

  for (const ab of selectedArtboards || []) {
    const rawAb = byId.get(ab.id) || byName.get(ab.name)
    if (!rawAb) continue
    const abRect = (rawAb.typeAttributes && rawAb.typeAttributes.artboard && validRect(rawAb.typeAttributes.artboard.artboardRect) && rawAb.typeAttributes.artboard.artboardRect)
      || (validRect(ab.rect) && ab.rect)
      || (validRect(rawAb.bounds) && rawAb.bounds)
      || { left: 0, top: 0, right: docW, bottom: docH }
    const width = Math.round(abRect.right - abRect.left)
    const height = Math.round(abRect.bottom - abRect.top)

    const leaves = []
    const walk = (layers) => {
      for (const l of layers || []) {
        if (!l || l.visible === false || l.isVisible === false) continue
        if (l.type === 'group_layer' || l.type === 'artboard') {
          walk(l.layers || l.children)
        } else {
          leaves.push(l)
        }
      }
    }
    walk(rawAb.layers || rawAb.children)

    // If every leaf has a numeric Photoshop stacking index, sort ascending (back-to-front).
    if (leaves.length > 1 && leaves.every((l) => typeof l.index === 'number' && Number.isFinite(l.index))) {
      leaves.sort((a, b) => a.index - b.index)
    }

    const slices = []
    const elements = []
    const bands = []
    let currentStatic = []
    let z = 0

    const flushStatic = () => {
      if (!currentStatic.length) return
      const name = `static-${bands.length}`
      const staticIds = new Set(currentStatic.map((l) => l.id))
      slices.push({ name, file: `${name}.png`, z, box: { x: 0, y: 0, w: width, h: height } })
      bands.push({ name, staticIds })
      currentStatic = []
      z++
    }

    for (const l of leaves) {
      const isDynamic = dynamicCols.has(l.name) && (l.type === 'text_layer' || l.type === 'smart_object_layer')
      if (!isDynamic) {
        currentStatic.push(l)
        continue
      }
      flushStatic()
      const kind = l.type === 'text_layer' ? 'text' : 'image'
      const rot = typeof l.rotation === 'number' && Number.isFinite(l.rotation) && Math.abs(l.rotation) >= 0.05 ? l.rotation : 0
      elements.push({
        label: l.name,
        kind,
        z,
        box: layerBox(l, abRect),
        ...(rot ? { rot } : {}),
        style: kind === 'text' ? extractTextStyle(l) : { fit: 'cover' }
      })
      z++
    }
    flushStatic()

    html5Manifest[ab.name] = { width, height, slices, elements }
    const plannedBands = bands.map((b, bandIndex) => ({
      bandIndex,
      name: b.name,
      hideLayers: leaves
        .filter((l) => !b.staticIds.has(l.id) && l.type !== 'background_layer')
        .map((l) => ({ id: l.id, type: l.type }))
    }))
    if (plannedBands.length > maxBands) maxBands = plannedBands.length
    sliceBands.push({ artboardId: rawAb.id, artboardName: ab.name, bands: plannedBands })
  }

  return { manifest: html5Manifest, sliceBands, maxBands }
}

// Build one /v2/create-composite payload to render band `bandIndex` as transparent RGBA PNGs across
// every artboard that has a static slice at that band. Expects `sourceUrl` to point to a PSD whose
// artboards have transparent backgrounds (see `makeArtboardsTransparent`).
function buildSliceComposite ({ sourceUrl, fontUrls = [], artboards, bandIndex, sliceBands, validityPeriod = 3600, missingFontStrategy = 'fail', defaultFontPostScriptName = '' }) {
  const allowedIds = Array.isArray(artboards) && artboards.length ? new Set(artboards.map((a) => a.id)) : null
  const targets = (sliceBands || []).filter((sb) => (!allowedIds || allowedIds.has(sb.artboardId)) && sb.bands && sb.bands[bandIndex])
  const layers = []
  for (const sb of targets) {
    const band = sb.bands[bandIndex]
    for (const h of band.hideLayers || []) {
      layers.push({ id: h.id, type: editLayerType(h.type), operation: { type: 'edit' }, isVisible: false })
    }
  }
  return {
    image: { source: { url: sourceUrl } },
    fontOptions: buildFontOptions(fontUrls, missingFontStrategy, defaultFontPostScriptName),
    edits: { layers },
    outputs: targets.map((sb) => ({
      destination: { validityPeriod },
      mediaType: 'image/png',
      layers: [{ id: sb.artboardId, shouldIncludeChildren: true }],
      cropMode: 'layer_bounds'
    }))
  }
}

module.exports = {
  splitRecord,
  rowsFromRecords,
  pagemapNames,
  artboardsFromManifest,
  selectArtboards,
  mapColumns,
  outputName,
  psdOutputName,
  buildComposite,
  imageSize,
  coverTransform,
  heroFrame,
  isImageCell,
  makeArtboardsTransparent,
  isBuiltinPsFont,
  fontsFromPsdBuffer,
  fontPostScriptName,
  classifyFontStyle,
  pickSubstituteFont,
  parsePostScriptFont,
  rgbToHex,
  extractTextStyle,
  psdHtml5Plan,
  buildSliceComposite
}
