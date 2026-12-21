import * as ManagedRuntime from 'effect/ManagedRuntime'
import { filesSupplierLayer } from '../../ipc/legacy/FilesSupplier.entry'
import { Files } from '../Files.service'

// Share the renderer's file operations and Electron hosts without creating an IPC sender.
const runtime = ManagedRuntime.make(filesSupplierLayer)

export const mcpFiles = {
  defaultPath: (signal: AbortSignal) =>
    runtime.runPromise(
      Files.use((files) => files.getDefaultDownloadPath),
      { signal }
    ),
  exists: (file: string, signal: AbortSignal) =>
    runtime.runPromise(
      Files.use((files) => files.fileExists(file)),
      { signal }
    ),
  validate: (file: string, signal: AbortSignal) =>
    runtime.runPromise(
      Files.use((files) => files.validateCookiesFile(file)),
      { signal }
    ),
  open: (file: string, signal: AbortSignal) =>
    runtime.runPromise(
      Files.use((files) => files.openFile(file)),
      { signal }
    ),
  saveCopy: (sourcePath: string, extension: 'jpg' | 'png', data: Uint8Array, signal: AbortSignal) =>
    runtime.runPromise(
      Files.use((files) => files.saveImageCopy({ sourcePath, extension, data })),
      { signal }
    ),
  // Once accepted, finish removal even if the client disconnects.
  remove: (file: string) => runtime.runPromise(Files.use((files) => files.deleteFile(file)))
}
