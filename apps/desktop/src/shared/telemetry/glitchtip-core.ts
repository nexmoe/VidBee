import { shouldDropTelemetryEvent, shouldSkipTelemetryError } from './issue-filter'

export type TelemetryBreadcrumbLevel = 'debug' | 'error' | 'fatal' | 'info' | 'log' | 'warning'
export type TelemetrySeverityLevel = TelemetryBreadcrumbLevel

export interface TelemetryContext {
  extra?: Record<string, unknown>
  fingerprint?: string[]
  tags?: Record<string, boolean | number | string | undefined>
}

interface TelemetryScope {
  setContext: (name: string, context: Record<string, unknown>) => void
  setFingerprint: (fingerprint: string[]) => void
  setLevel: (level: TelemetrySeverityLevel) => void
  setTag: (key: string, value: string) => void
}

interface SentryLikeClient<Scope extends TelemetryScope = TelemetryScope> {
  init: (options: {
    dsn: string
    enabled: boolean
    environment: string
    beforeSend: <E>(event: E) => E | null
    initialScope: <S extends TelemetryScope>(scope: S) => S
    release: string
  }) => void
  addBreadcrumb: (breadcrumb: {
    category: string
    data?: Record<string, unknown>
    level: TelemetryBreadcrumbLevel
    message: string
  }) => void
  withScope: <T>(callback: (scope: Scope) => T) => T
  captureException: (error: Error) => string
  captureMessage: (message: string) => string
}

interface GlitchTipClientOptions<Scope extends TelemetryScope> {
  sentry: SentryLikeClient<Scope>
  processTag: 'main' | 'renderer'
  unknownErrorMessage: string
  dsn: string
  environment: string
  getRelease: () => string
  isEnabled: () => boolean
  applyInitialTags: (scope: TelemetryScope) => void
}

/**
 * Copy tags, extra context, and fingerprint onto a telemetry scope.
 */
const applyScopeContext = (scope: TelemetryScope, context?: TelemetryContext): void => {
  if (!context) {
    return
  }
  if (context.tags) {
    for (const [key, value] of Object.entries(context.tags)) {
      if (value !== undefined) {
        scope.setTag(key, String(value))
      }
    }
  }
  if (context.extra) {
    scope.setContext('details', context.extra)
  }
  if (context.fingerprint?.length) {
    scope.setFingerprint(context.fingerprint)
  }
}

export interface GlitchTipClient {
  addBreadcrumb: (
    category: string,
    message: string,
    data?: Record<string, unknown>,
    level?: TelemetryBreadcrumbLevel
  ) => void
  captureException: (error: unknown, context?: TelemetryContext) => string | undefined
  captureMessage: (
    message: string,
    context?: TelemetryContext,
    level?: TelemetrySeverityLevel
  ) => void
  init: () => void
}

/** Shared no-op client used when no GlitchTip DSN is configured at build time. */
export const NOOP_GLITCHTIP_CLIENT: GlitchTipClient = {
  addBreadcrumb: () => undefined,
  captureException: () => undefined,
  captureMessage: () => undefined,
  init: () => undefined
}

/**
 * Create a GlitchTip wrapper shared between main and renderer processes.
 */
export function createGlitchTipClient<Scope extends TelemetryScope>(
  options: GlitchTipClientOptions<Scope>
): GlitchTipClient {
  let isInitialized = false

  /** Normalize unknown thrown values into Error instances. */
  const toError = (error: unknown): Error => {
    if (error instanceof Error) {
      return error
    }
    return new Error(typeof error === 'string' ? error : options.unknownErrorMessage)
  }

  /** Initialize GlitchTip once when a DSN is configured. */
  const init = (): void => {
    if (isInitialized || !options.dsn) {
      return
    }
    options.sentry.init({
      dsn: options.dsn,
      enabled: true,
      environment: options.environment,
      beforeSend(event) {
        if (!options.isEnabled()) {
          return null
        }
        return shouldDropTelemetryEvent(event as Parameters<typeof shouldDropTelemetryEvent>[0])
          ? null
          : event
      },
      initialScope(scope) {
        scope.setTag('process', options.processTag)
        options.applyInitialTags(scope)
        return scope
      },
      release: options.getRelease()
    })
    isInitialized = true
  }

  /** Record a structured breadcrumb when telemetry is active. */
  const addBreadcrumb = (
    category: string,
    message: string,
    data?: Record<string, unknown>,
    level: TelemetryBreadcrumbLevel = 'info'
  ): void => {
    if (!(isInitialized && options.isEnabled())) {
      return
    }
    options.sentry.addBreadcrumb({ category, data, level, message })
  }

  /** Capture an exception with process tags and optional context. */
  const captureException = (error: unknown, context?: TelemetryContext): string | undefined => {
    if (!(isInitialized && options.isEnabled()) || shouldSkipTelemetryError(error, context)) {
      return
    }
    return options.sentry.withScope((scope) => {
      scope.setTag('process', options.processTag)
      applyScopeContext(scope, context)
      return options.sentry.captureException(toError(error))
    })
  }

  /** Capture a plain diagnostic message with optional severity and context. */
  const captureMessage = (
    message: string,
    context?: TelemetryContext,
    level: TelemetrySeverityLevel = 'info'
  ): void => {
    if (
      !(isInitialized && options.isEnabled()) ||
      shouldSkipTelemetryError(message, context, message)
    ) {
      return
    }
    options.sentry.withScope((scope) => {
      scope.setLevel(level)
      scope.setTag('process', options.processTag)
      applyScopeContext(scope, context)
      options.sentry.captureMessage(message)
    })
  }

  return { addBreadcrumb, captureException, captureMessage, init }
}
