// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { afterEach, it as test } from '@effect/vitest'
import { OnlyFansProfileDialog } from '@vidbee/ui/components/ui/onlyfans-profile-dialog'
import { createInstance } from 'i18next'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }

const i18next = createInstance()
await i18next.init({
  interpolation: { escapeValue: false },
  lng: 'en',
  resources: { en: { translation: en } }
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const url = 'https://onlyfans.com/creator'
const item = (id, state = 'available') => ({
  category: 'photos',
  downloaded: false,
  id,
  postId: `9${id}`,
  state
})
const profile = (patch = {}) => ({
  items: [item('1'), item('2'), item('3'), item('4', 'locked')],
  pages: 2,
  profileUrl: url,
  state: 'complete',
  updatedAt: 0,
  username: 'creator',
  ...patch
})
const view = (patch = {}) => ({
  checking: false,
  files: [
    { id: '1', state: 'never' },
    { id: '2', path: '/media/two.jpg', state: 'missing' },
    { id: '3', path: '/media/three.jpg', state: 'present' },
    { id: '4', path: '/media/four.jpg', state: 'missing' }
  ],
  requests: [],
  ...patch
})

const settle = (ms = 0) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))
const text = () => document.body.textContent ?? ''
const button = (label) => {
  const found = [...document.querySelectorAll('button')].find((entry) =>
    entry.textContent?.startsWith(label)
  )
  assert.ok(found, `button "${label}" in: ${text()}`)
  return found
}
const click = (label) =>
  act(async () => {
    button(label).click()
  })

const open = async (props) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = (next = {}) =>
    act(async () => {
      root.render(
        createElement(
          I18nextProvider,
          { i18n: i18next },
          createElement(OnlyFansProfileDialog, {
            command: async () => profile(),
            destination: '/downloads',
            download: async () => ({ count: 0 }),
            onClose: () => undefined,
            url,
            ...props,
            ...next
          })
        )
      )
    })
  await render()
  await settle()
  return {
    close: async () => {
      await act(async () => root.unmount())
      host.remove()
    },
    render
  }
}

test('restore takes only missing accessible items and download only new ones', async () => {
  const requests = []
  const recovery = async (request) => {
    requests.push(request)
    return view()
  }
  const dialog = await open({ recovery })
  assert.deepEqual(requests, [{ action: 'verify', url }])
  // A new function identity must not start another check.
  await dialog.render({ recovery: (request) => recovery(request) })
  assert.equal(requests.length, 1)
  assert.match(text(), /File: Missing from diskAccess: Locked/)
  assert.match(text(), /\/media\/two\.jpg/)

  await click('Restore missing (1)')
  assert.equal(button('Download selected').disabled, true)
  await click('Restore selected (1)')
  assert.deepEqual(requests.at(-1), {
    action: 'restore',
    customDownloadPath: '/downloads',
    itemIds: ['2'],
    url
  })
  await click('Select not downloaded (1)')
  assert.equal(button('Restore selected').disabled, true)
  await click('Download selected (1)')
  assert.deepEqual(requests.at(-1)?.itemIds, ['1'])
  assert.equal(requests.at(-1)?.action, 'download')
  await dialog.close()
})

test('submits once while mapping, then waits for the browser and can cancel', async () => {
  const requests = []
  let answer = () => undefined
  const waiting = view({
    requests: [
      {
        action: 'download',
        failed: [],
        id: 'r1',
        itemIds: ['1'],
        phase: 'waiting',
        queued: 0,
        skipped: []
      }
    ]
  })
  const dialog = await open({
    command: async () => profile({ state: 'mapping', pages: 0 }),
    recovery: (request) => {
      requests.push(request)
      return request.action === 'download'
        ? new Promise((resolve) => {
            answer = resolve
          })
        : Promise.resolve(view())
    }
  })
  assert.match(text(), /Mapping Posts · Pages: 0 · Items found: 4 · Waiting for the first response/)
  await click('Select not downloaded (1)')
  await act(async () => {
    const submit = button('Download selected (1)')
    submit.click()
    submit.click()
  })
  assert.equal(requests.filter((request) => request.action === 'download').length, 1)
  await act(async () => answer(waiting))
  assert.match(text(), /Download · Items: 1 · Waiting for browser/)
  assert.equal(button('Select not downloaded (0)').disabled, true)
  await click('Cancel request')
  assert.deepEqual(requests.at(-1), { action: 'cancel', requestId: 'r1', url })
  await dialog.close()
})

