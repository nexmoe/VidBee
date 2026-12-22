import type { TFunction } from 'i18next'
import { Image, Music2, Video, X } from 'lucide-react'
import { type ComponentProps, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FailureCode, Origin, Page, Tile } from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import { DialogClose, DialogContent } from '../../components/ui/dialog'
import { toLocalFileSrc } from '../../lib/local-file-src'
import { fileName } from './PartyQueries'

export function PartyDialogContent({
  children,
  className = '',
  closeLabel,
  ...props
}: ComponentProps<typeof DialogContent> & { closeLabel?: string }) {
  const { t } = useTranslation()
  return (
    <DialogContent
      {...props}
      className={`party-dialog shadow-none ${className}`}
      showCloseButton={false}
    >
      {children}
      <DialogClose aria-label={closeLabel ?? t('parties.close')}>
        <X aria-hidden="true" size={16} />
      </DialogClose>
    </DialogContent>
  )
}

export function PartyError({ code, retry }: { code?: FailureCode; retry?: () => void }) {
  const { t } = useTranslation()
  if (!code) {
    return null
  }
  return (
    <div className="party-notice" role="alert">
      <span>{t(`parties.error_${code}`)}</span>
      {retry && (
        <Button onClick={retry} size="sm" variant="outline">
          {t('parties.retry')}
        </Button>
      )}
    </div>
  )
}

export function PartyPageFooter<A>({
  page,
  partial = page?.partial,
  loading,
  more
}: {
  page?: Page<A>
  partial?: boolean
  loading: boolean
  more: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="party-page-footer">
      {loading && <span role="status">{t('parties.loading')}</span>}
      {partial && <span>{t('parties.partial')}</span>}
      {page?.next && (
        <Button disabled={loading} onClick={more} size="sm" variant="outline">
          {t('parties.loadMore')}
        </Button>
      )}
    </div>
  )
}

export function EmptyPartyView({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="party-empty">
      <p>{children}</p>
      {action}
    </div>
  )
}

const brands: Record<string, string> = {
  instagram: 'Instagram',
  x: 'X',
  tiktok: 'TikTok',
  threads: 'Threads',
  snapchat: 'Snapchat',
  linkedin: 'LinkedIn',
  vsco: 'VSCO',
  pinterest: 'Pinterest',
  facebook: 'Facebook',
  redgifs: 'RedGIFs',
  youtube: 'YouTube',
  onlyfans: 'OnlyFans',
  fansly: 'Fansly'
}

export const partySite = (site: string) => (Object.hasOwn(brands, site) ? brands[site] : site)

// A saved listing may be a site-specific title. Translate known categories and
// preserve other titles without treating them as arbitrary translation paths.
export function partyListing(t: TFunction, listing: string) {
  if (!/^[a-z][a-z_]*$/.test(listing)) {
    return listing
  }
  return t(
    [
      `partySocial.listing.${listing}`,
      `socialMedia.categories.${listing}`,
      `onlyFans.routes.${listing}`
    ],
    { defaultValue: listing }
  )
}

export function OriginLabel({ origin, compact = false }: { origin: Origin; compact?: boolean }) {
  const { t } = useTranslation()
  const text = [partySite(origin.site), origin.account, !compact && partyListing(t, origin.listing)]
    .filter(Boolean)
    .join(' · ')
  return <bdi title={text}>{text}</bdi>
}

const sourceReasons: Record<string, string> = {
  collection: 'collection',
  publisher: 'publisher',
  'collection-publisher': 'publisher',
  'source-context': 'sourceContext',
  subscription: 'subscription',
  'listing-discovery': 'listing',
  'ambiguous-native-id': 'ambiguous',
  'author-url': 'author',
  'browser-media-id': 'browserId',
  'instagram-media-id': 'instagramId',
  'task-output': 'output',
  'reported-member': 'member',
  'post-manifest': 'postManifest',
  'browser-manifest': 'browserManifest'
}

export function SourceReason({ reason }: { reason: string }) {
  const { t } = useTranslation()
  const labels = reason.split(':').flatMap((code) => {
    if (code === 'structured-tag-file') {
      return [t('partySocial.kind.file')]
    }
    if (code === 'structured-tag-post') {
      return [t('partySocial.kind.post')]
    }
    return Object.hasOwn(sourceReasons, code)
      ? [t(`partyAccounts.evidence.${sourceReasons[code]}`)]
      : []
  })
  return <>{labels.join(' · ') || t('parties.section_sources')}</>
}

export function PartyCover({
  name,
  cover,
  portrait
}: {
  name: string
  cover: string | null
  portrait?: string | null | undefined
}) {
  const [failedPortrait, setFailedPortrait] = useState<string>()
  const [failedCover, setFailedCover] = useState<string>()
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toLocaleUpperCase()
  return (
    <span aria-hidden="true" className="party-cover">
      {portrait && failedPortrait !== portrait ? (
        <img alt="" decoding="async" onError={() => setFailedPortrait(portrait)} src={portrait} />
      ) : cover && failedCover !== cover ? (
        <img alt="" onError={() => setFailedCover(cover)} src={toLocalFileSrc(cover)} />
      ) : (
        initials
      )}
    </span>
  )
}

export function TilePreview({ item }: { item: Tile }) {
  const [failed, setFailed] = useState<string>()
  const Icon = item.kind === 'video' ? Video : item.kind === 'audio' ? Music2 : Image
  return (
    <span aria-hidden="true" className="party-tile-media">
      {item.kind === 'image' && item.path && failed !== item.path ? (
        <img
          alt=""
          decoding="async"
          loading="lazy"
          onError={() => setFailed(item.path)}
          src={toLocalFileSrc(item.path)}
        />
      ) : (
        <Icon size={22} />
      )}
    </span>
  )
}

export function TileLabel({ item }: { item: Tile }) {
  const { t } = useTranslation()
  return (
    <span className="party-tile-label">
      <strong title={fileName(item.path)}>
        {fileName(item.path) || t(`parties.kind_${item.kind}`)}
      </strong>
      <small className="party-tile-origin">
        {item.sources[0] ? (
          <>
            <span className="sr-only">{t(`parties.kind_${item.kind}`)} · </span>
            <OriginLabel compact origin={item.sources[0]} />
            {item.sourceCount > 1 && (
              <span>{t('parties.sourceCount', { count: item.sourceCount })}</span>
            )}
          </>
        ) : (
          <>
            {t(`parties.kind_${item.kind}`)} ·{' '}
            {t('parties.sourceCount', { count: item.sourceCount })}
          </>
        )}
      </small>
      {(item.verdict !== 'unjudged' || item.reference || !item.verified) && (
        <small className="party-tile-status">
          {item.verdict !== 'unjudged' && (
            <span className={item.verdict === 'appears' ? 'party-confirmed' : ''}>
              {t(`parties.verdict_${item.verdict}`)}
            </span>
          )}
          {item.reference && <span>{t(item.cover ? 'parties.cover' : 'parties.reference')}</span>}
          {!item.verified && <span>{t('parties.pending')}</span>}
        </small>
      )}
    </span>
  )
}
