import { cookieBrowserLabel } from '@vidbee/downloader-core/cookie-setup'
import { TikTokSignIn } from '@vidbee/downloader-core/social-media'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select'

export interface TikTokSignInPreference {
  value?: TikTokSignIn
  browserForCookies: string
  hasFile: boolean
  save: (value: TikTokSignIn) => Promise<boolean>
}

/** The same site-wide choice is available in Settings and when opening a TikTok map. */
export function TikTokSignInSelect({
  preference,
  disabled,
  onSavingChange
}: {
  preference: TikTokSignInPreference
  disabled?: boolean
  onSavingChange?: (saving: boolean) => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const mode = preference.value ?? 'auto'
  // Only show the browser name. Profiles and file paths can contain private information.
  const browser = cookieBrowserLabel(preference.browserForCookies)
  const source = preference.hasFile ? t('settings.cookiesFile') : (browser ?? t('settings.none'))
  const change = async (input: string) => {
    const next = TikTokSignIn.literals.find((candidate) => candidate === input)
    if (!next || next === mode || saving) {
      return
    }
    setSaving(true)
    onSavingChange?.(true)
    setFailed(false)
    try {
      setFailed(!(await preference.save(next)))
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
      onSavingChange?.(false)
    }
  }

  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="font-medium text-sm" htmlFor={id}>
          {t('socialMedia.tiktokSignIn.label')}
        </label>
        <Select
          disabled={disabled || saving}
          onValueChange={(next) => void change(next)}
          value={mode}
        >
          <SelectTrigger aria-describedby={`${id}-hint`} className="h-8 w-auto max-w-full" id={id}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t('settings.cookiesSetup.modeAuto')}</SelectItem>
            <SelectItem value="settings">
              {t('socialMedia.tiktokSignIn.settings', { source })}
            </SelectItem>
            <SelectItem value="dedicated">{t('socialMedia.tiktokSignIn.dedicated')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <p className="text-muted-foreground text-sm" id={`${id}-hint`}>
        {t('socialMedia.tiktokSignIn.scope')}{' '}
        {mode === 'auto' && t('socialMedia.tiktokSignIn.automaticHint')}
        {mode === 'dedicated' && t('socialMedia.profileSessionHint')}
        {mode === 'settings' &&
          !browser &&
          !preference.hasFile &&
          t('socialMedia.tiktokSignIn.missing')}
      </p>
      {failed && (
        <p className="text-destructive text-sm" role="alert">
          {t('settings.saveError')}
        </p>
      )}
    </div>
  )
}
