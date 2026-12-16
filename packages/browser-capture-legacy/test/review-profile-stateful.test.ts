import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from '@effect/vitest'
import { NODE } from './fixtures/node-runtime.js'
const prefix = '__PROFILE_STATEFUL__'
const driver = fileURLToPath(new URL('./fixtures/profile-stateful-scenarios.mjs', import.meta.url))
const original = readFileSync(new URL('./fixtures/profile-stateful-scenarios.json', import.meta.url), 'utf8')
describe('profile manager stateful differential oracle', () => {
  it('matches original public results, errors, snapshots, residue and controlled host traces', () => {
    const result = spawnSync(NODE, ['--import', 'tsx', driver], { encoding: 'utf8', timeout: 30000 })
    expect(result.error).toBeUndefined()
    expect(result.status, result.stdout + result.stderr).toBe(0)
    expect(result.stderr).toBe('')
    const line = result.stdout.split('\n').find(value => value.startsWith(prefix))
    expect(line).toBeDefined()
    const actual: unknown = JSON.parse(line?.slice(prefix.length) ?? 'null')
    // The frozen fixture has exactly one admission, in queue-concurrent-reentry.
    // Preserve its full trace and require the new D7 evidence on that task.
    let admissions = 0
    const expected: unknown = JSON.parse(original, (key, value: unknown) => {
      if (key !== 'options' || !value || typeof value !== 'object' || !('onlyFansMediaId' in value)) return value
      expect(value).toEqual({ onlyFansProfile: 'https://onlyfans.com/example', onlyFansMediaId: '1', customDownloadPath: '/fixture/downloads' })
      admissions++
      return { ...value, sourceContext: { version: 1, site: 'onlyfans', account: 'https://onlyfans.com/example', listing: 'photos', post: '100', member: '1' } }
    })
    expect(admissions).toBe(1)
    expect(actual).toEqual(expected)
  }, 60000)
})
