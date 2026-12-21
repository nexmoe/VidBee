import * as Effect from 'effect/Effect'
import * as FetchHttpClient from 'effect/http/FetchHttpClient'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import * as Option from 'effect/Option'
import * as Redacted from 'effect/Redacted'
import { safeStorage } from 'electron'
import { openAiSecret, sealAiSecret } from '../ai-secrets'
import { TubeAlfredLive } from '../TubeAlfred.layer'
import type { TubeAlfredKeyCheck } from '../TubeAlfred.model'
import { TubeAlfred, TubeAlfredKey } from '../TubeAlfred.service'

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
  // Unlike AI provider keys, a TubeAlfred key is never kept as plain text.
  if (value.length > 0 && !safeStorage.isEncryptionAvailable()) {
    throw new Error('Secure storage is unavailable, so the TubeAlfred key was not saved.')
  }
  tubeAlfredStore().set('apiKeySealed', sealAiSecret(value, safeStorage))
}

/** The saved key for Effect services, read on every request so a change applies at once. */
export const tubeAlfredKeyLayer = Layer.succeed(
  TubeAlfredKey,
  TubeAlfredKey.of({
    // A store that cannot open means no key: the caller keeps its yt-dlp result.
    current: Effect.try({
      try: () => {
        const key = readTubeAlfredKey()
        return key.length > 0
          ? Option.some(Redacted.make(key))
          : Option.none<Redacted.Redacted<string>>()
      },
      catch: (cause) => cause
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning('TubeAlfred key store is unavailable', {
          error: cause instanceof Error ? cause.message : 'unknown'
        }).pipe(Effect.as(Option.none<Redacted.Redacted<string>>()))
      )
    )
  })
)

/** TubeAlfred over fetch with the saved key. */
export const tubeAlfredLayer = TubeAlfredLive.pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(tubeAlfredKeyLayer)
)

const keyRuntime = ManagedRuntime.make(Layer.merge(tubeAlfredLayer, tubeAlfredKeyLayer))

/** Check the saved key through TubeAlfred's free usage endpoint; never rejects. */
export const checkTubeAlfredKey = (): Promise<TubeAlfredKeyCheck> =>
  keyRuntime.runPromise(
    Effect.flatMap(
      TubeAlfredKey.use((keys) => keys.current),
      (key) => TubeAlfred.use((service) => service.check(key))
    )
  )
