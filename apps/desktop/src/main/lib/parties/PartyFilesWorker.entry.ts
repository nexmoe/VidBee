import { createHash, type Hash } from 'node:crypto'
import type { FileHandle } from 'node:fs/promises'
import { parentPort } from 'node:worker_threads'
import { isPhysicalPath, namedStamp, openPhysicalFile, physicalStamp } from './PartyFilesNode.js'
import type { Chunk, Command, ReadFailure, Reply } from './PartyFilesWorker.model.js'

interface Read {
  readonly id: number
  readonly file: FileHandle
  readonly hash: Hash
  bytes: bigint
  size: bigint
}

const readFailure = (error: unknown): ReadFailure => {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null
  switch (code) {
    case 'ENOENT':
    case 'ENOTDIR':
      return 'missing'
    case 'ELOOP':
    case 'EISDIR':
      return 'changed'
    default:
      return 'unavailable'
  }
}

const serve = (port: NonNullable<typeof parentPort>) => {
  const buffer = Buffer.alloc(1024 * 1024)
  let read: Read | undefined

  const reset = async () => {
    const previous = read
    read = undefined
    await previous?.file.close()
  }

  const readChunk = async (command: Chunk): Promise<Reply> => {
    const { id, path, stamp } = command
    if (read?.id !== id) {
      // A different request discards the interrupted hash and releases its handle.
      await reset()
      if (!isPhysicalPath(path)) {
        return { kind: 'failed', code: 'unavailable' }
      }
      if ((await namedStamp(path)) !== stamp) {
        return { kind: 'failed', code: 'changed' }
      }
      const hash = createHash('sha256')
      const file = await openPhysicalFile(path)
      read = { id, file, hash, bytes: 0n, size: 0n }
      const before = await file.stat({ bigint: true })
      if (physicalStamp(before) !== stamp || (await namedStamp(path)) !== stamp) {
        return { kind: 'failed', code: 'changed' }
      }
      read.size = before.size
    }

    const { file, hash, size } = read
    const { bytesRead } = await file.read(buffer, 0, buffer.length, null)
    read.bytes += BigInt(bytesRead)
    if (read.bytes > size) {
      return { kind: 'failed', code: 'changed' }
    }
    if (bytesRead > 0) {
      hash.update(buffer.subarray(0, bytesRead))
      if (read.bytes < size) {
        return { kind: 'more' }
      }
    }

    const after = await file.stat({ bigint: true })
    if (
      read.bytes !== size ||
      physicalStamp(after) !== stamp ||
      (await namedStamp(path)) !== stamp
    ) {
      return { kind: 'failed', code: 'changed' }
    }
    return { kind: 'verified', digest: hash.digest('hex') }
  }

  const handle = async (command: Command) => {
    if (command.kind === 'stop') {
      await reset()
      port.close()
      return
    }
    if (command.kind === 'reset') {
      await reset()
      port.postMessage({ kind: 'idle' } satisfies Reply)
      return
    }

    let reply: Reply
    try {
      reply = await readChunk(command)
    } catch (error) {
      reply = { kind: 'failed', code: readFailure(error) }
    }
    if (reply.kind !== 'more') {
      await reset()
    }
    port.postMessage(reply)
  }

  // The owner waits for each reply before sending another command.
  port.on('message', (command: Command) => {
    void handle(command).catch(() => {
      throw new Error('Party file verifier failed')
    })
  })
}

if (parentPort !== null) {
  serve(parentPort)
}
