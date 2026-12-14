import { ArrowUpRight, Github, X } from 'lucide-react'
import type { MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn'
import { FOLLOW_AUTHOR_GITHUB_URL } from '../../lib/follow-author-prompt'
import { Button } from './button'

export interface FollowAuthorBannerProps {
  className?: string
  onDismiss: () => void
  onFollow: () => void
  onOpenUrl?: (url: string) => void
}

/**
 * Render a compact, dismissible banner inviting active users to follow @nexmoe on GitHub.
 */
export function FollowAuthorBanner({
  className,
  onDismiss,
  onFollow,
  onOpenUrl
}: FollowAuthorBannerProps) {
  const { t } = useTranslation()

  /**
   * Open the GitHub profile safely before dismissing so unmounting cannot cancel link navigation.
   */
  const handleFollowClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      onFollow()
      return
    }
    if (onOpenUrl) {
      event.preventDefault()
      onOpenUrl(FOLLOW_AUTHOR_GITHUB_URL)
    }
    onFollow()
  }

  return (
    <aside
      aria-label={t('history.followGithubTitle')}
      className={cn(
        'motion-safe:fade-in-0 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-border/60 bg-muted/35 px-4 py-2.5 motion-safe:animate-in motion-safe:duration-200 sm:flex-nowrap',
        className
      )}
      data-testid="follow-author-banner"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-background/80 text-foreground/80">
          <Github aria-hidden="true" className="size-3.5" />
        </div>
        <p className="min-w-0 text-muted-foreground text-xs leading-relaxed">
          <span className="font-medium text-foreground">{t('history.followGithubTitle')}</span>{' '}
          {t('history.followGithubDescription')}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          asChild
          className="h-7 gap-1.5 rounded-lg px-3 font-medium text-xs"
          size="sm"
          variant="secondary"
        >
          <a
            href={FOLLOW_AUTHOR_GITHUB_URL}
            onClick={handleFollowClick}
            rel="noopener noreferrer"
            target="_blank"
          >
            {t('about.followAuthorActions.follow')}
            <ArrowUpRight aria-hidden="true" className="size-3.5 rtl:-scale-x-100" />
          </a>
        </Button>
        <Button
          aria-label={t('history.followGithubDismiss')}
          className="size-7 rounded-lg text-muted-foreground hover:text-foreground"
          onClick={onDismiss}
          size="icon"
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" className="size-3.5" />
        </Button>
      </div>
    </aside>
  )
}
