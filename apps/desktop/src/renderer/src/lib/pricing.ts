import { buildDesktopPricingUrl } from '@renderer/lib/url'
import type { DesktopAuthUser } from '@shared/types/auth'

/**
 * Resolve the signed-in account ID when the caller does not already hold it.
 * @param accountId - Explicit account ID, null to skip lookup, or undefined to read the session
 * @returns Account ID to bind checkout, or null when unavailable
 */
async function resolveDesktopAccountId(accountId?: string | null): Promise<string | null> {
  if (accountId !== undefined) {
    return accountId
  }
  if (typeof window === 'undefined' || typeof window.getUser !== 'function') {
    return null
  }
  try {
    const user = (await window.getUser()) as DesktopAuthUser | null
    return user?.id ?? null
  } catch {
    return null
  }
}

/**
 * Open the localized VidBee pricing page in the system browser bound to the desktop account.
 * @param language - Current desktop language code
 * @param accountId - Explicit account ID, null to skip lookup, or undefined to read the session
 * @returns True when the system browser accepted the URL
 */
export async function openDesktopPricing(
  language: string,
  accountId?: string | null
): Promise<boolean> {
  const resolvedAccountId = await resolveDesktopAccountId(accountId)
  const targetUrl = buildDesktopPricingUrl(language, resolvedAccountId)
  try {
    const { ipcServices } = await import('./ipc')
    return await ipcServices.fs.openExternal(targetUrl).catch(() => false)
  } catch {
    return false
  }
}
