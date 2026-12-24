/**
 * Main refuses requests beyond 64 at once per window, and a fast scroll mounts hundreds of rows.
 * Rows wait here instead, and a row that scrolls away before its turn sends nothing.
 */
const RETRY_DELAYS_MS = [150, 500, 1500]

const isRefusal = (error: unknown): boolean =>
  error instanceof Error && error.message.includes('OperationCapacity')

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export type MediaQueue = <T>(
  run: () => Promise<T>,
  isWanted?: () => boolean
) => Promise<T | undefined>

/** Run at most `limit` requests at once. One nobody wants any more resolves to `undefined`. */
export const createMediaQueue = (limit: number, delays = RETRY_DELAYS_MS): MediaQueue => {
  const waiting: Array<() => void> = []
  let running = 0

  const release = () => {
    // The newest request belongs to the rows on screen now.
    const next = waiting.pop()
    if (next) {
      next()
    } else {
      running -= 1
    }
  }

  return async (run, isWanted) => {
    if (running < limit) {
      running += 1
    } else {
      await new Promise<void>((resolve) => {
        waiting.push(resolve)
      })
    }
    try {
      for (let attempt = 0; ; attempt += 1) {
        if (isWanted?.() === false) {
          return
        }
        try {
          return await run()
        } catch (error) {
          // Other parts of the window share the limit, so a refusal only means "later".
          const delay = delays[attempt]
          if (delay === undefined || !isRefusal(error)) {
            throw error
          }
          await pause(delay)
        }
      }
    } finally {
      release()
    }
  }
}

// Separate queues, so slow sites and video frames never hold up quick answers. Together they leave
// about a third of the window's limit to the rest of the app.
export const queueFileCheck = createMediaQueue(8)
export const queueImage = createMediaQueue(24)
export const queuePoster = createMediaQueue(8)

/** Give up on a request after this long, counted from when it is sent, not while it waits. */
const IMAGE_TIMEOUT_MS = 30_000

/** Resolve to `undefined` when an image request takes too long. */
export const withImageTimeout = async <T>(request: Promise<T>): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), IMAGE_TIMEOUT_MS)
  })
  try {
    return await Promise.race([request, timeout])
  } finally {
    clearTimeout(timer)
  }
}
