import {
  addBreadcrumb,
  captureException,
  captureMessage,
  init,
  withScope
} from '@sentry/electron/renderer'
import {
  createGlitchTipClient,
  NOOP_GLITCHTIP_CLIENT
} from '../../../shared/telemetry/glitchtip-core'

declare const __GLITCHTIP_DSN__: string
declare const __GLITCHTIP_ENVIRONMENT__: string
declare const __GLITCHTIP_RELEASE__: string

let rendererTelemetryEnabled = true

const client = __GLITCHTIP_DSN__
  ? createGlitchTipClient({
      sentry: { addBreadcrumb, captureException, captureMessage, init, withScope },
      processTag: 'renderer',
      unknownErrorMessage: 'Unknown renderer error',
      dsn: __GLITCHTIP_DSN__,
      environment: __GLITCHTIP_ENVIRONMENT__,
      getRelease: () => __GLITCHTIP_RELEASE__,
      isEnabled: () => rendererTelemetryEnabled,
      applyInitialTags: (scope) => {
        scope.setTag('platform', navigator.platform)
      }
    })
  : NOOP_GLITCHTIP_CLIENT

/** Toggle renderer telemetry delivery to match persisted analytics settings. */
export const setRendererTelemetryEnabled = (enabled: boolean): void => {
  rendererTelemetryEnabled = enabled
}

export const initGlitchTipRenderer = client.init
export const addRendererBreadcrumb = client.addBreadcrumb
export const captureRendererException = client.captureException
