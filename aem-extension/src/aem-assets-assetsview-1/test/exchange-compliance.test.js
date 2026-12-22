/*
 * Layer 1: Adobe Exchange, DD Utils Service, EQP & Trivy/YARA Readiness Gate (PKG-01 .. PKG-13)
 *
 * Automatically verifies that app.config.yaml, ext.config.yaml, package.json,
 * package-lock.json, extension-manifest.json, env.dist / .env.example, README.md,
 * bundled ExtendScript files, CI/CD workflows, and dist/app.zip meet Adobe Exchange
 * Developer Distribution, EQP, and DEVPLT-803 security review requirements.
 *
 * Designed to run both inside the git monorepo and inside a standalone extracted
 * dist/app.zip archive (where dotfiles, .git, and parent repo directories do not exist).
 */

const crypto = require('crypto')
const cp = require('child_process')
const fs = require('fs')
const moduleBuiltin = require('module')
const path = require('path')
const yaml = require('js-yaml')

const EXT_ROOT = path.resolve(__dirname, '../../..')
const REPO_ROOT = path.resolve(EXT_ROOT, '..')
const ACTIONS_DIR = path.resolve(__dirname, '../actions')
const WEB_SRC_DIR = path.resolve(__dirname, '../web-src')
const TEST_DIR = __dirname
const HOOKS_DIR = path.join(EXT_ROOT, 'hooks')

const readYaml = (relPath) => yaml.load(fs.readFileSync(path.join(EXT_ROOT, relPath), 'utf8'))

// Base64-encoded forbidden internal identifiers/paths so this test file itself
// never carries plaintext internal tokens when scanned inside dist/app.zip.
const FORBIDDEN_B64 = [
  'Mzc0dGFuYmFkZ2Vy',
  'NzY3MjUx',
  'NEE2MDNCQzA2MUUxOTExMzBBNDk1RkVG',
  'cDU5NjAy',
  'ZTUyMDI0NA==',
  'MjkyOGY1NzBhMGRlNGYzZWJjN2RjYjhhMjliYWEzZmU=',
  'MTI3NzFkYzAzZDkwYWU1MWE3Zjc1YzBiN2QyZGRjYzY=',
  'cG5hbWFkb2Jlc3RvcmFnZQ==',
  'L1VzZXJzL3BuYW0vU2FuZGJveA==',
  'cG5hbS1mZnMtYXBp',
  'aGlsdG9uLWhndg==',
  'aGd2LXRlbXBsYXRl',
  'VW5pdGVkIFN1bW1lci5pbmRk'
]
const FORBIDDEN_RE = new RegExp(
  FORBIDDEN_B64.map((b) => Buffer.from(b, 'base64').toString('utf8').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
  'i'
)

function walkFiles (dir, filterFn = () => true, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', '.parcel-cache', 'coverage'].includes(ent.name)) continue
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) walkFiles(full, filterFn, out)
    else if (ent.isFile() && filterFn(full, ent.name)) out.push(full)
  }
  return out
}

function walkJsFiles (dir, out = []) {
  return walkFiles(dir, (_full, name) => name.endsWith('.js'), out)
}

function parseEnvKeys (filePath) {
  return fs.readFileSync(filePath, 'utf8')
    .split('\n')
    .map((l) => l.match(/^([A-Za-z_][A-Za-z0-9_]*)=/))
    .filter(Boolean)
    .map((m) => m[1])
}

function semverGte (actual, minRequired) {
  const parse = (v) => String(v || '0.0.0').replace(/^[^0-9]*/, '').split(/[-+]/)[0].split('.').map(Number)
  const [aMaj, aMin = 0, aPat = 0] = parse(actual)
  const [bMaj, bMin = 0, bPat = 0] = parse(minRequired)
  if (aMaj !== bMaj) return aMaj > bMaj
  if (aMin !== bMin) return aMin > bMin
  return aPat >= bPat
}

