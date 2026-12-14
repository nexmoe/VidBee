import { Loader2 } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { cn } from '../lib/cn'
import { Button } from './ui/button'

export interface NoSubtitlesEmptyStateProps {
  /** Primary heading displayed beneath the illustration. */
  title: string
  /** Explanatory copy clarifying why captions are missing and how AI can help. */
  description: string
  /** Label on the primary CTA button. */
  actionLabel: string
  /** Triggered when the user explicitly chooses to generate AI subtitles. */
  onAction?: () => void
  /** Disable the primary action while unavailable or already running. */
  actionDisabled?: boolean
  /** Show an inline spinner on the primary action while initiating generation. */
  actionLoading?: boolean
  /** Optional secondary control displayed beneath or beside the primary action. */
  secondaryAction?: ReactNode
  /** Optional status or error notice rendered beneath the actions. */
  notice?: ReactNode
  /** Optional outer container class override. */
  className?: string
  /** Optional test id on the outer container. */
  testId?: string
  /** Optional test id on the primary action button. */
  actionTestId?: string
}

const WAVEFORM_BARS: ReadonlyArray<{ x: number; halfHeight: number }> = [
  { x: -6, halfHeight: 1.5 },
  { x: -2.5, halfHeight: 3.5 },
  { x: 1, halfHeight: 2.2 },
  { x: 4.5, halfHeight: 5.5 },
  { x: 8, halfHeight: 3.8 },
  { x: 11.5, halfHeight: 6.2 },
  { x: 15, halfHeight: 4.4 },
  { x: 18.5, halfHeight: 2.4 },
  { x: 22, halfHeight: 3.4 }
]

/**
 * Isometric video frame with an audio waveform and a lifted AI subtitle pill.
 */
