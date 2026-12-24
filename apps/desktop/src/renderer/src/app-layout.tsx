import { TranscriptModelsBanner } from '@renderer/components/transcript/TranscriptModelsBanner'
import { Sidebar } from '@renderer/components/ui/sidebar'
import { Toaster } from '@renderer/components/ui/sonner'
import { TitleBar } from '@renderer/components/ui/title-bar'
import { AGENT_WORKSPACE_ID } from '@shared/agent-chat'
import { AGENT_NOTIFICATION_OPEN_CHANNEL } from '@shared/agent-notifications'
import { APP_ICON_SHOW_HOME_CHANNEL } from '@shared/app-icon-menu'
import type { SubscriptionRule } from '@shared/types'
import { Outlet, useNavigate, useRouteContext, useRouterState } from '@tanstack/react-router'
import { useAtomValue, useSetAtom } from 'jotai'
import { useTheme } from 'next-themes'
import {
  type CSSProperties,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { DesktopChromeContext } from './desktop-chrome'
import { useAgentTaskEvents } from './hooks/use-agent-task-events'
import { useAppIconPlaybackMenu } from './hooks/use-app-icon-playback-menu'
import { useDesktopValueEvents } from './hooks/use-desktop-value-events'
import { useDownloadEvents } from './hooks/use-download-events'
import { useHistorySync } from './hooks/use-history-sync'
import { useImportLocalMedia } from './hooks/use-import-local-media'
import { syncDesktopAnalytics } from './lib/desktop-analytics'
import { addRendererBreadcrumb, setRendererTelemetryEnabled } from './lib/glitchtip'
import { ipcEvents, ipcServices } from './lib/ipc'
import { logger } from './lib/logger'
import { restartToInstallUpdate } from './lib/restart-to-install-update'
import { continueDesktopSignIn, openSettingsTab } from './lib/settings-navigation'
import {
  isTranscriptDetailPathname,
  PLAYBACK_BAR_HEIGHT_VAR,
  playbackBarReservedHeightPx,
  shouldCollapsePlaybackBar,
  shouldShowPlaybackBar
} from './lib/transcript-playback'
import { withDesktopUtm } from './lib/url'
import { cookieSetupRequestAtom } from './store/cookie-setup'
import { loadSettingsAtom, settingsAtom, settingsLoadedAtom } from './store/settings'
import { loadSubscriptionsAtom, setSubscriptionsAtom } from './store/subscriptions'
import { playbackSessionAtom } from './store/transcript-playback'
import { playbackPlaylistAtom } from './store/transcript-playlist'
import {
  hasActiveTranscriptsAtom,
  loadTranscriptMapAtom,
  type TranscriptSnapshotView,
  upsertTranscriptAtom
} from './store/transcripts'
import { updateAvailableAtom, updateReadyAtom } from './store/update'
import { pendingDownloadLinksAtom } from './store/video'

const CookiesSetupDialog = lazy(() =>
  import('@renderer/components/download/CookiesSetupDialog').then((mod) => ({
    default: mod.CookiesSetupDialog
  }))
)
const GlobalSearch = lazy(() =>
  import('@renderer/components/search/GlobalSearch').then((mod) => ({
    default: mod.GlobalSearch
  }))
)
const TranscriptPlaybackBar = lazy(() =>
  import('@renderer/components/transcript/TranscriptPlaybackBar').then((mod) => ({
    default: mod.TranscriptPlaybackBar
  }))
)
const TranscriptPlaybackHost = lazy(() =>
  import('@renderer/components/transcript/TranscriptPlaybackHost').then((mod) => ({
    default: mod.TranscriptPlaybackHost
  }))
)
const WhatsNewHost = lazy(() =>
  import('@renderer/components/whats-new/WhatsNewDialog').then((mod) => ({
    default: mod.WhatsNewHost
  }))
)

type Page = 'about' | 'chat' | 'home' | 'settings' | 'subscriptions'

const pageToPath: Record<Page, string> = {
  about: '/about',
  chat: '/chat',
  home: '/',
  settings: '/settings',
  subscriptions: '/subscriptions'
}

/**
 * Normalize a pathname so `/` and trailing slashes compare the same.
 *
 * @param pathname Raw router pathname.
 * @returns A pathname with no trailing slash, except for root.
 */
const normalizePathname = (pathname: string): string => {
  const trimmed = pathname.replace(/\/+$/, '')
  return trimmed === '' ? '/' : trimmed
}

/**
 * Map the current hash path to the sidebar page id.
 *
 * @param pathname Current router pathname.
 * @returns The matching sidebar page.
 */
const pathToPage = (pathname: string): Page => {
  const normalized = normalizePathname(pathname)
  if (normalized === '/transcripts' || isTranscriptDetailPathname(normalized)) {
    return 'home'
  }
  switch (normalized) {
    case '/chat':
      return 'chat'
    case '/about':
      return 'about'
    case '/settings':
      return 'settings'
    case '/subscriptions':
      return 'subscriptions'
    default:
      return 'home'
  }
}

/**
 * Render the desktop chrome and the active page outlet.
 */
export function AppLayout() {
  const { platform } = useRouteContext({ from: '__root__' })
  const [appVersion, setAppVersion] = useState<string>('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchMounted, setSearchMounted] = useState(false)
  const [cookiesDialogMounted, setCookiesDialogMounted] = useState(false)
  const [playbackHostMounted, setPlaybackHostMounted] = useState(false)
  const [titleBarContent, setTitleBarContent] = useState<ReactNode>(null)
  const loadSubscriptions = useSetAtom(loadSubscriptionsAtom)
  const setSubscriptions = useSetAtom(setSubscriptionsAtom)
  const setPendingDownloadLinks = useSetAtom(pendingDownloadLinksAtom)
  const settings = useAtomValue(settingsAtom)
  const settingsLoaded = useAtomValue(settingsLoadedAtom)
  const loadSettings = useSetAtom(loadSettingsAtom)
  const { setTheme } = useTheme()
  const loadTranscripts = useSetAtom(loadTranscriptMapAtom)
  const upsertTranscript = useSetAtom(upsertTranscriptAtom)
  const hasActiveTranscripts = useAtomValue(hasActiveTranscriptsAtom)
  const cookieSetupRequest = useAtomValue(cookieSetupRequestAtom)
  const setUpdateReady = useSetAtom(updateReadyAtom)
  const setUpdateAvailable = useSetAtom(updateAvailableAtom)
  const { i18n } = useTranslation()
  const updateDownloadInProgressRef = useRef(false)
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const pathnameRef = useRef(pathname)
  pathnameRef.current = pathname
  const playbackSession = useAtomValue(playbackSessionAtom)
  const playbackPlaylist = useAtomValue(playbackPlaylistAtom)
  const hasPlaybackDemand = Boolean(playbackSession || playbackPlaylist.length > 0)
  const playbackBarVisible = shouldShowPlaybackBar({
    downloadId: playbackSession?.downloadId ?? null,
    pathname,
    playlistCount: playbackPlaylist.length,
    started: Boolean(playbackSession?.started)
  })
  const playbackBarHeight = playbackBarReservedHeightPx({
    collapsed: playbackBarVisible && shouldCollapsePlaybackBar(pathname),
    visible: playbackBarVisible
  })
  const currentPage = pathToPage(pathname)
  const toolsUrl = withDesktopUtm('https://vidbee.org/tools/')
  const analyticsEnabled = settingsLoaded && settings.enableAnalytics !== false

  useEffect(() => {
    if (searchOpen && !searchMounted) {
      setSearchMounted(true)
    }
  }, [searchMounted, searchOpen])

  useEffect(() => {
    if (cookieSetupRequest && !cookiesDialogMounted) {
      setCookiesDialogMounted(true)
    }
  }, [cookieSetupRequest, cookiesDialogMounted])

  useEffect(() => {
    if (hasPlaybackDemand && !playbackHostMounted) {
      setPlaybackHostMounted(true)
    }
  }, [hasPlaybackDemand, playbackHostMounted])

  useEffect(() => {
    if (searchMounted) {
      return
    }
    /** Open the lazy global search palette on Cmd/Ctrl+K before its chunk is mounted. */
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== 'k'
      ) {
        return
      }
      if (
        document.querySelector('[role="dialog"]:not([data-command-dialog]), [role="alertdialog"]')
      ) {
        return
      }
      event.preventDefault()
      setSearchMounted(true)
      setSearchOpen(true)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [searchMounted])

  useDownloadEvents()
  useDesktopValueEvents()
  useAgentTaskEvents()
  useAppIconPlaybackMenu()
  useHistorySync()
  const { applyImportResult } = useImportLocalMedia()

  const handlePageChange = useCallback(
    (page: Page) => {
      const targetPath = pageToPath[page] ?? '/'
      if (normalizePathname(pathnameRef.current) !== targetPath) {
        addRendererBreadcrumb('navigation', 'Navigated to page', {
          page,
          targetPath
        })
        void navigate({ to: targetPath })
      }
    },
    [navigate]
  )

  const handleOpenCookiesSettings = useCallback(() => {
    void navigate({ search: { tab: 'cookies' }, to: '/settings' })
  }, [navigate])

  useEffect(() => {
    const unsubscribe = ipcEvents.on(APP_ICON_SHOW_HOME_CHANNEL, () => {
      if (normalizePathname(pathnameRef.current) === '/') {
        return
      }
      void navigate({ to: '/' })
    })
    return () => {
      ipcEvents.removeListener(APP_ICON_SHOW_HOME_CHANNEL, unsubscribe)
    }
  }, [navigate])

  useEffect(() => {
    /** Consume pending clicks after mounting so window recreation cannot lose navigation. */
    const openNotification = async (): Promise<void> => {
      const target = await ipcServices.ai.takeAgentNotificationTarget()
      if (!target) {
        return
      }
      if (target.downloadId === AGENT_WORKSPACE_ID) {
        await navigate({ to: '/chat', search: { thread: target.threadId } })
        return
      }
      await navigate({
        to: '/downloads/$downloadId/transcript',
        params: { downloadId: target.downloadId },
        search: { tab: target.promptId, thread: target.threadId }
      })
    }
    /** Keep a failed navigation from breaking the global notification listener. */
    const handleNotification = (): void => {
      void openNotification().catch((error: unknown) => {
        logger.error('Failed to open Agent notification:', error)
      })
    }
    const unsubscribe = ipcEvents.on(AGENT_NOTIFICATION_OPEN_CHANNEL, handleNotification)
    handleNotification()
    return () => {
      ipcEvents.removeListener(AGENT_NOTIFICATION_OPEN_CHANNEL, unsubscribe)
    }
  }, [navigate])

  const handleOpenTools = useCallback(() => {
    window.open(toolsUrl, '_blank')
  }, [toolsUrl])

  useEffect(() => {
    setRendererTelemetryEnabled(analyticsEnabled)
  }, [analyticsEnabled])

  useEffect(() => {
    if (settingsLoaded) {
      void syncDesktopAnalytics(analyticsEnabled, pathname)
    }
  }, [analyticsEnabled, pathname, settingsLoaded])

  useEffect(() => {
    setTheme(settings.theme)
  }, [settings.theme, setTheme])

  useEffect(() => {
    loadSettings()
    const listener = window.api.on('settings:changed', () => {
      void loadSettings()
    })
    return () => window.api.removeListener('settings:changed', listener)
  }, [loadSettings])

  useEffect(() => {
    void loadTranscripts()
    const off = ipcEvents.on('transcript:updated', (...args: unknown[]) => {
      const snapshot = args[0] as TranscriptSnapshotView
      if (snapshot?.downloadTaskId) {
        upsertTranscript(snapshot)
      }
    })
    return () => {
      ipcEvents.removeListener('transcript:updated', off as (...args: unknown[]) => void)
    }
  }, [loadTranscripts, upsertTranscript])

  useEffect(() => {
    /** Preserve incoming links across the navigation to Home. */
    const handleDeepLink = (link: unknown) => {
      const data = typeof link === 'object' && link !== null && 'url' in link ? link : { url: link }
      const url = typeof data.url === 'string' ? data.url.trim() : ''
      if (!url) {
        return
      }
      const playlist = 'type' in data && data.type === 'playlist'
      setPendingDownloadLinks((links) => [...links, { url, playlist }])
      handlePageChange('home')
    }

    ipcEvents.on('download:deeplink', handleDeepLink)
    return () => {
      ipcEvents.removeListener('download:deeplink', handleDeepLink)
    }
  }, [handlePageChange, setPendingDownloadLinks])

  useEffect(() => {
    /** Show the account balance when the browser returns from a credit purchase. */
    const handleCreditReturn = (): void => {
      openSettingsTab('account')
    }
    const subscription = ipcEvents.on('account:credits-updated', handleCreditReturn)
    return () => {
      ipcEvents.removeListener('account:credits-updated', subscription)
    }
  }, [])

  useEffect(() => {
    /** Finish a browser signup by opening Settings and signing in when needed. */
    const handleAuthContinue = (): void => {
      void continueDesktopSignIn()
    }
    ipcEvents.on('auth:continue', handleAuthContinue)
    return () => {
      ipcEvents.removeListener('auth:continue', handleAuthContinue)
    }
  }, [])

  useEffect(() => {
    const handleMediaImported = (...args: unknown[]) => {
      const result = args[0] as Parameters<typeof applyImportResult>[0] | undefined
      if (!result) {
        return
      }
      void applyImportResult(result)
    }
    const subscription = ipcEvents.on('media:imported', handleMediaImported)
    return () => {
      ipcEvents.removeListener('media:imported', subscription)
    }
  }, [applyImportResult])

  useEffect(() => {
    loadSubscriptions()

    const handleSubscriptions = (...args: unknown[]) => {
      const list = args[0]
      if (Array.isArray(list)) {
        setSubscriptions(list as SubscriptionRule[])
      }
    }

    ipcEvents.on('subscriptions:updated', handleSubscriptions)

    return () => {
      ipcEvents.removeListener('subscriptions:updated', handleSubscriptions)
    }
  }, [loadSubscriptions, setSubscriptions])

  useEffect(() => {
    const getRuntimeInfo = async () => {
      try {
        const version = await ipcServices.app.getVersion()
        setAppVersion(version)
      } catch (error) {
        logger.error('Failed to get runtime info:', error)
        setAppVersion('')
      }
    }

    void getRuntimeInfo()
  }, [])

  useEffect(() => {
    if (!window?.api) {
      return
    }

    const resetDownloadState = () => {
      if (updateDownloadInProgressRef.current) {
        updateDownloadInProgressRef.current = false
      }
    }

    const handleUpdateAvailable = (rawInfo: unknown) => {
      const info = (rawInfo ?? {}) as { version?: string }
      setUpdateAvailable({
        available: true,
        version: info.version
      })
    }

    const handleUpdateDownloaded = (rawInfo: unknown) => {
      const info = (rawInfo ?? {}) as { version?: string }
      resetDownloadState()
      setUpdateReady({
        ready: true,
        version: info.version
      })
      setUpdateAvailable({
        available: true,
        version: info.version
      })

      const versionLabel = info?.version ?? ''
      const downloadedMessage = versionLabel
        ? i18n.t('about.notifications.updateDownloadedVersion', { version: versionLabel })
        : i18n.t('about.notifications.updateDownloaded')
      toast.info(downloadedMessage, {
        action: {
          label: i18n.t('about.notifications.restartNowAction'),
          onClick: () => {
            void restartToInstallUpdate()
          }
        }
      })
    }

    const handleUpdateError = (rawMessage: unknown) => {
      const message = typeof rawMessage === 'string' ? rawMessage : ''
      resetDownloadState()

      const errorMessage = message || i18n.t('about.notifications.unknownErrorFallback')
      toast.error(i18n.t('about.notifications.updateError', { error: errorMessage }))
    }

    const handleDownloadProgress = (rawProgress: unknown) => {
      const progress = (rawProgress ?? {}) as { percent?: number }
      if (typeof progress?.percent === 'number') {
        logger.info('Update download progress:', progress.percent.toFixed(2))
      }
    }

    ipcEvents.on('update:available', handleUpdateAvailable)
    ipcEvents.on('update:downloaded', handleUpdateDownloaded)
    ipcEvents.on('update:error', handleUpdateError)
    ipcEvents.on('update:download-progress', handleDownloadProgress)

    return () => {
      ipcEvents.removeListener('update:available', handleUpdateAvailable)
      ipcEvents.removeListener('update:downloaded', handleUpdateDownloaded)
      ipcEvents.removeListener('update:error', handleUpdateError)
      ipcEvents.removeListener('update:download-progress', handleDownloadProgress)
    }
  }, [i18n, setUpdateAvailable, setUpdateReady])

  const chrome = useMemo(
    () => ({
      appVersion,
      onOpenAbout: () => handlePageChange('about'),
      onOpenCookiesSettings: handleOpenCookiesSettings,
      onOpenSettings: () => handlePageChange('settings'),
      setTitleBar: setTitleBarContent
    }),
    [appVersion, handleOpenCookiesSettings, handlePageChange]
  )

  return (
    <DesktopChromeContext.Provider value={chrome}>
      <div
        className="flex h-screen flex-row"
        style={
          {
            [PLAYBACK_BAR_HEIGHT_VAR]: `${playbackBarHeight}px`
          } as CSSProperties
        }
      >
        <Sidebar
          currentPage={currentPage}
          onOpenSearch={() => setSearchOpen(true)}
          onOpenTools={handleOpenTools}
          onPageChange={handlePageChange}
          transcriptsActive={hasActiveTranscripts}
        />

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" data-vt="main">
            {currentPage === 'settings' ? null : (
              <TitleBar
                className={
                  currentPage === 'chat'
                    ? 'absolute inset-x-0 top-0 z-40 h-10 bg-transparent pt-0'
                    : undefined
                }
                platform={platform}
              >
                {currentPage === 'chat' ? null : titleBarContent}
              </TitleBar>
            )}

            <div
              className={
                currentPage === 'chat' || currentPage === 'settings'
                  ? 'min-h-0 flex-1 overflow-hidden'
                  : 'min-h-0 flex-1 overflow-y-auto overflow-x-hidden'
              }
              style={
                currentPage === 'chat'
                  ? ({
                      '--agent-toolbar-top': platform === 'darwin' ? '1rem' : '3.5rem'
                    } as CSSProperties)
                  : undefined
              }
            >
              <Suspense fallback={null}>
                <Outlet />
              </Suspense>
            </div>
            <TranscriptModelsBanner />
          </div>
          {playbackBarVisible ? (
            <Suspense fallback={null}>
              <TranscriptPlaybackBar />
            </Suspense>
          ) : null}
        </main>

        {playbackHostMounted || hasPlaybackDemand ? (
          <Suspense fallback={null}>
            <TranscriptPlaybackHost />
          </Suspense>
        ) : null}
        {searchMounted || searchOpen ? (
          <Suspense fallback={null}>
            <GlobalSearch onOpenChange={setSearchOpen} open={searchOpen} />
          </Suspense>
        ) : null}
        <Toaster
          offset={playbackBarHeight > 0 ? playbackBarHeight + 16 : undefined}
          richColors={true}
        />
        <Suspense fallback={null}>
          <WhatsNewHost />
        </Suspense>
        {cookiesDialogMounted || cookieSetupRequest ? (
          <Suspense fallback={null}>
            <CookiesSetupDialog />
          </Suspense>
        ) : null}
      </div>
    </DesktopChromeContext.Provider>
  )
}
