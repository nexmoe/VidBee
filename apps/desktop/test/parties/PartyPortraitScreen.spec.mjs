// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { PartyPortrait } from '../../src/renderer/src/pages/parties/PartyPortrait.js'
import { PartyCover } from '../../src/renderer/src/pages/parties/PartyUI.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const calls = vi.hoisted(() => ({ library: vi.fn(), portrait: vi.fn() }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => ({
    'Parties.Library': calls.library,
    'Parties.SetPortrait': calls.portrait
  })
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => key }) }))
vi.mock('../../src/renderer/src/pages/parties/PartyViewer.js', () => ({ DetailRow: () => null }))

const button = (key) =>
  [...document.querySelectorAll('button')].find(
    (node) => node.getAttribute('aria-label') === key || node.textContent === key
  )

it.live('edits the header profile picture and shares its renderer with directory cards', () =>
  Effect.scoped(
    Effect.gen(function* () {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          root.unmount()
          host.remove()
        })
      )
      const portrait = 'data:image/jpeg;base64,YQ=='
      const party = { id: 'party', name: 'Northline', cover: null }
      const onRevision = vi.fn()
      calls.library.mockResolvedValue({
        rows: [{ id: 'photo', version: 3, kind: 'image', path: '/fixture/photo.jpg' }],
        total: 1,
        revision: 1,
        next: null
      })
      calls.portrait.mockResolvedValueOnce(null).mockResolvedValueOnce({ revision: 2 })
      const render = (picture, revision) =>
        root.render(
          createElement(
            'div',
            null,
            createElement(PartyPortrait, {
              onRevision,
              party: { ...party, portrait: picture },
              revision
            }),
            createElement(PartyCover, { ...party, portrait: picture })
          )
        )

      render(null, 1)
      yield* fromPromise(async () => {
        await vi.waitFor(() => expect(button('parties.profilePicture')).toBeTruthy())
        button('parties.profilePicture').click()
        await vi.waitFor(() => expect(button('parties.useProfilePicture')).toBeTruthy())
        expect(calls.library).toHaveBeenCalledWith({ partyId: 'party', kind: 'image', limit: 24 })

        button('parties.chooseProfilePictureFile').click()
        await vi.waitFor(() => {
          expect(calls.portrait).toHaveBeenCalledWith({ partyId: 'party', action: 'file' })
          expect(button('parties.useProfilePicture').disabled).toBe(false)
        })
        expect(onRevision).not.toHaveBeenCalled()

        button('parties.useProfilePicture').click()
        await vi.waitFor(() => expect(onRevision).toHaveBeenCalledWith(2))
        expect(calls.portrait).toHaveBeenLastCalledWith({
          partyId: 'party',
          action: 'library',
          itemId: 'photo',
          version: 3
        })
        render(portrait, 2)
        await vi.waitFor(() => {
          expect(
            [...host.querySelectorAll('img')].map((image) => image.getAttribute('src'))
          ).toEqual([portrait, portrait])
          expect(button('parties.useProfilePicture')).toBeUndefined()
        })
      })
    })
  )
)