test('drops an answer for a source that is no longer shown', async () => {
  const chatUrl = 'https://onlyfans.com/my/chats/chat/42'
  const answers = new Map()
  const dialog = await open({
    command: async (input) => profile({ chatId: '42', profileUrl: input.url }),
    recovery: (request) =>
      new Promise((resolve) => {
        answers.set(request.url, resolve)
      }),
    url: chatUrl
  })
  assert.match(text(), /File: Checking…/)
  await click('Gallery')
  await settle()
  await act(async () => answers.get(chatUrl)?.(view()))
  assert.match(text(), /File: Checking…/)
  assert.doesNotMatch(text(), /Missing from disk/)
  await act(async () => answers.get(`${chatUrl}/gallery`)?.(view()))
  assert.match(text(), /File: Missing from disk/)
  await dialog.close()
})

test('reopening lists earlier results and explains a failed map', async () => {
  const dialog = await open({
    command: async () => profile({ error: 'Network lost', state: 'error' }),
    recovery: async () =>
      view({
        requests: [
          {
            action: 'restore',
            failed: [{ id: '3', reason: 'failed' }],
            id: 'r2',
            itemIds: ['1', '2', '3'],
            phase: 'done',
            queued: 1,
            skipped: [{ id: '2', reason: 'access' }]
          }
        ]
      })
  })
  assert.match(text(), /Restore · Items: 3 · Finished/)
  assert.match(text(), /Queued: 1 · Skipped: 1 · Failed: 1/)
  assert.match(text(), /2 – skipped: No longer accessible/)
  assert.match(text(), /3 – failed: Could not queue/)
  assert.match(text(), /Network lost/)
  assert.match(text(), /Mapping failed\./)
  assert.ok(button('Map again'))
  await dialog.close()
})

test('polls status until closed and checks files again when mapping ends', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  const actions = []
  let state = 'mapping'
  const dialog = await open({
    command: async () => profile({ lastResponseAt: Date.now() - 5000, state }),
    recovery: async (request) => {
      actions.push(request.action)
      return view()
    }
  })
  assert.match(text(), /Last response 5 s ago/)
  state = 'complete'
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1700)
  })
  assert.deepEqual([...actions].sort(), ['status', 'verify', 'verify'])
  await dialog.close()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1700)
  })
  assert.equal(actions.length, 3)
})

test('Fansly keeps its original controls', async () => {
  let recoveryCalls = 0
  const downloads = []
  const dialog = await open({
    command: async () => profile({ state: 'mapping' }),
    download: async (input) => {
      downloads.push(input.itemIds)
      return { count: 1 }
    },
    recovery: async () => {
      recoveryCalls += 1
      return view()
    },
    url: 'https://fansly.com/creator'
  })
  assert.equal(recoveryCalls, 0)
  assert.match(text(), /Mapping profile…/)
  assert.doesNotMatch(text(), /File:|Restore/)
  await click('Select not downloaded (3)')
  assert.equal(button('Download selected (3)').disabled, true)
  await dialog.close()
  assert.deepEqual(downloads, [])
})

test('checks the current source again and lets the user restore a subset', async () => {
  const requests = []
  const dialog = await open({
    recovery: async (request) => {
      requests.push(request)
      return view({
        files: [
          { id: '1', state: 'missing' },
          { id: '2', state: 'missing' },
          { id: '3', state: 'unverified' },
          { id: '4', state: 'unavailable' }
        ]
      })
    }
  })
  try {
    assert.match(text(), /File: Not checked/)
    assert.match(text(), /File: Storage offline/)
    await click('Check files')
    assert.deepEqual(
      requests.map((request) => request.action),
      ['verify', 'verify']
    )
    await click('Restore missing (2)')
    const boxes = [...document.querySelectorAll('[role="checkbox"]')]
    assert.equal(boxes[2].disabled, true)
    assert.equal(boxes[3].disabled, true)
    await act(async () => boxes[0].click())
    await click('Restore selected (1)')
    assert.deepEqual(requests.at(-1).itemIds, ['2'])
  } finally {
    await dialog.close()
  }
})
