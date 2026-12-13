import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { saveSettingAtom, settingsAtom } from '@renderer/store/settings'
import { DESKTOP_DOWNLOAD_TYPES } from '@shared/types'
import { ONE_CLICK_CONTAINER_OPTIONS } from '@vidbee/downloader-core/format-preferences'
import { WebmThumbnailNotice } from '@vidbee/ui/components/ui/webm-thumbnail-notice'
import { useAtomValue, useSetAtom } from 'jotai'
import { Box, Clapperboard, Gauge, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'

const qualityPresets = ['best', 'good', 'normal', 'bad', 'worst'] as const
const typeLabels = {
  video: 'download.video',
  audio: 'download.audio',
  subtitles: 'advancedOptions.subtitles'
} as const

interface ComposerSelectProps<T extends string> {
  disabled: boolean
  icon: LucideIcon
  label: string
  labelFor: (option: T) => string
  onValueChange: (value: T) => void
  options: readonly T[]
  value: T
}

/** Render a menu trigger in the same style as the other composer actions. */
export function ComposerSelect<T extends string>({
  disabled,
  icon: Icon,
  label,
  labelFor,
  onValueChange,
  options,
  value
}: ComposerSelectProps<T>) {
  return (
    <Select
      disabled={disabled}
      onValueChange={(next) => {
        const option = options.find((item) => item === next)
        if (option) {
          onValueChange(option)
        }
      }}
      value={value}
    >
      <SelectTrigger
        aria-label={label}
        className="h-7 w-auto max-w-full justify-start gap-1.5 rounded-md border-0 bg-transparent px-2 py-0 font-medium text-xs hover:bg-muted/60 focus:ring-0 focus-visible:ring-1 data-[state=open]:bg-muted/60 [&>svg:last-child]:size-3 [&>svg]:size-3.5 [&>svg]:shrink-0"
      >
        <Icon aria-hidden="true" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start" className="rounded-xl border-border/70 bg-surface-3 shadow-lg">
        {options.map((option) => (
          <SelectItem className="rounded-lg focus:bg-muted/70" key={option} value={option}>
            {labelFor(option)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Configure the next download while reusing the saved type and format preferences. */
export function DownloadComposerOptions({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation()
  const settings = useAtomValue(settingsAtom)
  const saveSetting = useSetAtom(saveSettingAtom)
  const type = settings.oneClickDownloadType
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-0.5">
      <ComposerSelect
        disabled={disabled}
        icon={Clapperboard}
        label={t('subscriptions.downloadOptions.type')}
        labelFor={(option) => t(typeLabels[option])}
        onValueChange={(value) => void saveSetting({ key: 'oneClickDownloadType', value })}
        options={DESKTOP_DOWNLOAD_TYPES}
        value={type}
      />
      {type !== 'subtitles' && (
        <ComposerSelect
          disabled={disabled}
          icon={Gauge}
          label={t('subscriptions.downloadOptions.quality')}
          labelFor={(quality) =>
            t(
              type === 'audio'
                ? `subscriptions.downloadOptions.audioQualityOptions.${quality}`
                : `settings.oneClickQualityOptions.${quality}`
            )
          }
          onValueChange={(value) => void saveSetting({ key: 'oneClickQuality', value })}
          options={qualityPresets}
          value={settings.oneClickQuality}
        />
      )}
      {type === 'video' && (
        <>
          <ComposerSelect
            disabled={disabled}
            icon={Box}
            label={t('settings.oneClickContainer')}
            labelFor={(option) => t(`settings.oneClickContainerOptions.${option}`)}
            onValueChange={(value) => void saveSetting({ key: 'oneClickContainer', value })}
            options={ONE_CLICK_CONTAINER_OPTIONS}
            value={settings.oneClickContainer ?? 'auto'}
          />
          <WebmThumbnailNotice className="basis-full px-2" container={settings.oneClickContainer} />
        </>
      )}
    </div>
  )
}
