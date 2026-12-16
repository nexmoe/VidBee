import { execFile, spawn } from 'node:child_process'
import { lstat, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import * as A from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import * as Stream from 'effect/Stream'
import { PartyFailure } from '../../../shared/Parties.model'
import { parsePartyPost } from '../../../shared/PartySourceUrls.model'
import { type CollectionJob, SocialEvent } from '../parties/PartyCollection.model'
import { namedStamp, physicalStamp } from '../parties/PartyFilesNode'

interface ReaderConfiguration {
  readonly program: string
  readonly controller: string
  readonly destination: string
  readonly gallery?: string
  readonly video?: string
  readonly browser?: string
  readonly cookies?: string
}

const decode = S.decodeUnknownSync(S.fromJsonString(SocialEvent))
const unavailable = () => PartyFailure.make({ code: 'unavailable' })
const maxLine = 1024 * 1024

const videoFields = S.decodeUnknownSync(
  S.fromJsonString(
    S.Struct({
      kind: S.Literal('video-publication'),
      site: S.Literals(['facebook', 'tiktok']),
      id: S.String.check(S.isPattern(/^\d{1,32}$/)),
      description: S.optionalKey(S.String),
      tags: S.optionalKey(S.Array(S.String)),
      timestamp: S.optionalKey(S.Finite),
      comment_count: S.optionalKey(S.Int),
      uploader_id: S.optionalKey(S.String),
      uploader: S.optionalKey(S.String)
    })
  )
)
const embeddingResult = S.decodeUnknownSync(
  S.fromJsonString(
    S.Struct({
      embedding: S.Literals(['quicktime', 'xmp', 'sidecar', 'failed'])
    })
  )
)

/** Prepare only a direct publication already matched to the final yt-dlp file. */
export async function prepareVideoPublication(
  member: { readonly path: string; readonly metadata: string },
  url: string,
  started: number,
  signal: AbortSignal,
  config: Pick<ReaderConfiguration, 'program' | 'controller'>
) {
  const fields = videoFields(member.metadata)
  const source = parsePartyPost(url)
  if (
    !source ||
    source.site !== fields.site ||
    source.post !== (fields.site === 'facebook' ? `reel:${fields.id}` : fields.id) ||
    !(isAbsolute(member.path) && isAbsolute(config.controller)) ||
    (await realpath(member.path)) !== member.path
  ) {
    throw unavailable()
  }
  const details = await lstat(member.path, { bigint: true })
  const stamp = physicalStamp(details)
  if (!stamp || details.size < 1n || details.nlink !== 1n) {
    throw unavailable()
  }
  const caption = fields.description ?? ''
  const tokens: string[] = caption.match(/(?<![\p{L}\p{N}_])#[\p{L}\p{N}_]+/gu) ?? []
  for (const raw of fields.tags ?? []) {
    const token = `#${raw.replace(/^#/, '')}`
    if (/^#[\p{L}\p{N}_]+$/u.test(token) && !tokens.includes(token)) {
      tokens.push(token)
    }
  }
  const author = fields.site === 'tiktok' ? (fields.uploader ?? source.author) : undefined
  const post = { site: source.site, page: source.url, post: source.post, member: fields.id }
  const metadata = {
    ...post,
    nativePost: fields.id,
    ordinal: 1,
    expected: 1,
    publishedAt:
      fields.timestamp && fields.timestamp > 0 ? Math.trunc(fields.timestamp * 1000) : null,
    author: {
      handle: author ?? null,
      native:
        fields.uploader_id && /^[a-zA-Z0-9_-]{1,192}$/.test(fields.uploader_id)
          ? fields.uploader_id
          : null
    },
    caption,
    hashtags: A.dedupe(tokens),
    commentCount: fields.comment_count ?? null,
    coauthors: [],
    postTags: [],
    fileTags: []
  }
  // Avoid rewriting a skipped existing file. Unknown birth times are read-only.
  const fresh = details.birthtimeMs > 0n && details.birthtimeMs >= BigInt(started)
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        config.program,
        ['-I', '-B', config.controller, '--publication'],
        {
          env: readerEnvironment(),
          encoding: 'utf8',
          maxBuffer: 4096,
          windowsHide: true,
          signal,
          timeout: 120_000
        },
        (error, text) => (error ? reject(error) : resolve(text))
      )
      child.stdin?.on('error', reject)
      child.stdin?.end(`${JSON.stringify({ post, path: member.path, stamp, fresh })}\n`)
    })
    return JSON.stringify({ ...metadata, ...embeddingResult(stdout) })
  } catch {
    return JSON.stringify({ ...metadata, embedding: 'failed' })
  }
}

