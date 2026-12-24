import { ImageEditorDialog } from '@renderer/components/media/ImageEditorDialog'
import { type ZoomPanHandle, ZoomPanImage } from '@renderer/components/media/ZoomPanImage'
import { Button } from '@renderer/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { DesktopChromeContext, useTitleBar } from '@renderer/desktop-chrome'
import { useNavigate, useParams } from '@tanstack/react-router'
import { DragRegion, NoDrag } from '@vidbee/ui/components/ui/drag-region'
import { resolveCreatorProfileGroup } from '@vidbee/ui/lib/saved-social-profile-groups'
import { isBrowserOpenableUrl } from '@vidbee/ui/lib/url-kind'
import { useAtomValue, useSetAtom } from 'jotai'
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  File,
  FolderOpen,
  ImageOff,
  Link,
  Maximize,
  Minus,
  Plus,
  Scan,
  SquarePen,
  UsersRound
} from 'lucide-react'
import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  compareGroupMembers,
  formatImageByteSize,
  type ImageSize,
  imageKeyAction,
  imageSequencePosition
} from '../lib/ImageViewer.model'
import { ipcServices } from '../lib/ipc'
import { toLocalFileSrc } from '../lib/local-file-src'
import { logger } from '../lib/logger'
import { describeSourcePost, fileExtensionOf, opensImageDetail } from '../lib/MediaKind.model'
import { type DownloadRecord, downloadRecordsAtom } from '../store/downloads'
import { partyLinkRequestAtom } from './parties/PartyLinkItem'
import { canLinkToParty } from './parties/PartyShortcuts.model'

/** Group the history list nests this record under, if any. */
const groupKeyOf = (record: DownloadRecord): string | null =>
  resolveCreatorProfileGroup(record)?.id ?? record.batchId ?? record.playlistId ?? null

const isEditableTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT')

/**
 * Copy the decoded pixels as PNG; fall back to copying the file itself when
 * the canvas cannot be read.
 */
