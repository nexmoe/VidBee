const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { getRawHeader } = require('@electron/asar')
const { normalizePythonFramework } = require('../scripts/ytdlp-framework.cjs')
const {
  assertPackagedSherpa,
  resolvePackagedResources,
  toArchName
} = require('../scripts/sherpa-natives.cjs')

const LIPO_ARCH_BY_ELECTRON_ARCH = {
  arm64: 'arm64',
  x64: 'x86_64'
}

const SIGN_ALWAYS = [
  path.join('yt-dlp_macos', 'yt-dlp_macos'),
  path.join('ffmpeg', 'ffmpeg'),
  path.join('ffmpeg', 'ffprobe'),
  path.join('quickjs', 'qjs')
]

const BINARIES = SIGN_ALWAYS
const STRIP_BINARIES = []

/** Fail packaging when source files or duplicated runtime tools enter app.asar. */
const assertPackagedAppFiles = (archivePath) => {
  const { header } = getRawHeader(archivePath)
  const allowed = new Set(['out', 'node_modules', 'package.json'])
  const unexpected = Object.keys(header.files).filter((name) => !allowed.has(name))
  if (unexpected.length > 0) {
    throw new Error(
      `Unexpected app.asar payload: ${unexpected.join(', ')}. Ship runtime tools through extraResources.`
    )
  }
}

/**
 * Finds the .app bundle inside electron-builder's output directory.
 * @param {string} appOutDir
 * @returns {string | null}
 */
const findAppBundle = (appOutDir) => {
  const entries = fs.readdirSync(appOutDir)
  const app = entries.find((entry) => entry.endsWith('.app'))
  return app ? path.join(appOutDir, app) : null
}

/**
 * Resolves the codesign identity, defaulting to ad-hoc when unset.
 * @returns {string}
 */
const resolveSigningIdentity = () =>
  process.env.CSC_NAME || process.env.APPLE_SIGNING_IDENTITY || '-'

/**
 * Signs a bundled Mach-O with the desktop entitlements.
 * @param {string} targetPath
 * @param {string} entitlementsPath
 */
const signBinary = (targetPath, entitlementsPath) => {
  const identity = resolveSigningIdentity()
  const args = ['--force', '--sign', identity, '--entitlements', entitlementsPath]

  if (identity !== '-') {
    args.push('--options', 'runtime', '--timestamp')
  }

  args.push(targetPath)
  execFileSync('codesign', args, { stdio: 'inherit' })
}

/**
 * Maps an electron-builder arch to the lipo slice name.
 * @param {string | number} arch
 * @returns {string | null}
 */
const lipoArchForElectronArch = (arch) => LIPO_ARCH_BY_ELECTRON_ARCH[toArchName(arch)] ?? null

/**
 * Lists Mach-O architectures in a binary, or null when it is not a fat/thin Mach-O.
 * @param {string} filePath
 * @returns {string[] | null}
 */
