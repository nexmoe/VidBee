import { APP_PROTOCOL_SCHEME } from '@shared/constants'
import {
  RemoteImage as SharedRemoteImage,
  type RemoteImageProps as SharedRemoteImageProps,
  RemoteImageProvider as SharedRemoteImageProvider
} from '@vidbee/ui/components/ui/remote-image'
import type { ReactNode } from 'react'
import { resolveCachedThumbnail } from '../../lib/thumbnail-cache'

type RemoteImageProps = Omit<SharedRemoteImageProps, 'cacheResolver' | 'localUrlPrefixes'>

const desktopLocalPrefixes = [APP_PROTOCOL_SCHEME, 'file://', 'data:']

/**
 * Provide the desktop thumbnail cache to shared RemoteImage consumers.
 */
export function RemoteImageProvider({ children }: { children: ReactNode }) {
  return (
    <SharedRemoteImageProvider
      cacheResolver={resolveCachedThumbnail}
      localUrlPrefixes={desktopLocalPrefixes}
    >
      {children}
    </SharedRemoteImageProvider>
  )
}

/**
 * Desktop image that caches HTTP URLs through the shared renderer and main-process cache.
 */
export function RemoteImage(props: RemoteImageProps) {
  return (
    <SharedRemoteImage
      cacheResolver={resolveCachedThumbnail}
      localUrlPrefixes={desktopLocalPrefixes}
      {...props}
    />
  )
}