describe('Layer 1: Package, Schema & Repo Hygiene Gate', () => {
  test('PKG-01: app.config.yaml and ext.config.yaml conform to App Builder Exchange schema', () => {
    const appCfg = readYaml('app.config.yaml')
    expect(Array.isArray(appCfg.productDependencies)).toBe(true)
    expect(appCfg.productDependencies.length).toBeGreaterThanOrEqual(1)
    for (const dep of appCfg.productDependencies) {
      expect(typeof dep.code).toBe('string')
      expect(dep.minVersion).toMatch(/^\d+\.\d+\.\d+$/)
      expect(dep.maxVersion).toMatch(/^\d+\.\d+\.\d+$/)
    }

    expect(appCfg.configSchema).toBeDefined()
    expect(typeof appCfg.configSchema.title).toBe('string')
    expect(Array.isArray(appCfg.configSchema.properties)).toBe(true)
    expect(appCfg.configSchema.properties.length).toBeGreaterThanOrEqual(10)

    for (const prop of appCfg.configSchema.properties) {
      expect(prop.envKey).toMatch(/^[A-Za-z_][A-Za-z0-9_]*$/)
      expect(['string', 'boolean']).toContain(prop.type)
      expect(typeof prop.title).toBe('string')
      expect(typeof prop.description).toBe('string')
    }

    const extCfg = readYaml('src/aem-assets-assetsview-1/ext.config.yaml')
    const actions = extCfg.runtimeManifest.packages['aem-assets-assetsview-1'].actions
    for (const [name, act] of Object.entries(actions)) {
      expect(act.runtime).toBe('nodejs:22')
      expect(act.annotations && act.annotations.final).toBe(true)
      expect(fs.existsSync(path.join(EXT_ROOT, 'src/aem-assets-assetsview-1', act.function))).toBe(true)
      expect(name).toBeTruthy()
    }
  })

  test('PKG-02: every secret/token/credential in configSchema is marked secret: true', () => {
    const appCfg = readYaml('app.config.yaml')
    const secretRe = /SECRET|TOKEN|SC_JSON|PASSWORD|PRIVATE_KEY/i
    const secretProps = appCfg.configSchema.properties.filter((p) => secretRe.test(p.envKey))
    expect(secretProps.length).toBeGreaterThanOrEqual(5)
    for (const p of secretProps) {
      expect(p.secret).toBe(true)
    }
  })

  test('PKG-03: zero hardcoded internal namespace, org ID, customer brand, or developer path leaks', () => {
    const filesToScan = fs.existsSync(path.join(REPO_ROOT, '.git'))
      ? cp.execSync('git ls-files', { cwd: REPO_ROOT, encoding: 'utf8' })
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((rel) => ({ label: rel, full: path.join(REPO_ROOT, rel) }))
      : walkFiles(EXT_ROOT, (full) => {
        const rel = path.relative(EXT_ROOT, full)
        return !rel.startsWith('.') && rel !== 'src/aem-assets-assetsview-1/web-src/src/config.json'
      }).map((full) => ({ label: path.relative(EXT_ROOT, full), full }))

    const leaks = []
    for (const { label, full } of filesToScan) {
      if (/\.(png|jpe?g|gif|indd|psd|pdf|otf|ttf|zip)$/i.test(label)) continue
      if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) continue
      const text = fs.readFileSync(full, 'utf8')
      const m = FORBIDDEN_RE.exec(text)
      if (m) leaks.push(`${label}: matched "${m[0]}"`)
    }
    expect(leaks).toEqual([])
  })

  test('PKG-04: npm-check parity — every imported package across actions/, hooks/, web-src/, and test/ is declared in package.json and no unused bloat dependencies remain', () => {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package.json'), 'utf8'))
    const prodDeps = new Set(Object.keys(pkgJson.dependencies || {}))
    const allDeps = new Set([...prodDeps, ...Object.keys(pkgJson.devDependencies || {})])
    const builtins = new Set(moduleBuiltin.builtinModules.map((b) => b.replace(/^node:/, '')))

    const parseImports = (src) => {
      const specs = []
      const re = /(?:^|\s)require\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/gm
      let m
      while ((m = re.exec(src))) {
        const spec = (m[1] || m[2]).replace(/^node:/, '')
        if (spec.startsWith('.') || spec.startsWith('/')) continue
        const pkgName = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
        if (!builtins.has(pkgName)) specs.push(pkgName)
      }
      return specs
    }

    const undeclaredProd = []
    for (const file of [...walkJsFiles(ACTIONS_DIR), ...walkJsFiles(HOOKS_DIR)]) {
      for (const pkgName of parseImports(fs.readFileSync(file, 'utf8'))) {
        if (!prodDeps.has(pkgName)) {
          undeclaredProd.push(`${path.relative(EXT_ROOT, file)} -> ${pkgName}`)
        }
      }
    }
    expect(undeclaredProd).toEqual([])

    const undeclaredAny = []
    for (const file of [...walkJsFiles(WEB_SRC_DIR), ...walkJsFiles(TEST_DIR)]) {
      for (const pkgName of parseImports(fs.readFileSync(file, 'utf8'))) {
        if (!allDeps.has(pkgName)) {
          undeclaredAny.push(`${path.relative(EXT_ROOT, file)} -> ${pkgName}`)
        }
      }
    }
    expect(undeclaredAny).toEqual([])

    for (const unused of ['@adobe/exc-app', '@react-spectrum/list', '@spectrum-icons/workflow', 'node-html-parser', 'react-router-dom']) {
      expect(prodDeps.has(unused)).toBe(false)
    }
  })

  test('PKG-05: bundled ExtendScript files in actions/ are valid and match root scripts/ byte-for-byte when in monorepo', () => {
    const mismatches = []
    for (const name of ['generate_variations.jsx', 'brand_lib.jsx']) {
      const actionPath = path.join(ACTIONS_DIR, 'generate-idapi-banners/scripts', name)
      if (!fs.existsSync(actionPath)) {
        mismatches.push(`missing ${actionPath}`)
        continue
      }
      const actionBuf = fs.readFileSync(actionPath)
      if (actionBuf.length < 1000) mismatches.push(`${name}: unexpectedly small (${actionBuf.length}B)`)

      const rootPath = path.join(REPO_ROOT, 'scripts', name)
      if (fs.existsSync(rootPath)) {
        const rootBuf = fs.readFileSync(rootPath)
        const h1 = crypto.createHash('sha256').update(rootBuf).digest('hex')
        const h2 = crypto.createHash('sha256').update(actionBuf).digest('hex')
        if (h1 !== h2) mismatches.push(`${name}: hash mismatch (${h1} vs ${h2})`)
      }
    }
    expect(mismatches).toEqual([])
  })

  test('PKG-06: worker action is non-web, 2048 MB, concurrency 1, and final: true', () => {
    const extCfg = readYaml('src/aem-assets-assetsview-1/ext.config.yaml')
    const worker = extCfg.runtimeManifest.packages['aem-assets-assetsview-1'].actions['generate-idapi-banners-worker']
    expect(String(worker.web)).toBe('no')
    expect(worker.limits.memorySize).toBe(2048)
    expect(worker.limits.concurrency).toBe(1)
    expect(worker.limits.timeout).toBe(600000)
    expect(worker.annotations.final).toBe(true)
  })

  test('PKG-07: 1:1 configuration parity across app.config.yaml configSchema, ext.config.yaml inputs, env.dist, and documentation', () => {
    const appCfg = readYaml('app.config.yaml')
    const extCfg = readYaml('src/aem-assets-assetsview-1/ext.config.yaml')
    const schemaKeys = new Set(appCfg.configSchema.properties.map((p) => p.envKey))

    const actionEnvRefs = new Set()
    const actions = extCfg.runtimeManifest.packages['aem-assets-assetsview-1'].actions
    for (const act of Object.values(actions)) {
      for (const val of Object.values(act.inputs || {})) {
        const m = /^\$([A-Za-z_][A-Za-z0-9_]*)$/.exec(String(val || '').trim())
        if (m) actionEnvRefs.add(m[1])
      }
    }
    expect([...actionEnvRefs].sort()).toEqual([...schemaKeys].sort())

    // env.dist (packaged inside app.zip) and optional .env.example/.env.dist must define all schema keys
    const envFiles = ['env.dist', '.env.example', '.env.dist']
      .map((rel) => ({ rel, full: path.join(EXT_ROOT, rel) }))
      .filter((f) => fs.existsSync(f.full))
    expect(envFiles.length).toBeGreaterThanOrEqual(1)

    const missingInEnv = []
    for (const { rel, full } of envFiles) {
      const keys = new Set(parseEnvKeys(full))
      for (const k of schemaKeys) {
        if (!keys.has(k)) missingInEnv.push(`${rel} missing ${k}`)
      }
    }
    expect(missingInEnv).toEqual([])

    const readmeText = fs.readFileSync(path.join(EXT_ROOT, 'README.md'), 'utf8')
    const adminGuidePath = path.join(REPO_ROOT, 'docs/EXCHANGE-ADMIN-GUIDE.md')
    const guideText = fs.existsSync(adminGuidePath) ? fs.readFileSync(adminGuidePath, 'utf8') : readmeText
    for (const k of schemaKeys) {
      expect(readmeText).toContain(`\`${k}\``)
      expect(guideText).toContain(`\`${k}\``)
    }
  })

  test('PKG-08: dd-utils-service version & metadata sync across package.json, package-lock.json, and extension-manifest.json', () => {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package.json'), 'utf8'))
    const lockJson = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package-lock.json'), 'utf8'))
    const extManifest = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'extension-manifest.json'), 'utf8'))

    expect(pkgJson.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(lockJson.version).toBe(pkgJson.version)
    expect(extManifest.version).toBe(pkgJson.version)

    expect(pkgJson.name).toBe('aem-banner-automation')
    expect(typeof pkgJson.description).toBe('string')
    expect(pkgJson.description.length).toBeGreaterThan(20)
    expect(typeof pkgJson.author).toBe('string')
    expect(pkgJson.author.length).toBeGreaterThan(5)
    expect(pkgJson.author).not.toBe('Adobe')
  })

  test('PKG-09: aem-extension/README.md is free of starter-kit boilerplate and broken/escaping relative links', () => {
    const readme = fs.readFileSync(path.join(EXT_ROOT, 'README.md'), 'utf8')
    expect(readme).not.toMatch(/Welcome to my Adobe I\/O Application/i)
    expect(readme).not.toMatch(/YOUR CUSTOM ROUTES SHOULD BE HERE/i)

    const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g
    let m
    const badLinks = []
    while ((m = linkRe.exec(readme))) {
      const target = m[1].trim().split('#')[0]
      if (!target || /^https?:\/\/|^mailto:/i.test(target)) continue
      if (target.startsWith('..') || !fs.existsSync(path.join(EXT_ROOT, target))) {
        badLinks.push(m[1])
      }
    }
    expect(badLinks).toEqual([])
  })

  test('PKG-10: Trivy / npm audit supply-chain CVE gate on package-lock.json', () => {
    const lock = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package-lock.json'), 'utf8'))
    const packages = lock.packages || {}

    expect(packages['node_modules/react-router']).toBeUndefined()
    expect(packages['node_modules/react-router-dom']).toBeUndefined()

    const cveViolations = []
    for (const [pkgPath, meta] of Object.entries(packages)) {
      if (pkgPath.endsWith('node_modules/uuid') && pkgPath.includes('aio-lib-customer-profile')) {
        if (!semverGte(meta.version, '11.1.1')) cveViolations.push(`${pkgPath}@${meta.version} < 11.1.1`)
      }
      if (pkgPath === 'node_modules/@swagger-api/apidom-reference/node_modules/minimatch') {
        if (!semverGte(meta.version, '11.0.1')) cveViolations.push(`${pkgPath}@${meta.version} < 11.0.1`)
      }
      if (pkgPath === 'node_modules/axios' && !semverGte(meta.version, '1.15.1')) {
        cveViolations.push(`axios@${meta.version} < 1.15.1`)
      }
      if (pkgPath === 'node_modules/tar' && !semverGte(meta.version, '7.5.21')) {
        cveViolations.push(`tar@${meta.version} < 7.5.21`)
      }
    }
    expect(cveViolations).toEqual([])
  })

  test('PKG-11: YARA / static security pattern gate across actions/, web-src/, and hooks/', () => {
    const files = [
      ...walkJsFiles(ACTIONS_DIR),
      ...walkJsFiles(WEB_SRC_DIR),
      ...walkJsFiles(HOOKS_DIR)
    ]
    const violations = []
    for (const file of files) {
      const rel = path.relative(EXT_ROOT, file)
      const src = fs.readFileSync(file, 'utf8')

      if (/\beval\s*\(|\bnew\s+Function\s*\(|\brequire\(\s*['"](?:node:)?child_process['"]\s*\)/.test(src)) {
        violations.push(`${rel}: forbidden dynamic code execution or child_process`)
      }

      if (rel.startsWith('src/aem-assets-assetsview-1/web-src/')) {
        const setItems = src.match(/localStorage\.setItem\s*\([^)]+\)/g) || []
        for (const call of setItems) {
          if (/token|secret|auth|bearer|password/i.test(call)) {
            violations.push(`${rel}: localStorage persisting sensitive auth/token: ${call}`)
          }
        }
      }
    }
    expect(violations).toEqual([])
  })

  test('PKG-12: CI/CD workflows and package.json engines align on Node.js 22 LTS', () => {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package.json'), 'utf8'))
    expect(pkgJson.engines && pkgJson.engines.node).toBe('>=22')

    const wfDir = path.join(EXT_ROOT, '.github/workflows')
    const badWorkflows = []
    if (fs.existsSync(wfDir)) {
      for (const name of fs.readdirSync(wfDir).filter((f) => f.endsWith('.yml'))) {
        const wf = yaml.load(fs.readFileSync(path.join(wfDir, name), 'utf8'))
        for (const [jobName, job] of Object.entries(wf.jobs || {})) {
          const versions = job.strategy && job.strategy.matrix && job.strategy.matrix['node-version']
          if (versions && !versions.map(String).includes('22')) {
            badWorkflows.push(`${name}:${jobName} -> ${JSON.stringify(versions)}`)
          }
        }
      }
    }
    expect(badWorkflows).toEqual([])
  })

  test('PKG-13: dist/app.zip archive integrity, deploy.yaml API completeness, and zero dotfile/secret leaks when present', () => {
    const zipPath = path.join(EXT_ROOT, 'dist/app.zip')
    const issues = []
    if (fs.existsSync(zipPath)) {
      const stat = fs.statSync(zipPath)
      if (stat.size <= 10000 || stat.size >= 50 * 1024 * 1024) {
        issues.push(`invalid app.zip size: ${stat.size}`)
      }
      const entries = cp.execSync(`unzip -Z1 "${zipPath}"`, { encoding: 'utf8' })
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)

      for (const reqFile of ['app.config.yaml', 'deploy.yaml', 'package.json', 'extension-manifest.json', 'README.md', 'env.dist']) {
        if (!entries.includes(reqFile)) issues.push(`missing required file in app.zip: ${reqFile}`)
      }

      for (const e of entries) {
        if (/(^|\/)\.(env|aio|DS_Store)|web-src\/src\/config\.json$/i.test(e)) {
          issues.push(`forbidden entry in app.zip: ${e}`)
        }
      }

      const deployYaml = yaml.load(cp.execSync(`unzip -p "${zipPath}" deploy.yaml`, { encoding: 'utf8' }))
      const pkgJson = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package.json'), 'utf8'))
      if ((deployYaml.application && deployYaml.application.id) !== pkgJson.name) {
        issues.push(`deploy.yaml id mismatch: ${deployYaml.application && deployYaml.application.id}`)
      }
      if ((deployYaml.application && deployYaml.application.version) !== pkgJson.version) {
        issues.push(`deploy.yaml version mismatch: ${deployYaml.application && deployYaml.application.version}`)
      }
      if (deployYaml.runtime !== true) issues.push('deploy.yaml runtime is not true')
      const apiCodes = (deployYaml.apis || []).map((a) => a.code)
      for (const reqApi of ['InDesignApiSDK', 'PhotoshopApis']) {
        if (!apiCodes.includes(reqApi)) issues.push(`deploy.yaml missing API code: ${reqApi}`)
      }
    }
    expect(issues).toEqual([])
  })
})
