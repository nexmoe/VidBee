import * as Tabs from '@radix-ui/react-tabs'
import { Button } from '@renderer/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import { cn } from '@renderer/lib/utils'
import { DownloadPlatformIcon } from '@vidbee/ui/components/ui/download-platform-icon'
import { resolveDownloadPlatform } from '@vidbee/ui/lib/download-platform'
import { classifyIngestText } from '@vidbee/ui/lib/ingest'
import type { HomeIngestDropKind } from '@vidbee/ui/lib/use-home-ingest'
import { ArrowRight, FileAudio, FolderOpen, Link2, X } from 'lucide-react'
import { type ReactNode, type Ref, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DownloadComposerOptions } from './DownloadComposerOptions'
import { HomeReceiptTabs } from './HomeReceiptTabs'
import { findHomeReceipt, HOME_RECEIPTS, type HomeReceiptId } from './home-receipts'

const PATH_SEPARATOR = /[/\\]/

interface HomeDownloadComposerProps {
  activeReceipt: HomeReceiptId
  canSubmit: boolean
  contentRef: Ref<HTMLDivElement>
  dropKind?: HomeIngestDropKind | null
  invalidMessage?: string
  isDropActive?: boolean
  isWindowDragging?: boolean
  localFiles: readonly string[]
  onAddLocalMedia: () => void
  onReceiptChange: (receipt: HomeReceiptId) => void
  onRemoveLocalFile: (path: string) => void
  onSubmit: () => void
  onOpenDownloadOptions?: () => void
  onValueChange: (value: string) => void
  previewThumbnail?: string | null
  receiptOptions?: ReactNode
  submitting: boolean
  value: string
}

