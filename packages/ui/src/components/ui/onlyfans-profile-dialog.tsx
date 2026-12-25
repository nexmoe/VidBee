import { fanslyProfile } from '@vidbee/downloader-core/fansly-profile'
import {
  type OnlyFansCommand,
  type OnlyFansDownload,
  type OnlyFansProfile,
  type OnlyFansRecoveryRequest,
  type OnlyFansRecoveryView,
  onlyFansProfile
} from '@vidbee/downloader-core/onlyfans-profile'
import * as HashMap from 'effect/HashMap'
import * as HashSet from 'effect/HashSet'
import * as Option from 'effect/Option'
import { type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { resolveProfileMappingSources } from '../../lib/download-workflow'
import { profileMapStatus } from '../../lib/profile-map-status'
import { Button } from './button'
import { Checkbox } from './checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './dialog'
import { Input } from './input'

interface Props {
  url: string
  destination: string
  onClose: () => void
  command: (input: OnlyFansCommand) => Promise<OnlyFansProfile>
  download: (input: OnlyFansDownload) => Promise<{ count: number }>
  /** Extra mapping controls, shown under the Map buttons. */
  mapOptions?: ReactNode
  onMapAll?: (directory?: string) => void
  batchMapping?: boolean
  /** Called once a map has started, with the folder chosen in the dialog. */
  onMapStarted?: (url: string, customDownloadPath?: string) => void
  /** Checks saved files and queues downloads or restores. OnlyFans only. */
  recovery?: (request: OnlyFansRecoveryRequest) => Promise<OnlyFansRecoveryView>
}

type RecoveryItem = OnlyFansRecoveryView['files'][number]
type RecoveryRequest = OnlyFansRecoveryView['requests'][number]

const POLL_INTERVAL_MS = 1500
const isOutstanding = (request: RecoveryRequest) =>
  request.phase === 'waiting' || request.phase === 'running'

/** Saved-file state for one mapping source; results for any other source are dropped. */
const useOnlyFansRecovery = (recovery: Props['recovery'], url: string) => {
  const { t } = useTranslation()
  const enabled = Boolean(recovery)
  const latest = useRef<{ recovery: Props['recovery']; url: string | null }>({ recovery, url })
  const sent = useRef(0)
  const applied = useRef(0)
  const running = useRef(HashSet.empty<string>())
  const [pending, setPending] = useState(HashSet.empty<string>())
  const [saved, setSaved] = useState<{ url: string; view: OnlyFansRecoveryView } | null>(null)
  const [verifyingUrl, setVerifyingUrl] = useState<string | null>(null)
  const [failure, setFailure] = useState<{ url: string; message: string; poll: boolean } | null>(
    null
  )

  // Callers may pass a new function on every render, so it must not restart the checks.
  useEffect(() => {
    latest.current = { recovery, url }
    return () => {
      latest.current = { recovery, url: null }
    }
  }, [recovery, url])

  /** Returns whether the request succeeded and its source is still shown. */
  const send = useCallback(
    async (request: OnlyFansRecoveryRequest): Promise<boolean> => {
      const run = latest.current.recovery
      if (!run) {
        return false
      }
      sent.current += 1
      const order = sent.current
      const poll = request.action === 'status'
      try {
        const view = await run(request)
        if (latest.current.url !== request.url) {
          return false
        }
        if (order > applied.current) {
          applied.current = order
          setSaved({ url: request.url, view })
        }
        setFailure((current) => (current?.poll ? null : current))
        return true
      } catch (reason) {
        if (latest.current.url === request.url) {
          const message =
            reason instanceof Error ? reason.message : t('notifications.downloadFailed')
          setFailure((current) =>
            poll && current && !current.poll ? current : { url: request.url, message, poll }
          )
        }
        return false
      }
    },
    [t]
  )

  const verify = useCallback(async () => {
    setFailure(null)
    setVerifyingUrl(url)
    await send({ url, action: 'verify' })
    setVerifyingUrl((current) => (current === url ? null : current))
  }, [send, url])

  /** Runs a user action once; repeated clicks are ignored until it settles. */
  const act = async (key: string, request: OnlyFansRecoveryRequest): Promise<boolean> => {
    if (HashSet.has(running.current, key)) {
      return false
    }
    running.current = HashSet.add(running.current, key)
    setPending(running.current)
    setFailure(null)
    const accepted = await send(request)
    running.current = HashSet.remove(running.current, key)
    setPending(running.current)
    return accepted
  }

  useEffect(() => {
    if (enabled) {
      void verify()
    }
  }, [enabled, verify])
  useEffect(() => {
    if (!enabled) {
      return
    }
    let polling = false
    const timer = setInterval(async () => {
      if (polling) {
        return
      }
      polling = true
      await send({ url, action: 'status' })
      polling = false
    }, POLL_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [enabled, send, url])

  const view = saved?.url === url ? saved.view : null
  const error = failure?.url === url ? failure.message : ''
  return {
    act,
    // Nothing is known before the first answer, so that counts as checking too.
    checking: enabled && (verifyingUrl === url || (view ? view.checking : !error)),
    error,
    pending,
    verify,
    view
  }
}

/** Page and item counts for a running map, with the time since OnlyFans last answered. */
const MappingProgress = ({ profile, source }: { profile: OnlyFansProfile; source: string }) => {
  const { t } = useTranslation()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const { lastResponseAt } = profile
  return (
    <div className="text-muted-foreground text-sm">
      <p aria-live="polite" role="status">
        {t('onlyFansRecovery.mappingProgress', {
          source,
          pages: profile.pages,
          items: profile.items.length
        })}
        {lastResponseAt === undefined && ` · ${t('onlyFansRecovery.mappingWaiting')}`}
      </p>
      {/* Kept out of the live region, which would otherwise be read out every second. */}
      {lastResponseAt !== undefined && (
        <p className="tabular-nums">
          {t('onlyFansRecovery.lastResponse', {
            seconds: Math.max(0, Math.floor((now - lastResponseAt) / 1000))
          })}
        </p>
      )}
    </div>
  )
}

/** Queued, skipped and failed counts for each request, including earlier ones after reopening. */
const RecoveryRequests = ({
  requests,
  pending,
  onCancel
}: {
  requests: readonly RecoveryRequest[]
  pending: HashSet.HashSet<string>
  onCancel: (requestId: string) => void
}) => {
  const { t } = useTranslation()
  const reasonText = (reason: string) =>
    t([`onlyFansRecovery.${reason}`, 'onlyFansRecovery.failed'])
  return (
    <section
      aria-label={t('onlyFansRecovery.requests')}
      className="max-h-40 shrink-0 space-y-2 overflow-y-auto"
    >
      {requests.map((request) => (
        <div className="rounded-md border p-3 text-sm" key={request.id}>
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1" role="status">
              {t(
                request.action === 'restore'
                  ? 'onlyFansRecovery.restoreRequest'
                  : 'onlyFansRecovery.downloadRequest',
                { count: request.itemIds.length }
              )}
              {' · '}
              {t(`onlyFansRecovery.${request.phase}`)}
            </p>
            {request.phase === 'waiting' && (
              <Button
                disabled={HashSet.has(pending, request.id)}
                onClick={() => onCancel(request.id)}
                size="sm"
                variant="outline"
              >
                {t('onlyFansRecovery.cancel')}
              </Button>
            )}
          </div>
          <p className="text-muted-foreground">
            {t('onlyFansRecovery.results', {
              queued: request.queued,
              skipped: request.skipped.length,
              failed: request.failed.length
            })}
          </p>
          {request.skipped.length + request.failed.length > 0 && (
            <ul className="mt-1 text-muted-foreground">
              {request.skipped.map((item) => (
                <li key={`skipped-${item.id}`}>
                  {t('onlyFansRecovery.skippedItem', {
                    id: item.id,
                    reason: reasonText(item.reason)
                  })}
                </li>
              ))}
              {request.failed.map((item) => (
                <li className="text-destructive" key={`failed-${item.id}`}>
                  {t('onlyFansRecovery.failedItem', {
                    id: item.id,
                    reason: reasonText(item.reason)
                  })}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  )
}

/** Shared profile controls; desktop IPC and web RPC supply the same contract. */
export function OnlyFansProfileDialog({
  url,
  destination,
  onClose,
  command,
  download,
  mapOptions,
  onMapAll,
  batchMapping,
  onMapStarted,
  recovery
}: Props) {
  const { t } = useTranslation()
  const isFansly = Boolean(fanslyProfile(url))
  const initialOnlyFans = onlyFansProfile(url)
  const chatId = initialOnlyFans?.chatId
  const [creatorUsername, setCreatorUsername] = useState(
    chatId ? undefined : initialOnlyFans?.username
  )
  const [linkedChatId, setLinkedChatId] = useState(chatId)
  const sources = useMemo(
    () => resolveProfileMappingSources(url, { creatorUsername, chatId: linkedChatId }),
    [url, creatorUsername, linkedChatId]
  )
  const [sourceKey, setSourceKey] = useState(sources.selectedKey)
  useEffect(() => {
    if (sources.selectedKey && !sources.options.some((option) => option.key === sourceKey)) {
      setSourceKey(sources.selectedKey)
    }
  }, [sourceKey, sources])
  const selectedSource = sources.options.find((option) => option.key === sourceKey)
  const targetUrl = selectedSource?.url ?? url
  const targetProfile = onlyFansProfile(targetUrl)
  const targetIsChat = Boolean(targetProfile?.chatId)
  const targetIsPurchased = Boolean(targetProfile?.purchasedUserId)
  const platform = isFansly ? 'Fansly' : 'OnlyFans'
  const inputId = useId()
  const [profile, setProfile] = useState<OnlyFansProfile | null>(null)
  const [selected, setSelected] = useState(HashSet.empty<string>())
  const [category, setCategory] = useState<'media' | 'photos' | 'videos'>('media')
  const [directory, setDirectory] = useState(destination)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const shownUrl = useRef(targetUrl)
  useEffect(() => {
    shownUrl.current = targetUrl
  }, [targetUrl])
  const files = useOnlyFansRecovery(isFansly ? undefined : recovery, targetUrl)
  const hasRecovery = Boolean(recovery) && !isFansly
  const refresh = useCallback(async () => {
    const value = await command({ url: targetUrl, action: 'get' })
    if (shownUrl.current !== targetUrl) {
      return
    }
    setProfile(value)
    setCreatorUsername((current) => value.creatorUsername ?? current)
    setLinkedChatId((current) => value.linkedChatId ?? value.chatId ?? current)
  }, [command, targetUrl])
  useEffect(() => {
    let disposed = false
    let pending = false
    const read = async () => {
      if (pending) {
        return
      }
      pending = true
      try {
        const value = await command({ url: targetUrl, action: 'get' })
        if (!disposed) {
          setProfile(value)
          setCreatorUsername((current) => value.creatorUsername ?? current)
          setLinkedChatId((current) => value.linkedChatId ?? value.chatId ?? current)
        }
      } catch (failure) {
        if (!disposed) {
          setError(failure instanceof Error ? failure.message : t('notifications.downloadFailed'))
        }
      } finally {
        pending = false
      }
    }
    void read()
    const timer = setInterval(() => {
      void read()
    }, 1500)
    return () => {
      disposed = true
      clearInterval(timer)
    }
  }, [command, targetUrl, t])
  const act = async (action: OnlyFansCommand['action']) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const mapped = await command({
        url: targetUrl,
        action,
        category: isFansly
          ? (selectedSource?.category ?? 'media')
          : targetIsChat || targetIsPurchased
            ? 'media'
            : category
      })
      if (shownUrl.current === targetUrl) {
        setProfile(mapped)
        setCreatorUsername((current) => mapped.creatorUsername ?? current)
        setLinkedChatId((current) => mapped.linkedChatId ?? mapped.chatId ?? current)
      }
      if (action === 'map') {
        onMapStarted?.(targetUrl, directory.trim() || undefined)
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('notifications.downloadFailed'))
    } finally {
      setBusy(false)
    }
  }
  const items =
    profile?.items.filter((item) => category === 'media' || item.category === category) ?? []
  const fileById = useMemo(
    () => HashMap.fromIterable((files.view?.files ?? []).map((file) => [file.id, file] as const)),
    [files.view]
  )
  const fileFor = (id: string) => Option.getOrUndefined(HashMap.get(fileById, id))
  const requests = files.view?.requests ?? []
  const requestedIds = HashSet.fromIterable(
    requests.filter(isOutstanding).flatMap((request) => [...request.itemIds])
  )
  const idsWithFileState = (state: RecoveryItem['state']) =>
    items
      .filter(
        (item) =>
          item.state === 'available' &&
          fileFor(item.id)?.state === state &&
          !HashSet.has(requestedIds, item.id)
      )
      .map((item) => item.id)
  const pendingIds = hasRecovery
    ? idsWithFileState('never')
    : items.filter((item) => item.state === 'available' && !item.downloaded).map((item) => item.id)
  const missingIds = hasRecovery ? idsWithFileState('missing') : []
  const selectableIds = HashSet.fromIterable([...pendingIds, ...missingIds])
  const selectedPendingIds = pendingIds.filter((id) => HashSet.has(selected, id))
  const selectedMissingIds = missingIds.filter((id) => HashSet.has(selected, id))
  const allPendingSelected =
    pendingIds.length > 0 && pendingIds.every((id) => HashSet.has(selected, id))
  const mapping = profile?.state === 'mapping'
  const { verify } = files
  const mappedUrl = useRef<string | null>(null)
  // A finished map can list new items, so their files need checking as well.
  useEffect(() => {
    if (mapping) {
      mappedUrl.current = targetUrl
    } else if (profile && mappedUrl.current) {
      const finished = mappedUrl.current === targetUrl
      mappedUrl.current = null
      if (finished && hasRecovery) {
        void verify()
      }
    }
  }, [hasRecovery, mapping, profile, targetUrl, verify])
  const submitRecovery = async (action: 'download' | 'restore', itemIds: string[]) => {
    const accepted = await files.act('submit', {
      url: targetUrl,
      action,
      itemIds,
      customDownloadPath: directory.trim() || undefined
    })
    if (accepted) {
      setSelected((current) => HashSet.difference(current, HashSet.fromIterable(itemIds)))
    }
  }
  const fileStateText = (id: string) => {
    const state = fileFor(id)?.state ?? 'unverified'
    return t(
      state === 'unverified' && files.checking
        ? 'onlyFansRecovery.checking'
        : `onlyFansRecovery.${state}`
    )
  }
  const accessText = (item: OnlyFansProfile['items'][number]) => {
    if (item.state === 'drm') {
      return 'DRM'
    }
    return t(
      item.state === 'available'
        ? 'instagramProfile.states.ready'
        : item.state === 'unsupported'
          ? 'instagramProfile.states.unavailable'
          : 'onlyFans.locked'
    )
  }
  const submitting = HashSet.has(files.pending, 'submit')
  const stateLabels = {
    idle: 'instagramResume.unscanned',
    mapping: 'onlyFans.mapping',
    partial: 'onlyFans.partial',
    complete: 'instagramProfile.states.ready',
    'auth-required': 'instagramProfile.states.auth-required',
    error: 'instagramProfile.states.unavailable'
  }
  const status = profile
    ? profileMapStatus({
        categoryScoped: !(isFansly || targetIsPurchased),
        listedCount: items.length,
        mapCategory: profile.category,
        mapping,
        state: profile.state,
        tab: category
      })
    : null
  const stopped = !isFansly && (status === 'partial' || status === 'error')
  const mapLabel = stopped ? 'onlyFansRecovery.mapAgain' : 'instagramResume.map'
  const mappedCategory =
    profile?.category === 'photos' || profile?.category === 'videos'
      ? `onlyFans.routes.${profile.category}`
      : 'instagramProfile.categories.posts'
  const shownError = error || files.error || profile?.error
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
      open
    >
      <DialogContent className="flex max-h-[90vh] flex-col overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {platform} ·{' '}
            {creatorUsername
              ? `@${creatorUsername}`
              : chatId
                ? t('onlyFans.chat', { id: chatId })
                : `@${profile?.username ?? ''}`}
          </DialogTitle>
          <DialogDescription>
            {t(
              targetIsChat
                ? 'onlyFans.chatHint'
                : isFansly
                  ? 'fansly.sessionHint'
                  : 'onlyFans.sessionHint'
            )}
          </DialogDescription>
        </DialogHeader>
        {sources.options.length > 0 && (
          <nav
            aria-label={chatId ? t('onlyFans.chat', { id: chatId }) : platform}
            className="flex flex-wrap gap-2"
          >
            {sources.options.map((option) => (
              <Button
                disabled={busy || mapping}
                key={option.key}
                onClick={() => {
                  setSourceKey(option.key)
                  setProfile(null)
                  setSelected(HashSet.empty<string>())
                  setError('')
                  setNotice('')
                }}
                variant={sourceKey === option.key ? 'default' : 'outline'}
              >
                {t(option.labelKey)}
              </Button>
            ))}
          </nav>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={batchMapping || busy || mapping}
            onClick={() => {
              void act('open')
            }}
            variant="outline"
          >
            {t('onlyFans.openBrowser')}
          </Button>
          {(['media', 'photos', 'videos'] as const).map((value) => (
            <Button
              key={value}
              onClick={() => {
                setCategory(value)
                setSelected(HashSet.empty<string>())
              }}
              variant={category === value ? 'default' : 'outline'}
            >
              {t(
                value === 'media'
                  ? 'download.all'
                  : value === 'photos'
                    ? 'profileCollections.photos'
                    : 'onlyFans.videos'
              )}
            </Button>
          ))}
          <Button
            disabled={batchMapping || busy}
            onClick={() => {
              void act(mapping ? 'stop' : 'map')
            }}
            variant="outline"
          >
            {t(mapping ? 'instagramResume.stop' : mapLabel)}
          </Button>
          {onMapAll && (
            <Button
              disabled={batchMapping || busy || mapping}
              onClick={() => onMapAll(directory.trim() || undefined)}
              variant="outline"
            >
              {t('instagramResume.mapAll')}
            </Button>
          )}
        </div>
        {mapOptions}
        {profile && mapping && !isFansly ? (
          <MappingProgress
            profile={profile}
            source={t(
              selectedSource && selectedSource.key !== 'profile'
                ? selectedSource.labelKey
                : mappedCategory
            )}
          />
        ) : (
          <p aria-live="polite" className="text-muted-foreground text-sm" role="status">
            {status ? t(stateLabels[status]) : t('download.loading')}
            {' · '}
            {t('instagramProfile.sourceTotal', { count: items.length })}
          </p>
        )}
        {stopped && (
          <p className="text-sm">
            {t(status === 'error' ? 'onlyFansRecovery.errorHint' : 'onlyFansRecovery.partialHint')}
          </p>
        )}
        {profile?.state === 'auth-required' && (
          <p className="text-sm">{t(isFansly ? 'fansly.sessionHint' : 'onlyFans.sessionHint')}</p>
        )}
        {shownError && (
          <p className="break-words text-destructive text-sm" role="alert">
            {shownError}
          </p>
        )}
        {notice && (
          <p className="text-sm" role="status">
            {notice}
          </p>
        )}
        {requests.length > 0 && (
          <RecoveryRequests
            onCancel={(requestId) => {
              void files.act(requestId, { url: targetUrl, action: 'cancel', requestId })
            }}
            pending={files.pending}
            requests={requests}
          />
        )}
        <div className="min-h-36 flex-1 space-y-2 overflow-y-auto">
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={pendingIds.length === 0 && (hasRecovery || HashSet.size(selected) === 0)}
              onClick={() => {
                setSelected(
                  allPendingSelected ? HashSet.empty<string>() : HashSet.fromIterable(pendingIds)
                )
              }}
              variant="outline"
            >
              {allPendingSelected
                ? t('history.clearSelection')
                : t('onlyFans.selectNotDownloaded', { count: pendingIds.length })}
            </Button>
            {hasRecovery && (
              <>
                <Button
                  disabled={missingIds.length === 0}
                  onClick={() => setSelected(HashSet.fromIterable(missingIds))}
                  variant="outline"
                >
                  {t('onlyFansRecovery.selectMissing', { count: missingIds.length })}
                </Button>
                <Button
                  disabled={files.checking}
                  onClick={() => {
                    void files.verify()
                  }}
                  variant="outline"
                >
                  {t(files.checking ? 'onlyFansRecovery.checking' : 'onlyFansRecovery.verify')}
                </Button>
              </>
            )}
          </div>
          {items.map((item) => (
            <label
              className="flex items-center gap-3 rounded-md border p-3 text-sm"
              htmlFor={`${inputId}-${item.id}`}
              key={item.id}
            >
              <Checkbox
                checked={
                  HashSet.has(selected, item.id) &&
                  (!hasRecovery || HashSet.has(selectableIds, item.id))
                }
                disabled={
                  hasRecovery ? !HashSet.has(selectableIds, item.id) : item.state !== 'available'
                }
                id={`${inputId}-${item.id}`}
                onCheckedChange={(checked) => {
                  setSelected((previous) =>
                    checked ? HashSet.add(previous, item.id) : HashSet.remove(previous, item.id)
                  )
                }}
              />
              <span className="min-w-0 flex-1">
                {item.postId} / {item.id}
                {fileFor(item.id)?.path && (
                  <span className="block break-all text-muted-foreground text-xs">
                    {fileFor(item.id)?.path}
                  </span>
                )}
              </span>
              <span className="text-muted-foreground">
                {hasRecovery ? (
                  <>
                    <span className="block">
                      {t('onlyFansRecovery.file', { state: fileStateText(item.id) })}
                    </span>
                    <span className="block">
                      {t('onlyFansRecovery.accessState', { state: accessText(item) })}
                    </span>
                  </>
                ) : item.downloaded ? (
                  t('download.completed')
                ) : (
                  accessText(item)
                )}
              </span>
            </label>
          ))}
        </div>
        <div className="shrink-0 space-y-3 border-t pt-3">
          <label className="space-y-1 text-sm" htmlFor={inputId}>
            {t('settings.downloadPath')}
            <Input
              id={inputId}
              onChange={(event) => setDirectory(event.target.value)}
              value={directory}
            />
          </label>
          {hasRecovery ? (
            <div className="flex flex-wrap gap-2">
              <Button
                className="flex-1"
                disabled={submitting || selectedPendingIds.length === 0}
                onClick={() => {
                  void submitRecovery('download', selectedPendingIds)
                }}
              >
                {t('instagramProfile.downloadSelected')} ({selectedPendingIds.length})
              </Button>
              <Button
                className="flex-1"
                disabled={submitting || selectedMissingIds.length === 0}
                onClick={() => {
                  void submitRecovery('restore', selectedMissingIds)
                }}
              >
                {t('onlyFansRecovery.restoreSelected')} ({selectedMissingIds.length})
              </Button>
            </div>
          ) : (
            <Button
              className="w-full"
              disabled={busy || mapping || HashSet.size(selected) === 0}
              onClick={async () => {
                setBusy(true)
                setError('')
                try {
                  const result = await download({
                    url: targetUrl,
                    itemIds: [...selected],
                    customDownloadPath: directory.trim() || undefined
                  })
                  setNotice(
                    result.count
                      ? t('onlyFans.queued', { count: result.count })
                      : t('instagramResume.alreadySaved')
                  )
                  setSelected(HashSet.empty<string>())
                  await refresh()
                } catch (failure) {
                  setError(
                    failure instanceof Error ? failure.message : t('notifications.downloadFailed')
                  )
                } finally {
                  setBusy(false)
                }
              }}
            >
              {t('instagramProfile.downloadSelected')} ({HashSet.size(selected)})
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