const listMachOArchitectures = (filePath) => {
  try {
    const output = execFileSync('lipo', ['-archs', filePath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const architectures = output
      .trim()
      .split(/\s+/)
      .filter((value) => value.length > 0)
    return architectures.length > 0 ? architectures : null
  } catch {
    return null
  }
}

/**
 * True when a Mach-O still contains slices besides the pack target.
 * @param {string[]} architectures
 * @param {string} keepArch
 * @returns {boolean}
 */
const needsThinning = (architectures, keepArch) =>
  architectures.includes(keepArch) && architectures.length > 1

/**
 * Drops non-target slices from a universal binary so arch-specific DMGs
 * do not ship the other architecture. Returns whether the file was rewritten.
 * @param {string} filePath
 * @param {string | number} arch
 * @returns {boolean}
 */
const thinMachOToArch = (filePath, arch) => {
  // PyInstaller's shared PKG archive lives in the final universal2 slice.
  // Thinning yt-dlp to x86_64 removes that archive and breaks both kernel paths.
  if (path.basename(filePath) === 'yt-dlp_macos') {
    return false
  }

  const keepArch = lipoArchForElectronArch(arch)
  if (!keepArch) {
    return false
  }

  const architectures = listMachOArchitectures(filePath)
  if (!architectures) {
    return false
  }

  if (!architectures.includes(keepArch)) {
    throw new Error(
      `afterPack: ${filePath} is missing required arch ${keepArch} (found ${architectures.join(', ')})`
    )
  }

  if (!needsThinning(architectures, keepArch)) {
    return false
  }

  const tempPath = `${filePath}.thin`
  try {
    execFileSync('lipo', [filePath, '-thin', keepArch, '-output', tempPath])
    fs.renameSync(tempPath, filePath)
  } finally {
    if (fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath)
    }
  }
  return true
}

/**
 * Strips local symbols from a Mach-O/ELF binary. Returns whether the file shrank.
 * Invalidates codesign; callers must re-sign on macOS.
 * @param {string} filePath
 * @returns {boolean}
 */
const stripLocalSymbols = (filePath) => {
  const before = fs.statSync(filePath).size
  try {
    execFileSync('strip', ['-x', filePath], { stdio: ['ignore', 'ignore', 'pipe'] })
  } catch {
    return false
  }
  return fs.statSync(filePath).size < before
}

/**
 * Resolves the packaged runtime binary directory for the app bundle.
 * @param {string} appBundle
 * @returns {string}
 */
const resolveBinaryResourcesPath = (appBundle) => {
  const contentsResourcesPath = path.join(appBundle, 'Contents', 'Resources')
  const candidates = [
    path.join(contentsResourcesPath, 'resources'),
    path.join(contentsResourcesPath, 'app.asar.unpacked', 'resources')
  ]

  return (
    candidates.find((candidate) =>
      BINARIES.some((binary) => fs.existsSync(path.join(candidate, binary)))
    ) || candidates[0]
  )
}

/** Sign nested code first, then the standard framework and inner engine. */
const signYtDlpDirectory = (directory, entitlementsPath) => {
  const framework = normalizePythonFramework(directory)
  const executable = path.join(directory, 'yt-dlp_macos')
  for (const arch of ['arm64', 'x86_64']) {
    execFileSync('lipo', [executable, '-verify_arch', arch])
  }
  const visit = (parent) => {
    for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
      const file = path.join(parent, entry.name)
      if (entry.isDirectory()) {
        visit(file)
      } else if (entry.isFile() && file !== executable) {
        const header = Buffer.alloc(4)
        const descriptor = fs.openSync(file, 'r')
        try {
          fs.readSync(descriptor, header, 0, 4, 0)
        } finally {
          fs.closeSync(descriptor)
        }
        const magic = header.readUInt32BE()
        if (
          [0xcafebabe, 0xbebafeca, 0xfeedfacf, 0xcffaedfe, 0xfeedface, 0xcefaedfe].includes(magic)
        ) {
          signBinary(file, entitlementsPath)
          execFileSync('codesign', ['--verify', '--strict', file])
        }
      } else if (!entry.isSymbolicLink() && file !== executable) {
        throw new Error('Unexpected special file in yt-dlp package')
      }
    }
  }
  visit(directory)
  signBinary(framework, entitlementsPath)
  signBinary(executable, entitlementsPath)
  execFileSync('codesign', ['--verify', '--strict', '--deep', framework])
  execFileSync('codesign', ['--verify', '--strict', executable])
}

/** Verify the package layout and sign native macOS tools after thinning. */
exports.default = async function afterPack(context) {
  const { log } = await import('@vidbee/logger/script')

  const packagedResources = resolvePackagedResources(context)
  assertPackagedAppFiles(path.join(packagedResources, 'app.asar'))
  assertPackagedSherpa(packagedResources)

  if (context.electronPlatformName !== 'darwin') {
    return
  }

  const appBundle = findAppBundle(context.appOutDir)
  if (!appBundle) {
    log.warn('afterPack: No .app bundle found, skipping tool signing.')
    return
  }

  const resourcesPath = resolveBinaryResourcesPath(appBundle)
  const entitlementsPath = path.resolve(__dirname, 'entitlements.mac.plist')

  for (const binary of BINARIES) {
    const targetPath = path.join(resourcesPath, binary)
    if (!fs.existsSync(targetPath)) {
      log.warn(`afterPack: Missing ${binary}, skipping.`)
      continue
    }

    if (binary === path.join('yt-dlp_macos', 'yt-dlp_macos')) {
      signYtDlpDirectory(path.dirname(targetPath), entitlementsPath)
      continue
    }

    const thinned = thinMachOToArch(targetPath, context.arch)
    if (thinned) {
      log.info(`afterPack: Thinned ${binary} to ${lipoArchForElectronArch(context.arch)}.`)
    }

    let stripped = false
    if (STRIP_BINARIES.includes(binary)) {
      stripped = stripLocalSymbols(targetPath)
      if (stripped) {
        log.info(`afterPack: Stripped local symbols from ${binary}.`)
      }
    }

    const shouldSign = thinned || stripped || SIGN_ALWAYS.includes(binary)
    if (!shouldSign) {
      continue
    }
    log.info(`afterPack: Signing ${binary} with entitlements.`)
    signBinary(targetPath, entitlementsPath)
  }
}

exports.BINARIES = BINARIES
exports.assertPackagedAppFiles = assertPackagedAppFiles
exports.STRIP_BINARIES = STRIP_BINARIES
exports.lipoArchForElectronArch = lipoArchForElectronArch
exports.listMachOArchitectures = listMachOArchitectures
exports.needsThinning = needsThinning
exports.resolveBinaryResourcesPath = resolveBinaryResourcesPath
exports.stripLocalSymbols = stripLocalSymbols
exports.thinMachOToArch = thinMachOToArch

exports.signYtDlpDirectory = signYtDlpDirectory
