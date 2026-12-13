import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

const dir = import.meta.dirname
const root = path.resolve(dir, '../../../..')
const mode = 'regression'
assert.equal(process.version, 'v22.22.3')
assert.equal(process.platform, 'darwin')
const output = path.join(root, '.cache/issue-545', mode)
const hashes = JSON.parse(
  await fs.readFile(path.join(output, '../receipts/regression-source-hashes.json'), 'utf8')
)
for (const [file, hash] of Object.entries(hashes)) {
  assert.equal(
    createHash('sha256')
      .update(await fs.readFile(path.join(root, file)))
      .digest('hex'),
    hash,
    `Rebuild stale fixture: ${file}`
  )
}
const profile = await fs.mkdtemp('/private/tmp/vidbee545-')
const app = path.join(output, '../Background Electron.app')
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
try {
  try {
    await fs.access(app)
  } catch {
    await fs.cp(path.join(root, 'node_modules/electron/dist/Electron.app'), app, {
      recursive: true,
      verbatimSymlinks: true
    })
    const info = path.join(app, 'Contents/Info.plist')
    const plist = await fs.readFile(info, 'utf8')
    await fs.writeFile(
      info,
      plist.replace(
        '<dict>',
        '<dict><key>LSUIElement</key><true/><key>LSBackgroundOnly</key><true/>'
      )
    )
  }
  const plist = await fs.readFile(path.join(app, 'Contents/Info.plist'), 'utf8')
  for (const key of ['LSUIElement', 'LSBackgroundOnly']) {
    assert.match(plist, new RegExp(`<key>${key}</key>\\s*<true\\s*/>`))
  }
  const env = {
    PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: profile,
    TMPDIR: profile,
    LANG: 'en_US.UTF-8',
    NODE_PATH: path.join(root, 'apps/desktop/node_modules'),
    VIDBEE_PORTABLE_DIR: profile,
    PROBE_ROOT: output,
    PROBE_PROFILE: profile,
    PROBE_NODE: process.execPath,
    PROBE_REVISION: revision,
    PROBE_MODE: mode
  }
  const child = spawn(
    path.join(app, 'Contents/MacOS/Electron'),
    [
      path.join(output, 'runtime.mjs'),
      '--disable-gpu',
      '--no-first-run',
      '--no-proxy-server',
      `--user-data-dir=${profile}`
    ],
    { cwd: output, env, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  let log = ''
  child.stdout.on('data', (chunk) => {
    log += chunk
    process.stdout.write(chunk)
  })
  child.stderr.on('data', (chunk) => {
    log += chunk
    process.stderr.write(chunk)
  })
  const deadline = setTimeout(() => child.kill('SIGTERM'), 150_000)
  const result = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code, signal) => resolve({ code, signal }))
  }).finally(() => clearTimeout(deadline))
  await fs.writeFile(path.join(output, '../receipts', `${mode}.log`), log)
  await fs.writeFile(
    path.join(output, '../receipts', `${mode}-launch.json`),
    JSON.stringify(
      {
        ...result,
        revision,
        node: process.version,
        electronPid: child.pid,
        profile,
        backgroundOnly: true
      },
      null,
      2
    )
  )
  process.exitCode = result.code ?? 1
  if (result.code === 0) {
    const results = JSON.parse(
      await fs.readFile(path.join(output, '../receipts/regression-results.json'), 'utf8')
    )
    assert.deepEqual(results.failures, [])
    const pids = [
      ...new Set([child.pid, ...results.ownedPids, ...results.invocations.map(({ pid }) => pid)])
    ]
    const deadlineAt = Date.now() + 4000
    for (;;) {
      const live = pids.filter((pid) => {
        try {
          process.kill(pid, 0)
          return true
        } catch (error) {
          assert.equal(error.code, 'ESRCH')
          return false
        }
      })
      if (live.length === 0) {
        break
      }
      assert.ok(Date.now() < deadlineAt, `Owned processes did not exit: ${live.join(', ')}`)
      await new Promise(setImmediate)
    }
    await fs.writeFile(
      path.join(output, '../receipts/regression-cleanup.json'),
      JSON.stringify({ pids, allExited: true, profile }, null, 2)
    )
  }
} finally {
  await fs.rm(profile, { recursive: true, force: true })
  await assert.rejects(fs.access(profile), { code: 'ENOENT' })
}
