import {
  isDedicatedSessionPlatform,
  MAPPED_PROFILE_SITE_LABELS,
  resolveMappedProfileSource
} from '@vidbee/downloader-core/mapped-profile-source'
import type { SocialMappedProfile } from '@vidbee/downloader-core/social-media-service'
import { isProfilePlatform } from '@vidbee/subscriptions-core/types'
import { Clock, Loader2 } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './button'
import { Checkbox } from './checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './dialog'
import { Input } from './input'
import { type TikTokSignInPreference, TikTokSignInSelect } from './tiktok-sign-in'

interface Props {
  url: string
  destination?: string
  onClose: () => void
  getProfile: (url: string) => Promise<SocialMappedProfile>
  openLogin?: (url: string) => Promise<unknown>
  tiktokSignIn?: TikTokSignInPreference
  /** `directory` is the folder chosen in the dialog when the map was asked for. */
  mapProfile: (url: string, category: string, directory?: string) => Promise<SocialMappedProfile>
  stopProfile: (url: string) => Promise<SocialMappedProfile>
  downloadItems: (
    url: string,
    category: string,
    ids: string[],
    destination?: string
  ) => Promise<{ count: number }>
  /**
   * Queue caption-only transcripts for the selected videos instead of downloading them.
   * Shown for YouTube channels when given.
   */
  transcribeItems?: (
    url: string,
    category: string,
    ids: string[],
    destination?: string
  ) => Promise<{ count: number }>
  /**
   * Queued and running jobs for this profile, by category. When given, categories queue
   * independently instead of one map at a time.
   */
  jobs?: ReadonlyMap<string, { readonly position?: number }>
  /** Cancels the queued or running job for one category. */
  cancelJob?: (category: string) => Promise<unknown>
  /** Extra mapping controls, shown under the Map buttons. */
  mapOptions?: ReactNode
  onMapAll?: (directory?: string) => void
  batchMapping?: boolean
  /** Subscribe to this account; receives the profile URL and the open category. */
  onSubscribe?: (profileUrl: string, category: string) => void
  subscribed?: boolean
}

/** Category names live in three i18n namespaces, by the platform that owns them. */
export const categoryLabelKey = (platform: string | undefined, key: string): string => {
  if (key === 'reels') {
    return 'instagramProfile.categories.reels'
  }
  if (platform === 'facebook' || platform === 'vsco' || ((platform === 'linkedin' || platform === 'vk') && key === 'photos')) {
    return `profileCollections.${key}`
  }
  return `socialMedia.categories.${key}`
}

