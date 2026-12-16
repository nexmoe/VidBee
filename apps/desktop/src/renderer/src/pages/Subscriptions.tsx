import {
  type SubscriptionFormData,
  SubscriptionFormDialog
} from '@renderer/components/subscription/SubscriptionFormDialog'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@renderer/components/ui/card'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@renderer/components/ui/context-menu'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@renderer/components/ui/hover-card'
import { RemoteImage } from '@renderer/components/ui/remote-image'
import { ScrollArea } from '@renderer/components/ui/scroll-area'

import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { useSubscriptionCapabilities } from '@renderer/composition/SubscriptionCapabilitiesProvider'
import { withDesktopUtm } from '@renderer/lib/url'
import { cn } from '@renderer/lib/utils'
import type { SubscriptionView } from '@renderer/runtime/SubscriptionClient.service'
import {
  createSubscriptionAtom,
  loadSubscriptionsAtom,
  queueSubscriptionItemAtom,
  refreshSubscriptionAtom,
  removeSubscriptionAtom,
  resolveFeedAtom,
  subscriptionsAtom,
  updateSubscriptionAtom
} from '@renderer/runtime/SubscriptionProjection.atoms'
import { type DownloadRecord, downloadsArrayAtom } from '@renderer/store/downloads'
import type { Profile } from '@shared/Parties.model'
import { UpdateSubscription } from '@shared/subscriptions/Subscription.model'
import type { DownloadStatus, SubscriptionFeedItem } from '@shared/types'
import { SUBSCRIPTION_DUPLICATE_FEED_ERROR } from '@shared/types'
import {
  getSubscriptionFeedEntries,
  type SubscriptionFeedEntry
} from '@vidbee/subscriptions-core/feed-items'
import {
  getSubscriptionStatusMeta,
  resolveSubscriptionItemStatus
} from '@vidbee/subscriptions-core/status'
import { isProfilePlatform } from '@vidbee/subscriptions-core/types'
import { PROFILE_PLATFORM_LABELS } from '@vidbee/ui/components/subscription/subscription-form-dialog'
import { SubscriptionAllTab } from '@vidbee/ui/components/ui/subscription-all-tab'
import { SubscriptionVirtualGrid } from '@vidbee/ui/components/ui/subscription-virtual-grid'
import dayjs from 'dayjs'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { Copy, Download, Edit, ExternalLink, Plus, Power, RefreshCw, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { logger } from '../lib/logger'
import { retainSelectedId } from '../runtime/SubscriptionList.model'
import { PartyShortcutButton, PartyShortcutItem, usePartyShortcuts } from './parties/PartyShortcuts'
import { subscriptionPartyProfile } from './parties/PartyShortcuts.model'

type SubscriptionItemStatus = DownloadStatus | 'queued' | 'notQueued'

const POLL_INTERVAL_MS = 5000

const subscriptionItemStatusLabels: Record<SubscriptionItemStatus, string> = {
  notQueued: 'subscriptions.items.status.notQueued',
  queued: 'subscriptions.items.status.queued',
  pending: 'subscriptions.items.status.pending',
  downloading: 'subscriptions.items.status.downloading',
  processing: 'subscriptions.items.status.processing',
  completed: 'subscriptions.items.status.completed',
  error: 'subscriptions.items.status.error',
  cancelled: 'subscriptions.items.status.cancelled'
}

const getErrorMessage = (error: unknown): string | undefined => {
  if (!error) {
    return undefined
  }
  if (typeof error === 'string') {
    return error
  }
  if (typeof error === 'object') {
    if ('message' in error && typeof error.message === 'string') {
      return error.message
    }
    if ('code' in error && typeof error.code === 'string') {
      return error.code
    }
    if ('error' in error) {
      const nested = (error as { error?: unknown }).error
      if (typeof nested === 'string') {
        return nested
      }
      if (nested && typeof nested === 'object' && 'message' in nested) {
        const nestedMessage = (nested as { message?: unknown }).message
        if (typeof nestedMessage === 'string') {
          return nestedMessage
        }
      }
    }
  }
  return undefined
}

/** Statuses whose stored error text explains more than the status label. */
const PROBLEM_STATUSES: ReadonlySet<string> = new Set(['failed', 'rate-limited', 'auth-required'])

const isDuplicateFeedError = (error: unknown) => {
  const message = getErrorMessage(error)
  return Boolean(message?.includes(SUBSCRIPTION_DUPLICATE_FEED_ERROR))
}

/** Render one subscription's selector and management actions. */
function SubscriptionTab({
  subscription,
  partyProfile,
  onRefresh,
  onRemove,
  onSelect,
  onUpdate,
  isActive
}: SubscriptionTabProps) {
  const { t } = useTranslation()
  const [editOpen, setEditOpen] = useState(false)
  const statusMeta = getSubscriptionStatusMeta(subscription.status, subscription.enabled)
  const statusDescription =
    PROBLEM_STATUSES.has(subscription.status) && subscription.lastError
      ? subscription.lastError
      : t(statusMeta.label)
  const isProfile = subscription.sourceKind === 'profile'
  const lastUpdatedTimestamp =
    subscription.lastCheckedAt ?? subscription.updatedAt ?? subscription.createdAt ?? null
  const lastUpdatedLabel = lastUpdatedTimestamp
    ? dayjs(lastUpdatedTimestamp).format('YYYY-MM-DD HH:mm')
    : t('subscriptions.never')

  const handleToggleEnabled = async (checked: boolean) => {
    await onUpdate({ enabled: checked })
  }

  const handleRefresh = async () => {
    await onRefresh()
    toast.success(t('subscriptions.notifications.refreshStarted'))
  }

  const handleRemove = async () => {
    await onRemove()
    toast.success(t('subscriptions.notifications.removed'))
  }

  const handleEdit = () => {
    setEditOpen(true)
  }

  return (
    <>
      <ContextMenu>
        <HoverCard closeDelay={0} openDelay={0}>
          <ContextMenuTrigger asChild>
            <HoverCardTrigger asChild>
              <button
                aria-pressed={isActive}
                className={cn(
                  'flex h-auto w-20 shrink-0 grow-0 flex-col items-center gap-1 rounded-2xl px-2 py-2 transition-all hover:opacity-80',
                  isActive && 'bg-muted/45'
                )}
                onClick={onSelect}
                type="button"
              >
                <div className="relative h-12 w-12 shrink-0 overflow-hidden transition-colors">
                  <RemoteImage
                    alt={subscription.title || t('subscriptions.labels.unknown')}
                    className="h-full w-full overflow-hidden rounded-full object-cover"
                    src={subscription.coverUrl}
                  />
                  <span
                    className={cn(
                      'absolute -right-0.5 -bottom-0.5 h-3.5 w-3.5 rounded-full border-2 border-background transition-colors',
                      statusMeta.dotClass
                    )}
                  />
                </div>
                <div className="flex w-full flex-col items-center text-center">
                  <span className="w-full truncate font-medium text-xs">
                    {subscription.title || t('subscriptions.labels.unknown')}
                  </span>
                </div>
              </button>
            </HoverCardTrigger>
          </ContextMenuTrigger>
          <HoverCardContent className="max-w-xs space-y-1">
            <p className="font-semibold text-sm">
              {subscription.title || t('subscriptions.labels.unknown')}
            </p>
            {isProfile && isProfilePlatform(subscription.platform) && (
              <p className="text-muted-foreground text-xs">
                {PROFILE_PLATFORM_LABELS[subscription.platform]} ·{' '}
                {subscription.categories
                  .map((category) => t(`subscriptions.profile.categories.${category}`))
                  .join(', ')}
              </p>
            )}
            <p className="text-xs">{statusDescription}</p>
            <p className="text-xs">
              {t('subscriptions.status.tooltip.updatedAt', { time: lastUpdatedLabel })}
            </p>
            {subscription.enabled && subscription.nextCheckAt ? (
              <p className="text-xs">
                {t('subscriptions.profile.nextCheck', {
                  time: dayjs(subscription.nextCheckAt).format('YYYY-MM-DD HH:mm')
                })}
              </p>
            ) : null}
          </HoverCardContent>
        </HoverCard>
        <ContextMenuContent>
          {partyProfile && <PartyShortcutItem profile={partyProfile} />}
          <ContextMenuItem onClick={handleRefresh}>
            <RefreshCw className="h-4 w-4" />
            {t('subscriptions.actions.refresh')}
          </ContextMenuItem>
          <ContextMenuItem onClick={handleEdit}>
            <Edit className="h-4 w-4" />
            {t('subscriptions.actions.edit')}
          </ContextMenuItem>
          <ContextMenuItem onClick={() => void handleToggleEnabled(!subscription.enabled)}>
            <Power className="h-4 w-4" />
            {subscription.enabled
              ? t('subscriptions.actions.disable')
              : t('subscriptions.actions.enable')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => void handleRemove()} variant="destructive">
            <Trash2 className="h-4 w-4" />
            {t('subscriptions.actions.remove')}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      <SubscriptionFormDialog
        mode="edit"
        onClose={() => setEditOpen(false)}
        onSave={async (data) => {
          if (await onUpdate(data)) {
            toast.success(t('subscriptions.notifications.updated'))
            setEditOpen(false)
          }
        }}
        open={editOpen}
        subscription={subscription}
      />
    </>
  )
}

/** Render all RSS items or the selected subscription's items. */
export function Subscriptions() {
  const { t } = useTranslation()
  const [subscriptions] = useAtom(subscriptionsAtom)
  const loadSubscriptions = useSetAtom(loadSubscriptionsAtom)
  const { openExternal } = useSubscriptionCapabilities()
  const updateSubscription = useSetAtom(updateSubscriptionAtom)
  const removeSubscription = useSetAtom(removeSubscriptionAtom)
  const refreshSubscription = useSetAtom(refreshSubscriptionAtom)

  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [selectedTab, setSelectedTab] = useState<string | null>(null)
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    // Another host can update the shared database without a local IPC event.
    void loadSubscriptions()
    const timer = window.setInterval(() => {
      void loadSubscriptions()
    }, POLL_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [loadSubscriptions])

  const sortedSubscriptions = useMemo(
    () =>
      [...subscriptions].sort(
        (a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0)
      ),
    [subscriptions]
  )

  const resolveFeed = useSetAtom(resolveFeedAtom)
  /** Persist preferences before refreshing the feed in the background. */
  const handleUpdateSubscription = useCallback(
    async (id: string, data: SubscriptionRuleUpdateForm) => {
      const updatePayload = {
        keywords: data.keywords,
        tags: data.tags,
        onlyDownloadLatest: data.onlyDownloadLatest,
        autoDownload: data.autoDownload,
        downloadType: data.downloadType,
        downloadQuality: data.downloadQuality,
        downloadContainer: data.downloadContainer,
        downloadDirectory: data.downloadDirectory,
        namingTemplate: data.namingTemplate,
        enabled: data.enabled,
        categories: data.categories,
        checkIntervalMs: data.checkIntervalMs
      }
      let source: Pick<UpdateSubscription, 'sourceUrl' | 'feedUrl' | 'platform'> = {}

      // If feed URL is provided, resolve it and include sourceUrl, feedUrl, and platform
      if (data.url) {
        try {
          const resolved = await resolveFeed(data.url)
          source = {
            sourceUrl: resolved.sourceUrl,
            feedUrl: resolved.feedUrl,
            platform: resolved.platform
          }
        } catch (error) {
          logger.error('Failed to resolve feed URL:', error)
          toast.error(t('subscriptions.notifications.resolveError'))
          return false
        }
      }

      try {
        await updateSubscription({
          id,
          data: UpdateSubscription.make({ ...updatePayload, ...source })
        })
      } catch (error) {
        logger.error('Failed to update subscription:', error)
        toast.error(
          isDuplicateFeedError(error)
            ? t('subscriptions.notifications.duplicateUrl')
            : t('subscriptions.notifications.createError')
        )
        return false
      }

      // Feed fetching must not delay dismissal after the preferences are persisted.
      void refreshSubscription(id).catch((error) => {
        logger.error('Failed to refresh saved subscription:', error)
      })
      return true
    },
    [refreshSubscription, updateSubscription, resolveFeed, t]
  )

  const createSubscription = useSetAtom(createSubscriptionAtom)

  const handleCreateSubscription = useCallback(
    async (data: SubscriptionFormData) => {
      if (!data.url) {
        toast.error(t('subscriptions.notifications.missingUrl'))
        return
      }

      try {
        await createSubscription({
          url: data.url,
          keywords: data.keywords?.join(', '),
          tags: data.tags?.join(', '),
          onlyDownloadLatest: data.onlyDownloadLatest,
          autoDownload: data.autoDownload,
          downloadType: data.downloadType,
          downloadQuality: data.downloadQuality,
          downloadContainer: data.downloadContainer,
          downloadDirectory: data.downloadDirectory,
          namingTemplate: data.namingTemplate,
          enabled: data.enabled,
          categories: data.categories,
          checkIntervalMs: data.checkIntervalMs ?? undefined
        })
        toast.success(t('subscriptions.notifications.created'))
        setAddDialogOpen(false)
      } catch (error) {
        logger.error('Failed to create subscription:', error)
        toast.error(
          isDuplicateFeedError(error)
            ? t('subscriptions.notifications.duplicateUrl')
            : t('subscriptions.notifications.createError')
        )
      }
    },
    [createSubscription, t]
  )

  const handleOpenRSSHubDocs = useCallback(async () => {
    try {
      await openExternal(withDesktopUtm('https://vidbee.org/docs/rss/'))
    } catch (error) {
      logger.error('Failed to open RSS documentation:', error)
      toast.error(t('subscriptions.notifications.openLinkError'))
    }
  }, [openExternal, t])

  const displayedItems = useMemo(() => {
    const sources =
      selectedTab === null
        ? sortedSubscriptions
        : sortedSubscriptions.filter((subscription) => subscription.id === selectedTab)
    return getSubscriptionFeedEntries(sources)
  }, [selectedTab, sortedSubscriptions])

  // Return to all items when the selected subscription is removed.
  useEffect(() => {
    const next = retainSelectedId({
      selected: selectedTab,
      ids: sortedSubscriptions.map((subscription) => subscription.id)
    })
    if (next !== selectedTab) {
      setSelectedTab(next)
    }
  }, [selectedTab, sortedSubscriptions])

  const profileUrls = sortedSubscriptions.map((subscription) =>
    subscriptionPartyProfile(subscription.sourceKind, subscription.sourceUrl)
  )
  const shortcuts = usePartyShortcuts(profileUrls)
  const selectedIndex = sortedSubscriptions.findIndex(
    (subscription) => subscription.id === selectedTab
  )
  const selectedUrl = profileUrls[selectedIndex]
  const selectedProfile = selectedUrl ? shortcuts?.get(selectedUrl) : undefined

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col">
      {/* Channel Tabs Header */}
      <div className="flex shrink-0 flex-row pr-6 pb-6 pl-6">
        <ScrollArea className="min-w-0 flex-1" orientation="horizontal" viewportClassName="h-auto">
          <div className="flex h-auto w-auto justify-start">
            <SubscriptionAllTab
              isActive={selectedTab === null}
              onSelect={() => setSelectedTab(null)}
            />
            {sortedSubscriptions.map((subscription, index) => (
              <SubscriptionTab
                isActive={subscription.id === selectedTab}
                key={subscription.id}
                onRefresh={() => refreshSubscription(subscription.id)}
                onRemove={() => removeSubscription(subscription.id)}
                onSelect={() => setSelectedTab(subscription.id)}
                onUpdate={(data) => handleUpdateSubscription(subscription.id, data)}
                partyProfile={shortcuts?.get(profileUrls[index] ?? '')}
                subscription={subscription}
              />
            ))}
          </div>
        </ScrollArea>

        {selectedProfile && (
          <div className="self-center">
            <PartyShortcutButton profile={selectedProfile} />
          </div>
        )}
        {/* Add subscription button */}
        <Button
          className="flex h-auto w-20 shrink-0 grow-0 flex-col items-center gap-1 rounded-2xl bg-transparent px-2 py-2 transition-all hover:bg-neutral-100 hover:opacity-80"
          onClick={() => setAddDialogOpen(true)}
          variant="ghost"
        >
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-muted-foreground/40 border-dashed transition-colors">
            <Plus className="h-5 w-5 text-muted-foreground" />
          </div>
          <div className="flex w-full flex-col items-center text-center">
            <span className="w-full truncate font-medium text-xs">
              {t('subscriptions.add.title')}
            </span>
          </div>
        </Button>
      </div>

      <ScrollArea className="min-h-0 flex-1" viewportRef={setViewport}>
        {/* Content Area */}
        <div className="relative space-y-8 p-6 pt-0">
          <section className="space-y-4">
            {sortedSubscriptions.length === 0 ? (
              <div className="py-12 text-center text-muted-foreground text-sm">
                {t('subscriptions.empty')}
              </div>
            ) : (
              <SubscriptionItems
                entries={displayedItems}
                key={selectedTab ?? 'all'}
                viewport={viewport}
              />
            )}
          </section>

          {/* RSSHub Info Card */}
          <Card className="border-primary/20 bg-primary/5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {t('subscriptions.rssHub.title')}
              </CardTitle>
              <CardDescription>{t('subscriptions.rssHub.description')}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button
                className="gap-2"
                onClick={() => void handleOpenRSSHubDocs()}
                size="sm"
                variant="secondary"
              >
                {t('subscriptions.rssHub.openDocs')}
              </Button>
            </CardContent>
          </Card>
        </div>
      </ScrollArea>

      <SubscriptionFormDialog
        mode="add"
        onClose={() => setAddDialogOpen(false)}
        onSave={handleCreateSubscription}
        open={addDialogOpen}
      />
    </div>
  )
}

