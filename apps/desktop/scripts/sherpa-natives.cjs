'use strict'

const { existsSync, readdirSync } = require('node:fs')
const { basename, join } = require('node:path')
const { getRawHeader, listPackage } = require('@electron/asar')

const ARCH_NAMES = {
  0: 'ia32',
  1: 'x64',
  2: 'armv7l',
  3: 'arm64',
  4: 'universal'
}

/**
 * @param {string | number} arch
 * @returns {string}
 */
const toArchName = (arch) => {
  if (typeof arch === 'string') {
    return arch
  }
  return ARCH_NAMES[arch] ?? String(arch)
}

const SHERPA_NATIVE_PACKAGE = /^sherpa-onnx-(?:darwin|linux|win)-/

/** Locate the resources directory for an electron-builder output. */
const resolvePackagedResources = ({ appOutDir, electronPlatformName }) => {
  if (electronPlatformName !== 'darwin') {
    return join(appOutDir, 'resources')
  }
  const app = readdirSync(appOutDir).find((entry) => entry.endsWith('.app'))
  if (!app) {
    throw new Error(`Missing app bundle in ${appOutDir}`)
  }
  return join(appOutDir, app, 'Contents', 'Resources')
}

/** Require the packed JavaScript wrapper and reject all bundled Sherpa native packages. */
const assertPackagedSherpa = (resourcesDir) => {
  const archive = join(resourcesDir, 'app.asar')
  const { header } = getRawHeader(archive)
  const packages = header.files.node_modules?.files ?? {}
  const wrapper = packages['sherpa-onnx-node']?.files?.['package.json']
  if (!wrapper || wrapper.unpacked) {
    throw new Error(`Missing packed sherpa-onnx-node/package.json in ${archive}`)
  }

  const unpacked = join(resourcesDir, 'app.asar.unpacked', 'node_modules')
  const entries = [
    ...listPackage(archive),
    ...(existsSync(unpacked) ? readdirSync(unpacked, { recursive: true }) : [])
  ]
  const bundled = [
    ...new Set(
      entries.map((entry) => basename(entry)).filter((name) => SHERPA_NATIVE_PACKAGE.test(name))
    )
  ]
  if (bundled.length > 0) {
    throw new Error(`Unexpected bundled Sherpa natives: ${bundled.join(', ')}`)
  }
}

module.exports = { assertPackagedSherpa, resolvePackagedResources, toArchName }
