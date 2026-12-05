import { Input } from '@renderer/components/ui/input'
import type { MediaTransformOptions } from '@shared/media-transform'
import { AUDIO_TRANSFORM_FORMATS, MEDIA_TRANSFORM_FORMATS } from '@shared/media-transform-formats'
import { Box } from 'lucide-react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { ComposerSelect } from './DownloadComposerOptions'
import type { HomeMediaReceiptId } from './home-receipts'

type Format = (typeof MEDIA_TRANSFORM_FORMATS)[number]
const BYTES_PER_MB = 1_000_000

export interface HomeMediaTransformSettings {
  audioFormat: (typeof AUDIO_TRANSFORM_FORMATS)[number]
  convertFormat: Format
  targetSize: string
  trimStart: string
  trimEnd: string
}

export const DEFAULT_MEDIA_TRANSFORM_SETTINGS: HomeMediaTransformSettings = {
  audioFormat: 'mp3',
  convertFormat: 'mp4',
  targetSize: '',
  trimStart: '0',
  trimEnd: ''
}

/** Translate the active receipt settings into queue options when they are complete. */
export function getHomeMediaTransformOptions(
  receipt: HomeMediaReceiptId,
  settings: HomeMediaTransformSettings
): MediaTransformOptions | null {
  switch (receipt) {
    case 'extract-audio':
      return { format: settings.audioFormat }
    case 'convert':
      return { format: settings.convertFormat }
    case 'compress-video': {
      const targetSizeBytes = Math.round(Number(settings.targetSize) * BYTES_PER_MB)
      return Number.isSafeInteger(targetSizeBytes) && targetSizeBytes > 0
        ? { format: 'mp4', targetSizeBytes }
        : null
    }
    case 'trim': {
      const start = Number(settings.trimStart)
      const end = Number(settings.trimEnd)
      if (!(start >= 0 && end > start && end <= 864_000)) {
        return null
      }
      return { format: 'auto', startSeconds: start, durationSeconds: end - start }
    }
    default:
      return null
  }
}

interface HomeMediaTransformOptionsProps {
  receipt: HomeMediaReceiptId
  settings: HomeMediaTransformSettings
  onChange: (updates: Partial<HomeMediaTransformSettings>) => void
  disabled: boolean
}

/** Render the compact parameters that apply to the active media receipt. */
export function HomeMediaTransformOptions({
  receipt,
  settings,
  onChange,
  disabled
}: HomeMediaTransformOptionsProps) {
  const { t } = useTranslation()
  const fieldId = useId()
  const errorId = `${fieldId}-error`

  if (receipt === 'compress-video') {
    const invalidTarget =
      settings.targetSize !== '' && getHomeMediaTransformOptions(receipt, settings) === null
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <label
          className="flex items-center gap-1.5 text-muted-foreground text-xs"
          htmlFor={fieldId}
        >
          {t('download.mediaReceipts.targetSize')}
          <Input
            aria-describedby={invalidTarget ? errorId : undefined}
            aria-invalid={invalidTarget}
            className="h-7 w-24 rounded-md bg-transparent px-2 py-0 text-xs"
            disabled={disabled}
            id={fieldId}
            inputMode="decimal"
            min={0}
            onChange={(event) => onChange({ targetSize: event.target.value })}
            step="any"
            type="number"
            value={settings.targetSize}
          />
        </label>
        {invalidTarget && (
          <p className="basis-full text-destructive text-xs" id={errorId}>
            {t('download.mediaReceipts.invalidTargetSize')}
          </p>
        )}
      </div>
    )
  }

  if (receipt === 'trim') {
    const invalidRange =
      settings.trimEnd !== '' && getHomeMediaTransformOptions(receipt, settings) === null
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {(['trimStart', 'trimEnd'] as const).map((field) => (
          <label
            className="flex items-center gap-1.5 text-muted-foreground text-xs"
            htmlFor={`${fieldId}-${field}`}
            key={field}
          >
            {t(`download.mediaReceipts.${field}`)}
            <Input
              aria-describedby={invalidRange ? errorId : undefined}
              aria-invalid={invalidRange}
              className="h-7 w-19 rounded-md bg-transparent px-2 py-0 text-xs"
              disabled={disabled}
              id={`${fieldId}-${field}`}
              inputMode="decimal"
              min={0}
              onChange={(event) => onChange({ [field]: event.target.value })}
              step="any"
              type="number"
              value={settings[field]}
            />
          </label>
        ))}
        {invalidRange && (
          <p className="basis-full text-destructive text-xs" id={errorId}>
            {t('download.mediaReceipts.invalidRange')}
          </p>
        )}
      </div>
    )
  }

  return (
    <ComposerSelect
      disabled={disabled}
      icon={Box}
      label={t('download.mediaReceipts.outputFormat')}
      labelFor={(format) => format.toUpperCase()}
      onValueChange={(format) => {
        if (receipt === 'convert') {
          onChange({ convertFormat: format })
        } else {
          const audioFormat = AUDIO_TRANSFORM_FORMATS.find((option) => option === format)
          if (audioFormat) {
            onChange({ audioFormat })
          }
        }
      }}
      options={receipt === 'extract-audio' ? AUDIO_TRANSFORM_FORMATS : MEDIA_TRANSFORM_FORMATS}
      value={receipt === 'extract-audio' ? settings.audioFormat : settings.convertFormat}
    />
  )
}