interface SubscriptionTabProps {
  partyProfile?: Profile
  subscription: SubscriptionView
  isActive: boolean
  onRefresh: () => Promise<void>
  onRemove: () => Promise<void>
  onSelect: () => void
  onUpdate: (data: SubscriptionRuleUpdateForm) => Promise<boolean>
}

type SubscriptionRuleUpdateForm = SubscriptionFormData

/** Render a mixed feed while resolving download status and actions per source. */
function SubscriptionItems({
  entries,
  viewport
}: {
  entries: SubscriptionFeedEntry<SubscriptionView>[]
  viewport: HTMLDivElement | null
}) {
  const { t } = useTranslation()
  const { clipboard, historyStatus, openExternal } = useSubscriptionCapabilities()
  const queueItem = useSetAtom(queueSubscriptionItemAtom)
  const [visibleRange, setVisibleRange] = useState({ startIndex: 0, endIndex: 0 })
  const feedItems = useMemo(
    () => entries.slice(visibleRange.startIndex, visibleRange.endIndex).map((entry) => entry.item),
    [entries, visibleRange]
  )
  const downloads = useAtomValue(downloadsArrayAtom)
  const [historyStatusMap, setHistoryStatusMap] = useState<Record<string, DownloadStatus | null>>(
    {}
  )
  const historyRequests = useRef(
    new Map<string, Promise<{ downloadId: string; status: DownloadStatus | null }>>()
  )
  const downloadLookup = useMemo(() => {
    const map = new Map<string, DownloadRecord>()
    downloads.forEach((record) => {
      map.set(record.id, record)
    })
    return map
  }, [downloads])

  useEffect(() => {
    const queuedDownloadIds = Array.from(
      new Set(
        feedItems
          .filter((item) => item.addedToQueue && item.downloadId)
          .map((item) => item.downloadId as string)
      )
    )

    const missingIds = queuedDownloadIds.filter(
      (downloadId) => !downloadLookup.has(downloadId) && historyStatusMap[downloadId] === undefined
    )

    if (missingIds.length === 0) {
      return
    }

    let cancelled = false

    const fetchHistoryStatuses = async () => {
      try {
        const results = await Promise.all(
          missingIds.map((downloadId) => {
            let request = historyRequests.current.get(downloadId)
            if (!request) {
              /** Share lookups when scrolling or a download update replaces the visible window. */
              const fetchStatus = async () => {
                try {
                  return { downloadId, status: await historyStatus(downloadId) }
                } catch (error) {
                  logger.error('Failed to fetch download history entry:', error)
                  return { downloadId, status: null }
                }
              }
              request = fetchStatus()
              historyRequests.current.set(downloadId, request)
            }
            return request
          })
        )

        if (cancelled) {
          return
        }

        setHistoryStatusMap((prev) => {
          let changed = false
          const next = { ...prev }

          for (const { downloadId, status } of results) {
            if (next[downloadId] === status) {
              continue
            }
            next[downloadId] = status
            changed = true
          }

          return changed ? next : prev
        })
      } catch (error) {
        logger.error('Failed to resolve download history statuses:', error)
      }
    }

    void fetchHistoryStatuses()

    return () => {
      cancelled = true
    }
  }, [feedItems, downloadLookup, historyStatus, historyStatusMap])

  const itemStatusLookup = useMemo(() => {
    const combined = new Map<string, { status: string }>()
    for (const [id, download] of downloadLookup) {
      combined.set(id, { status: download.status })
    }
    for (const [id, status] of Object.entries(historyStatusMap)) {
      if (status && !combined.has(id)) {
        combined.set(id, { status })
      }
    }
    return combined
  }, [downloadLookup, historyStatusMap])

  const handleOpenItem = async (url: string) => {
    try {
      await openExternal(url)
    } catch (error) {
      logger.error('Failed to open subscription item link:', error)
      toast.error(t('subscriptions.notifications.openLinkError'))
    }
  }

  const handleCopyItemUrl = async (url: string) => {
    const target = clipboard()
    if (!(url && target?.writeText)) {
      toast.error(t('notifications.copyFailed'))
      return
    }
    try {
      await target.writeText(url)
      toast.success(t('notifications.urlCopied'))
    } catch (error) {
      logger.error('Failed to copy subscription item link:', error)
      toast.error(t('notifications.copyFailed'))
    }
  }

  /** Queue an item against its original subscription, including in the all view. */
  const handleQueueItem = useCallback(
    async (subscriptionId: string, item: SubscriptionFeedItem) => {
      if (item.addedToQueue) {
        toast.info(t('subscriptions.notifications.itemAlreadyQueued'))
        return
      }
      try {
        const queued = await queueItem({ id: subscriptionId, itemId: item.id })
        if (queued) {
          toast.success(t('subscriptions.notifications.itemQueued'))
          return
        }
        toast.info(t('subscriptions.notifications.itemAlreadyQueued'))
      } catch (error) {
        logger.error('Failed to queue subscription item:', error)
        toast.error(t('subscriptions.notifications.queueError'))
      }
    },
    [queueItem, t]
  )

  if (entries.length === 0) {
    return (
      <div className="py-12 text-center text-muted-foreground text-sm">
        {t('subscriptions.items.empty')}
      </div>
    )
  }

  return (
    <SubscriptionVirtualGrid
      entries={entries}
      onVisibleRangeChange={setVisibleRange}
      renderEntry={({ subscription, item }) => {
        const itemStatus = resolveSubscriptionItemStatus(item, itemStatusLookup)
        const hasResolvedDownloadStatus =
          item.addedToQueue && itemStatus !== 'queued' && itemStatus !== 'notQueued'
        const badgeLabel = item.addedToQueue
          ? t('subscriptions.items.status.queued')
          : t('subscriptions.items.status.notQueued')
        const tooltipLabel = item.addedToQueue
          ? hasResolvedDownloadStatus
            ? t('subscriptions.items.tooltip.downloadStatus', {
                status: t(subscriptionItemStatusLabels[itemStatus])
              })
            : t('subscriptions.items.tooltip.downloadPending')
          : t('subscriptions.items.tooltip.notQueued')
        const badgeClass = item.addedToQueue ? 'bg-emerald-500' : 'bg-black/70'
        return (
          <ContextMenu key={`${subscription.id}-${item.id}`}>
            <ContextMenuTrigger asChild>
              <article className="group transition-all">
                <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-muted">
                  {item.thumbnail ? (
                    <RemoteImage
                      alt={item.title}
                      className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                      src={item.thumbnail}
                    />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-muted-foreground text-sm">
                      {t('subscriptions.labels.noThumbnail')}
                    </div>
                  )}
                  <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/70 via-black/5 to-transparent" />
                  <div className="absolute top-3 left-3 flex items-center gap-2 rounded-full bg-black/60 py-1 pr-3 pl-1 font-medium text-white text-xs backdrop-blur">
                    {subscription.coverUrl ? (
                      <div className="h-6 w-6 overflow-hidden rounded-full border border-white/40">
                        <RemoteImage
                          alt={subscription.title || t('subscriptions.labels.unknown')}
                          className="h-full w-full object-cover"
                          src={subscription.coverUrl}
                        />
                      </div>
                    ) : (
                      <div className="flex h-6 w-6 items-center justify-center rounded-full border border-white/40 bg-white/10 font-semibold text-[10px] text-white uppercase">
                        {(subscription.title || t('subscriptions.labels.unknown')).slice(0, 1)}
                      </div>
                    )}
                    <span className="max-w-40 truncate text-xs">
                      {subscription.title || t('subscriptions.labels.unknown')}
                    </span>
                  </div>
                  <div className="absolute bottom-3 left-3 font-medium text-white text-xs">
                    {dayjs(item.publishedAt).format('YYYY-MM-DD HH:mm')}
                  </div>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Badge
                        className={cn(
                          'absolute right-3 bottom-3 rounded-full text-white text-xs backdrop-blur',
                          badgeClass
                        )}
                        variant="secondary"
                      >
                        {badgeLabel}
                      </Badge>
                    </TooltipTrigger>
                    <TooltipContent>{tooltipLabel}</TooltipContent>
                  </Tooltip>
                </div>
                <div className="px-3 py-2">
                  <p
                    className="font-semibold text-base text-card-foreground leading-snug"
                    title={item.title}
                  >
                    {item.title}
                  </p>
                </div>
              </article>
            </ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem
                disabled={item.addedToQueue}
                onClick={() => void handleQueueItem(subscription.id, item)}
              >
                <Download className="h-4 w-4" />
                {t('subscriptions.items.actions.queue')}
              </ContextMenuItem>
              <ContextMenuItem onClick={() => void handleOpenItem(item.url)}>
                <ExternalLink className="h-4 w-4" />
                {t('subscriptions.items.actions.open')}
              </ContextMenuItem>
              <ContextMenuItem
                disabled={!item.url}
                onClick={() => void handleCopyItemUrl(item.url)}
              >
                <Copy className="h-4 w-4" />
                {t('subscriptions.items.actions.copyUrl')}
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        )
      }}
      viewport={viewport}
    />
  )
}
