import { APP_PROTOCOL_SCHEME } from '@shared/constants'
import {
  RemoteImage as SharedRemoteImage,
  type RemoteImageProps as SharedRemoteImageProps,
  RemoteImageProvider as SharedRemoteImageProvider
} from '@vidbee/ui/components/ui/remote-image'
import * as Effect from 'effect/Effect'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef
} from 'react'
import { ipcServices, visibleLegacyPorts } from '../../lib/ipc'
import { queueImage, withImageTimeout } from '../../lib/media-requests'
import { buildDesktopLocalImagePrefixes, thumbnailCachePath } from './RemoteImage.model'

type RemoteImageProps = Omit<SharedRemoteImageProps, 'cacheResolver' | 'localUrlPrefixes'>
const VisibleImageCache = createContext(false)

/**
 * The one positional legacy thumbnail method a hidden capture tree may use.
 * The capture shell takes it from the raw legacy proxy; it carries no other authority.
 *
 * **Example** (Read a cached thumbnail path through the port)
 *
 * ```ts
 * import type { HiddenThumbnailPort } from "./remote-image";
 * const port: HiddenThumbnailPort = {
 *   getThumbnailPath: (url) => Promise.resolve(url.length > 0 ? "file:///cache/a.png" : null),
 * };
 * void port.getThumbnailPath("https://example.test/a"); // => Promise<"file:///cache/a.png">
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export interface HiddenThumbnailPort {
  readonly getThumbnailPath: (url: string) => Promise<string | null>
}
const HiddenThumbnail = createContext<HiddenThumbnailPort | undefined>(undefined)

/**
 * Supply the capture shell's legacy thumbnail method to both desktop image entry points.
 *
 * **Example** (Wrap a hidden capture tree)
 *
 * ```ts
 * import { createElement } from "react";
 * import { HiddenThumbnailProvider, RemoteImageProvider } from "./remote-image";
 * const port = { getThumbnailPath: (_url: string) => Promise.resolve(null) };
 * export const tree = createElement(HiddenThumbnailProvider, {
 *   port,
 *   children: createElement(RemoteImageProvider, null),
 * }); // => provider element whose images resolve only through `port`
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function HiddenThumbnailProvider({
  children,
  port
}: {
  children: ReactNode
  port: HiddenThumbnailPort
}) {
  return <HiddenThumbnail.Provider value={port}>{children}</HiddenThumbnail.Provider>
}

/**
 * The shared image counts its own timeout from the moment it asks, which includes waiting in the
 * queue. The queue times each request once it is sent, so this only catches a stuck queue.
 */
const QUEUED_TIMEOUT_MS = 10 * 60_000

/**
 * Resolve a remote image URL to a CSP-safe local thumbnail path.
 *
 * @param isWanted Report whether an image still shows the URL; waiting requests are dropped if not.
 */
function useDesktopImageCache(isWanted?: (url: string) => boolean) {
  const visible = useContext(VisibleImageCache)
  // A capture shell supplies its own legacy method; it never reaches the visible resolver.
  const hidden = useContext(HiddenThumbnail)
  return useCallback(
    async (url: string): Promise<string | undefined> =>
      Effect.runPromise(
        thumbnailCachePath(url, {
          getThumbnailPath: (url) =>
            Effect.tryPromise({
              try: () => {
                if (visible) {
                  return queueImage(
                    () => withImageTimeout(ipcServices.thumbnail.getThumbnailPath(url)),
                    isWanted && (() => isWanted(url))
                  ).then((path) => path ?? null)
                }
                if (hidden !== undefined) {
                  return hidden.getThumbnailPath(url)
                }
                return visibleLegacyPorts().hiddenThumbnail(url)
              },
              catch: (error) => error
            }).pipe(Effect.orDie)
        })
      ),
    [visible, hidden, isWanted]
  )
}

/** Use the visible document's selected resolver only inside the mounted app layout. */
export function VisibleRemoteImageProvider({ children }: { children: ReactNode }) {
  return (
    <VisibleImageCache.Provider value={true}>
      <RemoteImageProvider>{children}</RemoteImageProvider>
    </VisibleImageCache.Provider>
  )
}

/**
 * Provide the desktop thumbnail cache to shared RemoteImage consumers.
 */
export function RemoteImageProvider({ children }: { children: ReactNode }) {
  const cacheResolver = useDesktopImageCache()
  const localUrlPrefixes = useMemo(
    () => [...buildDesktopLocalImagePrefixes(APP_PROTOCOL_SCHEME)],
    []
  )
  return (
    <SharedRemoteImageProvider
      cacheResolver={cacheResolver}
      cacheTimeoutMs={QUEUED_TIMEOUT_MS}
      localUrlPrefixes={localUrlPrefixes}
    >
      {children}
    </SharedRemoteImageProvider>
  )
}

/**
 * Desktop image that caches HTTP URLs through the main-process thumbnail service.
 */
export function RemoteImage(props: RemoteImageProps) {
  const { src } = props
  const shown = useRef<string | null | undefined>(undefined)
  // A layout effect, because the shared image asks for its picture in an ordinary effect.
  useLayoutEffect(() => {
    shown.current = src
    return () => {
      shown.current = undefined
    }
  }, [src])
  const isWanted = useCallback((url: string) => shown.current === url, [])
  const cacheResolver = useDesktopImageCache(isWanted)
  const localUrlPrefixes = useMemo(
    () => [...buildDesktopLocalImagePrefixes(APP_PROTOCOL_SCHEME)],
    []
  )

  return (
    <SharedRemoteImage
      cacheResolver={cacheResolver}
      cacheTimeoutMs={QUEUED_TIMEOUT_MS}
      localUrlPrefixes={localUrlPrefixes}
      {...props}
    />
  )
}
