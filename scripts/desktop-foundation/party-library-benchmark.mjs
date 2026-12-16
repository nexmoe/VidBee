// Run from the repository root with node --import tsx scripts/desktop-foundation/party-library-benchmark.mjs.
// Only the disposable fixture uses bulk SQL. Requests below call the same store and worker as the desktop.
import assert from 'node:assert/strict'
import { closeSync, ftruncateSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { setImmediate as yieldToLoop, setTimeout as wait } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { build } from 'esbuild'
import { MemoryPersistAdapter, TaskQueueAPI } from '../../packages/task-queue-legacy/src/index.ts'
import { makePartyChanges, partyChangeWorkerPath } from '../../apps/desktop/src/main/lib/legacy/PartyChanges.driver.ts'
import { makePartyStorage } from '../../apps/desktop/src/main/lib/legacy/PartyStorage.driver.ts'
import { makePartyFilesWithWorker, partyFilesWorkerPath } from '../../apps/desktop/src/main/lib/parties/PartyFiles.driver.ts'
import { makePartyServices } from '../../apps/desktop/src/main/lib/parties/PartyServices.ts'

const dir = mkdtempSync(join(tmpdir(), 'vidbee-parties-measure-'))
const storage = makePartyStorage(dir)
const files = makePartyFilesWithWorker(() => new Worker(partyFilesWorkerPath(dir), { execArgv: [] }))
const run = (effect) => Effect.runPromise(effect)
const partyId = 'northline'
const rows = 100000
const associations = 250000
const hotSources = 10000
const mappedPosts = 100000
const pageSize = 48
const reads = 30
const videoSize = 256 * 1024 * 1024
const client = 1
const report = {
  node: process.version,
  cpu: cpus()[0]?.model,
  rows, associations, hotSources, mappedPosts, pageSize, reads, videoSize,
  measurements: {}
}
const ms = n => Math.round(n * 100) / 100
const delay = monitorEventLoopDelay({ resolution: 1 })
const delays = () => ({
  p95Ms: ms(delay.percentile(95) / 1e6), maxMs: ms(delay.max / 1e6)
})
const timed = async (label, op, n = reads) => {
  console.error("Measuring", label)
  const times = []
  let maxBytes = 0
  for (let i = 0; i < n; i++) {
    await yieldToLoop()
    const start = performance.now()
    const page = await op()
    const bytes = Buffer.byteLength(JSON.stringify(page))
    times.push(performance.now() - start)
    maxBytes = Math.max(maxBytes, bytes)
    assert.ok(bytes <= 256 * 1024)
    if (page.rows) assert.ok(page.rows.length <= 100)
  }
  times.sort((a,b) => a-b)
  report.measurements[label] = {
    n, medianMs: ms(times[Math.floor(n / 2)]), p95Ms: ms(times[Math.ceil(n * .95) - 1]),
    maxMs: ms(times.at(-1)), maxBytes
  }
}

// Linux counts reads even when every page comes from the filesystem cache.
// The two reads of /proc/self/io itself add a small amount of noise.
const measurePager = async (app, gallery) => {
  const counters = () => {
    const io = readFileSync('/proc/self/io', 'utf8')
    return {
      bytes: Number(/^rchar: (\d+)/m.exec(io)[1]),
      calls: Number(/^syscr: (\d+)/m.exec(io)[1])
    }
  }
  const visit = async () => {
    const directory = await run(app.directory.find(client, { search: '', limit: pageSize }))
    const header = await run(app.directory.get(partyId))
    const profiles = await run(app.directory.profiles(client, { partyId, limit: pageSize }))
    const page = await gallery()
    assert.equal(directory.rows[0].items, rows)
    assert.equal(header.mapped, mappedPosts)
    assert.equal(profiles.rows[0].files, rows)
    assert.equal(page.rows.length, pageSize)
    // The continuation token changes on every request, even for identical rows.
    return JSON.stringify([directory, header, profiles, { ...page, next: Boolean(page.next) }])
  }
  const active = await run(app.db.number('SELECT cache_size n FROM pragma_cache_size'))
  assert.equal(active, -20480)
  const expected = await visit()
  report.pager = []
  for (const cache of [-16000, active, -16000, active]) {
    await run(app.db.exec('PRAGMA main.cache_size=' + cache))
    for (let i = 0; i < 4; i++) assert.equal(await visit(), expected)
    const before = counters()
    const start = performance.now()
    for (let i = 0; i < reads; i++) assert.equal(await visit(), expected)
    const elapsed = performance.now() - start
    const after = counters()
    report.pager.push({
      targetKiB: -cache, visits: reads, meanMs: ms(elapsed / reads),
      readCallsPerVisit: ms((after.calls - before.calls) / reads),
      logicalKiBPerVisit: ms((after.bytes - before.bytes) / reads / 1024)
    })
  }
}

// Real queue and asynchronous file I/O. A deterministic producer supplies the bytes
// instead of reaching a live site. Track the gaps between accepted chunks.
const download = async (label, during, interval = 1) => {
  const filePath = join(dir, label + '.bin')
  const bytes = Buffer.alloc(256 * 1024, 42)
  const chunks = 256
  const duration = []
  const started = Promise.withResolvers()
  const ended = Promise.withResolvers()
  const transfer = async (context, events) => {
    const handle = await open(filePath, 'wx')
    try {
      let last = performance.now()
      for (let i = 0; i < chunks; i++) {
        await handle.writeFile(bytes)
        if (i === 0) started.resolve()
        await wait(interval)
        const now = performance.now()
        duration.push(now - last)
        last = now
      }
    } finally {
      await handle.close()
    }
    events.onFinish({
      taskId: context.taskId, attemptId: context.attemptId, stdoutTail: '', stderrTail: '',
      closedAt: Date.now(), result: { type: 'success',
        output: {filePath, size: chunks * bytes.length, durationMs: null, sha256: null} }
    })
  }
  const queue = new TaskQueueAPI({
    persist: new MemoryPersistAdapter(),
    executor: {
      run(context, events) {
        transfer(context, events).catch(error => { started.reject(error); ended.reject(error) })
        return { cancel: async () => {}, pause: async () => {} }
      }
    }
  })
  const unsubscribe = queue.subscribe(event => {
    if (event.type !== 'snapshot-changed') return
    if (event.task.status === 'completed') ended.resolve()
    if (event.task.status === 'failed') ended.reject(new Error('Transfer failed'))
  })
  try {
    await queue.start()
    const { id } = await queue.add({ input: { kind: 'video', url: 'https://fixture.invalid/transfer' } })
    await started.promise
    delay.reset()
    await wait(5)
    await Promise.all([during(), ended.promise])
    await wait(5)
    assert.equal(queue.get(id).status, 'completed')
    assert.equal((await stat(filePath)).size, chunks * bytes.length)
    duration.sort((a,b) => a-b)
    report[label] = { status: 'completed', bytes: chunks * bytes.length, chunks, interval,
      p95GapMs: ms(duration[Math.ceil(chunks * .95)-1]), maxGapMs: ms(duration.at(-1)),
      eventLoop: delays() }
  } finally {
    unsubscribe()
    await queue.stop()
  }
}

// Observe the real worker boundary without delaying a read. Submit the review
// while the fourth background chunk is in flight, after worker startup.
const measurePriority = async (video, stamp, expected) => {
  const review = join(dir, 'review.jpg')
  const fd = openSync(review, 'wx')
  try { ftruncateSync(fd, 64 * 1024) } finally { closeSync(fd) }
  const commands = []
  const started = Promise.withResolvers()
  const cancelling = Promise.withResolvers()
  let stopping = false
  const reader = makePartyFilesWithWorker(() => {
    const worker = new Worker(partyFilesWorkerPath(dir), { execArgv: [] })
    worker.on('message', () => { commands.at(-1).answered = performance.now() })
    const post = worker.postMessage.bind(worker)
    worker.postMessage = command => {
      const entry = { kind: command.kind, id: command.id, path: command.path, sent: performance.now() }
      commands.push(entry)
      post(command)
      if (commands.length === 4) started.resolve(entry)
      if (stopping && command.kind === 'chunk') cancelling.resolve(entry)
    }
    return worker
  })
  try {
    const reviewStamp = await run(reader.inspect(review))
    const background = run(reader.verify(video, stamp, false))
    const active = await Promise.race([started.promise, background.then(() => null)])
    assert(active, 'Background finished before the fourth chunk')
    const requested = performance.now()
    assert.equal((await run(reader.verify(review, reviewStamp, true))).length, 64)
    const reviewed = performance.now()
    assert.equal(await background, expected)
    assert.equal(active.path, video)
    assert(active.answered >= requested)
    assert.equal(commands[4].path, review)
    assert.equal(commands[5].id, active.id)
    // Switching files releases the first handle and restarts the original hash.
    const readCount = commands.filter(command => command.path === video).length
    const chunkBytes = 1024 * 1024
    assert.equal(readCount, 4 + videoSize / chunkBytes)
    const beforeCancel = commands.length
    stopping = true
    const cancelled = run(Effect.flip(reader.verify(video, stamp, false)))
    const pending = await Promise.race([cancelling.promise, cancelled.then(() => null)])
    assert(pending, 'Reader finished before cancellation')
    const stopAt = performance.now()
    const stopped = reader.stop()
    assert.equal((await cancelled).code, 'cancelled')
    await stopped
    assert.deepEqual(commands.slice(beforeCancel).map(c => c.kind), ['chunk', 'stop'])
    assert(pending.answered >= stopAt)
    report.verification = {
      chunkBytes, backgroundBytesIncludingRestart: readCount * chunkBytes, reviewBytes: 64 * 1024,
      inFlightWaitMs: ms(active.answered - requested),
      reviewDispatchMs: ms(commands[4].sent - requested), reviewCompleteMs: ms(reviewed - requested),
      cancelInFlightWaitMs: ms(pending.answered - stopAt), shutdownMs: ms(performance.now() - stopAt)
    }
  } finally {
    await reader.stop()
  }
}

const seed = db => db.write(Effect.gen(function* () {
  yield* db.exec("INSERT INTO party VALUES('northline','Northline','collective','001')")
  yield* db.exec("INSERT INTO account(id,site,handle,url) VALUES('x','x','northline','https://x.com/northline')")
  yield* db.exec("INSERT INTO claim VALUES('x','northline')")
  yield* db.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<?)
    INSERT INTO content(id,kind,sha)
    SELECT printf('%08d',i),CASE WHEN i%10=0 THEN 'video' ELSE 'image' END,printf('%064x',i) FROM n`, rows)
  yield* db.exec(`INSERT INTO occurrence(id,item_id,path,stamp,saved)
    SELECT id,id,'/synthetic/'||id||'.jpg','fixture',1000 FROM content`)
  yield* db.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<?)
    INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
    SELECT printf('%08d',i),printf('%08d',CASE WHEN i<=? THEN ? ELSE 1+(i-?-1)%(?-1) END),
      'x','x','posts',printf('post%d',i),'1',printf('task%d',i),'listing','supported' FROM n`,
    associations, hotSources, rows, hotSources, rows)
  yield* db.exec(`INSERT INTO appearance SELECT 'northline',id,'appears' FROM content WHERE id<='00030000'`)
  // A sparse set of incomplete posts exercises the missing-only seek even
  // when the matching rows are far apart in the complete map.
  yield* db.exec(`INSERT INTO mapped_post(id,observed_id,listing,post,url,expected)
    SELECT id,'x','posts',post,'https://x.com/northline/status/'||id,1+(CAST(id AS INTEGER)%1000=0)
    FROM observation WHERE id<=printf('%08d',?)`, mappedPosts)
  yield* db.advance()
}))

