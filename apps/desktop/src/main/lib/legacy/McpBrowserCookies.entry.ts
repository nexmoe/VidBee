import * as ManagedRuntime from 'effect/ManagedRuntime'
import { browserCookiesSupplierLayer } from '../../ipc/legacy/BrowserCookiesSupplier.entry'
import { BrowserCookies } from '../BrowserCookies.service'

// Borrow the renderer's synchronous file probes and the existing extension session table.
// Keep the removal preflight and write in one turn, with no suspension between them.
const runtime = ManagedRuntime.make(browserCookiesSupplierLayer)
export const mcpBrowserCookies = {
  installed: () => runtime.runSync(BrowserCookies.use((service) => service.listInstalledBrowsers)),
  connection: () =>
    runtime.runSync(BrowserCookies.use((service) => service.getExtensionConnection)),
  order: (ids: readonly string[]) =>
    runtime.runSync(BrowserCookies.use((service) => service.setExtensionSourceOrder(ids))),
  remove: (id: string) =>
    runtime.runSync(BrowserCookies.use((service) => service.removeExtensionSource(id))),
  health: (input: { browser: string; profile: string; cookiesPath: string }) =>
    runtime.runSync(BrowserCookies.use((service) => service.inspectCookieHealth(input))),
  profile: (browser: string) =>
    runtime.runSync(BrowserCookies.use((service) => service.getBrowserProfilePath(browser))),
  validate: (browser: string, profilePath: string) =>
    runtime.runSync(
      BrowserCookies.use((service) => service.validateBrowserProfilePath(browser, profilePath))
    )
}
