// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import { OnlyFansProfileDialog } from '@vidbee/ui/components/ui/onlyfans-profile-dialog'
import { createInstance } from 'i18next'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json' with { type: 'json' }
import { makeOnlyFansRecovery } from '../../src/main/lib/legacy/OnlyFansRecovery.driver'

const url = 'https://onlyfans.com/example'
const text = () => document.body.textContent
const wait = (assertion) => vi.waitFor(assertion, { interval: 20, timeout: 4500 })

it('keeps selected restorations in the desktop queue when the dialog closes during a check', async () => {
  const i18n = createInstance()
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
  const items = ['1', '2', '3', '4'].map((id) => ({
    id,
    postId: '12',
    category: 'videos',
    state: 'available',
    downloaded: true
  }))
  let mapping = true
  const files = ['missing', 'missing', 'missing', 'missing']
  const restore = vi.fn(async (_url, id) => {
    if (id === '4') {
      throw new Error('queue unavailable')
    }
    files[Number(id) - 1] = 'active'
    return true
  })
  const desktop = makeOnlyFansRecovery({
    items: () => items,
    closing: () => false,
    mapping: () => mapping,
    directory: () => '/default',
    verify: async (_url, selected) =>
      selected.map(({ id }) => ({
        id,
        state: files[Number(id) - 1],
        path: `/library/${id}.mp4`
      })),
    enqueue: vi.fn(),
    restore
  })
  const props = {
    url,
    destination: '/chosen',
    onClose: vi.fn(),
    command: async () => ({
      profileUrl: url,
      username: 'example',
      pages: 0,
      updatedAt: 10,
      state: mapping ? 'mapping' : 'complete',
      items: structuredClone(items)
    }),
    download: vi.fn(),
    recovery: async (input) => desktop.command(input)
  }
  const mount = () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    root.render(
      createElement(I18nextProvider, { i18n }, createElement(OnlyFansProfileDialog, props))
    )
    return () => {
      root.unmount()
      host.remove()
    }
  }
  let close = mount()
  try {
    await wait(() => expect(text()).toContain('12 / 1'))
    const button = (pattern) =>
      [...document.querySelectorAll('button')].find((node) => pattern.test(node.textContent))
    await wait(() => expect(button(/restore missing/i)?.disabled).toBe(false))
    button(/restore missing/i).click()
    await wait(() => expect(button(/restore selected/i)?.disabled).toBe(false))
    button(/restore selected/i).click()
    await wait(() => expect(text()).toMatch(/waiting for browser/i))
    close()
    expect(restore).not.toHaveBeenCalled()
    files[1] = 'present'
    items[2].state = 'locked'
    mapping = false
    await wait(() => expect(restore).toHaveBeenCalledTimes(2))
    close = mount()
    await wait(() => expect(text()).toContain('Queued: 1 · Skipped: 2 · Failed: 1'))
    expect(restore).toHaveBeenCalledWith(url, '1', '/chosen')
    expect(restore).toHaveBeenCalledWith(url, '4', '/chosen')
    expect(text()).toContain('2 – skipped: On disk')
    expect(text()).toContain('3 – skipped: No longer accessible')
    expect(text()).toContain('4 – failed: Could not queue')
    expect(props.download).not.toHaveBeenCalled()
  } finally {
    close()
  }
}, 20_000)
