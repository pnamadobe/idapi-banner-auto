/*
 * Layer 2: Security, Auth & Adversarial Boundary Matrix (SEC-01 .. SEC-07)
 *
 * Tests authentication, IMS Org allowlisting, cross-program AEM SSRF blocking,
 * HTML5 slice origin allowlisting, path traversal prevention, webhook HMAC
 * forgery/replay protection, and log secret redaction across all 5 actions.
 */

const crypto = require('crypto')
const mockStore = new Map()

jest.mock('@adobe/aio-lib-state', () => ({
  init: async () => ({
    get: async (k) => (mockStore.has(k) ? { value: mockStore.get(k) } : undefined),
    put: async (k, v) => { mockStore.set(k, v); return k },
    delete: async (k) => { mockStore.delete(k) }
  })
}))
jest.mock('@adobe/aio-lib-files', () => ({
  init: async () => ({
    write: async () => {},
    generatePresignURL: async (r) => `https://files.example/${r}`,
    delete: async () => {}
  })
}))
jest.mock('@adobe/aio-sdk', () => ({
  Core: { Logger: () => ({ debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }) }
}))

const startAction = require('../actions/generate-idapi-banners').main
const statusAction = require('../actions/generate-idapi-banners-status').main
const packageAction = require('../actions/generate-idapi-banners-package').main
const writebackAction = require('../actions/html5-writeback').main
const {
  aemAuthor,
  aemContext,
  inspectInputs,
  processBatch,
  isTrustedSliceUrl,
  isTrustedImsEndpoint,
  isTrustedIndesignUrl,
  isTrustedPhotoshopUrl
} = require('../actions/generate-idapi-banners/engine')
const { resolveExecuteUrl } = require('../actions/generate-idapi-banners/capability')
const { publishHtml5 } = require('../actions/generate-idapi-banners/da')
const pkg = require('../actions/generate-idapi-banners/package')
const utils = require('../actions/utils')

