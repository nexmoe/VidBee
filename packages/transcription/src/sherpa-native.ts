import { readFileSync, statSync } from 'node:fs'
import { createRequire, Module } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { preferChinaMirrors } from './download-mirrors'

const require = createRequire(import.meta.url)

const SHERPA_NATIVE_INTEGRITY: Readonly<Partial<Record<string, string>>> = {
  'sherpa-onnx-darwin-arm64@1.13.8':
    'sha512-FPNgJMgnWVl/KhRTIhG3KL3A4Om63Rn4YKXc9/uHY7SzLcvqLJLc/h7UBWJwduXvv7K18t5NpxHR6XgXn4sjWw==',
  'sherpa-onnx-darwin-x64@1.13.8':
    'sha512-7BLRpjM6w4f9W46/nmkmq8lEKUayhebvcpslCVQ+6QN2uReYlZEMDZlSpXMjme+hUFrPfRz8P3UNq8ep/4d19g==',
  'sherpa-onnx-linux-arm64@1.13.8':
    'sha512-Tlg7a70b/Wge3OF8IgTHF9jhSVCsLyKQKhwc4BsJ5A+dL/SrFtGBjzuHp4XeLhiiOT7afCxX5PdSn/D4c8Lnuw==',
  'sherpa-onnx-linux-x64@1.13.8':
    'sha512-6plnhjagsSeTntCgnlag86hWbs/uZE9Crms1LgOb68/1nKsIQjMd+WG519m+aPwT6TrsBOiEMzrx41t8sL5L5g==',
  'sherpa-onnx-win-x64@1.13.8':
    'sha512-oZF1c9VPOKtMwn83Bboc5XSWL+76BRoyB3eUuVnCknBKxwSULZU2Foia9VHWzU+n4I12rPsP6z6H9Rp1hD9o8g==',
  'sherpa-onnx-win-ia32@1.13.8':
    'sha512-H0Ojln9hfvM+pxWqW0cnjB/XK8/JPq4/k0IWu2JpY5Z458M3zv+XC3Hu+wmot3AoH/K1Bgt23n/tTKtPV9x8qg=='
}

const GLOBAL_REGISTRY = 'https://registry.npmjs.org'
const CHINA_REGISTRY = 'https://registry.npmmirror.com'
const REQUIRED_LIBRARIES: Partial<Record<NodeJS.Platform, readonly string[]>> = {
  darwin: ['libonnxruntime.dylib', 'libsherpa-onnx-c-api.dylib', 'libsherpa-onnx-cxx-api.dylib'],
  linux: ['libonnxruntime.so', 'libsherpa-onnx-c-api.so', 'libsherpa-onnx-cxx-api.so'],
  win32: [
    'onnxruntime.dll',
    'onnxruntime_providers_shared.dll',
    'sherpa-onnx-c-api.dll',
    'sherpa-onnx-cxx-api.dll'
  ]
}

export interface SherpaLibraryOptions {
  modelsDir?: string
  nativeDir?: string
}

/** Return the npm package name for a Node platform and architecture. */
export function sherpaNativePackageName(platform = process.platform, arch = process.arch): string {
  return `sherpa-onnx-${platform === 'win32' ? 'win' : platform}-${arch}`
}

/** Read the wrapper version without importing any native code. */
export function sherpaNodeVersion(): string {
  return (require('sherpa-onnx-node/package.json') as { version: string }).version
}

/** Resolve the pinned artifact for the wrapper version and target platform. */
export function sherpaNativeArtifact(platform = process.platform, arch = process.arch) {
  const name = sherpaNativePackageName(platform, arch)
  const version = sherpaNodeVersion()
  const id = `${name}@${version}`
  return { name, version, id, integrity: SHERPA_NATIVE_INTEGRITY[id] }
}

/** Return registry tarball URLs in the user's preferred mirror order. */
export function sherpaNativeUrls(
  { name, version }: Pick<ReturnType<typeof sherpaNativeArtifact>, 'name' | 'version'>,
  preferChina = preferChinaMirrors(),
  registry = process.env.VIDBEE_SHERPA_NATIVE_REGISTRY
): string[] {
  const bases = registry
    ? [registry]
    : preferChina
      ? [CHINA_REGISTRY, GLOBAL_REGISTRY]
      : [GLOBAL_REGISTRY, CHINA_REGISTRY]
  return bases.map((base) => `${base.replace(/\/+$/, '')}/${name}/-/${name}-${version}.tgz`)
}

/** Return the shared cache path for the current wrapper and target. */
export function sherpaNativeCacheDir(modelsDir: string): string {
  return resolve(modelsDir, 'native', sherpaNativeArtifact().id)
}

/** Check package identity and every required native file before loading or publishing. */
export function isSherpaLibraryDir(directory: string): boolean {
  const libraries = REQUIRED_LIBRARIES[process.platform]
  if (!libraries) {
    return false
  }
  try {
    const { name, version } = sherpaNativeArtifact()
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
    return (
      manifest.name === name &&
      manifest.version === version &&
      ['sherpa-onnx.node', ...libraries].every((file) => {
        const stat = statSync(join(directory, file))
        return stat.isFile() && stat.size > 0
      })
    )
  } catch {
    return false
  }
}

/** Find a compatible override, downloaded package, or installed development package. */
export function resolveSherpaLibraryDir(opts: SherpaLibraryOptions = {}): string | null {
  for (const candidate of [
    opts.nativeDir,
    process.env.VIDBEE_SHERPA_NATIVE_DIR,
    opts.modelsDir && sherpaNativeCacheDir(opts.modelsDir)
  ]) {
    if (candidate && isSherpaLibraryDir(candidate)) {
      return resolve(candidate)
    }
  }
  if (process.env.VIDBEE_SHERPA_IGNORE_BUNDLED === '1') {
    return null
  }

  const name = sherpaNativePackageName()
  const packageJson = 'sherpa-onnx-node/package.json'
  const sibling = resolve(dirname(require.resolve(packageJson)), '..', name)
  if (isSherpaLibraryDir(sibling)) {
    return sibling
  }
  try {
    const installed = dirname(require.resolve(`${name}/package.json`))
    return isSherpaLibraryDir(installed) ? installed : null
  } catch {
    return null
  }
}

/** Load the native binding and supply it to every CommonJS wrapper via its addon cache entry. */
export function loadSherpaAddon(opts?: SherpaLibraryOptions): unknown {
  const directory = resolveSherpaLibraryDir(opts)
  if (!directory) {
    throw new Error(`Sherpa native runtime is unavailable: ${sherpaNativeArtifact().id}`)
  }
  const addonPath = require.resolve('sherpa-onnx-node/addon.js')
  const binding = require(join(directory, 'sherpa-onnx.node'))
  const cached = require.cache[addonPath]
  if (!cached || cached.exports !== binding) {
    const addon = new Module(addonPath)
    addon.filename = addonPath
    addon.exports = binding
    addon.loaded = true
    require.cache[addonPath] = addon
  }
  return require('sherpa-onnx-node')
}
