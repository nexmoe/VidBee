import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  cookieSourcesFromArgs,
  resolveDownloadSubtitleLanguages
} from '@vidbee/downloader-core/yt-dlp-args'
import type { DownloadCookieSource } from '@vidbee/task-queue-legacy'
import { lowerChildPriority } from '@vidbee/task-queue-legacy/process'
import * as Effect from 'effect/Effect'
import * as FetchHttpClient from 'effect/http/FetchHttpClient'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import type {
  ExtensionTranscriptSnapshot,
  ExtensionTranscriptTrack
} from '../../../compatibility/shared/extension-transcript'
import {
  captionCuesFromPayload,
  classifyCaptionExtractError,
  parseCaptionSidecarName,
  pickExtensionCaptionTrack
} from '../../../compatibility/shared/extension-transcript'
import { legacyPromise } from '../../runtime/LegacyEffect.entry'
import { settingsManager } from '../../settings.compatibility'
import { createBoundedTextBuffer } from '../bounded-output-buffer'
import { buildCaptionExtractArgs } from '../command-utils'
import { applyExtensionCookieSettings } from '../extension-cookies'
import { originalFailure } from '../OriginalFailure.errors'
import { remoteCaptionsLayer } from '../RemoteCaptions.layer'
import { RemoteCaptions } from '../RemoteCaptions.service'
import { TubeAlfredLive } from '../TubeAlfred.layer'
import { tubeAlfredCaptionsLayer } from '../TubeAlfredCaptions.layer'
import { ytdlpManager } from '../ytdlp-manager'
import {
  beginCaptionExtraction,
  finishCaptionExtraction,
  retainCaptionChild
} from './RemoteCaptionLifetime.entry'
import { tubeAlfredKeyLayer } from './tubealfred-key'

const EXTRACT_TIMEOUT_MS = 90_000

/** Desktop caption metadata captured from the actual extractor invocation. */
export interface RemoteCaptionSnapshot extends ExtensionTranscriptSnapshot {
  cookieSources?: DownloadCookieSource[]
}

interface CaptionExtractOptions {
  language?: string
  languages?: readonly string[]
  onProcess?: (child: { kill: () => void; pid?: number }) => void
  signal?: AbortSignal
}

/** Empty running snapshot used until yt-dlp finishes. */
export function emptyCaptionSnapshot(
  status: ExtensionTranscriptSnapshot['status'] = 'running'
): ExtensionTranscriptSnapshot {
  return {
    author: '',
    duration: 0,
    error: null,
    errorCode: null,
    segments: [],
    selectedTrackId: '',
    status,
    title: '',
    tracks: [],
    updatedAt: Date.now()
  }
}

/** Overlay live extension cookies onto Desktop's yt-dlp settings for this URL. */
async function settingsForUrl(url: string) {
  const settings = settingsManager.getAll()
  const overlay = await applyExtensionCookieSettings(url, {
    browserForCookies: settings.browserForCookies,
    cookiesPath: settings.cookiesPath
  })
  return overlay ? { ...settings, ...overlay } : settings
}

