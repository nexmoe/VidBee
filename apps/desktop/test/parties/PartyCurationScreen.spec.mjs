// @vitest-environment happy-dom
import { expect, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { PartyCuration } from '../../src/renderer/src/pages/parties/PartyCuration.js'
import { wholeImage } from '../../src/shared/PartyCuration.model.js'
import { fromPromise } from '../LegacyRejectionTest.driver.js'

const calls = vi.hoisted(() => ({ curate: vi.fn(), preview: vi.fn() }))
vi.mock('../../src/renderer/src/runtime/PartyClient.entry.js', () => ({
  partyClient: async () => ({
    'Parties.Curate': calls.curate,
    'Parties.PreviewCrop': calls.preview
  })
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => key }) }))

const row = (itemId, reference, reserved) => ({
  source: {
    itemId,
    reference,
    groupShot: itemId === 'C',
    copies: [{ id: itemId, path: `/fixture/${itemId}.png`, available: true }]
  },
  reserved,
  assessment: null,
  duplicate: null
})
const button = (key) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === `curation.${key}`)
const until = (test) => fromPromise(() => vi.waitFor(test, { timeout: 5000, interval: 20 }))

it.live(
  'reviews a subject with an optional reference and confirms one pair from the saved selection',
  () =>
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
        const rendered = {
          width: 1024,
          height: 1024,
          sha256: '1'.repeat(64),
          detail: 2,
          light: 120
        }
        const edit = {
          itemId: 'C',
          crop: { ...wholeImage, right: 50 },
          decision: 'review',
          session: 'first',
          angle: 'front',
          outfit: 'blue',
          framing: 'portrait',
          notes: '',
          h3: 'abc portrait',
          krea: 'abc, portrait'
        }
        const current = { ...row('C', false, false), assessment: { edit, rendered } }
        const state = {
          partyId: 'P',
          draftVersion: 1,
          revision: 1,
          generation: 0,
          rows: [current, row('A', true, false), row('F', true, true)],
          issues: ['empty'],
          trigger: 'abc',
          use: 'test',
          warning: true,
          history: [],
          confirmed: false,
          digest: '2'.repeat(64)
        }
        calls.preview.mockResolvedValue({ image: 'data:image/png;base64,AA==', rendered })
        calls.curate.mockImplementation(async (request) => {
          if (request.action === 'resume') {
            return state
          }
          if (request.action === 'save') {
            return {
              ...state,
              issues: [],
              draftVersion: 2,
              rows: [{ ...current, assessment: { edit: request.edit, rendered } }]
            }
          }
          return {
            ...state,
            history: [{ at: 1, count: 1, warning: true, location: '/fixture/pair' }]
          }
        })
        root.render(createElement(PartyCuration, { partyId: 'P', name: 'Fixture', revision: 1 }))
        yield* until(() => expect(button('title')).toBeDefined())
        button('title').click()
        yield* until(() => expect(document.body.textContent).toContain('curation.quality'))
        expect(document.body.textContent).toContain('curation.group')
        expect(document.body.textContent).toContain('curation.warning')
        const references = document.querySelector('select[aria-label="parties.impact_references"]')
        expect([...references.options].map((o) => o.value)).toEqual(['', 'A'])
        references.value = 'A'
        references.dispatchEvent(new Event('change', { bubbles: true }))
        yield* until(() => expect(document.querySelector('img[alt="A.png"]')).toBeTruthy())
        expect(document.querySelectorAll('textarea')).toHaveLength(2)
        button('train').click()
        yield* until(() => expect(button('export')?.disabled).toBe(true))
        expect(calls.curate).toHaveBeenCalledWith(
          expect.objectContaining({
            action: 'save',
            previewDigest: rendered.sha256,
            edit: { ...edit, decision: 'train' }
          })
        )
        document.querySelector('input[type="checkbox"]').click()
        yield* until(() => expect(button('export').disabled).toBe(false))
        button('export').click()
        yield* until(() => expect(document.body.textContent).toContain('/fixture/pair'))
        expect(calls.curate).toHaveBeenLastCalledWith({
          action: 'publish',
          partyId: 'P',
          generation: 0,
          revision: 1,
          draftVersion: 2,
          digest: state.digest,
          confirm: true
        })
      })
    ),
  20_000
)
