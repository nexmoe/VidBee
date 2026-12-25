import { Checkbox } from '@renderer/components/ui/checkbox'
import { Label } from '@renderer/components/ui/label'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { setMapAutoDownload, useMapAutoDownload } from '../../lib/map-queue-client'

/** One choice shared by every window and agent: download what a map finds when it finishes. */
export function MapAutoDownloadToggle() {
  const { t } = useTranslation()
  const id = useId()
  const enabled = useMapAutoDownload()
  return (
    <div className="flex items-center gap-2">
      <Checkbox
        checked={enabled}
        id={id}
        onCheckedChange={(checked) => {
          void setMapAutoDownload(checked === true)
        }}
      />
      <Label className="cursor-pointer text-sm" htmlFor={id}>
        {t('mapAutoDownload.label')}
      </Label>
    </div>
  )
}
