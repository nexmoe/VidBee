import { useCallback, useEffect, useRef, useState } from 'react'
import type { FailureCode, Page, Status } from '../../../../shared/Parties.model'
import { PartyFailure } from '../../../../shared/Parties.model'
import { partyClient } from '../../runtime/PartyClient.entry'

export const failureCode = (error: unknown): FailureCode => {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return 'unavailable'
  }
  switch (error.code) {
    case 'invalid':
    case 'claimed':
    case 'stalePreview':
    case 'staleCursor':
    case 'conflict':
    case 'changed':
    case 'missing':
    case 'pending':
    case 'partial':
    case 'cleanup':
    case 'newer':
    case 'recovery':
    case 'oversize':
    case 'cancelled':
    case 'folder':
      return error.code
    default:
      return 'unavailable'
  }
}

export const fileName = (path: string): string => path.split(/[/\\]/).pop() || path

export const usePartyStatus = () => {
  const [status, setStatus] = useState<Status>()
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState<FailureCode>()
  const latest = useRef(0)
  const acceptRevision = useCallback((next: number) => {
    if (next <= latest.current) {
      return
    }
    latest.current = next
    setRevision(next)
  }, [])
  const acceptStatus = useCallback(
    (next: Status) => {
      if (next.revision < latest.current) {
        return
      }
      acceptRevision(next.revision)
      setStatus(next)
      setError(undefined)
    },
    [acceptRevision]
  )

  useEffect(() => {
    let active = true
    let timer: number | undefined
    let pending = false
    let lastStart = Number.NEGATIVE_INFINITY
    const schedule = () => {
      window.clearTimeout(timer)
      if (!active || pending || document.visibilityState === 'hidden') {
        return
      }
      timer = window.setTimeout(
        () => {
          pending = true
          lastStart = performance.now()
          void partyClient()
            .then((api) => api['Parties.Status']({}))
            .then(
              (next) => {
                if (active) {
                  acceptStatus(next)
                }
              },
              (reason: unknown) => {
                if (active) {
                  setError(failureCode(reason))
                }
              }
            )
            .finally(() => {
              pending = false
              schedule()
            })
        },
        Math.max(0, 600 - (performance.now() - lastStart))
      )
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      active = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [acceptStatus])

  return { status, revision, error, acceptRevision, acceptStatus }
}

interface Result<A> {
  requestId?: string
  scope: string
  data?: A
  error?: FailureCode
  loading: boolean
}

export function usePartyQuery<A>(
  scope: string,
  revision: number,
  load: (active: () => boolean) => Promise<A>,
  enabled = true
) {
  const loader = useRef(load)
  loader.current = load
  const [result, setResult] = useState<Result<A>>({ scope, loading: true })
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((value) => value + 1), [])
  useEffect(() => {
    if (!enabled) {
      return
    }
    let active = true
    const requestId = JSON.stringify([scope, revision, attempt])
    setResult((previous) => ({
      requestId,
      scope,
      data: previous.scope === scope ? previous.data : undefined,
      loading: true
    }))
    void loader
      .current(() => active)
      .then(
        (data) => {
          if (active) {
            setResult((prior) =>
              prior.requestId === requestId ? { scope, requestId, data, loading: false } : prior
            )
          }
        },
        (reason: unknown) => {
          if (active) {
            setResult({ requestId, scope, loading: false, error: failureCode(reason) })
          }
        }
      )
    return () => {
      active = false
    }
  }, [scope, revision, attempt, enabled])
  return {
    ...(enabled && result.scope === scope
      ? result
      : { loading: enabled, data: undefined, error: undefined }),
    retry
  }
}

/** Reload the loaded depth after a revision. Never stitch together pages from different revisions. */
export function usePartyPages<A>(
  scope: string,
  revision: number,
  load: (cursor?: string) => Promise<Page<A>>,
  enabled = true
) {
  const depth = useRef({ scope, pages: 1 })
  const append = useRef<Page<A> | undefined>(undefined)
  const result = usePartyQuery(
    scope,
    revision,
    async (active) => {
      if (depth.current.scope !== scope) {
        depth.current = { scope, pages: 1 }
        append.current = undefined
      }
      const prefix = append.current
      const count = depth.current.pages
      append.current = undefined
      const read = async (initial?: Page<A>): Promise<Page<A>> => {
        let current = initial ?? (await load())
        if (current.revision < revision) {
          throw PartyFailure.make({ code: 'staleCursor' })
        }
        const rows = [...current.rows]
        const baseline = current.revision
        for (let page = initial ? count - 1 : 1; page < count && current.next !== null; page += 1) {
          if (!active()) {
            throw PartyFailure.make({ code: 'cancelled' })
          }
          current = await load(current.next)
          if (current.revision !== baseline) {
            throw PartyFailure.make({ code: 'staleCursor' })
          }
          rows.push(...current.rows)
        }
        return { ...current, rows }
      }
      try {
        return await read(prefix?.revision === revision ? prefix : undefined)
      } catch (reason) {
        if (failureCode(reason) !== 'staleCursor' || !active()) {
          throw reason
        }
        return read()
      }
    },
    enabled
  )
  const more = () => {
    if (result.loading || !result.data?.next || append.current) {
      return
    }
    append.current = result.data
    depth.current.pages += 1
    result.retry()
  }
  return { ...result, more }
}