/** Saved post references are mapped before any media download is queued. */
export function SocialProfileDialog({
  url,
  destination,
  onClose,
  getProfile,
  openLogin,
  tiktokSignIn,
  mapProfile,
  stopProfile,
  downloadItems,
  transcribeItems,
  onSubscribe,
  subscribed = false,
  jobs,
  cancelJob,
  mapOptions,
  onMapAll,
  batchMapping
}: Props) {
  const { t } = useTranslation()
  const inputId = useId()
  const getProfileRef = useRef(getProfile)
  getProfileRef.current = getProfile
  const source = resolveMappedProfileSource(url)
  const signIn = source?.platform === 'tiktok' ? tiktokSignIn : undefined
  const usesDedicatedSession = Boolean(
    openLogin && isDedicatedSessionPlatform(source?.platform) && signIn?.value !== 'settings'
  )
  const [profile, setProfile] = useState<SocialMappedProfile | null>(null)
  const [category, setCategory] = useState(
    source?.categories.find((entry) => entry.key === source.category)?.key ??
      source?.categories[0]?.key ??
      'posts'
  )
  const [selected, setSelected] = useState(new Set<string>())
  const [directory, setDirectory] = useState(destination ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let disposed = false
    const refresh = async () => {
      try {
        const value = await getProfileRef.current(url)
        if (!disposed) {
          setProfile(value)
        }
      } catch (failure) {
        if (!disposed) {
          setError(failure instanceof Error ? failure.message : t('notifications.downloadFailed'))
        }
      }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 1500)
    return () => {
      disposed = true
      clearInterval(timer)
    }
  }, [t, url])

  const act = async (action: 'open' | 'map' | 'cancel' | 'stop') => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (action === 'open') {
        await openLogin?.(url)
      } else if (action === 'map') {
        setProfile(await mapProfile(url, category, directory.trim() || undefined))
      } else if (action === 'cancel') {
        await cancelJob?.(category)
        setProfile(await getProfileRef.current(url))
      } else {
        setProfile(await stopProfile(url))
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('notifications.downloadFailed'))
    } finally {
      setBusy(false)
    }
  }
  const mapped = profile?.categories[category]
  const items = mapped?.items ?? []
  const queueAware = jobs !== undefined && cancelJob !== undefined
  const job = jobs?.get(category)
  // The open category is mid-traversal; its list is still growing. Until the shared job
  // list reports the category (its poll lags a map request), the saved state tells.
  const mapping = job ? job.position === undefined : mapped?.state === 'mapping'
  // Any traversal for this profile holds its signed-in session.
  const profileBusy = queueAware ? (jobs?.size ?? 0) > 0 || mapping : mapping
  const allSelected = items.length > 0 && items.every((item) => selected.has(item.id))
  const stateKey = {
    unscanned: 'instagramResume.unscanned',
    mapping: 'onlyFans.mapping',
    partial: 'onlyFans.partial',
    complete: 'instagramProfile.states.ready',
    'auth-required': 'instagramProfile.states.auth-required',
    error: 'instagramProfile.states.unavailable'
  } as const

  const queueSelected = async (
    queue: (
      url: string,
      category: string,
      ids: string[],
      destination?: string
    ) => Promise<{ count: number }>,
    message: (count: number) => string
  ) => {
    const submitted = [...selected]
    setBusy(true)
    setError('')
    try {
      const result = await queue(url, category, submitted, directory.trim() || undefined)
      setNotice(message(result.count))
      // Keep anything selected while the request was pending.
      setSelected((current) => {
        const next = new Set(current)
        for (const id of submitted) {
          next.delete(id)
        }
        return next
      })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('notifications.downloadFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
      open
    >
      <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {source ? MAPPED_PROFILE_SITE_LABELS[source.platform] : ''} ·{' '}
            {profile?.owner ?? source?.owner}
          </DialogTitle>
          <DialogDescription>{t('socialMedia.categoriesLabel')}</DialogDescription>
        </DialogHeader>
        {signIn ? (
          <TikTokSignInSelect
            disabled={busy || profileBusy || batchMapping}
            onSavingChange={setBusy}
            preference={signIn}
          />
        ) : (
          source?.categories.some((entry) => entry.requiresAuth) && (
            <p className="text-muted-foreground text-sm">
              {t(usesDedicatedSession ? 'socialMedia.profileSessionHint' : 'socialMedia.auth')}
            </p>
          )
        )}
        <div className="flex flex-wrap gap-2">
          {usesDedicatedSession && (
            <Button
              disabled={busy || profileBusy || batchMapping}
              onClick={() => void act('open')}
              variant="outline"
            >
              {t('onlyFans.openBrowser')}
            </Button>
          )}
          {queueAware ? (
            <>
              <Button
                disabled={busy || batchMapping}
                onClick={() => void act(job ? 'cancel' : mapping ? 'stop' : 'map')}
                variant="outline"
              >
                {t(
                  job
                    ? 'instagramResume.cancelJob'
                    : mapping
                      ? 'instagramResume.stop'
                      : 'instagramResume.map'
                )}
              </Button>
              {onMapAll && (
                <Button
                  disabled={busy || batchMapping || profileBusy}
                  onClick={() => onMapAll(directory.trim() || undefined)}
                  variant="outline"
                >
                  {t('instagramResume.mapAll')}
                </Button>
              )}
              {(jobs?.size ?? 0) > 1 && (
                <Button disabled={busy} onClick={() => void act('stop')} variant="outline">
                  {t('instagramResume.stopAll')}
                </Button>
              )}
            </>
          ) : (
            <Button
              disabled={busy}
              onClick={() => void act(mapping ? 'stop' : 'map')}
              variant="outline"
            >
              {t(mapping ? 'instagramResume.stop' : 'instagramResume.map')}
            </Button>
          )}
          {onSubscribe && source && isProfilePlatform(source.platform) && (
            <Button
              disabled={subscribed || (signIn !== undefined && busy)}
              onClick={() => onSubscribe(source.profileUrl, category)}
              variant={subscribed ? 'secondary' : 'default'}
            >
              {t(
                subscribed ? 'subscriptions.profile.subscribed' : 'subscriptions.profile.subscribe'
              )}
            </Button>
          )}
        </div>
        {mapOptions}
        <div className="flex flex-wrap gap-1.5">
          {source?.categories.map((entry) => (
            <Button
              key={entry.key}
              onClick={() => {
                setCategory(entry.key)
                setSelected(new Set())
              }}
              size="sm"
              variant={category === entry.key ? 'default' : 'outline'}
            >
              {jobs?.get(entry.key) &&
                (jobs.get(entry.key)?.position === undefined ? (
                  <Loader2 aria-hidden className="size-3.5 animate-spin" />
                ) : (
                  <Clock aria-hidden className="size-3.5" />
                ))}
              {t(categoryLabelKey(source?.platform, entry.key))}
            </Button>
          ))}
        </div>
        <p aria-live="polite" className="text-muted-foreground text-sm" role="status">
          {job?.position === undefined
            ? job
              ? t('onlyFans.mapping')
              : mapped
                ? t(stateKey[mapped.state])
                : t('download.loading')
            : t('instagramResume.queuedPosition', { position: job.position })}
          {' · '}
          {t('instagramProfile.sourceTotal', { count: items.length })}
        </p>
        {(error || mapped?.error) && (
          <p className="break-words text-destructive text-sm" role="alert">
            {error ||
              (signIn && mapped?.state === 'auth-required'
                ? t('socialMedia.tiktokSignIn.retry')
                : mapped?.error)}
          </p>
        )}
        {notice && (
          <p className="text-sm" role="status">
            {notice}
          </p>
        )}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
          <Button
            disabled={items.length === 0}
            onClick={() =>
              setSelected(allSelected ? new Set() : new Set(items.map((item) => item.id)))
            }
            variant="outline"
          >
            {allSelected ? t('history.clearSelection') : t('history.selectAll')}
          </Button>
          {items.map((item) => (
            <label
              className="flex items-center gap-3 rounded-md border p-3 text-sm"
              htmlFor={`${inputId}-${item.id}`}
              key={item.id}
            >
              <Checkbox
                checked={selected.has(item.id)}
                id={`${inputId}-${item.id}`}
                onCheckedChange={(checked) =>
                  setSelected((previous) => {
                    const next = new Set(previous)
                    if (checked) {
                      next.add(item.id)
                    } else {
                      next.delete(item.id)
                    }
                    return next
                  })
                }
              />
              <span className="min-w-0 flex-1 truncate">
                {item.title ?? `${item.author} · ${item.id}`}
              </span>
              <span className="shrink-0 text-muted-foreground">
                {item.images} 🖼 · {item.videos} ▶
              </span>
            </label>
          ))}
        </div>
        <div className="shrink-0 space-y-3 border-t pt-3">
          <label className="grid gap-1 text-sm" htmlFor={`${inputId}-directory`}>
            {t('settings.downloadPath')}
            <Input
              id={`${inputId}-directory`}
              onChange={(event) => setDirectory(event.target.value)}
              value={directory}
            />
          </label>
          <div className="flex gap-2">
            <Button
              className="flex-1"
              disabled={busy || mapping || selected.size === 0}
              onClick={() =>
                void queueSelected(downloadItems, (count) => t('onlyFans.queued', { count }))
              }
            >
              {t('instagramProfile.downloadSelected')}
            </Button>
            {transcribeItems && source?.platform === 'youtube' ? (
              <Button
                className="flex-1"
                disabled={busy || mapping || selected.size === 0}
                onClick={() =>
                  void queueSelected(transcribeItems, (count) =>
                    t('instagramProfile.transcriptsQueued', { count })
                  )
                }
                variant="outline"
              >
                {t('instagramProfile.transcriptsOnly')}
              </Button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
