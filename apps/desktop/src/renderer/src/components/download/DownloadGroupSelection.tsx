import { Checkbox } from '@renderer/components/ui/checkbox'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger
} from '@renderer/components/ui/context-menu'
import { cn } from '@renderer/lib/utils'
import { Minus } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DownloadHistoryGroupSelection } from './UnifiedDownloadHistoryPresentation.model'

interface DownloadGroupSelectionProps {
  children: ReactNode
  contextMenu?: ReactNode
  groupId: string
  /** Post headers sit one level deeper than profile and playlist headers. */
  nested?: boolean
  onToggle: () => void
  selection: DownloadHistoryGroupSelection
  selectionActive: boolean
  title: string
}

/**
 * Adds a checkbox and the bulk menu to a group header. The checkbox sits in the
 * gutter beside the header, so showing it on hover never moves the title.
 */
export function DownloadGroupSelection({
  children,
  contextMenu,
  groupId,
  nested = false,
  onToggle,
  selection,
  selectionActive,
  title
}: DownloadGroupSelectionProps) {
  const { t } = useTranslation()
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={cn('group relative', selection === 'all' && 'bg-primary/10')}
          data-download-group-id={groupId}
        >
          <div
            className={cn(
              'absolute inset-y-0 flex items-center transition-opacity',
              nested ? 'left-7' : 'left-1',
              selectionActive
                ? 'opacity-100'
                : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
            )}
          >
            <Checkbox
              aria-label={t('playlist.selectGroup', { title })}
              checked={selection === 'some' ? 'indeterminate' : selection === 'all'}
              className={cn(
                selection === 'some' &&
                  'border-primary bg-primary dark:bg-primary [&_[data-slot=checkbox-indicator]]:hidden'
              )}
              onCheckedChange={onToggle}
            />
            {selection === 'some' ? (
              <Minus
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 mx-auto size-3 text-primary-foreground"
                strokeWidth={3}
              />
            ) : null}
          </div>
          {children}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>{contextMenu}</ContextMenuContent>
    </ContextMenu>
  )
}
