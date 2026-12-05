#!/usr/bin/env node
'use strict'

const { lstatSync, readdirSync } = require('node:fs')
const { join } = require('node:path')
const { parseArgs } = require('node:util')
const { getRawHeader } = require('@electron/asar')
const { DEFAULT_DIST_ROOT, getPackagedTargets } = require('./packaged-targets.cjs')

const MAC_LOCALES = 'ar de en en_GB es fr id it ja ko pt_BR pt_PT ru tr zh_CN zh_TW'.split(' ')
const PAK_LOCALES = 'ar de en-US en-GB es fr id it ja ko pt-BR pt-PT ru tr zh-CN zh-TW'.split(' ')
const GENDERED_LOCALE = /_(?:MASCULINE|FEMININE|NEUTER)\.lproj$/
const PRUNED_PACKAGE =
  /(?:^|\/)node_modules\/(?:d3(?:-[^/]+)?|dagre-d3-es|dompurify|delaunator|internmap|robust-predicates|layout-base|cose-base|khroma|@upsetjs\/venn\.js|imsc|localforage|mux-embed|parse5|oniguruma-to-es|oniguruma-parser|regex|regex-recursion|regex-utilities|react-i18next|i18next|lodash-es)(?:\/|$)/
const BASH_SOURCE = /(?:^|\/)node_modules\/tree-sitter-bash\/src\/.*\.[ch]$/
const COLD_GRAMMAR = /(?:^|\/)(?:emacs-lisp|wolfram|vue-vine|angular-ts)(?:[.-]|$)/
const RENDERER_ASSETS = 'out/renderer/assets/'
const MAX_LOCALES = 20
const MAX_RENDERER_ASSETS = 100

/** Walk the ASAR header with portable separators, including unpacked entries. */
function* archiveEntries(node, prefix = '') {
  for (const [name, entry] of Object.entries(node.files ?? {})) {
    const path = prefix ? `${prefix}/${name}` : name
    yield { path, directory: Boolean(entry.files) }
    yield* archiveEntries(entry, path)
  }
}

/** Require all shipped locales and reject known unused variants and excessive locale counts. */
function verifyLocales(directory, languages, extension, optional = false) {
  const locales = readdirSync(directory).filter((name) => name.endsWith(extension))
  if (optional && !locales.length) {
    return 0
  }
  const expected = languages.map((name) => `${name}${extension}`)
  const missing = expected.filter((name) => !locales.includes(name))
  const leaked = locales.filter(
    (name) => name === `af${extension}` || name === `hi${extension}` || GENDERED_LOCALE.test(name)
  )
  if (missing.length || leaked.length || locales.length > MAX_LOCALES) {
    throw new Error(
      `${directory}: found ${locales.length} locales (maximum ${MAX_LOCALES}), missing [${missing.join(', ')}], unexpected [${leaked.join(', ')}]`
    )
  }
  return locales.length
}

/** Inspect Chromium's locale resources and any app-level macOS localizations. */
function verifyTargetLocales({ app, resources, electronPlatform }) {
  if (electronPlatform !== 'darwin') {
    return [verifyLocales(join(app, 'locales'), PAK_LOCALES, '.pak')]
  }
  const frameworkResources = join(
    app,
    'Frameworks',
    'Electron Framework.framework',
    'Versions',
    'A',
    'Resources'
  )
  return [
    verifyLocales(frameworkResources, MAC_LOCALES, '.lproj'),
    verifyLocales(resources, MAC_LOCALES, '.lproj', true)
  ].filter(Boolean)
}

/** Reject source, duplicated tools, and discarded renderer dependencies in the shipped archive. */
function verifyArchive(resources) {
  const { header } = getRawHeader(join(resources, 'app.asar'))
  let rendererAssets = 0
  let files = 0
  for (const { path, directory } of archiveEntries(header)) {
    if (
      path === 'resources' ||
      path.startsWith('resources/') ||
      path.includes('/zod/src/') ||
      path.endsWith('/zod/src') ||
      path.endsWith('/pi-web-fetch-demo.mp4') ||
      path === 'pi-web-fetch-demo.mp4' ||
      BASH_SOURCE.test(path) ||
      PRUNED_PACKAGE.test(path)
    ) {
      throw new Error(`Unexpected app.asar payload: ${path}`)
    }
    if (directory) {
      continue
    }
    files += 1
    if (path.startsWith(RENDERER_ASSETS)) {
      if (path.endsWith('.map') || path.endsWith('.wasm') || COLD_GRAMMAR.test(path)) {
        throw new Error(`Unexpected renderer asset: ${path}`)
      }
      rendererAssets += 1
    }
  }
  if (rendererAssets < 1 || rendererAssets > MAX_RENDERER_ASSETS) {
    throw new Error(`Found ${rendererAssets} renderer assets (expected 1–${MAX_RENDERER_ASSETS})`)
  }
  return { files, rendererAssets }
}

/** Check the final installer payload using only file listings and the ASAR header. */
function assertPackagedPayload(target) {
  const node = join(target.resources, 'resources', 'node')
  if (lstatSync(node, { throwIfNoEntry: false })) {
    throw new Error(`Standalone Node unexpectedly shipped in ${node}`)
  }
  const { files, rendererAssets } = verifyArchive(target.resources)
  return { files, rendererAssets, localeCounts: verifyTargetLocales(target) }
}

/** Check every release target unless the caller selects a single architecture. */
function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { platform: { type: 'string' }, arch: { type: 'string' } }
  })
  if (positionals.length > 1 || !values.platform) {
    throw new Error(
      'Usage: node check-packaged-payload.cjs [distRoot] --platform macos|windows|linux [--arch x64|arm64]'
    )
  }
  const targets = getPackagedTargets(
    positionals[0] ?? DEFAULT_DIST_ROOT,
    values.platform,
    values.arch
  )
  for (const target of targets) {
    const { files, rendererAssets, localeCounts } = assertPackagedPayload(target)
    const [electronLocales, appLocales] = localeCounts
    const locales = appLocales
      ? `${electronLocales} locales in Electron, ${appLocales} in app`
      : `${electronLocales} locales`
    process.stdout.write(
      `${target.directory}: ${locales}, ${rendererAssets} renderer assets, ${files} ASAR files\n`
    )
  }
}

module.exports = { assertPackagedPayload }

if (require.main === module) {
  try {
    main()
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : error}\n`)
    process.exitCode = 1
  }
}
