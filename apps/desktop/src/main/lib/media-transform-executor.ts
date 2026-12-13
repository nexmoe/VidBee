import { type ChildProcess, spawn } from 'node:child_process'
import { link, lstat, mkdir, mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import type { YtDlpTaskOptions } from '@vidbee/downloader-core'
import {
  classify,
  EMPTY_PROGRESS,
  type Executor,
  type ExecutorContext,
  type ExecutorEvents,
  type ExecutorFinishEvent,
  type ExecutorRun,
  type MediaTransformOutputSummary,
  readPidStartTime,
  sanitizeOutput
} from '@vidbee/task-queue'
import { backgroundChildSpawnOptions, lowerChildPriority } from '@vidbee/task-queue/process'
import {
  buildMediaTransformArgs,
  getMediaTransformOperation,
  queuedMediaTransformSchema
} from '../../shared/media-transform'
import { isAudioTransformFormat } from '../../shared/media-transform-formats'
import type { TaskProgressStage } from '../../shared/types'
import { ffmpegManager } from './ffmpeg-manager'
import { createKeyedCoalescer, PROGRESS_IPC_INTERVAL_MS } from './ipc-coalescer'
import { probeLocalMedia } from './media-probe'
import { encodeVideoToTargetSize } from './video-compression'

/**
 * Read the last `out_time_us=` integer from an ffmpeg progress buffer.
 *
 * @param buffer Rolling ffmpeg stdout text.
 */
export function latestOutTimeUs(buffer: string): number | null {
  const marker = 'out_time_us='
  const at = buffer.lastIndexOf(marker)
  if (at < 0) {
    return null
  }
  const start = at + marker.length
  let end = start
  while (end < buffer.length) {
    const code = buffer.charCodeAt(end)
    if (code < 48 || code > 57) {
      break
    }
    end += 1
  }
  if (end === start) {
    return null
  }
  return Number(buffer.slice(start, end))
}

/** File conflicts and invalid local inputs need correction, not automatic retries. */
export function classifyMediaTransformError(error: unknown) {
  const message = sanitizeOutput(error instanceof Error ? error.message : String(error))
  const classified = classify({ stderr: message, exitCode: 1 })
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
  if (
    [
      'EEXIST',
      'ENOENT',
      'ENOTDIR',
      'EINVAL',
      'EACCES',
      'EPERM',
      'ENOSPC',
      'SIGILL',
      'SIGSEGV',
      'SIGBUS',
      'SIGABRT'
    ].includes(code) ||
    (error instanceof Error && error.name === 'ZodError')
  ) {
    return { ...classified, retryable: false, suggestedRetryAfterMs: null }
  }
  return classified
}

const TRANSFORM_STAGES = {
  'extract-audio': 'extracting-audio',
  trim: 'trimming',
  convert: 'converting',
  'compress-video': 'converting'
} as const satisfies Record<MediaTransformOutputSummary['operation'], TaskProgressStage>

/** Execute conversions inside the common queue with durable logs and cancellable attempts. */
export class MediaTransformExecutor implements Executor {
  private readonly downloader: Executor

  /** Reuse the normal downloader for homepage conversions from a link. */
  constructor(downloader: Executor) {
    this.downloader = downloader
  }

  /** Create one process attempt; publish success only after an atomic, non-overwriting commit. */
  run(context: ExecutorContext, events: ExecutorEvents): ExecutorRun {
    let child: ChildProcess | undefined
    let downloadRun: ExecutorRun | undefined
    let cancelled = false
    const controller = new AbortController()
    let stderr = ''
    let stdout = ''
    let work: string | undefined
    const identity = { taskId: context.taskId, attemptId: context.attemptId }
    /** Reap the owned child before the queue transitions to paused or cancelled. */
    const cancel = async (timeout?: number): Promise<void> => {
      cancelled = true
      controller.abort()
      child?.kill('SIGKILL')
      try {
        await downloadRun?.cancel(timeout)
      } finally {
        await done
      }
    }
    const done = (async (): Promise<ExecutorFinishEvent> => {
      try {
        const options = context.input.options
        const input = queuedMediaTransformSchema.parse(options?.transform)
        const operation = getMediaTransformOperation(input)
        const targetSize = input.targetSizeBytes
        const remote = options?.downloadSource === true
        const firstEncodeStep = remote ? 2 : 1
        const stepTotal = firstEncodeStep + (targetSize === undefined ? 0 : 1)
        /** Publish an encoding step or an indeterminate preparation stage. */
        const emitStep = (
          stage: TaskProgressStage,
          stepIndex: number,
          percent: number | null,
          enteredProcessing = true
        ): void => {
          events.onProgress({
            ...identity,
            enteredProcessing,
            progress: {
              ...EMPTY_PROGRESS,
              stage,
              stepIndex,
              stepTotal,
              percent,
              indeterminate: percent === null,
              ticks: Date.now()
            }
          })
        }
        const directory = String(options?.outputDirectory ?? '')
        if (!path.isAbsolute(directory)) {
          throw new Error('Conversion requires an absolute output directory')
        }
        if (remote) {
          emitStep('downloading-source', 1, null, false)
        } else {
          emitStep('probing', firstEncodeStep, null)
        }
        const ffmpeg = await ffmpegManager.ensureInitialized()
        controller.signal.throwIfAborted()
        await mkdir(directory, { recursive: true })
        work = await mkdtemp(path.join(directory, '.convert-'))
        controller.signal.throwIfAborted()
        let source = String(options?.sourceFilePath ?? '')
        let sourceDuration = Number(options?.durationSeconds)
        if (remote) {
          const sourceDirectory = path.join(work, 'source')
          await mkdir(sourceDirectory)
          controller.signal.throwIfAborted()
          const automatic = input.format === 'auto'
          const type =
            input.format !== 'auto' && isAudioTransformFormat(input.format) ? 'audio' : 'video'
          const downloadOptions: YtDlpTaskOptions = {
            type,
            format: automatic
              ? 'bestvideo+bestaudio/best/bestvideo/bestaudio'
              : type === 'audio'
                ? 'bestaudio/best'
                : undefined,
            customDownloadPath: sourceDirectory,
            customFilenameTemplate: '%(title).100B.%(ext)s',
            firstPlaylistItemOnly: true,
            settings: options?.settings as YtDlpTaskOptions['settings']
          }
          const downloaded = await new Promise<ExecutorFinishEvent>((resolve) => {
            downloadRun = this.downloader.run(
              {
                ...context,
                input: { kind: type, url: context.input.url, options: { ...downloadOptions } }
              },
              {
                ...events,
                onFinish: resolve,
                onProcessing: undefined,
                /** Keep yt-dlp metrics scoped to the source download step. */
                onProgress: ({ progress, ...event }) =>
                  events.onProgress({
                    ...event,
                    enteredProcessing: false,
                    progress: {
                      ...progress,
                      stage: 'downloading-source',
                      stepIndex: 1,
                      stepTotal,
                      indeterminate: progress.percent === null
                    }
                  })
              }
            )
          })
          downloadRun = undefined
          controller.signal.throwIfAborted()
          if (downloaded.result.type !== 'success') {
            return downloaded
          }
          const output = downloaded.result.output
          source = output.filePath ?? ''
          if (
            !(
              path.isAbsolute(source) && path.relative(sourceDirectory, path.dirname(source)) === ''
            )
          ) {
            throw new Error(
              'The downloaded conversion source was saved outside its working directory'
            )
          }
          sourceDuration = Number(output.durationMs) / 1000
          emitStep('downloading-source', 1, 1, false)
          emitStep('probing', firstEncodeStep, null)
        }
        if (!path.isAbsolute(source)) {
          throw new Error('Conversion requires an existing local media file')
        }
        const sourceStat = await lstat(source)
        if (!sourceStat.isFile() || sourceStat.size === 0) {
          throw new Error('Conversion requires a non-empty local media file')
        }
        const inspectSource =
          input.format === 'auto' || targetSize !== undefined || !(sourceDuration > 0)
        const sourceProbe = inspectSource ? await probeLocalMedia(source, controller.signal) : null
        if (sourceProbe?.format?.duration) {
          sourceDuration = Number(sourceProbe.format.duration)
        }
        const sourceHasVideo = sourceProbe?.streams.some(
          ({ codec_type, disposition }) => codec_type === 'video' && !disposition?.attached_pic
        )
        const format = input.format === 'auto' ? (sourceHasVideo ? 'mp4' : 'm4a') : input.format
        if (targetSize !== undefined) {
          if (!(sourceHasVideo && Number.isFinite(sourceDuration)) || sourceDuration <= 0) {
            throw Object.assign(
              new Error('Target-size compression requires a video with a known duration'),
              {
                code: 'EINVAL'
              }
            )
          }
          if (sourceStat.size <= targetSize) {
            throw Object.assign(new Error('The source video already fits within the target size'), {
              code: 'EINVAL'
            })
          }
        }
        const name =
          options?.homeReceipt === true
            ? `${path.basename(source, path.extname(source)).slice(0, 60)}-${context.taskId.slice(0, 13)}`
            : context.taskId
        const temporary = path.join(work, `output.${format}`)
        const target = path.join(directory, `${name}.${format}`)
        const inputDuration = input.durationSeconds ?? sourceDuration - (input.startSeconds ?? 0)
        /** Run one encoding pass while keeping the current FFmpeg process cancellable. */
        const encode = (
          args: string[],
          stage: TaskProgressStage,
          stepIndex: number
        ): Promise<void> => {
          controller.signal.throwIfAborted()
          const determinate = inputDuration > 0 && stage !== 'compressing-retry'
          const maxPercent = targetSize === undefined ? 0.99 : 1
          emitStep(stage, stepIndex, determinate ? 0 : null)
          let progressBuffer = ''
          return new Promise<void>((resolve, reject) => {
            child = spawn(ffmpeg, args, {
              shell: false,
              windowsHide: true,
              stdio: ['ignore', 'pipe', 'pipe'],
              ...backgroundChildSpawnOptions()
            })
            lowerChildPriority(child.pid)
            const timeout = setTimeout(
              () => {
                child?.kill('SIGKILL')
              },
              6 * 60 * 60 * 1000
            )
            child.once('spawn', () => {
              if (child?.pid) {
                events.onSpawn({
                  ...identity,
                  pid: child.pid,
                  pidStartedAt: readPidStartTime(child.pid),
                  kind: 'ffmpeg',
                  spawnedAt: Date.now()
                })
              }
            })
            const progressGate = createKeyedCoalescer<number>({
              intervalMs: PROGRESS_IPC_INTERVAL_MS,
              merge: (_pending, next) => next,
              emit: (_key, microseconds) => {
                emitStep(
                  stage,
                  stepIndex,
                  Math.min(maxPercent, microseconds / 1_000_000 / inputDuration)
                )
              }
            })
            child.stdout?.on('data', (chunk: Buffer) => {
              const text = chunk.toString()
              stdout = (stdout + text).slice(-8000)
              if (determinate) {
                progressBuffer = (progressBuffer + text).slice(-8000)
                const microseconds = latestOutTimeUs(progressBuffer)
                if (microseconds !== null) {
                  progressGate.push('progress', microseconds)
                }
              }
            })
            child.stderr?.on('data', (chunk: Buffer) => {
              const text = sanitizeOutput(chunk.toString())
              stderr = (stderr + text).slice(-8000)
              events.onStd({ ...identity, stream: 'stderr', line: text })
            })
            child.once('error', (error) => {
              clearTimeout(timeout)
              progressGate.dispose()
              reject(error)
            })
            child.once('close', (code, signal) => {
              clearTimeout(timeout)
              progressGate.flush('progress')
              progressGate.dispose()
              if (code === 0) {
                if (determinate) {
                  emitStep(stage, stepIndex, maxPercent)
                }
                resolve()
              } else {
                reject(
                  Object.assign(
                    new Error(`FFmpeg exited ${code}${signal ? ` (${signal})` : ''}: ${stderr}`),
                    { code: signal ?? String(code) }
                  )
                )
              }
            })
          })
        }
        if (targetSize === undefined) {
          await encode(
            buildMediaTransformArgs({ ...input, format }, source, temporary),
            TRANSFORM_STAGES[operation],
            firstEncodeStep
          )
        } else {
          await encodeVideoToTargetSize({
            source,
            output: temporary,
            maxBytes: targetSize,
            duration: sourceDuration,
            hasAudio:
              sourceProbe?.streams.some(({ codec_type }) => codec_type === 'audio') ?? false,
            /** Keep retries on the final step while both passes are repeated. */
            encode: (args, pass, retry) =>
              encode(
                args,
                retry
                  ? 'compressing-retry'
                  : pass === 1
                    ? 'compressing-pass-1'
                    : 'compressing-pass-2',
                retry ? stepTotal : firstEncodeStep + pass - 1
              )
          })
        }
        if (cancelled) {
          throw new Error('Cancelled')
        }
        const stat = await lstat(temporary)
        if (!stat.isFile() || stat.size === 0) {
          throw new Error('FFmpeg output is missing or empty')
        }
        if (input.compression && stat.size >= sourceStat.size) {
          throw Object.assign(
            new Error(
              'The compressed video would not be smaller than the original. Try a stronger compression level.'
            ),
            { code: 'EINVAL' }
          )
        }
        const probe = await probeLocalMedia(temporary, controller.signal)
        const duration = Number(probe.format?.duration)
        if (!(probe.streams?.length && Number.isFinite(duration)) || duration <= 0) {
          throw Object.assign(
            new Error('FFmpeg output has no playable media; check the requested time range'),
            { code: 'EINVAL' }
          )
        }
        if (cancelled) {
          throw new Error('Cancelled')
        }
        const hasAudio = probe.streams.some(({ codec_type }) => codec_type === 'audio')
        const hasVideo = probe.streams.some(
          ({ codec_type, disposition }) => codec_type === 'video' && !disposition?.attached_pic
        )
        const sourceFormat = path.extname(source).slice(1).toLowerCase()
        await link(temporary, target)
        return {
          ...identity,
          result: {
            type: 'success',
            output: {
              filePath: target,
              size: stat.size,
              durationMs: Math.round(duration * 1000),
              sha256: null,
              hasAudioTrack: hasAudio,
              mediaTransform: {
                operation,
                sourceSizeBytes: sourceStat.size,
                outputSizeBytes: stat.size,
                sourceFormat: sourceFormat || sourceProbe?.format?.format_name,
                outputFormat: format,
                startSeconds: input.startSeconds,
                durationSeconds: input.durationSeconds ?? duration,
                targetSizeBytes: targetSize,
                hasAudio,
                hasVideo
              }
            }
          },
          closedAt: Date.now(),
          stdoutTail: stdout,
          stderrTail: stderr
        }
      } catch (error) {
        const message = sanitizeOutput(error instanceof Error ? error.message : String(error))
        return {
          ...identity,
          result: cancelled
            ? { type: 'cancelled' }
            : { type: 'error', error: classifyMediaTransformError(error), exitCode: 1 },
          closedAt: Date.now(),
          stdoutTail: stdout,
          stderrTail: message
        }
      } finally {
        if (work) {
          await rm(work, { recursive: true, force: true }).catch(() => undefined)
        }
      }
    })()
    void done.then(events.onFinish)
    return { cancel, pause: cancel }
  }
}
