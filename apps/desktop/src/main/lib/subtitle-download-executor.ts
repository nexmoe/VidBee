import { rm } from 'node:fs/promises'
import {
  classify,
  EMPTY_PROGRESS,
  type Executor,
  type ExecutorContext,
  type ExecutorEvents,
  type ExecutorRun,
  sanitizeOutput
} from '@vidbee/task-queue'
import { readPidStartTime } from '@vidbee/task-queue/process'
import { z } from 'zod'
import type { TaskProgressStage } from '../../shared/types'
import { getDesktopTaskQueueRef } from './queue-ref'
import { downloadSubtitles, subtitleDownloadSchema } from './subtitle-download'

const taskOptionsSchema = subtitleDownloadSchema.extend({
  languages: z.array(z.string()).optional(),
  customDownloadPath: z.string().optional(),
  subtitleDownloadPath: z.string().optional()
})

/** Run website caption downloads under the persistent queue's cancellation and retry lifecycle. */
export class SubtitleDownloadExecutor implements Executor {
  private readonly audio?: Executor

  /** Reuse the standard audio executor when the link preset needs a fallback. */
  constructor(audio?: Executor) {
    this.audio = audio
  }

  /** Complete only after the caption extractor exits and its owned files are saved or cleaned up. */
  run(context: ExecutorContext, events: ExecutorEvents): ExecutorRun {
    const audio = this.audio
    const linkPreset = context.input.options?.transcribeFromUrl === true
    if (audio && context.input.kind === 'audio' && !linkPreset) {
      return audio.run(context, events)
    }
    const identity = { taskId: context.taskId, attemptId: context.attemptId }
    const controller = new AbortController()
    let audioRun: ExecutorRun | undefined
    /** Show work while the extractor has no byte or time estimate. */
    const emitUnmeasuredStage = (stage: TaskProgressStage): void => {
      events.onProgress({
        ...identity,
        enteredProcessing: false,
        progress: { ...EMPTY_PROGRESS, stage, indeterminate: true, ticks: Date.now() }
      })
    }
    const done = (async () => {
      let file: string | undefined
      try {
        const options = taskOptionsSchema.parse({
          ...context.input.options,
          ...(linkPreset && { format: 'srt' })
        })
        emitUnmeasuredStage('fetching-subtitles')
        const result = await downloadSubtitles(
          context.input.url,
          {
            ...options,
            customDownloadPath: linkPreset
              ? options.subtitleDownloadPath
              : options.customDownloadPath,
            fallbackToAvailableLanguage: linkPreset,
            title: context.input.title,
            /** Journal the owned extractor so crash recovery can reap it before a retry. */
            onProcess: ({ pid }) => {
              if (pid) {
                events.onSpawn({
                  ...identity,
                  pid,
                  pidStartedAt: readPidStartTime(pid),
                  kind: 'yt-dlp',
                  spawnedAt: Date.now()
                })
              }
            }
          },
          controller.signal
        )
        file = result.path
        const { getTranscriptStore } = await import('./transcript-host')
        const queue = getDesktopTaskQueueRef()
        if (!queue.get(context.taskId)?.input.title && result.title.trim()) {
          await queue.rename(context.taskId, result.title.trim().slice(0, 200))
        }
        controller.signal.throwIfAborted()
        const record = getTranscriptStore().commit({
          downloadTaskId: context.taskId,
          transcriptionTaskId: `download-subtitles:${context.taskId}`,
          sourceFilePath: null,
          result: {
            resultKind: 'transcript',
            modelVersion: 'website-captions',
            asrTier: null,
            sourceKind: 'captions',
            language: result.language ?? null,
            speakers: [],
            segments: result.snapshot.segments.map((segment) => ({
              startMs: Math.round(segment.start * 1000),
              endMs: Math.round(segment.end * 1000),
              text: segment.text,
              speakerKey: null,
              confidence: null
            }))
          }
        })
        events.onFinish({
          ...identity,
          result: {
            type: 'success',
            output: {
              filePath: result.path,
              size: result.bytes,
              durationMs: Math.round(result.snapshot.duration * 1000),
              sha256: null,
              cookieSources: result.snapshot.cookieSources,
              subtitleStatus: 'downloaded',
              hasAudioTrack: false,
              subtitleLanguages: result.language ? [result.language] : [],
              transcript: { resultKind: 'transcript', transcriptId: record.id }
            }
          },
          closedAt: Date.now(),
          stdoutTail: `Downloaded ${result.segmentCount} subtitle segments as ${result.format}`,
          stderrTail: ''
        })
      } catch (error) {
        if (file) {
          await rm(file, { force: true }).catch(() => undefined)
        }
        const message = sanitizeOutput(error instanceof Error ? error.message : String(error))
        const classified = classify({ stderr: message, exitCode: 1 })
        const code = error instanceof Error && 'code' in error ? error.code : undefined
        const busy = code === 'captionBusy'
        if (linkPreset && audio && !file && !busy && !controller.signal.aborted) {
          events.onStd({
            ...identity,
            stream: 'stdout',
            line: 'Captions unavailable; downloading audio for local transcription'
          })
          try {
            emitUnmeasuredStage('downloading-source')
            audioRun = audio.run(context, {
              ...events,
              /** Preserve the audio executor's transfer metrics for the fallback. */
              onProgress: ({ progress, ...event }) =>
                events.onProgress({
                  ...event,
                  progress: {
                    ...progress,
                    stage: 'downloading-source',
                    indeterminate: progress.percent === null
                  }
                })
            })
            return
          } catch (audioError) {
            const stderr = sanitizeOutput(
              audioError instanceof Error ? audioError.message : String(audioError)
            )
            events.onFinish({
              ...identity,
              result: { type: 'error', error: classify({ stderr, exitCode: 1 }), exitCode: 1 },
              closedAt: Date.now(),
              stdoutTail: '',
              stderrTail: stderr
            })
            return
          }
        }
        events.onFinish({
          ...identity,
          result: controller.signal.aborted
            ? { type: 'cancelled' }
            : {
                type: 'error',
                error: {
                  ...classified,
                  retryable: busy || (code !== 'noCaptions' && classified.retryable)
                },
                exitCode: 1
              },
          closedAt: Date.now(),
          stdoutTail: '',
          stderrTail: controller.signal.aborted ? '' : message
        })
      }
    })()
    /** Stop the caption fetch or the active fallback and wait for its cleanup. */
    const stop = async (method: 'cancel' | 'pause', timeout?: number): Promise<void> => {
      controller.abort()
      await done
      if (method === 'cancel') {
        await audioRun?.cancel(timeout)
      } else {
        await audioRun?.pause()
      }
    }
    return { cancel: (timeout) => stop('cancel', timeout), pause: () => stop('pause') }
  }
}
