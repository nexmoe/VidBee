import { ImageIcon } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { cn } from '../../lib/cn'

interface ImageWithPlaceholderProps {
  src?: string
  alt: string
  className?: string
  fit?: 'cover' | 'natural'
  imgClassName?: string
  placeholderClassName?: string
  fallbackIcon?: React.ReactNode
  onError?: () => void
  onLoad?: () => void
  onNaturalSize?: (size: { width: number; height: number }) => void
}

/**
 * Notify a natural-size callback when an image element has valid decoded dimensions.
 */
const notifyNaturalSize = (
  node: HTMLImageElement | null,
  callback: ((size: { width: number; height: number }) => void) | undefined
): void => {
  if (node && node.naturalWidth > 0 && node.naturalHeight > 0) {
    callback?.({
      height: node.naturalHeight,
      width: node.naturalWidth
    })
  }
}

/**
 * Render an image with a fallback placeholder while loading or after an error.
 */
export function ImageWithPlaceholder({
  src,
  alt,
  className,
  fit = 'cover',
  imgClassName,
  placeholderClassName,
  fallbackIcon,
  onError,
  onLoad,
  onNaturalSize
}: ImageWithPlaceholderProps) {
  const imageRef = useRef<HTMLImageElement>(null)
  const onLoadRef = useRef(onLoad)
  const onErrorRef = useRef(onError)
  const onNaturalSizeRef = useRef(onNaturalSize)
  const [hasError, setHasError] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  onLoadRef.current = onLoad
  onErrorRef.current = onError
  onNaturalSizeRef.current = onNaturalSize

  const handleError = () => {
    setHasError(true)
    setIsLoading(false)
    onErrorRef.current?.()
  }

  const handleLoad = () => {
    setIsLoading(false)
    notifyNaturalSize(imageRef.current, onNaturalSizeRef.current)
    onLoadRef.current?.()
  }

  useLayoutEffect(() => {
    setHasError(false)
    if (!src) {
      setIsLoading(false)
      return
    }
    const node = imageRef.current
    if (node?.complete && node.naturalWidth > 0) {
      setIsLoading(false)
      notifyNaturalSize(node, onNaturalSizeRef.current)
      onLoadRef.current?.()
      return
    }
    setIsLoading(true)
  }, [src])

  // Show placeholder if no src, error occurred, or still loading
  if (!src || hasError) {
    return (
      <div
        className={cn('flex items-center justify-center bg-muted text-muted-foreground', className)}
      >
        {fallbackIcon || <ImageIcon className="h-6 w-6" />}
      </div>
    )
  }

  const isNatural = fit === 'natural'

  return (
    <div
      className={cn(
        'relative w-full overflow-hidden',
        (!isNatural || isLoading) && 'h-full',
        className
      )}
    >
      {isLoading && (
        <div
          className={cn(
            'absolute inset-0 flex items-center justify-center bg-muted text-muted-foreground',
            placeholderClassName
          )}
        >
          {fallbackIcon || <ImageIcon className="h-6 w-6" />}
        </div>
      )}
      <img
        alt={alt}
        className={cn(
          isNatural
            ? isLoading
              ? 'absolute inset-0 h-full w-full object-cover opacity-0'
              : 'block h-auto w-full'
            : cn('h-full w-full object-cover', isLoading && 'opacity-0'),
          imgClassName
        )}
        decoding="async"
        loading="lazy"
        onError={handleError}
        onLoad={handleLoad}
        ref={imageRef}
        src={src}
      />
    </div>
  )
}