/** Run yt-dlp until it exits, times out, or is killed. */
function execCaptionExtract(
  args: string[],
  { onProcess, signal }: CaptionExtractOptions
): Promise<{ code: number | null; stderr: string }> {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const proc = ytdlpManager.getInstance().exec(args)
    lowerChildPriority(proc.ytDlpProcess?.pid)
    const stderr = createBoundedTextBuffer()
    proc.ytDlpProcess?.stderr?.on('data', (chunk: Buffer) => stderr.append(chunk))
    let timedOut = false
    let killTimer: ReturnType<typeof setTimeout> | undefined
    const child = {
      pid: proc.ytDlpProcess?.pid,
      /** Stop the owned child and bound shutdown before removing its temporary files. */
      kill: () => {
        proc.ytDlpProcess?.kill('SIGTERM')
        killTimer ??= setTimeout(() => proc.ytDlpProcess?.kill('SIGKILL'), 2000)
      }
    }
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, EXTRACT_TIMEOUT_MS)
    /** Detach cancellation and timers only after the child process has exited. */
    const cleanup = () => {
      clearTimeout(timer)
      clearTimeout(killTimer)
      signal?.removeEventListener('abort', child.kill)
    }
    const release = retainCaptionChild(child.kill)
    // A wrapper error can precede the native process closing its pipes.
    const raw = proc.ytDlpProcess
    const nativeClose = typeof raw?.once === 'function'
    if (nativeClose) {
      raw.once('close', release)
    }
    proc.on('error', (error) => {
      cleanup()
      if (!nativeClose) {
        release()
      }
      reject(error)
    })
    proc.on('close', (code) => {
      cleanup()
      if (!nativeClose) {
        release()
      }
      if (signal?.aborted) {
        reject(signal.reason)
        return
      }
      if (timedOut) {
        reject(new Error('Caption extract timed out'))
        return
      }
      resolve({ code, stderr: stderr.get() })
    })
    signal?.addEventListener('abort', child.kill, { once: true })
    onProcess?.(child)
    if (signal?.aborted) {
      child.kill()
    }
  })
}

/** Read title, uploader, and duration from the yt-dlp info JSON sidecar. */
async function readInfoJson(
  directory: string
): Promise<{ author: string; duration: number; title: string }> {
  const names = await readdir(directory)
  const name = names.find((item) => item.endsWith('.info.json'))
  if (!name) {
    return { author: '', duration: 0, title: '' }
  }
  try {
    const payload = JSON.parse(await readFile(path.join(directory, name), 'utf8')) as {
      duration?: number
      title?: string
      uploader?: string
    }
    return {
      author: typeof payload.uploader === 'string' ? payload.uploader : '',
      duration: Number(payload.duration) || 0,
      title: typeof payload.title === 'string' ? payload.title : ''
    }
  } catch {
    return { author: '', duration: 0, title: '' }
  }
}

/** Load caption sidecars written next to the info JSON. */
async function readSidecarTracks(
  directory: string
): Promise<
  Array<
    ExtensionTranscriptTrack & { cues: Array<{ endMs: number; startMs: number; text: string }> }
  >
> {
  const names = await readdir(directory)
  const tracks: Array<
    ExtensionTranscriptTrack & { cues: Array<{ endMs: number; startMs: number; text: string }> }
  > = []
  for (const name of names) {
    const parsed = parseCaptionSidecarName(name)
    if (!parsed) {
      continue
    }
    const text = await readFile(path.join(directory, name), 'utf8')
    const cues = captionCuesFromPayload(text, parsed.format).filter(
      (cue) => Number.isFinite(cue.startMs) && cue.endMs > cue.startMs && cue.text.trim()
    )
    if (!cues.length) {
      continue
    }
    tracks.push({
      auto: parsed.auto,
      cues,
      id: parsed.language,
      label: parsed.language,
      language: parsed.language
    })
  }
  return tracks
}

/** Download caption sidecars for one watch URL and return a public snapshot. */
export function extractRemoteCaptions(
  sourceUrl: string,
  options: CaptionExtractOptions = {}
): Promise<RemoteCaptionSnapshot> {
  return legacyPromise({
    runtime: captionRuntime,
    effect: remoteCaptionsEffect(sourceUrl, options)
  })
}

function prepareCommand(
  sourceUrl: string,
  options: CaptionExtractOptions,
  directory: string,
  settings: Awaited<ReturnType<typeof settingsForUrl>>
) {
  const { language = '' } = options
  const languages = language ? [language] : (options.languages ?? [])
  const aliases = resolveDownloadSubtitleLanguages(
    languages,
    sourceUrl,
    settings.writeAutoSubs ?? true
  )
  const args = buildCaptionExtractArgs(
    sourceUrl,
    path.join(directory, '%(id)s'),
    settings,
    languages
  )
  return { args, settings, aliases, language }
}

