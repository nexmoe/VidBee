import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle
} from '@renderer/components/ui/item'
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ipcServices } from '../../lib/ipc'

type KeyState = Awaited<ReturnType<typeof ipcServices.ai.checkTubeAlfredKey>>

/**
 * Save the TubeAlfred key that lets YouTube videos without yt-dlp captions
 * use YouTube's own caption track before local speech recognition.
 */
export function TubeAlfredSettings() {
  const { t, i18n } = useTranslation()
  const inputId = useId()
  const [state, setState] = useState<KeyState | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    void ipcServices.ai
      .checkTubeAlfredKey()
      .then((next) => {
        if (active) {
          setState(next)
        }
      })
      .catch(() => {
        if (active) {
          setState({ status: 'unreachable' })
        }
      })
    return () => {
      active = false
    }
  }, [])

  const save = useCallback(async (value: string) => {
    setBusy(true)
    try {
      setState(await ipcServices.ai.setTubeAlfredKey(value))
      setDraft('')
    } catch {
      setState({ status: 'unreachable' })
    } finally {
      setBusy(false)
    }
  }, [])

  const number = new Intl.NumberFormat(i18n.language)
  const status =
    state === null
      ? t('download.loading')
      : state.status === 'valid'
        ? t('settings.tubeAlfred.valid', { credits: number.format(state.balance ?? 0) })
        : t(`settings.tubeAlfred.${state.status}`)
  const saved = state !== null && state.status !== 'missing'

  return (
    <ItemGroup>
      <Item variant="muted">
        <ItemContent>
          <ItemTitle>{t('settings.tubeAlfred.title')}</ItemTitle>
          <ItemDescription>{t('settings.tubeAlfred.description')}</ItemDescription>
          <ItemDescription aria-live="polite">{status}</ItemDescription>
        </ItemContent>
      </Item>
      <Item variant="muted">
        <ItemContent>
          <label className="sr-only" htmlFor={inputId}>
            {t('settings.tubeAlfred.apiKey')}
          </label>
          <Input
            autoComplete="off"
            disabled={busy}
            id={inputId}
            onChange={(event) => setDraft(event.currentTarget.value)}
            placeholder={saved ? t('settings.tubeAlfred.keyKept') : t('settings.tubeAlfred.apiKey')}
            type="password"
            value={draft}
          />
        </ItemContent>
        <ItemActions>
          <Button disabled={busy || draft.trim() === ''} onClick={() => void save(draft)}>
            {t('settings.tubeAlfred.save')}
          </Button>
          {saved ? (
            <Button disabled={busy} onClick={() => void save('')} variant="outline">
              {t('settings.tubeAlfred.remove')}
            </Button>
          ) : null}
        </ItemActions>
      </Item>
    </ItemGroup>
  )
}
