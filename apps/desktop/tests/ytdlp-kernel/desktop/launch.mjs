import { spawn } from 'node:child_process'
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { validateScenarioSource } from '../../subtitle-fallback/check-tests.mjs'

const workspace = resolve(import.meta.dirname, '../../../../..')
const root = process.env.VIDBEE_KERNEL_FIXTURES || join(workspace, '.cache/issue-542')
const runtime = join(import.meta.dirname, 'runtime.mjs')
const failures = validateScenarioSource(runtime, await readFile(runtime, 'utf8'))
if (failures.length) {
  throw new Error(failures.join('; '))
}
if (process.platform !== 'darwin' || process.version !== 'v22.22.3') {
  throw new Error('The native desktop verification requires macOS and Node 22.22.3')
}
const profile = await realpath(await mkdtemp(join(tmpdir(), 'vb542-e2e-')))
const bundle = join(root, 'Kernel Test Electron.app')
const resources = join(root, 'desktop-e2e/resources')
await mkdir(join(root, 'receipts'), { recursive: true })
await mkdir(join(resources, 'ffmpeg'), { recursive: true })
await cp(join(workspace, 'apps/desktop/resources/drizzle'), join(resources, 'drizzle'), {
  recursive: true
})
for (const name of ['ffmpeg', 'ffprobe']) {
  const target = join(resources, 'ffmpeg', name)
  await rm(target, { force: true })
  await copyFile(join(process.env.VIDBEE_KERNEL_FFMPEG_DIR || '/opt/homebrew/bin', name), target)
}
// Apply launch isolation to the private app before its first process can start.
await rm(bundle, { recursive: true, force: true })
await cp(join(workspace, 'node_modules/electron/dist/Electron.app'), bundle, {
  recursive: true,
  verbatimSymlinks: true
})
const plistPath = join(bundle, 'Contents/Info.plist')
await writeFile(
  plistPath,
  (await readFile(plistPath, 'utf8')).replace(
    '<dict>',
    '<dict><key>LSUIElement</key><true/><key>LSBackgroundOnly</key><true/>'
  )
)
const packaged = join(bundle, 'Contents/Resources/resources')
await cp(join(root, 'assets/normalized-package'), join(packaged, 'yt-dlp_macos'), {
  recursive: true,
  verbatimSymlinks: true
})
await mkdir(join(packaged, 'quickjs'), { recursive: true })
await copyFile(join(root, 'assets/qjs-darwin-arm64'), join(packaged, 'quickjs/qjs'))
const child = spawn(
  join(bundle, 'Contents/MacOS/Electron'),
  [
    runtime,
    '--headless',
    '--disable-gpu',
    '--no-first-run',
    '--no-proxy-server',
    `--user-data-dir=${profile}`
  ],
  {
    cwd: join(root, 'desktop-e2e'),
    env: {
      PATH: `${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
      HOME: profile,
      TMPDIR: profile,
      LANG: 'en_US.UTF-8',
      NODE_PATH: join(workspace, 'apps/desktop/node_modules'),
      VIDBEE_PORTABLE_DIR: profile,
      PROBE_ROOT: root,
      PROBE_PROFILE: profile,
      PROBE_NODE: process.execPath
    },
    stdio: 'inherit'
  }
)
const timer = setTimeout(() => child.kill('SIGKILL'), 160_000)
try {
  const result = await new Promise((resolveResult, reject) => {
    child.once('error', reject)
    child.once('exit', (code, signal) => resolveResult({ code, signal }))
  })
  const rows = JSON.parse(await readFile(join(root, 'receipts/desktop-e2e-path.json'), 'utf8'))
  if (result.code !== 0 || rows.some((row) => row.result !== 'passed')) {
    throw new Error('Desktop acceptance failed')
  }
  await writeFile(
    join(root, 'receipts/desktop-e2e-launch.json'),
    JSON.stringify(
      {
        ...result,
        pid: child.pid,
        exited: true,
        profileRemoved: true,
        LSBackgroundOnly: true,
        LSUIElement: true,
        headless: true
      },
      null,
      2
    )
  )
} finally {
  clearTimeout(timer)
  await rm(profile, { recursive: true, force: true })
}