function selectCaptions(
  { args, settings, aliases, language }: Awaited<ReturnType<typeof prepareCommand>>,
  info: Awaited<ReturnType<typeof readInfoJson>>,
  tracks: Awaited<ReturnType<typeof readSidecarTracks>>
): RemoteCaptionSnapshot {
  const normalizedAliases = new Set(
    aliases.map((alias) => alias.replaceAll('_', '-').toLowerCase())
  )
  const selected =
    pickExtensionCaptionTrack(tracks, language) ??
    tracks.find((track) => normalizedAliases.has(track.language.replaceAll('_', '-').toLowerCase()))
  if (!selected) {
    return {
      ...emptyCaptionSnapshot('error'),
      ...info,
      error: 'No captions available',
      errorCode: 'noCaptions'
    }
  }
  return {
    author: info.author,
    cookieSources: cookieSourcesFromArgs(args, settings),
    duration: info.duration,
    error: null,
    errorCode: null,
    segments: selected.cues.map((cue) => ({
      end: cue.endMs / 1000,
      start: cue.startMs / 1000,
      text: cue.text
    })),
    selectedTrackId: selected.id,
    status: 'completed',
    title: info.title,
    tracks: tracks.map(({ auto, id, label, language: itemLanguage }) => ({
      auto,
      id,
      label,
      language: itemLanguage
    })),
    updatedAt: Date.now()
  }
}

const failure = (original: unknown) =>
  originalFailure({
    operation: 'RemoteCaptions.extract',
    original,
    legacyMessage: 'Caption extract failed'
  })
const ytDlpCaptions = remoteCaptionsLayer({
  createDirectory: Effect.tryPromise({
    try: () => mkdtemp(path.join(os.tmpdir(), 'vidbee-subs-')),
    catch: failure
  }),
  removeDirectory: (directory) =>
    Effect.tryPromise({
      try: () => rm(directory, { force: true, recursive: true }),
      catch: failure
    }),
  prepare: (url, options, directory) =>
    Effect.tryPromise({ try: () => settingsForUrl(url), catch: failure }).pipe(
      Effect.flatMap((settings) =>
        Effect.try({
          try: () => prepareCommand(url, options, directory, settings),
          catch: failure
        })
      )
    ),
  run: (command, options) =>
    Effect.tryPromise({ try: () => execCaptionExtract(command.args, options), catch: failure }),
  readInfo: (directory) =>
    Effect.tryPromise({ try: () => readInfoJson(directory), catch: failure }),
  readTracks: (directory) =>
    Effect.tryPromise({ try: () => readSidecarTracks(directory), catch: failure }),
  select: (command, info, tracks) =>
    Effect.try({ try: () => selectCaptions(command, info, tracks), catch: failure }),
  failedExit: (stderr) =>
    Effect.try({
      try: () => ({
        ...emptyCaptionSnapshot('error'),
        error: stderr.trim().split('\n').at(-1) || 'Caption extract failed',
        errorCode: classifyCaptionExtractError(stderr)
      }),
      catch: failure
    }),
  classify: (error) =>
    Effect.try({
      try: () => {
        const message = error instanceof Error ? error.message : 'Caption extract failed'
        return {
          ...emptyCaptionSnapshot('error'),
          error: message,
          errorCode: classifyCaptionExtractError(message)
        }
      },
      catch: failure
    })
})

/** TubeAlfred over fetch with the saved key. */
export const tubeAlfredLayer = TubeAlfredLive.pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(tubeAlfredKeyLayer)
)

// yt-dlp first; YouTube videos without captions from it fall back to TubeAlfred.
const captionRuntime = ManagedRuntime.make(
  tubeAlfredCaptionsLayer.pipe(Layer.provide(ytDlpCaptions), Layer.provide(tubeAlfredLayer))
)

/** Borrow the application's admission counter for a queued or direct caption extraction. */
export const remoteCaptionsEffect = (url: string, options: CaptionExtractOptions) =>
  Effect.try({
    try: () => {
      options.signal?.throwIfAborted()
      beginCaptionExtraction(() => captionRuntime.dispose())
    },
    catch: failure
  }).pipe(
    Effect.flatMap(() =>
      captionRuntime
        .runSync(RemoteCaptions)
        .extract(url, options)
        .pipe(Effect.ensuring(Effect.sync(finishCaptionExtraction)))
    )
  )