export function NoSubtitlesIllustration({ className }: { className?: string }) {
  const id = useId().replace(/:/g, '')
  const patternId = `no-subtitles-dots-${id}`
  const fadeId = `no-subtitles-fade-${id}`
  const maskId = `no-subtitles-mask-${id}`

  return (
    <svg
      aria-hidden="true"
      className={cn('h-32 w-48 shrink-0 select-none overflow-visible', className)}
      fill="none"
      viewBox="0 0 200 132"
    >
      <defs>
        <pattern height="9" id={patternId} patternUnits="userSpaceOnUse" width="9">
          <circle cx="4.5" cy="4.5" fill="currentColor" fillOpacity="0.16" r="0.9" />
        </pattern>
        <radialGradient cx="50%" cy="52%" id={fadeId} r="50%">
          <stop offset="0%" stopColor="white" stopOpacity="1" />
          <stop offset="58%" stopColor="white" stopOpacity="0.65" />
          <stop offset="100%" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id={maskId}>
          <rect fill={`url(#${fadeId})`} height="132" width="200" x="0" y="0" />
        </mask>
      </defs>

      <rect
        className="text-muted-foreground"
        fill={`url(#${patternId})`}
        height="132"
        mask={`url(#${maskId})`}
        width="200"
        x="0"
        y="0"
      />

      {/* Isometric video card extruded rim */}
      <g transform="matrix(0.866 0.5 -0.866 0.5 100 81)">
        <rect
          fill="var(--muted)"
          fillOpacity="0.65"
          height="70"
          rx="11"
          stroke="var(--border)"
          strokeWidth="1.25"
          width="78"
          x="-39"
          y="-35"
        />
      </g>

      {/* Isometric video card top surface */}
      <g transform="matrix(0.866 0.5 -0.866 0.5 100 76)">
        <rect
          fill="var(--card)"
          height="70"
          rx="11"
          stroke="var(--border)"
          strokeWidth="1.25"
          width="78"
          x="-39"
          y="-35"
        />
        <rect
          fill="var(--background)"
          height="46"
          rx="5.5"
          stroke="var(--border)"
          strokeWidth="1.15"
          width="54"
          x="-27"
          y="-23"
        />

        {/* Play indicator and speech waveform */}
        <polygon
          fill="none"
          points="-18,-13 -18,-4 -10.5,-8.5"
          stroke="var(--muted-foreground)"
          strokeLinejoin="round"
          strokeOpacity="0.65"
          strokeWidth="1.35"
        />
        {WAVEFORM_BARS.map((bar) => (
          <line
            key={bar.x}
            stroke="var(--muted-foreground)"
            strokeLinecap="round"
            strokeOpacity="0.55"
            strokeWidth="1.65"
            x1={bar.x}
            x2={bar.x}
            y1={-8.5 - bar.halfHeight}
            y2={-8.5 + bar.halfHeight}
          />
        ))}

        {/* Subtitle projection footprint on the player surface */}
        <rect
          fill="var(--primary)"
          fillOpacity="0.14"
          height="11"
          rx="5.5"
          width="44"
          x="-22"
          y="4"
        />
      </g>

      {/* Dashed lift guides connecting the floating AI subtitle pill */}
      <line
        stroke="var(--primary)"
        strokeDasharray="2.5 2.5"
        strokeOpacity="0.45"
        strokeWidth="1.1"
        x1="71"
        x2="71"
        y1="56"
        y2="74"
      />
      <line
        stroke="var(--primary)"
        strokeDasharray="2.5 2.5"
        strokeOpacity="0.45"
        strokeWidth="1.1"
        x1="109.5"
        x2="109.5"
        y1="74"
        y2="92.5"
      />

      {/* Lifted AI subtitle pill extruded rim */}
      <g transform="matrix(0.866 0.5 -0.866 0.5 100 58.5)">
        <rect
          fill="var(--primary)"
          fillOpacity="0.28"
          height="11"
          rx="5.5"
          stroke="var(--primary)"
          strokeOpacity="0.7"
          strokeWidth="1.2"
          width="44"
          x="-22"
          y="4"
        />
      </g>

      {/* Lifted AI subtitle pill top face */}
      <g transform="matrix(0.866 0.5 -0.866 0.5 100 56)">
        <rect
          fill="var(--background)"
          height="11"
          rx="5.5"
          stroke="var(--primary)"
          strokeWidth="1.6"
          width="44"
          x="-22"
          y="4"
        />
        <line
          stroke="var(--primary)"
          strokeLinecap="round"
          strokeWidth="2.8"
          x1="-14.5"
          x2="14.5"
          y1="9.5"
          y2="9.5"
        />
      </g>

      {/* AI sparkle accents */}
      <path
        d="M62 32.5L63.55 37.45L68.5 39L63.55 40.55L62 45.5L60.45 40.55L55.5 39L60.45 37.45L62 32.5Z"
        fill="var(--primary)"
      />
      <path
        d="M54 44.5L54.85 47.15L57.5 48L54.85 48.85L54 51.5L53.15 48.85L50.5 48L53.15 47.15L54 44.5Z"
        fill="var(--primary)"
        fillOpacity="0.82"
      />
    </svg>
  )
}

/**
 * Centered empty state shown when a video has no platform or embedded subtitles.
 */
export function NoSubtitlesEmptyState({
  title,
  description,
  actionLabel,
  onAction,
  actionDisabled = false,
  actionLoading = false,
  secondaryAction,
  notice,
  className,
  testId = 'transcript-no-subtitles',
  actionTestId = 'transcript-generate-ai-subtitles'
}: NoSubtitlesEmptyStateProps) {
  return (
    <div
      className={cn(
        'flex min-h-full flex-col items-center justify-center px-6 py-8 text-center',
        className
      )}
      data-testid={testId}
    >
      <NoSubtitlesIllustration className="mb-4" />
      <h2 className="font-semibold text-base text-foreground tracking-tight">{title}</h2>
      <p className="mt-2 max-w-xs text-pretty text-muted-foreground text-sm leading-relaxed">
        {description}
      </p>
      {onAction ? (
        <div className="mt-6 flex flex-col items-center gap-2.5">
          <Button
            className="h-10 min-w-40 rounded-xl px-5 font-medium"
            data-testid={actionTestId}
            disabled={actionDisabled || actionLoading}
            onClick={onAction}
            type="button"
          >
            {actionLoading ? <Loader2 className="animate-spin" /> : null}
            {actionLabel}
          </Button>
          {secondaryAction}
        </div>
      ) : secondaryAction ? (
        <div className="mt-6 flex flex-col items-center gap-2.5">{secondaryAction}</div>
      ) : null}
      {notice ? <div className="mt-4 max-w-xs">{notice}</div> : null}
    </div>
  )
}