// The controller gets no application credentials or agent environment. Browser
// selection comes only from the app's explicitly configured downloader settings.
function readerEnvironment() {
  const env: NodeJS.ProcessEnv = {}
  for (const key of [
    'PATH',
    'HOME',
    'LANG',
    'LC_ALL',
    'TMPDIR',
    'TEMP',
    'TMP',
    'USER',
    'USERPROFILE',
    'SystemRoot',
    'LOCALAPPDATA',
    'APPDATA',
    'XDG_RUNTIME_DIR',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'DBUS_SESSION_BUS_ADDRESS',
    'DISPLAY',
    'WAYLAND_DISPLAY',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'VIDBEE_EXIFTOOL',
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NO_PROXY',
    'https_proxy',
    'http_proxy',
    'no_proxy'
  ]) {
    const value = process.env[key]
    if (value !== undefined) {
      env[key] = value
    }
  }
  return env
}

function launch(job: CollectionJob, config: ReaderConfiguration) {
  const { program, controller, ...options } = config
  if (!(isAbsolute(options.destination) && isAbsolute(controller))) {
    throw unavailable()
  }
  const request = JSON.stringify({
    ...options,
    site: job.site,
    handle: job.handle,
    listing: job.listing,
    posts: job.posts
  })
  if (Buffer.byteLength(request) >= maxLine) {
    throw unavailable()
  }
  const folder = join(options.destination, job.site)
  const child = spawn(program, ['-I', '-B', controller], {
    env: readerEnvironment(),
    stdio: ['pipe', 'pipe', 'ignore'],
    detached: process.platform !== 'win32',
    windowsHide: true
  })
  let closed = false
  const exit = new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null))
    child.once('close', (code) => {
      closed = true
      resolve(code)
    })
  })
  child.stdin.on('error', () => undefined)
  child.stdin.end(`${request}\n`)
  const iterator = child.stdout.setEncoding('utf8')[Symbol.asyncIterator]()
  let pending = ''
  const next = async (): Promise<SocialEvent> => {
    while (true) {
      const stop = pending.indexOf('\n')
      if (stop > maxLine || (stop < 0 && pending.length > maxLine)) {
        throw unavailable()
      }
      if (stop < 0) {
        const part = await iterator.next()
        if (part.done || typeof part.value !== 'string') {
          throw unavailable()
        }
        pending += part.value
        continue
      }
      const message = decode(pending.slice(0, stop))
      pending = pending.slice(stop + 1)
      if (
        message.type === 'member' &&
        (message.metadata.site !== job.site ||
          dirname(message.path) !== folder ||
          (await realpath(message.path)) !== message.path ||
          (await namedStamp(message.path)) !== message.stamp)
      ) {
        throw unavailable()
      }
      if (message.type === 'end') {
        if (pending.length || !(await iterator.next()).done) {
          throw unavailable()
        }
        if ((await exit) !== 0 && message.status === 'observed') {
          throw unavailable()
        }
      }
      return message
    }
  }
  const close = async () => {
    if (closed || child.pid === undefined) {
      return
    }
    const pid = child.pid
    // A paused async iterator can keep the pipe open after the process exits.
    // Release both descriptors, including when cancellation interrupts next().
    child.stdin.destroy()
    child.stdout.destroy()
    if (process.platform === 'win32') {
      await new Promise<void>((resolve) =>
        execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () =>
          resolve()
        )
      )
      if (!closed) {
        child.kill()
      }
    } else {
      const stop = (signal: NodeJS.Signals) => {
        try {
          process.kill(-pid, signal)
        } catch {
          /* Already exited. */
        }
      }
      stop('SIGTERM')
      const timer = setTimeout(() => stop('SIGKILL'), 1500)
      try {
        await exit
      } finally {
        clearTimeout(timer)
      }
    }
    await exit
  }
  return { next, close }
}

/** Pull one bounded, decoded event at a time. Closing the stream interrupts a pending read. */
export const readCollection = (job: CollectionJob, configuration: () => ReaderConfiguration) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const child = yield* Effect.acquireRelease(
        Effect.try({ try: () => launch(job, configuration()), catch: unavailable }),
        (worker) => Effect.promise(worker.close)
      )
      return Stream.fromEffectRepeat(
        Effect.tryPromise({ try: child.next, catch: unavailable })
      ).pipe(Stream.takeUntil((event) => event.type === 'end'))
    })
  )
