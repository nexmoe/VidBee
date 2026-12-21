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
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ipcServices } from '../../lib/ipc'

type KeyState =
  | Awaited<ReturnType<typeof ipcServices.ai.checkTubeAlfredKey>>
  | { status: 'notSaved'; balance?: undefined }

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
  // Each check or save takes a new number; only the latest one may set the status.
  const latest = useRef(0)

  useEffect(() => {
    const request = ++latest.current
    void ipcServices.ai
      .checkTubeAlfredKey()
      .then((next) => {
        if (latest.current === request) {
          setState(next)
        }
      })
      .catch(() => {
        if (latest.current === request) {
          setState({ status: 'unreachable' })
        }
      })
    return () => {
      latest.current++
    }
  }, [])

  const save = useCallback(async (value: string) => {
    const request = ++latest.current
    setBusy(true)
    try {
      const next = await ipcServices.ai.setTubeAlfredKey(value)
      if (latest.current === request) {
        setState(next)
        setDraft('')
      }
    } catch {
      // Saving throws only when the key could not be stored securely.
      if (latest.current === request) {
        setState({ status: 'notSaved' })
      }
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
  const saved = state !== null && state.status !== 'missing' && state.status !== 'notSaved'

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
