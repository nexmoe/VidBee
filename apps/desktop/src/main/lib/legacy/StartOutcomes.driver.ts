interface Engine {
  readonly on: {
    (event: 'download-error', listener: (id: string, error: Error) => void): unknown
    (event: 'download-removed' | 'download-cancelled', listener: (id: string) => void): unknown
  }
  readonly getPendingStart: (id: string) => unknown
}

const LIMIT = 200
let ended: readonly { readonly id: string; readonly message: string }[] = []

/**
 * Remember why starts ended before the queue had them. The queue can only answer for downloads that
 * it holds, so without this an agent never learns that a page could not be read.
 */
export const watchStarts = (engine: Engine, queued: (id: string) => boolean): void => {
  const note = (id: string, message: string) => {
    if (!queued(id)) {
      ended = [...ended.filter((row) => row.id !== id), { id, message }].slice(-LIMIT)
    }
  }
  engine.on('download-error', (id, error) => note(id, error.message))
  engine.on('download-cancelled', (id) => note(id, 'The start was cancelled.'))
  engine.on('download-removed', (id) => {
    // The queue also reports removed history rows. Only a start that is still pending was a duplicate.
    if (engine.getPendingStart(id) !== undefined) {
      note(id, 'Another download already holds this media.')
    }
  })
}

/** The reason why a recent start ended before the queue had it. */
export const endedStart = (id: string): string | undefined =>
  ended.find((row) => row.id === id)?.message
