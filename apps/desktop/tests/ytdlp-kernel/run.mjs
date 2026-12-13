import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { validateScenarioSource } from '../subtitle-fallback/check-tests.mjs'

const workspace = resolve(import.meta.dirname, '../../../..')
const assets = process.env.VIDBEE_KERNEL_FIXTURES || join(workspace, '.cache/issue-542')
const files = ['archive.test.mjs', 'service.test.mjs']
for (const name of files) {
  const failures = validateScenarioSource(
    name,
    readFileSync(join(import.meta.dirname, name), 'utf8')
  )
  if (failures.length) {
    throw new Error(`${name}: ${failures.join('; ')}`)
  }
}
const profile = realpathSync(mkdtempSync(join(tmpdir(), 'vb542-')))
try {
  const result = spawnSync(
    process.execPath,
    [
      '--test',
      '--test-concurrency=1',
      '--experimental-test-coverage',
      '--test-coverage-branches=70',
      '--test-coverage-include=**/src/main/lib/ytdlp-kernel-service.ts',
      '--test-coverage-include=**/src/main/lib/ytdlp-directory.ts',
      '--test-coverage-include=**/scripts/ytdlp-archive.cjs',
      '--test-coverage-include=**/scripts/ytdlp-framework.cjs',
      ...files.map((name) => join(import.meta.dirname, name))
    ],
    {
      cwd: workspace,
      env: {
        PATH: process.env.PATH,
        HOME: profile,
        TMPDIR: profile,
        LANG: 'en_US.UTF-8',
        PROBE_ROOT: assets,
        PROBE_PROFILE: profile
      },
      timeout: 300_000,
      stdio: 'inherit'
    }
  )
  if (result.error) {
    throw result.error
  }
  process.exitCode = result.status ?? 1
} finally {
  rmSync(profile, { recursive: true, force: true })
}
