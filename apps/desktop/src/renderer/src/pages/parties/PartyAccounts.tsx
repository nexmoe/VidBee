import { Link } from '@tanstack/react-router'
import { Button } from '@vidbee/ui/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@vidbee/ui/components/ui/dialog'
import { Input } from '@vidbee/ui/components/ui/input'
import { Textarea } from '@vidbee/ui/components/ui/textarea'
import * as HashSet from 'effect/HashSet'
import { useDeferredValue, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AccountDraft,
  AccountPreview,
  CorrectionResult,
  Profile
} from '../../../../shared/Parties.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import {
  accountDraftUrls,
  canApplyAccountPreview,
  canPreviewAccountUrls,
  partyAccountBatchLimit
} from './PartyAccounts.model'
import { PartyAccountsSources } from './PartyAccountsSources'
import { openPartyProfile } from './PartyLauncher'
import { PartyMapAccounts } from './PartyMapAccounts'
import { failureCode, usePartyPages, usePartyQuery } from './PartyQueries'
import { partyProfileLink } from './PartyShortcuts.model'

interface PartyAccountsProps {
  partyId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  initialUrl?: string
  onChanged: () => void
  revision: number
}

type Section = 'linked' | 'link' | 'review'
interface Correction {
  action: 'join' | 'split'
  profile: Profile
  accountId: string
}
interface Preview {
  draft: AccountDraft
  data: AccountPreview
}

const actionLabels = {
  link: 'partyAccounts.applyLink',
  transfer: 'partyAccounts.applyTransfer',
  unlink: 'partyAccounts.applyUnlink',
  join: 'partyAccounts.applyJoin',
  split: 'partyAccounts.applySplit',
  undo: 'partyAccounts.applyUndo'
} as const

const profileStates = {
  unclaimed: 'partyAccounts.unclaimed',
  claimed: 'partyAccounts.claimed',
  ambiguous: 'partyAccounts.ambiguous',
  invalid: 'partyAccounts.invalid',
  duplicate: 'partyAccounts.duplicate'
} as const

/** Controlled account dialog. A new opening starts a new local draft. */
export function PartyAccounts(props: PartyAccountsProps) {
  return props.open ? <AccountDialog key={props.partyId} {...props} /> : null
}

