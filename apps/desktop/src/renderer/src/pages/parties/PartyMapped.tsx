import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Post, Profile } from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import { useMapAutoDownload } from '../../lib/map-queue-client'
import { partyClient } from '../../runtime/PartyClient.entry'
import { openPartyProfile } from './PartyLauncher'
import { failureCode, usePartyPages } from './PartyQueries'
import { EmptyPartyView, OriginLabel, PartyError, PartyPageFooter } from './PartyUI'

export function PartyMapped({
  accountFilter,
  partyId,
  accountId,
  libraryPartial,
  revision,
  profiles
}: {
  accountFilter: ReactNode
  partyId: string
  accountId: string
  libraryPartial?: boolean
  revision: number
  profiles: readonly Profile[]
}) {
  const { t } = useTranslation()
  const [missing, setMissing] = useState(false)
  const [recovering, setRecovering] = useState<string>()
  const [queued, setQueued] = useState<number>()
  const [error, setError] = useState<ReturnType<typeof failureCode>>()
  const recover = async (mappedId: string) => {
    setRecovering(mappedId)
    setQueued(undefined)
    setError(undefined)
    try {
      const count = await (await partyClient())['Parties.RecoverPost']({
        partyId,
        mappedId,
        ...(accountId ? { accountId } : {})
      })
      setQueued(count)
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      setRecovering(undefined)
    }
  }
  const autoDownload = useMapAutoDownload()
  const posts = usePartyPages(
    JSON.stringify([partyId, accountId, missing]),
    revision,
    async (cursor) =>
      (await partyClient())['Parties.Mapped']({
        partyId,
        ...(accountId ? { accountId } : {}),
        ...(missing ? { missing } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 48
      })
  )
  const groups = MutableHashMap.empty<string, Post[]>()
  for (const post of posts.data?.rows ?? []) {
    const key = JSON.stringify([post.profileUrl, post.listing, post.standing])
    const group = Option.getOrUndefined(MutableHashMap.get(groups, key))
    if (group) {
      group.push(post)
    } else {
      MutableHashMap.set(groups, key, [post])
    }
  }
  return (
    <section aria-label={t('parties.mapped')} className="party-view-content">
      <div className="party-row party-filters party-post-filters">
        {posts.data && (
          <strong>
            {t('parties.mapped')} <span className="party-count">{posts.data.total}</span>
          </strong>
        )}
        {accountFilter}
        <label className="party-check">
          <input
            checked={missing}
            onChange={(event) => setMissing(event.target.checked)}
            type="checkbox"
          />
          {t('parties.missingOnly')}
        </label>
        <p className="party-muted">
          {t(autoDownload ? 'parties.mapAutoOn' : 'parties.mapAutoOff')}
        </p>
      </div>
      <PartyError code={error} />
      {queued !== undefined && <p role="status">{t('onlyFans.queued', { count: queued })}</p>}
      <PartyError code={posts.error} retry={posts.retry} />
      {posts.data?.rows.length === 0 && (
        <EmptyPartyView
          action={
            missing ? (
              <Button onClick={() => setMissing(false)} size="sm" variant="outline">
                {t('parties.showAllPosts')}
              </Button>
            ) : (
              profiles
                .filter(
                  (profile) =>
                    profile.standing === 'live' && (!accountId || profile.accountId === accountId)
                )
                .map((profile) => (
                  <Button
                    key={profile.url}
                    onClick={() => openPartyProfile(profile.url)}
                    size="sm"
                    variant="outline"
                  >
                    {t('parties.openAccountControls', { account: profile.account })}
                  </Button>
                ))
            )
          }
        >
          {t(missing ? 'parties.noMissingPosts' : 'parties.noMap')}
        </EmptyPartyView>
      )}
      {[...groups].map(([key, group]) => {
        const origin = group[0]
        if (!origin) {
          return null
        }
        return (
          <section className="party-map-group" key={key}>
            <header className="party-row party-between">
              <h2 className="party-break">
                <OriginLabel origin={origin} />
              </h2>
              {origin.standing === 'live' && origin.profileUrl && (
                <Button
                  onClick={() => openPartyProfile(origin.profileUrl)}
                  size="sm"
                  variant="outline"
                >
                  {t('parties.openProfileControls')}
                </Button>
              )}
            </header>
            <ul>
              {group.map((post) => (
                <li className="party-post" key={post.id}>
                  <div className="party-break">
                    <strong>{post.post || t('parties.untitledPost')}</strong>
                    {post.author && (
                      <small>
                        <bdi>{post.author}</bdi>
                      </small>
                    )}
                  </div>
                  <span className={post.coverage === 'saved' ? 'party-confirmed' : 'party-muted'}>
                    {post.coverage === 'unavailable'
                      ? t('parties.unavailableCopy')
                      : t(`parties.coverage_${post.coverage}`)}
                  </span>
                  <span className="party-muted">
                    {post.standing === 'live' &&
                      (post.coverage === 'unavailable' || post.coverage === 'partial') && (
                        <Button
                          disabled={recovering !== undefined}
                          onClick={() => void recover(post.id)}
                          size="sm"
                          variant="outline"
                        >
                          {t('download.downloadBtn')}
                        </Button>
                      )}
                    {post.expected === null
                      ? t('parties.savedFiles', { count: post.saved })
                      : t('parties.postFiles', { saved: post.saved, expected: post.expected })}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
      <PartyPageFooter
        loading={posts.loading}
        more={posts.more}
        page={posts.data}
        partial={posts.data?.partial || libraryPartial}
      />
    </section>
  )
}
