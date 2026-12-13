'use strict'

const { join, resolve } = require('node:path')

const DEFAULT_DIST_ROOT = join(__dirname, '..', 'dist')
const PLATFORMS = new Map([
  [
    'macos',
    {
      electronPlatform: 'darwin',
      builds: { x64: 'mac', arm64: 'mac-arm64' },
      executable: 'Frameworks/VidBee Helper.app/Contents/MacOS/VidBee Helper'
    }
  ],
  [
    'windows',
    { electronPlatform: 'win32', builds: { x64: 'win-unpacked' }, executable: 'vidbee.exe' }
  ],
  ['linux', { electronPlatform: 'linux', builds: { x64: 'linux-unpacked' }, executable: 'vidbee' }]
])

/** Resolve all release targets by default or a single explicitly selected architecture. */
function getPackagedTargets(distRoot, platform, arch) {
  const layout = PLATFORMS.get(platform)
  if (!layout || (arch !== undefined && !Object.hasOwn(layout.builds, arch))) {
    throw new Error(`Unsupported packaged target: ${platform}${arch ? `/${arch}` : ''}`)
  }
  const { electronPlatform, builds, executable } = layout
  const mac = electronPlatform === 'darwin'
  const targets = arch ? [[arch, builds[arch]]] : Object.entries(builds)
  return targets.map(([architecture, directory]) => {
    const unpacked = resolve(distRoot, directory)
    const app = mac ? join(unpacked, 'VidBee.app', 'Contents') : unpacked
    return {
      directory,
      app,
      resources: join(app, mac ? 'Resources' : 'resources'),
      electron: join(app, executable),
      arch: architecture,
      electronPlatform
    }
  })
}

module.exports = { DEFAULT_DIST_ROOT, getPackagedTargets }