/** Use one source editor and pair each receipt with its own options and submit action. */
export function HomeDownloadComposer({
  activeReceipt,
  canSubmit,
  contentRef,
  dropKind = null,
  invalidMessage,
  isDropActive = false,
  isWindowDragging = false,
  localFiles,
  onAddLocalMedia,
  onReceiptChange,
  onRemoveLocalFile,
  onSubmit,
  onOpenDownloadOptions,
  onValueChange,
  previewThumbnail = null,
  receiptOptions,
  submitting,
  value
}: HomeDownloadComposerProps) {
  const { i18n, t } = useTranslation()
  const errorId = useId()
  const [failedThumbnailSrc, setFailedThumbnailSrc] = useState<string | null>(null)
  const receipt = findHomeReceipt(activeReceipt) ?? HOME_RECEIPTS[0]
  const urls = classifyIngestText(value).urls
  const primaryUrl = urls[0] ?? null
  const submitLabel =
    receipt.kind === 'download'
      ? primaryUrl || localFiles.length === 0
        ? receipt.submit
        : 'transcript.transcribe'
      : receipt.label
  const platform = primaryUrl ? resolveDownloadPlatform(primaryUrl) : null
  const showThumbnail = Boolean(
    previewThumbnail && urls.length === 1 && failedThumbnailSrc !== previewThumbnail
  )

  return (
    <div className="px-6 pt-6 pb-4">
      <Tabs.Root
        className="@container w-full [--composer-surface:color-mix(in_oklab,var(--muted)_35%,var(--background))] dark:[--composer-surface:var(--surface-3)]"
        data-slot="home-download-composer"
        dir={i18n.dir()}
        onValueChange={(value) => {
          const next = findHomeReceipt(value)
          if (next) {
            onReceiptChange(next.id)
          }
        }}
        ref={contentRef}
        value={activeReceipt}
      >
        <HomeReceiptTabs activeReceipt={activeReceipt} onReceiptChange={onReceiptChange} />
        <Tabs.Content
          className="outline-none peer-data-[flush-start=true]:[&>form]:rounded-ss-none"
          value={activeReceipt}
        >
          <form
            className={cn(
              'relative rounded-[24px] bg-(--composer-surface) p-4 transition-[outline-color]',
              isWindowDragging &&
                !isDropActive &&
                'outline-dashed outline-2 outline-primary/45 -outline-offset-2'
            )}
            onSubmit={(event) => {
              event.preventDefault()
              if (canSubmit && !submitting) {
                onSubmit()
              }
            }}
          >
            <div className="grid min-w-0 @min-[28rem]:grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-2xl bg-surface-3 p-2 ring-1 ring-border ring-inset focus-within:ring-(--focus-ring) dark:bg-surface-2">
              <div
                className={cn(
                  'flex min-w-0 items-center gap-2.5 pe-0.5',
                  showThumbnail ? 'ps-1' : 'ps-2.5'
                )}
              >
                {showThumbnail ? (
                  <div
                    className="relative aspect-video h-10 shrink-0 overflow-hidden rounded-lg border border-border/60 bg-muted/40"
                    data-slot="composer-url-thumbnail"
                  >
                    <img
                      alt=""
                      className="h-full w-full object-cover"
                      onError={() => setFailedThumbnailSrc(previewThumbnail ?? null)}
                      src={previewThumbnail ?? undefined}
                    />
                  </div>
                ) : platform ? (
                  <span
                    aria-label={platform.label}
                    className="inline-flex size-5 shrink-0 items-center justify-center"
                    data-slot="composer-url-logo"
                    role="img"
                    title={platform.label}
                  >
                    <DownloadPlatformIcon
                      className="size-5 rounded-[4px]"
                      domain={platform.domain}
                    />
                  </span>
                ) : (
                  <Link2 aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                )}
                <div className="flex min-w-0 flex-1 flex-col">
                  {localFiles.length > 0 && (
                    <ul className="mt-1.5 flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                      {localFiles.map((file) => {
                        const name = file.split(PATH_SEPARATOR).at(-1) || file
                        return (
                          <li
                            className="flex min-w-0 max-w-full items-center gap-1 rounded-md bg-muted px-2 text-xs"
                            key={file}
                          >
                            <span className="truncate" title={name}>
                              {name}
                            </span>
                            <Button
                              aria-label={t('download.mediaReceipts.removeFile', { name })}
                              className="size-6 shrink-0"
                              disabled={submitting}
                              onClick={() => onRemoveLocalFile(file)}
                              size="icon"
                              type="button"
                              variant="ghost"
                            >
                              <X aria-hidden="true" className="size-3" />
                            </Button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                  <textarea
                    aria-describedby={invalidMessage ? errorId : undefined}
                    aria-invalid={Boolean(invalidMessage)}
                    aria-label={t('download.enterUrl')}
                    autoComplete="off"
                    className={cn(
                      'max-h-32 min-w-0 resize-none bg-transparent text-sm leading-5 outline-none [field-sizing:content] placeholder:text-muted-foreground',
                      localFiles.length ? 'min-h-8 py-1.5' : 'min-h-12 py-3.5'
                    )}
                    inputMode="url"
                    onChange={(event) => onValueChange(event.target.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === 'Enter' &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault()
                        event.currentTarget.form?.requestSubmit()
                      }
                    }}
                    placeholder={t('download.homeInputPlaceholder')}
                    readOnly={submitting}
                    rows={1}
                    spellCheck={false}
                    value={value}
                  />
                </div>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      aria-label={t('transcript.library.addMedia')}
                      className="size-8 shrink-0 rounded-lg text-muted-foreground"
                      disabled={submitting}
                      onClick={onAddLocalMedia}
                      size="icon"
                      type="button"
                      variant="ghost"
                    >
                      <FolderOpen aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent sideOffset={6}>{t('transcript.library.addMedia')}</TooltipContent>
                </Tooltip>
              </div>
              <Button
                className="h-12 @min-[28rem]:min-w-40 rounded-xl"
                disabled={!canSubmit || submitting}
                type="submit"
                variant="secondary"
              >
                {t(submitLabel)}
                <ArrowRight aria-hidden="true" className="rtl:rotate-180" />
              </Button>
            </div>
            {invalidMessage && (
              <p className="mt-2 text-destructive text-xs" id={errorId}>
                {invalidMessage}
              </p>
            )}
            {receipt.kind === 'download' && (
              <div className="mt-2 flex flex-wrap items-start justify-between gap-1">
                <DownloadComposerOptions disabled={submitting} />
                <Button
                  className="h-7 px-2"
                  disabled={submitting || !onOpenDownloadOptions}
                  onClick={onOpenDownloadOptions}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {t('download.moreOptions')}
                </Button>
              </div>
            )}
            {receiptOptions && <div className="mt-2">{receiptOptions}</div>}
            {isDropActive && (
              <div
                aria-live="polite"
                className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-3 rounded-[inherit] border-2 border-primary border-dashed bg-(--composer-surface)/95 px-6 backdrop-blur-xs"
                data-testid="composer-drop-overlay"
              >
                {dropKind === 'url' ? (
                  <Link2 aria-hidden="true" className="size-6 shrink-0 text-primary" />
                ) : (
                  <FileAudio aria-hidden="true" className="size-6 shrink-0 text-primary" />
                )}
                <div className="min-w-0 text-left">
                  <p className="font-medium text-foreground text-sm">
                    {t(
                      dropKind === 'url' ? 'download.ingestDropUrl' : 'transcript.library.addMedia'
                    )}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {t(
                      dropKind === 'url'
                        ? 'download.enterUrlDescription'
                        : 'download.homeInputPlaceholder'
                    )}
                  </p>
                </div>
              </div>
            )}
          </form>
        </Tabs.Content>
      </Tabs.Root>
    </div>
  )
}