try {
  const initial = await run(storage.open)
  await run(seed(initial))
  storage.close()
  const openedAt = performance.now()
  const db = await run(storage.open)
  const app = makePartyServices({ db, storage, files, liveTask: () => false })
  const gallery = (input = {}, view = 'library') => run(app.library.gallery(client, { partyId, limit: pageSize, ...input }, view))
  const first = await gallery()
  report.reopenFirstMs = ms(performance.now() - openedAt)
  assert.equal(first.rows.length, pageSize)
  assert.equal(first.total, rows)
  assert.equal(first.rows[0].sourceCount, hotSources)
  assert.equal(first.rows[0].id, '00100000')
  assert.equal(first.rows[0].sources.length, 1)
  const more = await gallery({ cursor: first.next })
  assert.equal(more.rows[0].id, '00099952')
  const plan = S.Struct({ detail: S.String })
  report.plan = (await run(db.rows(plan, `EXPLAIN QUERY PLAN SELECT item_id FROM gallery
    WHERE party_id='northline' AND excluded=0 AND (saved,item_id)<(1000,'00000049')
    ORDER BY saved DESC,item_id DESC LIMIT 48`))).map(row => row.detail)
  assert.ok(report.plan.some(step => step.includes('gallery_page')))
  const mapped = (input = {}) => run(app.library.mapped(client, { partyId, limit: pageSize, ...input }))
  const missing = () => mapped({ missing: true })
  assert.equal((await mapped()).total, mappedPosts)
  const sparse = await missing()
  assert.equal(sparse.total, mappedPosts / 1000)
  assert.equal(sparse.rows.length, pageSize)
  assert.equal(sparse.rows[0].coverage, 'partial')
  assert.equal((await mapped({ missing: true, cursor: sparse.next })).rows[0].id, '00049000')
  report.missingPlan = (await run(db.rows(plan, `EXPLAIN QUERY PLAN SELECT mapped_id FROM mapped_page
    WHERE party_id='northline' AND account_id='' AND coverage<>'saved' AND mapped_id>'00048000'
    ORDER BY mapped_id LIMIT 48`))).map(row => row.detail)
  assert.ok(report.missingPlan.some(step => step.includes('mapped_incomplete')))
  const details = () => run(app.library.details(client, { partyId, itemId: '00100000', section: 'sources', limit: 100 }))
  const hot = await details()
  assert.equal(hot.total, hotSources)
  assert.equal(hot.rows.length, 100)
  // Issue a real session cursor for the boundary before the last 48 tied rows. Avoid OFFSET in the measured SQL.
  const deepCursor = async () => {
    const page = await run(app.session.page(client, 'library', { partyId, limit: 1 }, await run(db.metadata),
      rows, () => Effect.succeed(['00000049', '00000048']), id => ({ id, rank: 1000 })))
    const last = await gallery({ cursor: page.next })
    assert.equal(last.rows.length, 48)
    assert.equal(last.rows.at(-1).id, '00000001')
    assert.equal(last.next, null)
    return page.next
  }
  const deep = await deepCursor()
  if (process.argv.includes('--pager')) await measurePager(app, gallery)
  delay.enable()
  await timed('first', () => gallery())
  await timed('deep', () => gallery({ cursor: deep }))
  await timed('hotDetail', details)
  await timed('confirmed', () => gallery({ confirmed: true }))
  await timed('appearances', () => gallery({ verdict: 'unjudged' }, 'appearances'))
  await timed('header', () => run(app.directory.get(partyId)))
  await timed('profile', () => run(app.directory.profiles(client, { partyId })))
  await timed('account', () => gallery({ accountId: 'x' }))
  await timed('mapped', mapped)
  await timed('missing', missing)
  await run(db.write(db.exec("INSERT INTO ignored VALUES(printf('%064x',-1))").pipe(Effect.andThen(db.advance()))))
  assert.equal((await run(Effect.flip(app.library.gallery(client, {partyId, cursor:deep}, 'library')))).code, 'staleCursor')
  const guarded = await deepCursor()
  await timed('ignoredDeep', () => gallery({ cursor: guarded }))
  report.browseDelay = delays()
  await build({
    entryPoints: ['apps/desktop/src/main/lib/parties/PartyFilesWorker.entry.ts'],
    outfile: partyFilesWorkerPath(dir), platform: 'node', format: 'cjs', bundle: true
  })
  await build({
    entryPoints: ['apps/desktop/src/main/lib/legacy/PartyChangeWorker.entry.ts'],
    outfile: partyChangeWorkerPath(dir), platform: 'node', format: 'cjs', bundle: true,
    plugins: [{ name: 'resolve-native-module', setup(builder) {
      builder.onResolve({filter: /^better-sqlite3$/}, () => ({
        path: createRequire(import.meta.url).resolve('better-sqlite3'), external: true
      }))
    } }]
  })
  const changes = makePartyChanges(dir, partyChangeWorkerPath(dir))
  const video = join(dir, 'large-video.mp4')
  const fd = openSync(video, 'wx')
  try { ftruncateSync(fd, videoSize) } finally { closeSync(fd) }
  const stamp = await run(files.inspect(video))
  let videoHash
  await download('download', async () => {
    const hashing = run(files.verify(video, stamp, false))
    await timed('withReader', () => gallery())
    videoHash = await hashing
    assert.equal(videoHash.length, 64)
  })
  const receiver = await run(app.directory.create({ name: 'Destination',kind:'organization',requestId:'transfer' }))
  const draft = { partyId: receiver.id, action: 'transfer', accountId:'x' }
  await download('duringTransfer', async () => {
    const previewAt = performance.now()
    const preview = await run(app.directory.preview(client, draft, changes.prepare))
    assert.equal(preview.files, rows)
    assert.equal(preview.lost, 70000)
    assert.equal(preview.retainedByAppearance, 30000)
    assert.equal(preview.gained, rows)
    const applyingAt = performance.now()
    const heartbeat = wait(1).then(() => performance.now() - applyingAt)
    const result = await run(app.directory.apply(client, preview.token, changes.commit))
    const doneAt = performance.now()
    const tick = await heartbeat
    assert.ok(tick < doneAt - applyingAt, 'The caller did not yield during the account move')
    assert.deepEqual(await run(app.directory.apply(client, preview.token, changes.commit)), result)
    report.reassignment = { previewMs: ms(applyingAt-previewAt), applyMs: ms(doneAt-applyingAt), heartbeatMs: ms(tick) }
  }, 10)
  const stale = await run(Effect.flip(changes.commit(draft, 0)))
  assert.equal(stale.code, 'stalePreview')
  assert.equal((await gallery()).total, 30000)
  assert.equal((await gallery({partyId:receiver.id})).total, rows)
  assert.equal((await mapped()).total, 0)
  assert.equal((await mapped({partyId:receiver.id})).total, mappedPosts)
  await files.stop()
  await measurePriority(video, stamp, videoHash)
  report.maxRssKiB = process.resourceUsage().maxRSS
  console.log(JSON.stringify(report, null, 2))
} finally {
  delay.disable()
  await files.stop()
  storage.close()
  rmSync(dir, { recursive: true, force: true })
}
