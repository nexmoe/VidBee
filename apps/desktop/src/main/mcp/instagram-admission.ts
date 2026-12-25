import type {
  InstagramCategorySummary,
  InstagramProfileInspection
} from '@vidbee/downloader-core/types'
import { downloadEngine } from '../lib/download-facade'

/** Long enough for a rejected URL, a missing engine or a running rate limit to show. */
const EARLY_END_MS = 1500

type Categories = NonNullable<Parameters<typeof downloadEngine.inspectInstagramProfile>[1]>

/**
 * Start an Instagram map without waiting for its end, which can take many minutes. Returns null
 * while it runs. One that ends at once returns its inspection, also when it failed: the scan
 * records a failure on the category and rejects only for an address it cannot read. So read the
 * category with endedInstagramMap before reporting a map as started.
 */
export async function admitInstagramMap(
  url: string,
  categories: Categories
): Promise<InstagramProfileInspection | null> {
  const scan = downloadEngine.inspectInstagramProfile(url, categories)
  // Without a caller left, a later rejection must not become an unhandled one.
  scan.catch(() => undefined)
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      scan,
      new Promise<null>((resolve) => {
        timer = setTimeout(resolve, EARLY_END_MS, null)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** What to do about a failed map before the same call can work. */
function nextStep({ state, errorCode, retryAfter }: InstagramCategorySummary): string {
  if (errorCode === 'rate-limited') {
    const until = retryAfter === undefined ? 'later' : `after ${new Date(retryAfter).toISOString()}`
    return `Instagram limits requests right now. Call again ${until}; an earlier call fails the same way.`
  }
  if (errorCode === 'auth-required' || state === 'auth-required') {
    return 'Instagram asks for a sign-in. Check the cookies with inspect_cookie_health and ask the user to sign in to Instagram in that browser, then call again.'
  }
  if (errorCode === 'not-found') {
    return 'Instagram does not know this profile. Check its address with the user.'
  }
  if (errorCode === 'binary-missing') {
    return 'gallery-dl, which VidBeep uses for Instagram, is missing. Ask the user to reinstall VidBeep.'
  }
  return 'Call again later. inspect_instagram_profile without categories shows what was saved before.'
}

/** The outcome of a category whose map ended within the admission, in terms an agent can act on. */
export function endedInstagramMap(
  { categories }: InstagramProfileInspection,
  category: InstagramCategorySummary['category']
) {
  const summary = categories.find((entry) => entry.category === category)
  if (!summary || summary.state === 'cancelled' || summary.state === 'unscanned') {
    return {
      started: false,
      state: summary?.state ?? ('unscanned' as const),
      next: 'The map was stopped before it ended. Call again to continue it.'
    }
  }
  const { state, errorCode, retryAfter } = summary
  if (state === 'unavailable' || state === 'auth-required') {
    return { started: false, state, errorCode, retryAfter, next: nextStep(summary) }
  }
  return { started: true, ended: true, state }
}
