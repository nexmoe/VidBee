import { type RefObject, useRef, useState } from 'react'
import { classifyDataTransfer, dataTransferHasIngest, mediaKindFromName } from './ingest'
import { shouldIgnoreAddUrlShortcutTarget } from './use-add-url-shortcut'
import { useMountEffect } from './use-mount-effect'

export type HomeIngestDropKind = 'url' | 'media' | 'mixed'

export interface UseHomeIngestOptions {
  enabled: boolean
  /** Optional element that scopes drag-and-drop to a specific drop zone instead of the whole window. */
  dropTargetRef?: RefObject<HTMLElement | null>
  resolveFilePath?: (file: File) => string | null
  readClipboardPaths?: () => Promise<string[]> | string[]
  onUrls: (urls: string[]) => Promise<void> | void
  onMediaPaths: (paths: string[]) => Promise<void> | void
  onMediaFiles?: (files: File[]) => Promise<void> | void
  onUnsupported?: () => void
}

export interface UseHomeIngestResult {
  dropKind: HomeIngestDropKind | null
  isDragging: boolean
  isWindowDragging: boolean
}

/**
 * Deduplicate non-empty strings.
 */
const unique = (values: string[]): string[] => [...new Set(values.filter(Boolean))]

/**
 * Guess the overlay kind from a drag DataTransfer before drop details are readable.
 */
const peekDropKind = (data: DataTransfer | null): HomeIngestDropKind | null => {
  if (!data) {
    return null
  }
  const types = Array.from(data.types ?? [])
  const hasFiles = types.includes('Files') || (data.files && data.files.length > 0)
  const hasUrl = types.includes('text/uri-list') || types.includes('text/plain')
  if (hasFiles && hasUrl) {
    return 'mixed'
  }
  if (hasFiles) {
    return 'media'
  }
  if (hasUrl) {
    return 'url'
  }
  return null
}

/**
 * Collect filesystem paths from dropped or pasted File objects.
 */
const pathsFromFiles = (
  files: File[],
  resolveFilePath?: (file: File) => string | null
): string[] => {
  if (!resolveFilePath) {
    return []
  }
  return unique(
    files
      .map((file) => resolveFilePath(file)?.trim() ?? '')
      .filter((path) => mediaKindFromName(path) !== null)
  )
}

/**
 * Return whether a DataTransfer carries dragged local files.
 */
const dataTransferHasFiles = (data: DataTransfer | null): boolean => {
  if (!data) {
    return false
  }
  const types = Array.from(data.types ?? [])
  return types.includes('Files') || (data.files?.length ?? 0) > 0
}

/**
 * Register paste and drag-and-drop ingest for the home page, optionally scoped to one drop target.
 */
