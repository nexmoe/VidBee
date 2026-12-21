import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Redacted from 'effect/Redacted'
import { safeStorage } from 'electron'
import { openAiSecret, sealAiSecret } from '../ai-secrets'
import { TubeAlfredKey } from '../TubeAlfred.service'

const ElectronStore = require('electron-store')
const Store = ElectronStore.default || ElectronStore

interface StoredTubeAlfred {
  apiKeySealed: string
}

let store: {
  get: (key: 'apiKeySealed') => string
  set: (key: 'apiKeySealed', value: string) => void
} | null = null

/** Open `tubealfred.json` beside the other settings on first use, after Electron is ready. */
const tubeAlfredStore = () => {
  store ??= new Store({
    name: 'tubealfred',
    defaults: { apiKeySealed: '' } satisfies StoredTubeAlfred
  })
  return store as NonNullable<typeof store>
}

/** The saved key in clear text, or an empty string. Never log the result. */
export const readTubeAlfredKey = (): string =>
  openAiSecret(tubeAlfredStore().get('apiKeySealed'), safeStorage)

/** Whether a key is saved, without opening it. */
export const hasTubeAlfredKey = (): boolean => tubeAlfredStore().get('apiKeySealed').length > 0

/** Seal and save a key with OS encryption when available; an empty value removes it. */
export const saveTubeAlfredKey = (value: string): void => {
  tubeAlfredStore().set('apiKeySealed', sealAiSecret(value, safeStorage))
}

/** The saved key for Effect services, read on every request so a change applies at once. */
export const tubeAlfredKeyLayer = Layer.succeed(
  TubeAlfredKey,
  TubeAlfredKey.of({
    current: Effect.sync(() => {
      const key = readTubeAlfredKey()
      return key.length > 0 ? Option.some(Redacted.make(key)) : Option.none()
    })
  })
)
