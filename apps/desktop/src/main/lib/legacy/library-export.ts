import { randomUUID } from 'node:crypto'
import { mkdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { legacyPromise } from '../../runtime/LegacyEffect.entry'
import { settingsManager } from '../../settings.compatibility'
import { libraryExportLayer } from '../LibraryExport.layer'
import { exportStem } from '../LibraryExport.model'
import { LibraryExport } from '../LibraryExport.service'
import { originalFailure } from '../OriginalFailure.errors'

/** Allocate a filesystem-safe unique export name without overwriting existing library files. */
export function libraryExportPath(
  title: string,
  extension: string,
  directory?: string
): Promise<string> {
  return legacyPromise({
    runtime,
    effect: LibraryExport.use((owner) =>
      Effect.try({
        try: () =>
          directory === undefined
            ? path.join(settingsManager.get('downloadPath'), 'Exports')
            : directory,
        catch: failure
      }).pipe(Effect.flatMap((target) => owner.allocate(title, extension, target)))
    )
  })
}

const failure = (original: unknown) =>
  originalFailure({
    operation: 'libraryExportPath',
    original,
    legacyMessage: 'Unable to allocate export path'
  })
export const libraryExportLive = libraryExportLayer({
  mkdir: (directory) =>
    Effect.asVoid(
      Effect.tryPromise({ try: () => mkdir(directory, { recursive: true }), catch: failure })
    ),
  filename: (directory, title, extension) =>
    Effect.tryPromise({
      try: async () => {
        // Resolve symlinks before path.join can collapse a following parent segment.
        const target = await realpath(directory)
        const name = exportStem(path.basename(title))
        return path.join(target, `${name}-${randomUUID()}.${extension}`)
      },
      catch: failure
    })
})
const runtime = ManagedRuntime.make(libraryExportLive)
