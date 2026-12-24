import { useEffect, useState } from 'react'
import { ipcServices } from '../lib/ipc'
import type { LocalPosterInput } from '../lib/local-poster-input'
import { queueImage } from '../lib/media-requests'
import { rendererDownloadClients } from './renderer-download-clients'

/**
 * Poster rendered from the media a task saved. gallery-dl routes (OnlyFans,
 * TikTok photos, VSCO, Threads) carry no thumbnail URL, so without this their
 * rows stay blank forever even once the file is on disk.
 *
 * Unbound, the request is `ipcServices.thumbnail.getLocalPoster({ directory, filePath })`.
 *
 * @param input Saved file and/or output directory; both empty disables it.
 */
export const useLocalPoster = (input: LocalPosterInput | null): string | undefined => {
  const [poster, setPoster] = useState<string | undefined>()
  const filePath = input?.filePath ?? null
  const directory = input?.directory ?? null

  useEffect(() => {
    if (!(filePath || directory)) {
      setPoster(undefined)
      return
    }
    let active = true
    const request = { directory, filePath }
    void queueImage(
      () => {
        const clients = rendererDownloadClients()
        return clients
          ? clients.localPoster(request)
          : ipcServices.thumbnail.getLocalPoster(request)
      },
      () => active
    )
      .then((url) => {
        if (active) {
          setPoster(url ?? undefined)
        }
      })
      .catch(() => {
        if (active) {
          setPoster(undefined)
        }
      })
    return () => {
      active = false
    }
  }, [directory, filePath])

  return poster
}