export const useHomeIngest = ({
  enabled,
  dropTargetRef,
  resolveFilePath,
  readClipboardPaths,
  onUrls,
  onMediaPaths,
  onMediaFiles,
  onUnsupported
}: UseHomeIngestOptions): UseHomeIngestResult => {
  const [isDragging, setIsDragging] = useState(false)
  const [isWindowDragging, setIsWindowDragging] = useState(false)
  const [dropKind, setDropKind] = useState<HomeIngestDropKind | null>(null)
  const dragDepthRef = useRef(0)
  const internalDragRef = useRef(false)
  const enabledRef = useRef(enabled)
  const dropTargetRefRef = useRef(dropTargetRef)
  const resolveFilePathRef = useRef(resolveFilePath)
  const readClipboardPathsRef = useRef(readClipboardPaths)
  const onUrlsRef = useRef(onUrls)
  const onMediaPathsRef = useRef(onMediaPaths)
  const onMediaFilesRef = useRef(onMediaFiles)
  const onUnsupportedRef = useRef(onUnsupported)
  enabledRef.current = enabled
  dropTargetRefRef.current = dropTargetRef
  resolveFilePathRef.current = resolveFilePath
  readClipboardPathsRef.current = readClipboardPaths
  onUrlsRef.current = onUrls
  onMediaPathsRef.current = onMediaPaths
  onMediaFilesRef.current = onMediaFiles
  onUnsupportedRef.current = onUnsupported

  useMountEffect(() => {
    const resetDrag = () => {
      dragDepthRef.current = 0
      internalDragRef.current = false
      setIsDragging(false)
      setIsWindowDragging(false)
      setDropKind(null)
    }

    /** Check whether a drag target sits inside the scoped drop zone (or anywhere when unscoped). */
    const isInsideDropTarget = (target: EventTarget | null): boolean => {
      const targetRef = dropTargetRefRef.current
      if (!targetRef) {
        return true
      }
      return Boolean(target instanceof Node && targetRef.current?.contains(target))
    }

    const handlePayload = (payload: ReturnType<typeof classifyDataTransfer>) => {
      const paths = unique([
        ...payload.mediaPaths,
        ...pathsFromFiles(payload.mediaFiles, resolveFilePathRef.current)
      ])
      const unresolvedFiles =
        paths.length === 0 && !resolveFilePathRef.current ? payload.mediaFiles : []
      const hasWork = payload.urls.length > 0 || paths.length > 0 || unresolvedFiles.length > 0
      if (!hasWork) {
        if (payload.hadInput) {
          onUnsupportedRef.current?.()
        }
        return false
      }
      if (payload.urls.length > 0) {
        void onUrlsRef.current(payload.urls)
      }
      if (paths.length > 0) {
        void onMediaPathsRef.current(paths)
      } else if (unresolvedFiles.length > 0) {
        void onMediaFilesRef.current?.(unresolvedFiles)
      }
      return true
    }

    const handleDragStart = () => {
      internalDragRef.current = true
    }

    const handleDragEnter = (event: DragEvent) => {
      if (!enabledRef.current || internalDragRef.current) {
        return
      }
      if (!dataTransferHasIngest(event.dataTransfer)) {
        return
      }
      const inside = isInsideDropTarget(event.target)
      if (inside || dataTransferHasFiles(event.dataTransfer)) {
        event.preventDefault()
      }
      dragDepthRef.current += 1
      setIsWindowDragging(true)
      setIsDragging(inside)
      setDropKind(peekDropKind(event.dataTransfer))
    }

    const handleDragOver = (event: DragEvent) => {
      if (!enabledRef.current || internalDragRef.current) {
        return
      }
      if (!dataTransferHasIngest(event.dataTransfer)) {
        return
      }
      const inside = isInsideDropTarget(event.target)
      if (inside) {
        event.preventDefault()
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = 'copy'
        }
      } else if (dataTransferHasFiles(event.dataTransfer)) {
        // Block default Electron file navigation when a file hovers outside the drop target.
        event.preventDefault()
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = 'none'
        }
      }
      setIsWindowDragging(true)
      setIsDragging(inside)
      setDropKind(peekDropKind(event.dataTransfer))
    }

    const handleDragLeave = (event: DragEvent) => {
      if (!enabledRef.current || internalDragRef.current) {
        return
      }
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
      if (dragDepthRef.current === 0 || event.relatedTarget === null) {
        resetDrag()
        return
      }
      if (dropTargetRefRef.current && !isInsideDropTarget(event.relatedTarget)) {
        setIsDragging(false)
      }
    }

    const handleDrop = (event: DragEvent) => {
      if (!enabledRef.current) {
        return
      }
      if (internalDragRef.current) {
        resetDrag()
        return
      }
      const data = event.dataTransfer
      const inside = isInsideDropTarget(event.target)
      if (!inside) {
        if (dataTransferHasFiles(data)) {
          event.preventDefault()
        }
        resetDrag()
        return
      }
      if (!data) {
        resetDrag()
        return
      }
      event.preventDefault()
      resetDrag()
      handlePayload(classifyDataTransfer(data))
    }

    const handlePaste = (event: ClipboardEvent) => {
      if (!enabledRef.current) {
        return
      }
      if (shouldIgnoreAddUrlShortcutTarget(event.target)) {
        const data = event.clipboardData
        if (!(data && isInsideDropTarget(event.target) && dataTransferHasFiles(data))) {
          return
        }
        const payload = classifyDataTransfer(data)
        const paths = unique([
          ...payload.mediaPaths,
          ...pathsFromFiles(payload.mediaFiles, resolveFilePathRef.current)
        ])
        if (paths.length > 0) {
          event.preventDefault()
          void onMediaPathsRef.current(paths)
        }
        return
      }
      const data = event.clipboardData
      if (!data) {
        return
      }
      const payload = classifyDataTransfer(data)
      const handled = handlePayload(payload)
      if (handled) {
        event.preventDefault()
        return
      }
      const clipboardReader = readClipboardPathsRef.current
      if (!clipboardReader) {
        return
      }
      void Promise.resolve(clipboardReader()).then((paths) => {
        const next = paths.filter(Boolean)
        if (next.length === 0) {
          return
        }
        event.preventDefault()
        void onMediaPathsRef.current(next)
      })
    }

    window.addEventListener('dragstart', handleDragStart)
    window.addEventListener('dragend', resetDrag)
    window.addEventListener('blur', resetDrag)
    window.addEventListener('dragenter', handleDragEnter)
    window.addEventListener('dragover', handleDragOver)
    window.addEventListener('dragleave', handleDragLeave)
    window.addEventListener('drop', handleDrop)
    window.addEventListener('paste', handlePaste)
    return () => {
      window.removeEventListener('dragstart', handleDragStart)
      window.removeEventListener('dragend', resetDrag)
      window.removeEventListener('blur', resetDrag)
      window.removeEventListener('dragenter', handleDragEnter)
      window.removeEventListener('dragover', handleDragOver)
      window.removeEventListener('dragleave', handleDragLeave)
      window.removeEventListener('drop', handleDrop)
      window.removeEventListener('paste', handlePaste)
    }
  })

  return { dropKind, isDragging, isWindowDragging }
}