const copyImagePixels = async (src: string, filePath: string): Promise<boolean> => {
  try {
    const image = new Image()
    image.src = src
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')
    if (!context) {
      throw new Error('Canvas 2D context unavailable')
    }
    context.drawImage(image, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) {
      throw new Error('Canvas produced no image')
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    return true
  } catch (error) {
    logger.warn('Copying image pixels failed, copying the file instead:', error)
    return ipcServices.fs.copyFileToClipboard(filePath)
  }
}

interface DetailRow {
  key: string
  label: string
  value: ReactNode
}

/**
 * Detail view for a single downloaded still: a zoomable, pannable image with
 * a metadata panel and file actions. Videos and audio keep the transcript view.
 */
export function ImageDetail() {
  const { t, i18n } = useTranslation()
  const { downloadId } = useParams({ from: '/downloads/$downloadId/image' })
  const navigate = useNavigate()
  const chrome = useContext(DesktopChromeContext)
  const records = useAtomValue(downloadRecordsAtom)
  const requestPartyLink = useSetAtom(partyLinkRequestAtom)
  const viewerRef = useRef<ZoomPanHandle>(null)
  const shortcutsId = useId()
  const [fileExists, setFileExists] = useState<boolean | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [natural, setNatural] = useState<ImageSize | null>(null)
  const [zoom, setZoom] = useState<{ scale: number; isFit: boolean }>({ isFit: true, scale: 1 })
  const [editing, setEditing] = useState(false)
  const closeEditor = useCallback(() => setEditing(false), [])

  const record = useMemo(() => {
    let found: DownloadRecord | null = null
    for (const candidate of records.values()) {
      if (candidate.id !== downloadId) {
        continue
      }
      // The history entry carries the saved path; prefer it over a live entry.
      if (candidate.entryType === 'history' || !found) {
        found = candidate
      }
    }
    return found
  }, [downloadId, records])

  const sequenceIds = useMemo(() => {
    if (!record) {
      return []
    }
    const groupKey = groupKeyOf(record)
    if (!groupKey) {
      return []
    }
    const members = new Map<string, DownloadRecord>()
    for (const candidate of records.values()) {
      if (
        candidate.status === 'completed' &&
        groupKeyOf(candidate) === groupKey &&
        opensImageDetail(candidate)
      ) {
        members.set(candidate.id, candidate)
      }
    }
    return [...members.values()].sort(compareGroupMembers).map((member) => member.id)
  }, [record, records])
  // A fresh object each render would rebuild the title bar header, and setting
  // the header re-renders this page: an endless update loop.
  const position = useMemo(
    () => imageSequencePosition({ currentId: downloadId, ids: sequenceIds }),
    [downloadId, sequenceIds]
  )

  const filePath = record?.filePath ?? null
  const src = filePath ? toLocalFileSrc(filePath) : null

  useEffect(() => {
    setLoadFailed(false)
    setNatural(null)
    if (!filePath) {
      setFileExists(false)
      return
    }
    let active = true
    setFileExists(null)
    ipcServices.fs
      .fileExists(filePath)
      .then((exists) => {
        if (active) {
          setFileExists(exists)
        }
      })
      .catch(() => {
        // A failed check says nothing about the file: try to show it, and let
        // the image's own load error report a file that is really gone.
        if (active) {
          setFileExists(true)
        }
      })
    return () => {
      active = false
    }
  }, [filePath])

  const goBack = useCallback(() => {
    void navigate({ to: '/' })
  }, [navigate])

  const goTo = useCallback(
    (id: string | null) => {
      if (id) {
        void navigate({
          params: { downloadId: id },
          replace: true,
          to: '/downloads/$downloadId/image'
        })
      }
    },
    [navigate]
  )

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditableTarget(event.target)) {
        return
      }
      // Leave keys to open menus and dialogs.
      if (document.querySelector('[role="menu"], [role="dialog"]')) {
        return
      }
      const action = imageKeyAction(event)
      if (!action) {
        return
      }
      event.preventDefault()
      switch (action) {
        case 'zoomIn':
          viewerRef.current?.zoomIn()
          return
        case 'zoomOut':
          viewerRef.current?.zoomOut()
          return
        case 'fit':
          viewerRef.current?.fit()
          return
        case 'actualSize':
          viewerRef.current?.actualSize()
          return
        case 'previous':
          goTo(position?.previousId ?? null)
          return
        case 'next':
          goTo(position?.nextId ?? null)
          return
        case 'close':
          goBack()
          return
        default:
          return
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [goBack, goTo, position?.nextId, position?.previousId])

  const runFileAction = useCallback(
    async (action: (path: string) => Promise<boolean>, failureKey: string) => {
      if (!filePath) {
        toast.error(t(failureKey))
        return
      }
      try {
        if (!(await action(filePath))) {
          toast.error(t(failureKey))
        }
      } catch (error) {
        logger.error('Image file action failed:', error)
        toast.error(t(failureKey))
      }
    },
    [filePath, t]
  )

  const handleCopyImage = useCallback(async () => {
    if (!(filePath && src)) {
      toast.error(t('notifications.copyFailed'))
      return
    }
    if (await copyImagePixels(src, filePath)) {
      toast.success(t('imageDetail.imageCopied'))
    } else {
      toast.error(t('notifications.copyFailed'))
    }
  }, [filePath, src, t])

  const handleCopyUrl = useCallback(async () => {
    if (!record?.url) {
      return
    }
    try {
      await navigator.clipboard.writeText(record.url)
      toast.success(t('notifications.urlCopied'))
    } catch (error) {
      logger.error('Failed to copy the source URL:', error)
      toast.error(t('notifications.copyFailed'))
    }
  }, [record?.url, t])

  const handleOpenInBrowser = useCallback(async () => {
    if (!(record?.url && isBrowserOpenableUrl(record.url))) {
      return
    }
    try {
      if (!(await ipcServices.fs.openExternal(record.url))) {
        toast.error(t('notifications.openInBrowserFailed'))
      }
    } catch (error) {
      logger.error('Failed to open the source URL:', error)
      toast.error(t('notifications.openInBrowserFailed'))
    }
  }, [record?.url, t])

  const title = record?.title ?? t('imageDetail.notFound')
  const canUseFile = fileExists === true
  const canOpenSource = Boolean(record?.url && isBrowserOpenableUrl(record.url))
  const zoomPercent = Math.round(zoom.scale * 100)

  const header = useMemo(
    () => (
      <>
        <NoDrag className="inline-flex items-center">
          <Button
            aria-label={t('imageDetail.back')}
            className="h-8 w-8"
            onClick={goBack}
            size="icon"
            variant="ghost"
          >
            <ChevronLeft className="block size-4" />
          </Button>
        </NoDrag>
        <h1 className="min-w-0 flex-1 truncate font-semibold text-sm leading-none">{title}</h1>
        {position && position.total > 1 ? (
          <NoDrag className="flex shrink-0 items-center gap-1">
            <Button
              aria-label={t('imageDetail.previous')}
              className="h-8 w-8"
              disabled={!position.previousId}
              onClick={() => goTo(position.previousId)}
              size="icon"
              variant="ghost"
            >
              <ChevronLeft className="block size-4" />
            </Button>
            <span aria-live="polite" className="text-muted-foreground text-xs tabular-nums">
              {t('imageDetail.position', { index: position.index + 1, total: position.total })}
            </span>
            <Button
              aria-label={t('imageDetail.next')}
              className="h-8 w-8"
              disabled={!position.nextId}
              onClick={() => goTo(position.nextId)}
              size="icon"
              variant="ghost"
            >
              <ChevronRight className="block size-4" />
            </Button>
          </NoDrag>
        ) : null}
      </>
    ),
    [goBack, goTo, position, t, title]
  )
  useTitleBar(header)

  const post = describeSourcePost({ title: record?.title, url: record?.url })
  const format = filePath ? fileExtensionOf(filePath)?.toUpperCase() : undefined
  const size = formatImageByteSize(record?.fileSize ?? record?.totalSize)
  const downloadedAt = record?.completedAt ?? record?.downloadedAt ?? record?.createdAt
  const creator = post.creator ?? record?.uploader ?? record?.channel ?? null
  const candidateRows: (DetailRow | null)[] = [
    natural
      ? {
          key: 'dimensions',
          label: t('imageDetail.dimensions'),
          value: `${natural.width} × ${natural.height} px`
        }
      : null,
    size ? { key: 'size', label: t('imageDetail.fileSize'), value: size } : null,
    format ? { key: 'format', label: t('imageDetail.format'), value: format } : null,
    creator ? { key: 'creator', label: t('imageDetail.creator'), value: creator } : null,
    post.postId ? { key: 'post', label: t('imageDetail.postId'), value: post.postId } : null,
    post.mediaId ? { key: 'media', label: t('imageDetail.mediaId'), value: post.mediaId } : null,
    downloadedAt
      ? {
          key: 'downloaded',
          label: t('imageDetail.downloaded'),
          value: new Date(downloadedAt).toLocaleString(i18n.language)
        }
      : null,
    filePath
      ? {
          key: 'path',
          label: t('imageDetail.savedTo'),
          value: <span className="select-text break-all font-mono text-[11px]">{filePath}</span>
        }
      : null,
    record?.url
      ? {
          key: 'source',
          label: t('imageDetail.sourceUrl'),
          value: <span className="select-text break-all text-[11px]">{record.url}</span>
        }
      : null
  ]
  const rows = candidateRows.filter((row): row is DetailRow => row !== null)

  const emptyMessage = record
    ? record.status === 'completed'
      ? fileExists === false
        ? t('imageDetail.fileMissing')
        : loadFailed
          ? t('imageDetail.loadFailed')
          : null
      : (record.error ?? t('imageDetail.notDownloaded'))
    : t('imageDetail.notFound')

  const actions: {
    key: string
    label: string
    icon: ReactNode
    disabled: boolean
    run: () => void
  }[] = [
    {
      disabled: !canUseFile,
      icon: <File />,
      key: 'open',
      label: t('history.openFile'),
      run: () => void runFileAction(ipcServices.fs.openFile, 'notifications.openFileFailed')
    },
    {
      disabled: !canUseFile,
      icon: <FolderOpen />,
      key: 'folder',
      label: t('history.openFileLocation'),
      run: () =>
        void runFileAction(ipcServices.fs.openFileLocation, 'notifications.openFolderFailed')
    },
    {
      disabled: !canUseFile || loadFailed,
      icon: <Copy />,
      key: 'copy-image',
      label: t('imageDetail.copyImage'),
      run: () => void handleCopyImage()
    },
    {
      disabled: !(canUseFile && natural),
      icon: <SquarePen />,
      key: 'edit',
      label: t('imageDetail.editImage'),
      run: () => setEditing(true)
    },
    {
      disabled: !(record && canLinkToParty(record)),
      icon: <UsersRound />,
      key: 'party',
      label: t('partyMedia.link'),
      run: () => requestPartyLink([downloadId])
    },
    {
      disabled: !record?.url,
      icon: <Link />,
      key: 'copy-url',
      label: t('history.copyUrl'),
      run: () => void handleCopyUrl()
    },
    {
      disabled: !canOpenSource,
      icon: <ExternalLink />,
      key: 'browser',
      label: t('history.openSourceInBrowser'),
      run: () => void handleOpenInBrowser()
    }
  ]

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {chrome ? null : (
        <DragRegion className="flex h-12 items-center gap-2 border-border/60 border-b px-3">
          {header}
        </DragRegion>
      )}
      <div className="flex min-h-0 flex-1">
        <section
          aria-label={t('imageDetail.viewerRegion')}
          className="relative flex min-w-0 flex-1 flex-col bg-[color-mix(in_oklab,var(--muted)_35%,var(--background))]"
        >
          <div className="relative min-h-0 flex-1">
            {src && canUseFile && !loadFailed ? (
              <ZoomPanImage
                alt={title}
                describedBy={shortcutsId}
                label={t('imageDetail.viewerLabel')}
                onError={() => setLoadFailed(true)}
                onLoad={setNatural}
                onScaleChange={(scale, isFit) => setZoom({ isFit, scale })}
                placeholderSrc={record?.thumbnail ?? null}
                ref={viewerRef}
                src={src}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-muted-foreground">
                <ImageOff aria-hidden className="size-10" />
                {emptyMessage ? (
                  <p className="max-w-md break-words text-sm" role="status">
                    {emptyMessage}
                  </p>
                ) : null}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center justify-center gap-1 border-border/60 border-t px-3 py-1.5">
            <ViewerButton
              disabled={!natural}
              label={t('imageDetail.zoomOut')}
              onClick={() => viewerRef.current?.zoomOut()}
            >
              <Minus />
            </ViewerButton>
            <span
              aria-label={t('imageDetail.zoomLevel', { percent: zoomPercent })}
              className="w-14 text-center text-muted-foreground text-xs tabular-nums"
              role="status"
            >
              {natural ? `${zoomPercent}%` : '—'}
            </span>
            <ViewerButton
              disabled={!natural}
              label={t('imageDetail.zoomIn')}
              onClick={() => viewerRef.current?.zoomIn()}
            >
              <Plus />
            </ViewerButton>
            <ViewerButton
              disabled={!natural || zoom.isFit}
              label={t('imageDetail.fit')}
              onClick={() => viewerRef.current?.fit()}
            >
              <Maximize />
            </ViewerButton>
            <ViewerButton
              disabled={!natural}
              label={t('imageDetail.actualSize')}
              onClick={() => viewerRef.current?.actualSize()}
            >
              <Scan />
            </ViewerButton>
            <p className="sr-only" id={shortcutsId}>
              {t('imageDetail.shortcuts')}
            </p>
          </div>
        </section>
        <aside
          aria-label={t('imageDetail.details')}
          className="flex w-72 shrink-0 flex-col gap-4 overflow-y-auto border-border/60 border-l p-4"
        >
          <div className="grid grid-cols-1 gap-1.5">
            {actions.map((action) => (
              <Button
                className="justify-start"
                disabled={action.disabled}
                key={action.key}
                onClick={action.run}
                size="sm"
                variant="outline"
              >
                {action.icon}
                {action.label}
              </Button>
            ))}
          </div>
          <section aria-labelledby={`${shortcutsId}-details`}>
            <h2
              className="mb-2 font-medium text-muted-foreground text-xs uppercase tracking-wide"
              id={`${shortcutsId}-details`}
            >
              {t('imageDetail.details')}
            </h2>
            <dl className="grid grid-cols-1 gap-2.5 text-sm">
              {rows.map((row) => (
                <div className="min-w-0" key={row.key}>
                  <dt className="text-muted-foreground text-xs">{row.label}</dt>
                  <dd className="min-w-0">{row.value}</dd>
                </div>
              ))}
            </dl>
          </section>
          <p aria-hidden className="text-muted-foreground text-xs">
            {t('imageDetail.shortcuts')}
          </p>
        </aside>
      </div>
      {editing && filePath && src ? (
        <ImageEditorDialog filePath={filePath} onClose={closeEditor} src={src} title={title} />
      ) : null}
    </div>
  )
}

/** Icon button with a tooltip for the viewer toolbar. */
function ViewerButton({
  children,
  disabled,
  label,
  onClick
}: {
  children: ReactNode
  disabled: boolean
  label: string
  onClick: () => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={label}
          className="h-8 w-8"
          disabled={disabled}
          onClick={onClick}
          size="icon"
          variant="ghost"
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <p>{label}</p>
      </TooltipContent>
    </Tooltip>
  )
}