function fakeJwt (claims) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${b64({ alg: 'RS256' })}.${b64(claims)}.sig`
}

describe('Layer 2: Security, Auth & Adversarial Boundary Matrix', () => {
  beforeEach(() => {
    mockStore.clear()
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' }))
  })
  afterEach(() => { delete global.fetch })

  test('SEC-01: unauthenticated calls to start, status, and package are rejected with 401 before any network call', async () => {
    const base = { folder: '/content/dam/acme/camp', AEM_DEV_TOKEN: 'svc', AEM_AUTHOR_URL: 'https://author-p100-e200.adobeaemcloud.com' }
    expect((await startAction(base)).error.statusCode).toBe(401)
    expect((await statusAction({ ...base, jobId: 'a'.repeat(48) })).error.statusCode).toBe(401)
    expect((await packageAction({ ...base, jobId: 'a'.repeat(48) })).error.statusCode).toBe(401)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  test('SEC-02: ALLOWED_IMS_ORGS blocks foreign IMS org headers and foreign JWT org claims with 403', async () => {
    const base = {
      folder: '/content/dam/acme/camp',
      AEM_DEV_TOKEN: 'svc',
      AEM_AUTHOR_URL: 'https://author-p100-e200.adobeaemcloud.com',
      ALLOWED_IMS_ORGS: '111111@AdobeOrg, 222222@AdobeOrg'
    }
    // Foreign header
    const res1 = await startAction({
      ...base,
      __ow_headers: { authorization: 'Bearer tok', 'x-gw-ims-org-id': '999999@AdobeOrg' }
    })
    expect(res1.error.statusCode).toBe(403)
    expect(res1.error.body.error).toMatch(/IMS organization is not authorized/)

    // Foreign JWT claim (even when x-gw-ims-org-id header is omitted)
    const badJwt = fakeJwt({ org: '888888@AdobeOrg', sub: 'user1' })
    const res2 = await statusAction({
      ...base,
      jobId: 'a'.repeat(48),
      __ow_headers: { authorization: `Bearer ${badJwt}` }
    })
    expect(res2.error.statusCode).toBe(403)

    // Matching JWT claim passes org check
    const goodJwt = fakeJwt({ org: '222222@AdobeOrg', sub: 'user1' })
    expect(utils.isAllowedImsOrg({ ...base, __ow_headers: { authorization: `Bearer ${goodJwt}` } })).toBe(true)
  })

  test('SEC-03: aemAuthor blocks SSRF hosts, non-HTTPS schemes, and cross-program AEM author URLs', () => {
    const cfg = { AEM_AUTHOR_URL: 'https://author-p100-e200.adobeaemcloud.com' }
    const badUrls = [
      'http://author-p100-e200.adobeaemcloud.com',
      'https://evil.example.com',
      'https://169.254.169.254',
      'https://author-p100-e200.adobeaemcloud.com.evil.com',
      'https://author-p100-e200.adobeaemcloud.com@evil.com',
      'https://author-p100-e200.adobeaemcloud.com/path',
      'https://author-p999-e1.adobeaemcloud.com' // cross-program!
    ]
    for (const u of badUrls) {
      expect(() => aemAuthor({ ...cfg, aemAuthorUrl: u })).toThrow()
    }
    // Same Cloud Manager program (p100) across environments is permitted
    expect(aemAuthor({ ...cfg, aemAuthorUrl: 'https://author-p100-e300.adobeaemcloud.com/' }))
      .toBe('https://author-p100-e300.adobeaemcloud.com')
    // Explicitly allowlisted second program is permitted
    expect(aemAuthor({ ...cfg, ALLOWED_AEM_AUTHORS: 'p999, author-p777-e1.adobeaemcloud.com', aemAuthorUrl: 'https://author-p999-e5.adobeaemcloud.com' }))
      .toBe('https://author-p999-e5.adobeaemcloud.com')
  })

  test('SEC-04: isTrustedSliceUrl blocks SSRF attempts via injected HTML5 slice URLs', () => {
    for (const bad of [
      'http://admin.da.live/org/site/s.png',
      'https://169.254.169.254/latest/meta-data/',
      'https://attacker.example.com/slice.png',
      'file:///etc/passwd',
      'javascript:alert(1)'
    ]) {
      expect(isTrustedSliceUrl(bad)).toBe(false)
    }
    for (const good of [
      'https://admin.da.live/source/org/site/s.png',
      'https://content.da.live/org/site/s.png',
      'https://main--site--org.aem.page/s.png',
      'https://main--site--org.aem.live/s.png',
      'https://main--site--org.hlx.page/s.png',
      'https://delivery-p100-e200.adobeaemcloud.com/adobe/assets/urn:aaid:aem:1/as/s.png'
    ]) {
      expect(isTrustedSliceUrl(good)).toBe(true)
    }
  })

  test('SEC-05: path traversal and malformed folder/template/jobId inputs are rejected with 400', async () => {
    const auth = { __ow_headers: { authorization: 'Bearer tok' }, AEM_DEV_TOKEN: 'svc', AEM_AUTHOR_URL: 'https://author-p1-e1.adobeaemcloud.com' }
    for (const badFolder of ['/content/dam/../etc', '/content/dam/a/../b', '/etc/passwd', '/content/dam', '/content/dam/a\\b', '/content/dam/a\x00b']) {
      expect((await startAction({ ...auth, folder: badFolder })).error.statusCode).toBe(400)
      expect((await statusAction({ ...auth, folder: badFolder })).error.statusCode).toBe(400)
    }
    for (const badTpl of ['../evil.indd', 'sub/t.indd', 't.exe', 't.indd.jpg', 'a\\b.psd']) {
      expect((await startAction({ ...auth, folder: '/content/dam/acme', template: badTpl })).error.statusCode).toBe(400)
    }
    for (const badId of ['../abc', 'z'.repeat(48), 'a'.repeat(47), 'a'.repeat(49)]) {
      expect((await statusAction({ ...auth, jobId: badId })).error.statusCode).toBe(400)
      expect((await packageAction({ ...auth, jobId: badId })).error.statusCode).toBe(400)
    }
  })

  test('SEC-06: html5-writeback blocks non-POST, HMAC tampering, token replay, unauthorized backup reads, and bad file tuples', async () => {
    const secret = crypto.randomBytes(24).toString('hex')
    const jobId = 'c'.repeat(48)
    const outFolder = '/content/dam/acme/output'
    const ad = { page: 'P', path: '/p', row: 'R', budgetKB: 150, name: 'P_R', backup: 'P_R.jpg' }
    mockStore.set(`idapi-job-${jobId}`, JSON.stringify({ jobId, folder: '/content/dam/acme', outputFolder: outFolder, template: 't.indd' }))
    mockStore.set(`idapi-pkg-${jobId}`, JSON.stringify({ jobId, run: 'run-1', outFolder, ads: [ad], results: {}, status: 'running' }))

    const validTok = pkg.mintToken(secret, { job: jobId, run: 'run-1', outFolder, template: 't.indd' })
    const wb = (extra) => writebackAction({ HTML5_WRITEBACK_SECRET: secret, AEM_DEV_TOKEN: 'svc', AEM_AUTHOR_URL: 'https://author-p1-e1.adobeaemcloud.com', __ow_method: 'post', token: validTok, ...extra })

    // 1. GET rejected with 405
    expect((await wb({ __ow_method: 'get', op: 'done' })).error.statusCode).toBe(405)
    // 2. Forged signature rejected with 401
    expect((await wb({ token: `${validTok}x`, op: 'done' })).error.statusCode).toBe(401)
    // 3. Replayed token for different run or outFolder rejected with 401
    const wrongRunTok = pkg.mintToken(secret, { job: jobId, run: 'run-OLD', outFolder, template: 't.indd' })
    expect((await wb({ token: wrongRunTok, op: 'done' })).error.statusCode).toBe(401)
    // 4. Unauthorized backup read rejected with 403
    expect((await wb({ op: 'backup', file: 'other-asset.jpg' })).error.statusCode).toBe(403)
    expect((await wb({ op: 'backup', file: '../P_R.jpg' })).error.statusCode).toBe(403)
    // 5. Unexpected file in initiate rejected with 400
    expect((await wb({
      op: 'initiate',
      ad: 0,
      files: [{ name: 'P_R.zip', mime: 'application/zip', size: 100 }, { name: 'evil.sh', mime: 'text/plain', size: 10 }]
    })).error.statusCode).toBe(400)
  })

  test('SEC-07: stringParameters redacts all credential, secret, token, and key parameters and headers', () => {
    const secrets = [
      'val-ffs-secret',
      'val-oauth-secret',
      'val-sc-json',
      'val-dev-token',
      'val-gh-token',
      'val-wb-secret',
      'val-user-token',
      'val-da-token',
      'val-bearer-hdr'
    ]
    const raw = {
      folder: '/content/dam/acme',
      FFS_CLIENT_SECRET: secrets[0],
      AEM_OAUTH_CLIENT_SECRET: secrets[1],
      AEM_SC_JSON: secrets[2],
      AEM_DEV_TOKEN: secrets[3],
      GITHUB_DISPATCH_TOKEN: secrets[4],
      HTML5_WRITEBACK_SECRET: secrets[5],
      userToken: secrets[6],
      daUserToken: secrets[7],
      __ow_headers: {
        authorization: `Bearer ${secrets[8]}`,
        'x-gw-ims-org-id': '12345@AdobeOrg'
      }
    }
    const logged = utils.stringParameters(raw)
    for (const s of secrets) {
      expect(logged).not.toContain(s)
    }
    expect(logged).toContain('/content/dam/acme')
    expect(logged).toContain('12345@AdobeOrg')
  })

  test('SEC-08: restricted template-linked DAM assets outside campaign folder are blocked at preflight, start (even with preflightOverride), worker, and HTML5 DA', async () => {
    const author = 'https://author-p100-e200.adobeaemcloud.com'
    const folder = '/content/dam/acme/camp'
    const secretPath = '/content/dam/restricted/secret.jpg'
    const tplBinary = Buffer.from(`XMP ${author}${secretPath} END`, 'latin1')
    const entity = (name) => ({ properties: { name }, class: ['asset'] })
    const downloads = []

    global.fetch = jest.fn(async (url, opts = {}) => {
      url = String(url)
      const ok = (body) => ({
        ok: true,
        status: 200,
        json: async () => body,
        text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
        arrayBuffer: async () => (Buffer.isBuffer(body) ? body : Buffer.from(String(body)))
      })
      // Caller has access to campaign folder, but NOT to /content/dam/restricted/secret.jpg
      if (opts.method === 'HEAD' && url.includes('/api/assets/acme/camp.json')) return { ok: true, status: 200 }
      if (opts.method === 'HEAD' && url.endsWith(secretPath)) return { ok: false, status: 403 }
      if (url.startsWith(`${author}/api/assets/acme/camp.json`)) {
        return ok({ entities: ['template.indd', 'variations.csv', 'pagemap.csv'].map(entity) })
      }
      if (url.startsWith(`${author}/api/assets/`)) return { ok: false, status: 404 }
      if (url === `${author}${folder}/template.indd`) return ok(tplBinary)
      if (url === `${author}${folder}/variations.csv`) return ok('outputFileName,hero\nr1,secret.jpg\n')
      if (url === `${author}${folder}/pagemap.csv`) return ok('pagenumber,pagename\n1,WEB\n')
      if (url === `${author}${secretPath}`) {
        downloads.push(url)
        return ok('SECRET-BYTES')
      }
      return { ok: false, status: 404 }
    })

    const baseParams = {
      folder,
      template: 'template.indd',
      AEM_DEV_TOKEN: 'svc-token',
      AEM_AUTHOR_URL: author,
      __ow_headers: { authorization: 'Bearer user-token' }
    }

    // 1. Stage-1 preflight flags IMG_ACCESS_DENIED and sets ok: false
    const pf = await inspectInputs(baseParams)
    expect(pf.ok).toBe(false)
    expect(pf.deniedLinkedAssets).toEqual([{ name: 'secret.jpg', damPath: secretPath }])
    expect(pf.findings.some((f) => f.code === 'IMG_ACCESS_DENIED')).toBe(true)

    // 2. Start action returns 403 even with preflightOverride=1
    const started = await startAction({ ...baseParams, preflightOverride: '1' })
    expect(started.error.statusCode).toBe(403)
    expect(started.error.body.error).toMatch(/template-linked asset/i)

    // 3. Worker refuses to fetch unverified external template-linked asset (TOCTOU protection)
    const workerRes = await processBatch(baseParams, { stateKey: 'idapi-job-x', allowedLinkedAssets: [] }, null)
    expect(workerRes.error.statusCode).toBe(500)
    expect(workerRes.error.body.error).toMatch(/access denied for template-linked asset/i)
    expect(downloads).toEqual([])

    // 4. HTML5 publishHtml5 rejects arbitrary /content/dam/... CSV cells not in verified imageSource
    const assetIds = []
    const html5Res = await publishHtml5({
      cfg: { org: 'o', site: 's', root: '', ref: 'main', previewOrigin: 'https://main--s--o.aem.page', text: {} },
      daToken: 'da-tok',
      author,
      aemToken: 'svc-token',
      folder,
      campaign: 'camp',
      template: 'template.indd',
      manifest: {},
      pagemapText: 'pagenumber,pagename,html5\n1,WEB,yes\n',
      csvText: `outputFileName,hero\nr1,${secretPath}\n`,
      slices: new Map(),
      imageSource: new Map(),
      deps: { assetId: async (p) => { assetIds.push(p); return 'urn:aaid:aem:1' }, fetchBuf: async () => Buffer.alloc(0) }
    })
    expect(assetIds).toEqual([])
    expect(html5Res.warnings.some((w) => w.code === 'HTML5_ASSET_NOT_DELIVERABLE')).toBe(true)
  })

  test('SEC-09: IMS, InDesign, Photoshop, and writeback endpoints enforce strict Adobe HTTPS allowlists', async () => {
    expect(isTrustedImsEndpoint('https://ims-na1.adobelogin.com/ims/token/v3')).toBe(true)
    expect(isTrustedImsEndpoint('https://ims-na1-stg1.adobelogin.com/ims/token/v3')).toBe(true)
    for (const bad of [
      'http://ims-na1.adobelogin.com/ims/token/v3',
      'https://attacker.example.com/ims/token/v3',
      'https://ims-na1.adobelogin.com.evil.com/ims/token/v3',
      'https://ims-na1.adobelogin.com/other'
    ]) {
      expect(isTrustedImsEndpoint(bad)).toBe(false)
    }

    expect(isTrustedIndesignUrl('https://indesign.adobe.io/v3/execute')).toBe(true)
    expect(isTrustedIndesignUrl('https://indesign-stage.adobe.io/v3/remap-links')).toBe(true)
    for (const bad of [
      'http://indesign.adobe.io/v3/execute',
      'https://evil.example.com/v3/execute',
      'https://indesign.adobe.io.evil.com/v3/execute'
    ]) {
      expect(isTrustedIndesignUrl(bad)).toBe(false)
    }

    expect(isTrustedPhotoshopUrl('https://photoshop-api.adobe.io/v2/create-composite')).toBe(true)
    expect(isTrustedPhotoshopUrl('https://image.adobe.io/pie/psdService/status')).toBe(true)
    for (const bad of [
      'http://photoshop-api.adobe.io/v2/create-composite',
      'https://evil.example.com/v2/create-composite',
      'https://photoshop-api.adobe.io.evil.com/v2'
    ]) {
      expect(isTrustedPhotoshopUrl(bad)).toBe(false)
    }

    // Attacker-supplied IMS_ENDPOINT cannot exfiltrate AEM OAuth S2S secrets
    await expect(aemContext({
      AEM_AUTHOR_URL: 'https://author-p100-e200.adobeaemcloud.com',
      AEM_OAUTH_CLIENT_ID: 'cid',
      AEM_OAUTH_CLIENT_SECRET: 'csec',
      IMS_ENDPOINT: 'https://attacker.example.com/steal'
    })).rejects.toThrow(/trusted Adobe IMS/i)
    expect(global.fetch).not.toHaveBeenCalled()

    // Untrusted INDESIGN_EXECUTE_URL is rejected before any token is sent
    await expect(resolveExecuteUrl({ INDESIGN_EXECUTE_URL: 'https://attacker.example.com/v3/execute' }, 'tok', null))
      .rejects.toThrow(/trusted Adobe InDesign API/i)
  })

  test('SEC-10: ALLOWED_DA_ORGS and ALLOWED_GITHUB_REPOS enforce optional DA/EDS and GitHub dispatch allowlists', async () => {
    expect(utils.isAllowedDaOrg('my-brand', { ALLOWED_DA_ORGS: 'my-brand,other-org' })).toBe(true)
    expect(utils.isAllowedDaOrg('evil-org', { ALLOWED_DA_ORGS: 'my-brand,other-org' })).toBe(false)
    expect(utils.isAllowedGithubRepo('adobe/banner-ads', { ALLOWED_GITHUB_REPOS: 'adobe/*' })).toBe(true)
    expect(utils.isAllowedGithubRepo('adobe/banner-ads', { ALLOWED_GITHUB_REPOS: 'adobe/banner-ads' })).toBe(true)
    expect(utils.isAllowedGithubRepo('attacker/evil-repo', { ALLOWED_GITHUB_REPOS: 'adobe/*' })).toBe(false)

    // saveSite rejects unauthorized DA org with 403 before touching DA or AEM
    const saveRes = await startAction({
      folder: '/content/dam/acme/camp',
      saveSite: '1',
      org: 'evil-org',
      site: 'banner-ads',
      ALLOWED_DA_ORGS: 'approved-org',
      AEM_DEV_TOKEN: 'svc',
      AEM_AUTHOR_URL: 'https://author-p100-e200.adobeaemcloud.com',
      __ow_headers: { authorization: 'Bearer user-tok' }
    })
    expect(saveRes.error.statusCode).toBe(403)
    expect(global.fetch).not.toHaveBeenCalled()
  })
})
