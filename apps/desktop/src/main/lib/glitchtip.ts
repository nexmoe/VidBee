import {
  addBreadcrumb,
  captureException,
  captureMessage,
  init,
  withScope
} from '@sentry/electron/main'
import { app } from 'electron'
import { createGlitchTipClient, NOOP_GLITCHTIP_CLIENT } from '../../shared/telemetry/glitchtip-core'
import { settingsManager } from '../settings'

declare const __GLITCHTIP_DSN__: string
declare const __GLITCHTIP_ENVIRONMENT__: string
declare const __GLITCHTIP_RELEASE__: string

const client = __GLITCHTIP_DSN__
  ? createGlitchTipClient({
      sentry: { addBreadcrumb, captureException, captureMessage, init, withScope },
      processTag: 'main',
      unknownErrorMessage: 'Unknown main process error',
      dsn: __GLITCHTIP_DSN__,
      environment: __GLITCHTIP_ENVIRONMENT__,
      getRelease: () => __GLITCHTIP_RELEASE__ || `vidbee-desktop@${app.getVersion()}`,
      isEnabled: () => settingsManager.get('enableAnalytics') !== false,
      applyInitialTags: (scope) => {
        scope.setTag('platform', process.platform)
        scope.setTag('packaged', String(app.isPackaged))
        scope.setTag('app_version', app.getVersion())
      }
    })
  : NOOP_GLITCHTIP_CLIENT

export const initGlitchTipMain = client.init
export const addMainBreadcrumb = client.addBreadcrumb
export const captureMainException = client.captureException
export const captureMainMessage = client.captureMessage
