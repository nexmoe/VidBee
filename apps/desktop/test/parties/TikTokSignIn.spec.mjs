// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import { SocialProfileDialog } from '@vidbee/ui/components/ui/social-profile-dialog'
import { jobsByCategory } from '@vidbee/ui/lib/mapping-queue'
import { createInstance } from 'i18next'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vitest'
import en from '../../../../packages/i18n/src/locales/en.json'

const i18n = createInstance()
await i18n.init({ lng: 'en', resources: { en: { translation: en } } })
const url = 'https://www.tiktok.com/@fixture/posts'
const profile = {
  owner: 'fixture',
  categories: {
    posts: {
      state: 'auth-required',
      error: 'AuthRequired: sign in with the dedicated browser and retry mapping.',
      items: [{ id: '1', title: 'Saved post', images: 1, videos: 0 }]
    }
  }
}
const trigger = () => document.querySelector('[role="combobox"]')
const button = (label) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === label)
const until = (assertion) => vi.waitFor(assertion, { timeout: 3000, interval: 15 })
const press = (element, key) =>
  element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
async function choose(label) {
  press(trigger(), 'ArrowDown')
  const option = () =>
    [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent === label)
  await until(() => expect(option()).toBeDefined())
  press(option(), 'Enter')
}

function mount(props) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = (next) =>
    root.render(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(SocialProfileDialog, {
          url,
          getProfile: async () => profile,
          openLogin: vi.fn(),
          onMapAll: vi.fn(),
          onClose: vi.fn(),
          jobs: jobsByCategory([], () => true),
          cancelJob: vi.fn(),
          ...props,
          ...next
        })
      )
    )
  render()
  return {
    render,
    close: () => {
      root.unmount()
      host.remove()
    }
  }
}

it('saves the selected TikTok source before mapping and replaces stale login guidance', async () => {
  const pending = Promise.withResolvers()
  const save = vi.fn(() => pending.promise)
  const preference = { browserForCookies: 'chrome:Private fixture', hasFile: false, save }
  const mapProfile = vi.fn(async () => profile)
  const dialog = mount({ tiktokSignIn: preference, mapProfile, onSubscribe: vi.fn() })
  try {
    await until(() => expect(document.body.textContent).toContain('Saved post'))
    expect(trigger().textContent).toBe('Automatic')
    expect(button('Open browser')).toBeDefined()
    expect(document.body.textContent).toContain(en.socialMedia.tiktokSignIn.retry)
    expect(document.body.textContent).not.toContain('AuthRequired:')
    await choose('Settings · Chrome')
    await until(() => expect(save).toHaveBeenCalledWith('settings'))
    expect(button('Map').disabled).toBe(true)
    expect(button('Map all').disabled).toBe(true)
    expect(button('Subscribe').disabled).toBe(true)
    expect(trigger().disabled).toBe(true)
    dialog.render({ tiktokSignIn: { ...preference, value: 'settings' } })
    pending.resolve(true)
    await until(() => expect(button('Map').disabled).toBe(false))
    expect(trigger().textContent).toBe('Settings · Chrome')
    expect(button('Subscribe').disabled).toBe(false)
    expect(document.body.textContent).not.toContain('Private fixture')
    expect(button('Open browser')).toBeUndefined()
    button('Map').click()
    await until(() => expect(mapProfile).toHaveBeenCalledWith(url, 'posts', undefined))
    dialog.render({
      tiktokSignIn: { ...preference, value: 'settings' },
      jobs: jobsByCategory([{ category: 'posts', state: 'running' }], () => true)
    })
    await until(() => expect(trigger().disabled).toBe(true))
  } finally {
    dialog.close()
  }
})

it('keeps a rejected change visible as a failure and the previous sign-in usable', async () => {
  const save = vi.fn(async () => false)
  const preference = { browserForCookies: 'none', value: 'settings', hasFile: false, save }
  const dialog = mount({ tiktokSignIn: preference })
  try {
    await until(() =>
      expect(document.body.textContent).toContain(en.socialMedia.tiktokSignIn.missing)
    )
    await choose('Dedicated browser')
    await until(() => expect(document.body.textContent).toContain(en.settings.saveError))
    expect(save).toHaveBeenCalledWith('dedicated')
    expect(trigger().textContent).toBe('Settings · None')
    expect(button('Open browser')).toBeUndefined()
    dialog.render({ tiktokSignIn: { ...preference, hasFile: true, browserForCookies: 'chrome' } })
    await until(() => expect(trigger().textContent).toBe('Settings · Cookies file'))
    expect(document.body.textContent).not.toContain(en.socialMedia.tiktokSignIn.missing)
  } finally {
    dialog.close()
  }
})

it('can switch back to dedicated sign-in or Automatic without opening a browser on selection', async () => {
  const openLogin = vi.fn()
  const save = vi.fn(async (value) => {
    dialog.render({ tiktokSignIn: { ...preference, value } })
    return true
  })
  const preference = { browserForCookies: 'chrome', value: 'settings', hasFile: false, save }
  const dialog = mount({ tiktokSignIn: preference, openLogin })
  try {
    await until(() => expect(trigger()?.textContent).toBe('Settings · Chrome'))
    await choose('Dedicated browser')
    await until(() => expect(button('Open browser')?.disabled).toBe(false))
    expect(document.body.textContent).toContain(en.socialMedia.profileSessionHint)
    expect(openLogin).not.toHaveBeenCalled()
    await choose('Automatic')
    await until(() => expect(trigger().textContent).toBe('Automatic'))
    expect(document.body.textContent).toContain(en.socialMedia.tiktokSignIn.automaticHint)
    expect(save.mock.calls).toEqual([['dedicated'], ['auto']])
    expect(openLogin).not.toHaveBeenCalled()
  } finally {
    dialog.close()
  }
})

it('keeps X on its own existing login controls', async () => {
  const dialog = mount({
    url: 'https://x.com/fixture/tweets',
    tiktokSignIn: { value: 'settings', browserForCookies: 'chrome', hasFile: false, save: vi.fn() }
  })
  try {
    await until(() => expect(button('Open browser')).toBeDefined())
    expect(trigger()).toBeNull()
    expect(document.body.textContent).not.toContain('TikTok sign-in')
  } finally {
    dialog.close()
  }
})
