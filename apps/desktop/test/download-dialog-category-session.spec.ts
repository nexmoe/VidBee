import { strict as assert } from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { it } from '@effect/vitest'
import { transformSync } from 'esbuild'

// The category-queue handler of the download dialog, lifted out of its hook so its session
// check can run against controlled requests.
const source = readFileSync(
  new URL('../src/renderer/src/components/download/DownloadDialog.tsx', import.meta.url),
  'utf8'
)
const handler =
  /const queueInstagramCategory = useCallback\(\s*(async[\s\S]*?\n {4}\}),\n {4}\[t\]\n {2}\)/.exec(
    source
  )?.[1]
assert.ok(handler, 'queueInstagramCategory handler boundaries')
const { code } = transformSync(`return (${handler})`, { loader: 'ts' })

interface Deferred<A> {
  readonly promise: Promise<A>
  readonly resolve: (value: A) => void
  readonly reject: (error: Error) => void
}
const deferred = <A>(): Deferred<A> => {
  let resolve: (value: A) => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  const promise = new Promise<A>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

const harness = () => {
  const requests: Deferred<unknown>[] = []
  const inspections: unknown[] = []
  const errors: unknown[] = []
  const followed: unknown[] = []
  const scope = {
    profileRequestId: { current: 1 },
    profileUrlRef: { current: 'https://instagram.com/fixture/' },
    profileDownloadPathRef: { current: '/media/fixture' },
    downloadInstagramWhenMapped: (
      request: Promise<unknown>,
      category: string,
      customDownloadPath?: string
    ) => {
      followed.push([category, customDownloadPath])
      // The real one follows the request on its own, so a failure is handled there too.
      request.catch(() => undefined)
    },
    ipcServices: {
      download: {
        inspectInstagramProfile: () => {
          const request = deferred<unknown>()
          requests.push(request)
          return request.promise
        }
      }
    },
    refreshMappingJobs: async () => undefined,
    setProfileError: (error: unknown) => {
      if (error !== null) {
        errors.push(error)
      }
    },
    setProfileInspection: (inspection: unknown) => inspections.push(inspection),
    setSelectedProfileCategories: () => undefined,
    setSelectedProfileItems: () => undefined,
    t: (key: string) => key
  }
  const names = Object.keys(scope)
  const queue = new Function(...names, code)(
    ...names.map((name) => scope[name as keyof typeof scope])
  ) as (url: string, category: string) => Promise<void>
  return { scope, requests, inspections, errors, followed, queue }
}

const inspection = { categories: [{ category: 'posts', items: [] }] }

it('a category result from before the dialog reopened is dropped', async () => {
  const { scope, requests, inspections, errors, queue } = harness()
  const succeeded = queue('https://instagram.com/fixture/', 'posts')
  const failed = queue('https://instagram.com/fixture/', 'reels')
  // Closing and reopening on the same profile starts a new inspection session.
  scope.profileRequestId.current += 1
  requests[0]?.resolve(inspection)
  requests[1]?.reject(new Error('stale failure'))
  await Promise.all([succeeded, failed])
  assert.deepEqual(inspections, [])
  assert.deepEqual(errors, [])
})

it('a category result in the same session updates the dialog', async () => {
  const { requests, inspections, errors, followed, queue } = harness()
  const succeeded = queue('https://instagram.com/fixture/', 'posts')
  const failed = queue('https://instagram.com/fixture/', 'reels')
  requests[0]?.resolve(inspection)
  requests[1]?.reject(new Error('current failure'))
  await Promise.all([succeeded, failed])
  assert.deepEqual(inspections, [inspection])
  assert.deepEqual(errors, ['current failure'])
  assert.deepEqual(followed, [
    ['posts', '/media/fixture'],
    ['reels', '/media/fixture']
  ])
})