function AccountDialog({
  partyId,
  open,
  onOpenChange,
  initialUrl,
  onChanged,
  revision
}: PartyAccountsProps) {
  const { t } = useTranslation()
  const prefill = partyProfileLink(initialUrl) ?? ''
  const [section, setSection] = useState<Section>(prefill ? 'link' : 'linked')
  const [paste, setPaste] = useState(prefill)
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search.trim())
  const [correction, setCorrection] = useState<Correction>()
  const [target, setTarget] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const previewTitle = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (preview) {
      previewTitle.current?.focus()
    }
  }, [preview])
  const [draft, setDraft] = useState<AccountDraft>()
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [reviewResult, setReviewResult] = useState<CorrectionResult>()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [generation, setGeneration] = useState(0)
  const searchId = useId()
  const pasteId = useId()
  const scope = JSON.stringify([partyId, generation])
  const linked = usePartyPages(scope, revision, async (cursor) => {
    const client = await partyClient()
    return client['Parties.Profiles']({ partyId, limit: 25, ...(cursor ? { cursor } : {}) })
  })
  const saved = usePartyPages(
    JSON.stringify([scope, deferredSearch]),
    revision,
    async (cursor) => {
      const client = await partyClient()
      return client['Parties.Profiles']({
        limit: 20,
        ...(deferredSearch ? { search: deferredSearch } : {}),
        ...(cursor ? { cursor } : {})
      })
    },
    section === 'link'
  )
  const membership = usePartyQuery(scope, revision, async () => {
    const client = await partyClient()
    const [party, status] = await Promise.all([
      client['Parties.Get']({ partyId }),
      client['Parties.Status']({ partyId })
    ])
    return { party, status }
  })
  const urls = accountDraftUrls(paste)
  const validUrls = canPreviewAccountUrls(urls)
  const selectedProfileUrls = HashSet.fromIterable(urls.map((url) => partyProfileLink(url) ?? url))

  const describeError = (reason: unknown) => {
    switch (failureCode(reason)) {
      case 'claimed':
      case 'stalePreview':
      case 'conflict':
      case 'changed':
        return 'partyAccounts.refreshPreview'
      case 'invalid':
      case 'oversize':
        return 'partyAccounts.invalidDraft'
      default:
        return 'partyAccounts.writeFailed'
    }
  }

  const run = async (work: () => Promise<void>) => {
    if (pending.current) {
      return
    }
    pending.current = true
    setBusy(true)
    setError(undefined)
    setNotice(undefined)
    try {
      await work()
    } catch (reason) {
      setError(describeError(reason))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const askPreview = (next: AccountDraft) => {
    void run(async () => {
      setDraft(next)
      setPreview(undefined)
      const client = await partyClient()
      const data = await client['Parties.PreviewAccounts'](next)
      setPreview({ draft: next, data })
    })
  }

  const clearPreview = () => {
    setDraft(undefined)
    setPreview(undefined)
    setError(undefined)
  }

  const changePaste = (text: string) => {
    setPaste(text)
    clearPreview()
  }

  const removePastedProfile = (url: string) =>
    changePaste(urls.filter((value) => (partyProfileLink(value) ?? value) !== url).join('\n'))

  const toggleSavedProfile = (profile: Profile) => {
    if (HashSet.has(selectedProfileUrls, profile.url)) {
      removePastedProfile(profile.url)
    } else {
      changePaste([...urls, profile.url].join('\n'))
    }
  }

  const chooseSection = (next: Section) => {
    setSection(next)
    setCorrection(undefined)
    setTarget('')
    clearPreview()
    setNotice(undefined)
  }

  const updateAfterCommit = () => {
    setGeneration((value) => value + 1)
    onChanged()
  }

  const apply = () => {
    if (!(preview && canApplyAccountPreview(preview.draft, preview.data, revision))) {
      return
    }
    const token = preview.data.token
    if (!token) {
      return
    }
    void run(async () => {
      // A token is single-use. Keep the draft available if the server rejects it.
      setPreview(undefined)
      const client = await partyClient()
      await client['Parties.ApplyAccounts']({ token })
      if (preview.draft.action === 'link' && preview.draft.urls) {
        setPaste('')
      }
      setSection('linked')
      setCorrection(undefined)
      setTarget('')
      setDraft(undefined)
      setNotice('partyAccounts.accountChanged')
      updateAfterCommit()
    })
  }

  const resolve: NonNullable<Parameters<typeof PartyAccountsSources>[0]['onResolve']> = (
    action,
    rows
  ) => {
    void run(async () => {
      const client = await partyClient()
      const result = await client['Parties.ResolveSources']({ partyId, action, rows })
      setReviewResult(result)
      updateAfterCommit()
    })
  }

  const renderProfile = (profile: Profile) => (
    <div className="min-w-0 space-y-1">
      <p className="break-all font-medium text-sm">
        {profile.site && profile.account
          ? t('partyAccounts.accountLabel', { site: profile.site, account: profile.account })
          : profile.url}
      </p>
      {profile.site && profile.account && (
        <p className="break-all text-muted-foreground text-xs">{profile.url}</p>
      )}
      {profile.site && (
        <p className="text-muted-foreground text-xs">
          {t('partyAccounts.profileCounts', { files: profile.files, posts: profile.posts })}
        </p>
      )}
      {profile.owner && (
        <p className="text-sm">
          {profile.owner.id === partyId ? (
            <span className="text-muted-foreground">{t('partyAccounts.thisParty')}</span>
          ) : (
            <Link
              className="break-words text-primary underline underline-offset-4"
              onClick={() => onOpenChange(false)}
              params={{ partyId: profile.owner.id }}
              to="/parties/$partyId"
            >
              {t('partyAccounts.heldBy', { name: profile.owner.name })}
            </Link>
          )}
        </p>
      )}
    </div>
  )
  const readMessage = (query: { error?: string; loading: boolean; retry: () => void }) => (
    <>
      {query.loading && (
        <p className="text-muted-foreground text-sm" role="status">
          {t('partyAccounts.loading')}
        </p>
      )}
      {query.error && (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
          {t('partyAccounts.readFailed')}
          <Button onClick={query.retry} size="sm" variant="outline">
            {t('partyAccounts.retry')}
          </Button>
        </div>
      )}
    </>
  )
  const linkedRows = linked.data?.rows ?? []
  let seen = HashSet.empty<string>()
  let recycled = HashSet.empty<string>()
  for (const profile of saved.data?.rows ?? []) {
    if (HashSet.has(seen, profile.url)) {
      recycled = HashSet.add(recycled, profile.url)
    }
    seen = HashSet.add(seen, profile.url)
  }
  const joinTargets = linkedRows.filter(
    (row) =>
      row.accountId &&
      row.accountId !== correction?.accountId &&
      row.site === correction?.profile.site &&
      row.owner?.id === partyId
  )
  const blocked = preview && !canApplyAccountPreview(preview.draft, preview.data, revision)
  const excludedPreviewRows =
    preview?.draft.action === 'link'
      ? preview.data.rows.filter(
          (row) =>
            row.state === 'invalid' ||
            row.state === 'ambiguous' ||
            (row.owner !== null && row.owner.id !== partyId)
        )
      : []

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!pending.current) {
          onOpenChange(next)
        }
      }}
      open={open}
    >
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="shrink-0 border-border/70 border-b px-5 py-4 pr-12 text-left">
          <DialogTitle>{t('partyAccounts.title')}</DialogTitle>
          <DialogDescription>{t('partyAccounts.description')}</DialogDescription>
        </DialogHeader>
        <nav
          aria-label={t('partyAccounts.sections')}
          className="flex shrink-0 flex-wrap gap-1 border-border/70 border-b px-4 py-2"
        >
          {(
            [
              ['linked', 'partyAccounts.linked'],
              ['link', 'partyAccounts.link'],
              ['review', 'partyAccounts.review']
            ] as const
          ).map(([id, label]) => (
            <Button
              aria-pressed={section === id}
              disabled={busy}
              key={id}
              onClick={() => chooseSection(id)}
              size="sm"
              variant={section === id ? 'secondary' : 'ghost'}
            >
              {t(label)}
            </Button>
          ))}
        </nav>
        <div aria-busy={busy} className="min-h-0 space-y-4 overflow-y-auto p-5">
          {notice && (
            <p className="text-sm" role="status">
              {t(notice)}
            </p>
          )}
          {error && (
            <p className="text-destructive text-sm" role="alert">
              {t(error)}
            </p>
          )}
          {membership.error && readMessage(membership)}
          {membership.data?.status.partial && (
            <p className="text-muted-foreground text-sm">{t('partyAccounts.partial')}</p>
          )}

          {!draft && section === 'linked' && !correction && (
            <>
              {readMessage(linked)}
              <PartyMapAccounts disabled={busy || linkedRows.length === 0} partyId={partyId} />
              {linkedRows.length === 0 && !linked.loading && !linked.error && (
                <p className="text-muted-foreground text-sm">{t('partyAccounts.noLinked')}</p>
              )}
              {linkedRows.length > 0 && (
                <ul className="divide-y divide-border/70 rounded-md border border-border/70">
                  {linkedRows.map((profile) => {
                    const id = profile.accountId
                    return (
                      <li className="space-y-2 px-3 py-2.5" key={id ?? profile.url}>
                        {renderProfile(profile)}
                        <div className="flex flex-wrap gap-1">
                          <Button
                            disabled={busy}
                            onClick={() => {
                              onOpenChange(false)
                              openPartyProfile(profile.url)
                            }}
                            size="sm"
                            variant="ghost"
                          >
                            {t('partyAccounts.openProfile')}
                          </Button>
                          {id && (
                            <>
                              <Button
                                disabled={busy}
                                onClick={() => {
                                  clearPreview()
                                  setCorrection({ action: 'join', profile, accountId: id })
                                }}
                                size="sm"
                                variant="ghost"
                              >
                                {t('partyAccounts.join')}
                              </Button>
                              <Button
                                disabled={busy}
                                onClick={() => {
                                  clearPreview()
                                  setCorrection({ action: 'split', profile, accountId: id })
                                }}
                                size="sm"
                                variant="ghost"
                              >
                                {t('partyAccounts.split')}
                              </Button>
                              <Button
                                disabled={busy}
                                onClick={() =>
                                  askPreview({ partyId, action: 'unlink', accountId: id })
                                }
                                size="sm"
                                variant="outline"
                              >
                                {t('partyAccounts.unlink')}
                              </Button>
                            </>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
              <div className="flex flex-wrap gap-2">
                {linked.data?.next && (
                  <Button
                    disabled={busy || linked.loading}
                    onClick={linked.more}
                    size="sm"
                    variant="outline"
                  >
                    {t('partyAccounts.moreProfiles')}
                  </Button>
                )}
                {membership.data?.party.undoId && (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      const undoId = membership.data?.party.undoId
                      if (undoId) {
                        askPreview({ partyId, action: 'undo', undoId })
                      }
                    }}
                    size="sm"
                    variant="outline"
                  >
                    {t('partyAccounts.undo')}
                  </Button>
                )}
              </div>
            </>
          )}

          {!draft && section === 'linked' && correction && (
            <section className="space-y-3">
              <Button
                disabled={busy}
                onClick={() => chooseSection('linked')}
                size="sm"
                variant="outline"
              >
                {t('partyAccounts.backToLinked')}
              </Button>
              <h3 className="font-medium">
                {t(correction.action === 'join' ? 'partyAccounts.join' : 'partyAccounts.split')}
              </h3>
              {renderProfile(correction.profile)}
              {correction.action === 'join' ? (
                <>
                  <p className="text-muted-foreground text-sm">{t('partyAccounts.joinHelp')}</p>
                  <label className="flex flex-wrap items-center gap-2 font-medium text-sm">
                    {t('partyAccounts.joinTarget')}
                    <select
                      className="h-9 max-w-full rounded-md border border-input bg-background px-2"
                      disabled={busy}
                      onChange={(event) => {
                        setTarget(event.target.value)
                        clearPreview()
                      }}
                      value={target}
                    >
                      <option value="">{t('partyAccounts.chooseProfile')}</option>
                      {joinTargets.map((row) => (
                        <option key={row.accountId} value={row.accountId ?? ''}>
                          {row.account}
                        </option>
                      ))}
                    </select>
                  </label>
                  {linked.data?.next && (
                    <Button
                      disabled={busy || linked.loading}
                      onClick={linked.more}
                      size="sm"
                      variant="outline"
                    >
                      {t('partyAccounts.moreProfiles')}
                    </Button>
                  )}
                  <Button
                    disabled={busy || !joinTargets.some((row) => row.accountId === target)}
                    onClick={() =>
                      askPreview({
                        partyId,
                        action: 'join',
                        accountId: correction.accountId,
                        targetId: target
                      })
                    }
                    size="sm"
                  >
                    {t('partyAccounts.previewJoin')}
                  </Button>
                </>
              ) : (
                <PartyAccountsSources
                  accountId={correction.accountId}
                  busy={busy}
                  key={correction.accountId}
                  onSplit={(observationIds) =>
                    askPreview({
                      partyId,
                      action: 'split',
                      accountId: correction.accountId,
                      observationIds
                    })
                  }
                  partyId={partyId}
                  revision={revision}
                />
              )}
            </section>
          )}

          {!draft && section === 'link' && (
            <section className="space-y-3">
              <div className="space-y-1.5">
                <label className="font-medium text-sm" htmlFor={pasteId}>
                  {t('partyAccounts.paste')}
                </label>
                <Textarea
                  aria-describedby={`${pasteId}-help`}
                  disabled={busy}
                  id={pasteId}
                  onChange={(event) => changePaste(event.target.value)}
                  rows={3}
                  value={paste}
                />
                <p className="text-muted-foreground text-xs" id={`${pasteId}-help`}>
                  {t('partyAccounts.pasteHelp')}
                </p>
              </div>
              {urls.length > 0 && !validUrls && (
                <p className="text-destructive text-sm" role="alert">
                  {t('partyAccounts.invalidDraft')}
                </p>
              )}
              <Button
                disabled={busy || !validUrls}
                onClick={() => askPreview({ partyId, action: 'link', urls })}
                size="sm"
              >
                {t('partyAccounts.previewLink')}
              </Button>
              <div className="space-y-2 border-border/70 border-t pt-3">
                <label className="font-medium text-sm" htmlFor={searchId}>
                  {t('partyAccounts.savedProfiles')}
                </label>
                <Input
                  disabled={busy}
                  id={searchId}
                  maxLength={256}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t('partyAccounts.search')}
                  type="search"
                  value={search}
                />
                {readMessage(saved)}
                {saved.data?.partial && !membership.data?.status.partial && (
                  <p className="text-muted-foreground text-sm">{t('partyAccounts.partial')}</p>
                )}
                {saved.data?.rows.length ? (
                  <ul className="divide-y divide-border/70 rounded-md border border-border/70">
                    {saved.data.rows.map((profile) => (
                      <li
                        className="flex items-start gap-3 px-3 py-2.5"
                        key={profile.accountId ?? profile.url}
                      >
                        <input
                          aria-label={t('partyAccounts.selectProfile', {
                            account: profile.account,
                            site: profile.site
                          })}
                          checked={
                            !HashSet.has(recycled, profile.url) &&
                            HashSet.has(selectedProfileUrls, profile.url)
                          }
                          className="mt-1 size-4 shrink-0 accent-primary"
                          disabled={
                            busy ||
                            HashSet.has(recycled, profile.url) ||
                            profile.owner !== null ||
                            (!HashSet.has(selectedProfileUrls, profile.url) &&
                              urls.length >= partyAccountBatchLimit) ||
                            profile.state === 'invalid' ||
                            profile.state === 'ambiguous'
                          }
                          onChange={() => toggleSavedProfile(profile)}
                          type="checkbox"
                        />
                        <div className="min-w-0 flex-1 space-y-2">
                          {renderProfile(profile)}
                          {profile.accountId &&
                            profile.owner?.id !== partyId &&
                            (profile.owner || HashSet.has(recycled, profile.url)) && (
                              <Button
                                disabled={busy}
                                onClick={() => {
                                  if (profile.accountId) {
                                    askPreview({
                                      partyId,
                                      action: profile.owner ? 'transfer' : 'link',
                                      accountId: profile.accountId
                                    })
                                  }
                                }}
                                size="sm"
                                variant="outline"
                              >
                                {t(
                                  profile.owner
                                    ? 'partyAccounts.previewTransfer'
                                    : 'partyAccounts.previewLink'
                                )}
                              </Button>
                            )}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  !(saved.loading || saved.error) && (
                    <p className="text-muted-foreground text-sm">{t('partyAccounts.noSaved')}</p>
                  )
                )}
                {saved.data?.next && (
                  <Button
                    disabled={busy || saved.loading}
                    onClick={saved.more}
                    size="sm"
                    variant="outline"
                  >
                    {t('partyAccounts.moreProfiles')}
                  </Button>
                )}
              </div>
            </section>
          )}

          {section === 'review' && (
            <PartyAccountsSources
              busy={busy}
              key={generation}
              onResolve={resolve}
              partyId={partyId}
              result={reviewResult}
              revision={revision}
            />
          )}

          {preview ? (
            <section
              aria-label={t('partyAccounts.preview')}
              className="space-y-3 rounded-md border border-border p-3"
            >
              <h3 className="font-semibold text-sm" ref={previewTitle} tabIndex={-1}>
                {t('partyAccounts.preview')}
              </h3>
              <p className="text-muted-foreground text-sm">
                {t('partyAccounts.previewCounts', {
                  files: preview.data.files,
                  posts: preview.data.posts,
                  uncertain: preview.data.uncertain,
                  changes: preview.data.changes
                })}
              </p>
              {preview.data.changes > 0 &&
                (preview.draft.action === 'link' ||
                  preview.draft.action === 'transfer' ||
                  preview.data.gained + preview.data.existing > 0) && (
                  <p className="text-sm">
                    {t('partyAccounts.incoming', {
                      gained: preview.data.gained,
                      existing: preview.data.existing
                    })}
                  </p>
                )}
              {preview.data.changes > 0 &&
                (preview.draft.action === 'unlink' ||
                  preview.draft.action === 'transfer' ||
                  preview.data.lost +
                    preview.data.retainedByAccount +
                    preview.data.retainedByAppearance >
                    0) && (
                  <p className="text-sm">
                    {t('partyAccounts.outgoing', {
                      lost: preview.data.lost,
                      source: preview.data.retainedByAccount,
                      appearance: preview.data.retainedByAppearance
                    })}
                  </p>
                )}
              <p className="text-sm">{t(`partyAccounts.effect_${preview.draft.action}`)}</p>
              {preview.data.rows.length > 0 && (
                <ul className="divide-y divide-border/70 rounded-md border border-border/70">
                  {preview.data.rows.map((profile, index) => (
                    <li
                      className="space-y-1 px-3 py-2.5"
                      key={preview.draft.urls?.[index] ?? profile.accountId ?? profile.url}
                    >
                      {renderProfile(profile)}
                      <p className="text-muted-foreground text-xs">
                        {t(profileStates[profile.state])}
                      </p>
                      {excludedPreviewRows.includes(profile) && (
                        <div className="flex flex-wrap gap-1">
                          <Button
                            disabled={busy}
                            onClick={() => removePastedProfile(profile.url)}
                            size="sm"
                            variant="ghost"
                          >
                            {t('partyAccounts.removeInput')}
                          </Button>
                          {profile.owner && profile.owner.id !== partyId && profile.accountId && (
                            <Button
                              disabled={busy}
                              onClick={() => {
                                if (profile.accountId) {
                                  askPreview({
                                    partyId,
                                    action: 'transfer',
                                    accountId: profile.accountId
                                  })
                                }
                              }}
                              size="sm"
                              variant="outline"
                            >
                              {t('partyAccounts.previewTransfer')}
                            </Button>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {blocked && (
                <p className="text-muted-foreground text-sm" role="status">
                  {t(
                    preview.data.revision >= revision
                      ? 'partyAccounts.previewBlocked'
                      : 'partyAccounts.refreshPreview'
                  )}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy || Boolean(blocked)} onClick={apply} size="sm">
                  {t(actionLabels[preview.draft.action])}
                </Button>
                {preview.data.revision < revision && (
                  <Button
                    disabled={busy}
                    onClick={() => askPreview(preview.draft)}
                    size="sm"
                    variant="outline"
                  >
                    {t('partyAccounts.previewAgain')}
                  </Button>
                )}
                <Button disabled={busy} onClick={clearPreview} size="sm" variant="ghost">
                  {t('partyAccounts.cancelPreview')}
                </Button>
              </div>
            </section>
          ) : (
            draft &&
            error && (
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={busy}
                  onClick={() => askPreview(draft)}
                  size="sm"
                  variant="outline"
                >
                  {t('partyAccounts.previewAgain')}
                </Button>
                <Button disabled={busy} onClick={clearPreview} size="sm" variant="ghost">
                  {t('partyAccounts.cancelPreview')}
                </Button>
              </div>
            )
          )}
          {busy && (
            <p className="text-sm" role="status">
              {t('partyAccounts.working')}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
