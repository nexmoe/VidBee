import type { InstagramProfileInspection } from '@vidbee/downloader-core/types'
import { downloadEngine } from '../lib/download-facade'

/** Long enough for a rejected URL, missing sign-in data or a missing engine to show. */
const EARLY_FAILURE_MS = 1500

type Categories = NonNullable<Parameters<typeof downloadEngine.inspectInstagramProfile>[1]>

/**
 * Start an Instagram map without waiting for its end, which can take many minutes. A scan that
 * fails at once throws; one that ends at once returns its inspection; otherwise null.
 */
export async function admitInstagramMap(
  url: string,
  categories: Categories
): Promise<InstagramProfileInspection | null> {
  const scan = downloadEngine.inspectInstagramProfile(url, categories)
  // A later failure is recorded on the category that failed, where polling reads it.
  scan.catch(() => undefined)
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      scan,
      new Promise<null>((resolve) => {
        timer = setTimeout(resolve, EARLY_FAILURE_MS, null)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}
