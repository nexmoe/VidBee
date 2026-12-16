import { useNavigate } from '@tanstack/react-router'
import { useAtomValue } from 'jotai'
import { selectAtom } from 'jotai/utils'
import { type ReactNode, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { DownloadSelectionModifiers } from '../../hooks/use-download-selection'
import { downloadLivePatchesAtom } from '../../store/download-live-patch'
import type { DownloadRecord } from '../../store/downloads'
import { DownloadItem } from './DownloadItem'
import {
  downloadTaskTreeDepthPresentation,
  downloadTaskTreeSelectionEnabled,
  downloadTaskTreeShowsRecord
} from './DownloadTaskTreePresentation.model'

interface DownloadTaskTreeProps {
  contextIds?: Set<string>
  depth?: number
  download: DownloadRecord
  isTabStop?: boolean
  matchingIds: Set<string>
  onToggleSelect?: (id: string, modifiers?: DownloadSelectionModifiers) => void
  selectedIds?: Set<string>
  selectionActive?: boolean
  partyMenuItem?: ReactNode
  selectionContextMenu?: ReactNode
}

/**
 * Render one download row. Nested rows are separate virtual items, indented by depth.
 */
export function DownloadTaskTree({
  contextIds,
  depth = 0,
  download,
  isTabStop,
  matchingIds,
  onToggleSelect,
  selectedIds,
  selectionActive,
  partyMenuItem,
  selectionContextMenu
}: DownloadTaskTreeProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const patchAtom = useMemo(
    () => selectAtom(downloadLivePatchesAtom, (patches) => patches.get(download.id), Object.is),
    [download.id]
  )
  const patch = useAtomValue(patchAtom)
  const view = patch ? { ...download, ...patch } : download
  const showRecord = downloadTaskTreeShowsRecord(matchingIds, contextIds, download.id)
  const depthPresentation = downloadTaskTreeDepthPresentation(depth)
  return (
    <div className={depthPresentation.className} style={depthPresentation.style}>
      {showRecord ? (
        <DownloadItem
          download={view}
          isSelected={selectedIds?.has(download.id)}
          isTabStop={isTabStop}
          onToggleSelect={
            downloadTaskTreeSelectionEnabled(matchingIds, download.id) ? onToggleSelect : undefined
          }
          partyMenuItem={partyMenuItem}
          selectionActive={selectionActive}
          selectionContextMenu={selectionContextMenu}
        />
      ) : (
        <button
          className="mx-6 my-3 max-w-[calc(100%-3rem)] truncate text-left text-muted-foreground text-xs hover:text-foreground"
          onClick={() => {
            void navigate({
              params: { downloadId: download.id },
              to: '/downloads/$downloadId/transcript'
            })
          }}
          type="button"
        >
          {t('download.sourceFile')}: {download.title}
        </button>
      )}
    </div>
  )
}
