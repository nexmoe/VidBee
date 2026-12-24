import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { availableParallelism, cpus, loadavg, release, totalmem } from 'node:os'
import path from 'node:path'
import { monitorEventLoopDelay, performance, PerformanceObserver } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { crc32 } from 'node:zlib'

// Run inside the launcher's private mount namespace. Put the media on its
// disposable tmpfs and keep SQLite on the same volume as the synthetic profiles.
async function seed() {
  const root = process.cwd()
  assert.equal(path.basename(root), 'measure')
  assert(path.basename(path.dirname(root)).startsWith('foundation-parties-'))
  assert.equal(realpathSync(root), root)
  assert(!existsSync(path.join(root, 'userdata', 'parties.db')))
  assert.equal(realpathSync('userdata'), path.join(root, 'userdata'))
  assert.equal(process.argv[2], '--synthetic')
  const { DatabaseSync } = await import('node:sqlite')
  const { tsImport } = await import('tsx/esm/api')
  const schema = await tsImport('../../apps/desktop/src/main/lib/parties/PartySchema.ts', import.meta.url)
  const { initialSchema, secondSchema, thirdSchema, rebuildAccounts, rebuildDirty } = schema
  const { physicalStamp } = await tsImport('../../apps/desktop/src/main/lib/parties/PartyFilesNode.ts', import.meta.url)
  const media = mkdtempSync('/tmp/party-stills-')
  const sample = readFileSync('../main/media/A-stage.png')
  assert.equal(sample.subarray(-8, -4).toString(), 'IEND')
  // A valid PNG text chunk gives every still its own exact byte identity.
  const png = (id) => {
    const data = Buffer.from('tEXtComment\0' + id)
    const chunk = Buffer.alloc(8 + data.length)
    chunk.writeUInt32BE(data.length - 4)
    data.copy(chunk, 4)
    chunk.writeUInt32BE(crc32(data), 4 + data.length)
    return Buffer.concat([sample.subarray(0, -12), chunk, sample.subarray(-12)])
  }
  const db = new DatabaseSync('userdata/parties.db')
  try {
    db.exec('PRAGMA foreign_keys=ON; BEGIN')
    for (const ddl of [...initialSchema, ...secondSchema, ...thirdSchema]) db.exec(ddl)
    db.exec(`
      INSERT INTO party VALUES('large','Northline Archive','collective','perf');
      INSERT INTO account(id,site,handle,url) VALUES('project','x','archive','https://x.com/archive');
      INSERT INTO claim VALUES('project','large');
    `)
    const content = db.prepare("INSERT INTO content(id,sha,kind) VALUES(?,?,'image')")
    const location = db.prepare("INSERT INTO occurrence(id,item_id,path,stamp,saved) VALUES(?,?,?,?,1234)")
    for (let n = 1; n <= 100000; n++) {
      const id = String(n).padStart(8, '0')
      const name = path.join(media, id + '.png')
      const data = png(id)
      writeFileSync(name, data, { flag: 'wx', mode: 0o600 })
      content.run(id, createHash('sha256').update(data).digest('hex'))
      location.run(id, id, name, physicalStamp(statSync(name, { bigint: true })))
    }
    db.exec(`
      WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<250000)
      INSERT INTO observation(id,occurrence_id,observed_id,account_id,listing,post,member,task_id,reason,state)
        SELECT printf('%08d',i),printf('%08d',CASE WHEN i<=10000 THEN 100000 ELSE 1+(i-10001)%99999 END),
          'project','project','posts',printf('post%d',i),'1',printf('task%d',i),'listing-discovery:task-output','supported' FROM n;
      INSERT INTO appearance SELECT 'large',id,'appears' FROM content WHERE id<='00030000';
    `)
    db.exec(rebuildAccounts)
    // The current projection also reads manual links, a table that these early schemas do not have yet.
    db.exec('CREATE TEMP TABLE party_item(party_id TEXT, item_id TEXT)')
    db.exec(rebuildDirty)
    db.exec('DROP TABLE temp.party_item')
    db.exec('DELETE FROM dirty; UPDATE library SET revision=1')
    // Preserve the legacy v3/v4 seeds for reproducing earlier measurements.
    const version = process.argv[3] === '--schema-current' ? schema.schemaVersion :
      process.argv[3] === '--schema-v4' ? 4 : 3
    if (version >= 4) {
      assert(Array.isArray(schema.fourthSchema))
      for (const ddl of schema.fourthSchema) db.exec(ddl)
    }
    if (version >= 5) {
      assert(Array.isArray(schema.fifthSchema))
      for (const ddl of schema.fifthSchema) db.exec(ddl)
    }
    if (version >= 6) {
      assert(Array.isArray(schema.sixthSchema))
      for (const ddl of schema.sixthSchema) db.exec(ddl)
    }
    if (version >= 7) {
      assert(Array.isArray(schema.seventhSchema))
      for (const ddl of schema.seventhSchema) db.exec(ddl)
    }
    if (version >= 8) {
      assert(Array.isArray(schema.eighthSchema))
      for (const ddl of schema.eighthSchema) db.exec(ddl)
    }
    if (version >= 9) {
      assert(Array.isArray(schema.ninthSchema))
      for (const ddl of schema.ninthSchema) db.exec(ddl)
    }
    if (version >= 10) {
      assert(Array.isArray(schema.tenthSchema))
      for (const ddl of schema.tenthSchema) db.exec(ddl)
    }
    if (version >= 11) {
      assert(Array.isArray(schema.eleventhSchema))
      for (const ddl of schema.eleventhSchema) db.exec(ddl)
    }
    if (version >= 12) {
      assert(Array.isArray(schema.twelfthSchema))
      for (const ddl of schema.twelfthSchema) db.exec(ddl)
    }
    if (version >= 13) {
      assert(Array.isArray(schema.thirteenthSchema))
      for (const ddl of schema.thirteenthSchema) db.exec(ddl)
    }
    if (version >= 14) {
      assert(Array.isArray(schema.fourteenthSchema))
      for (const ddl of schema.fourteenthSchema) db.exec(ddl)
    }
    db.exec('COMMIT')
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, version)
    assert.equal(db.prepare('SELECT count(*) n FROM gallery').get().n, 100000)
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
  mkdirSync('userdata/party-recovery', { mode: 0o700 })
  writeFileSync('userdata/party-recovery/generation', '0', { flag: 'wx', mode: 0o600 })
}

// This function also runs in Electron main via the authenticated inspector.
// Record elapsed time since arming each timer to identify which activity
// overlapped the delay. One blocked timer contributes one observed interval.
export function startHeartbeat(clock, intervalMs, diagnostic) {
  const ticks = []
  let timeout
  const arm = () => {
    const before = diagnostic?.sample()
    const due = clock() + intervalMs
    timeout = setTimeout(() => {
      const at = clock()
      const tick = { due, at, lateMs: Math.max(0, at - due) }
      if (diagnostic && tick.lateMs >= diagnostic.thresholdMs) {
        // Count CPU time and I/O only during the affected timer interval.
        const after = diagnostic.sample()
        tick.interval = Object.fromEntries(Object.keys(before).map(key => [key, after[key] - before[key]]))
      }
      ticks.push(tick)
      arm()
    }, intervalMs)
    timeout.unref()
  }
  arm()
  return () => {
    clearTimeout(timeout)
    return ticks
  }
}

const wallTime = () => performance.timeOrigin + performance.now()
const heartbeatMs = 10
const stallMs = 50

function statistics(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return {
    median: sorted[Math.floor(sorted.length / 2)] ?? null,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null,
    maximum: sorted.at(-1) ?? null
  }
}

export function heartbeatEvidence(ticks, phases) {
  const summaries = phases.map(phase => {
    const values = ticks.filter(tick => tick.at >= phase.start && tick.at < phase.end)
      .map(tick => tick.lateMs)
    return { ...phase, ticks: values.length, ...statistics(values) }
  })
  const stalls = ticks.filter(tick => tick.lateMs >= stallMs).map(tick => ({
    ...tick,
    overlappingPhases: phases.filter(phase => tick.due < phase.end && tick.at >= phase.start)
      .map(phase => phase.name)
  }))
  return { ticks: ticks.length, ...statistics(ticks.map(tick => tick.lateMs)), phases: summaries, stalls }
}

// Runs in the main inspector. A request that arrives during a GC checkpoint
// can still have its transient listeners at the instant Chromium counts them.
// Wait for a new poll unconditionally, without looking at any counter.
export function statusProbe(clock) {
  const ticks = []
  let pending
  return {
    ticks,
    record() {
      const at = clock()
      ticks.push(at)
      pending?.(at)
    },
    next() {
      if (pending) throw Error('Already waiting for a status request')
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending = undefined
          reject(Error('No Parties.Status request during disposal'))
        }, 3000)
        pending = at => {
          clearTimeout(timer)
          pending = undefined
          resolve(at)
        }
      })
    }
  }
}

function mainProbe(makeHeartbeat, intervalMs, thresholdMs, makeStatusProbe) {
  const { monitorEventLoopDelay, performance, PerformanceObserver } = process.mainModule.require('node:perf_hooks')
  const clock = () => performance.timeOrigin + performance.now()
  const startedAt = clock()
  const status = makeStatusProbe(clock)
  globalThis.__partyObserver.statusProbe = status
  const histogram = monitorEventLoopDelay({ resolution: 1 })
  const sample = () => {
    const thread = process.threadCpuUsage?.()
    const { majorPageFault, minorPageFault, fsRead, fsWrite } = process.resourceUsage()
    return {
      majorPageFault, minorPageFault, fsRead, fsWrite,
      ...(thread && { mainThreadCpuMs: (thread.user + thread.system) / 1000 })
    }
  }
  const stop = makeHeartbeat(clock, intervalMs, { sample, thresholdMs })
  const memory = []
  const recordMemory = reason => memory.push({ at: clock(), reason, ...process.memoryUsage() })
  recordMemory('initial')
  const memoryTimer = setInterval(() => recordMemory('periodic'), 1000)
  memoryTimer.unref()
  const gc = []
  const record = entries => {
    for (const entry of entries) {
      gc.push({ start: performance.timeOrigin + entry.startTime, durationMs: entry.duration, ...entry.detail })
      if (entry.duration >= thresholdMs) recordMemory('after long GC')
    }
  }
  const observer = new PerformanceObserver(list => record(list.getEntries()))
  observer.observe({ entryTypes: ['gc'] })
  const { webContents } = process.mainModule.require('electron')
  const rendererPids = [...new Set(webContents.getAllWebContents()
    .filter(contents => contents.getURL().startsWith('vidbee://renderer/index.html'))
    .map(contents => contents.getOSProcessId()))]
  globalThis.__partyMeasureFinish = () => {
    const ticks = stop()
    clearInterval(memoryTimer)
    recordMemory('final')
    histogram.disable()
    record(observer.takeRecords())
    observer.disconnect()
    delete globalThis.__partyObserver.statusProbe
    delete globalThis.__partyMeasureFinish
    return {
      ticks, gc, memory, statusTicks: status.ticks, startedAt, endedAt: clock(), uptimeSeconds: process.uptime(),
      histogram: {
        resolutionMs: 1, count: histogram.count,
        p95: histogram.percentile(95) / 1e6, maximum: histogram.max / 1e6
      }
    }
  }
  return { enabled: histogram.enable(), startedAt, rendererPids, versions: process.versions }
}

async function processMemory(pid) {
  const [status, scheduler] = await Promise.all([
    readFile(`/proc/${pid}/status`, 'utf8'),
    readFile(`/proc/${pid}/schedstat`, 'utf8')
  ])
  const rssBytes = name => {
    const value = status.match(new RegExp(`^${name}:\\s+(\\d+) kB$`, 'm'))?.[1]
    return value === undefined ? null : Number(value) * 1024
  }
  const [mainThreadCpuNs, mainThreadRunQueueNs] = scheduler.trim().split(/\s+/).map(Number)
  return {
    pid, rssBytes: rssBytes('VmRSS'), peakRssBytes: rssBytes('VmHWM'),
    mainThreadCpuNs, mainThreadRunQueueNs
  }
}

export async function measureJourney(u, run, observer, owned, {
  readDb, rail, headingCounts, nav, title, gallery, soak = false, heaps = false
}) {
  const visitCount = soak ? 1000 : 240
  const phases = []
  const phase = async (name, operation) => {
    const start = wallTime()
    try {
      return await operation()
    } finally {
      phases.push({ name, start, end: wallTime() })
    }
  }
  const stopWorker = startHeartbeat(wallTime, heartbeatMs)
  const samples = []
  const immediate = []
  const disposed = []
  const beforeStatus = []
  const listeners = []
  let statusTicks
  let startup
  let count
  let cold
  let baseline
  let settled
  let withoutProbe
  const checkpoint = async visits => {
    const before = await u.cdp.send('Runtime.getHeapUsage')
    const start = wallTime()
    await u.cdp.send('HeapProfiler.collectGarbage')
    const gc = { start, end: wallTime() }
    const after = await u.cdp.send('Runtime.getHeapUsage')
    const dom = await u.cdp.send('Memory.getDOMCounters')
    const domEnd = wallTime()
    const history = await u.view('({ entries: history.length, key: history.state?.__TSR_key, timingEntries: performance.getEntries().length })')
    return {
      visits, heap: after.usedSize, ...dom, ...history, domEnd,
      before, after, forcedGcCommand: { ...gc, elapsedMs: gc.end - gc.start },
      processes: await Promise.all([Number(owned.appPid), ...startup.rendererPids].map(processMemory))
    }
  }
  // Keep the original idle reading too. Compare all four endpoints at the
  // same point in the polling cycle, including the one after probe removal.
  const endpoint = async (visits, label) => {
    beforeStatus.push({ label, ...await checkpoint(visits) })
    const statusAt = await run('globalThis.__partyObserver.statusProbe.next()')
    await u.view(`new Promise(resolve => requestAnimationFrame(() =>
      requestAnimationFrame(() => setTimeout(resolve, 0))))`)
    return { statusAt, ...await checkpoint(visits) }
  }
  // Compare connected targets with the inspector's process-wide count.
  // Return plain counts only, so the probe holds no DOM handles.
  const inventory = async checkpoint => {
    if (!heaps || listeners.some(entry => entry.total === checkpoint.jsEventListeners)) return
    const { result, exceptionDetails } = await u.cdp.send('Runtime.evaluate', {
      includeCommandLineAPI: true,
      returnByValue: true,
      expression: `(() => {
        const counts = new Map()
        for (const target of [window, document, ...document.querySelectorAll('*')]) {
          for (const [type, callbacks] of Object.entries(getEventListeners(target))) {
            for (const { listener } of callbacks) {
              const key = [target.nodeName || target.constructor.name, type, listener.name || '(anonymous)'].join(' ')
              counts.set(key, (counts.get(key) ?? 0) + 1)
            }
          }
        }
        return Object.fromEntries([...counts].sort())
      })()`
    })
    assert(!exceptionDetails)
    listeners.push({ visits: checkpoint.visits, total: checkpoint.jsEventListeners, connected: result.value })
    if (listeners.length === 2) {
      await u.cdp.snapshot(path.join(owned.run, 'renderer-listeners.heapsnapshot'))
    }
  }
  const visible = '.party-entry[href$="/large"]'
  try {
    startup = await run(`(${mainProbe})(${startHeartbeat}, ${heartbeatMs}, ${stallMs}, ${statusProbe})`)
    assert(startup.enabled)
    assert.equal(startup.rendererPids.length, 1, 'Expected one renderer process')
    await phase('initialize library and renderer probe', async () => {
      count = readDb(owned, 'parties.db', db =>
        db.prepare("SELECT count(*) n FROM gallery WHERE party_id='large'").get().n)
      assert.equal(count, 100000)
      await rail(u, nav)
      await u.first(visible)
      // Compile once to avoid creating a new navigation script on every visit.
      await u.evaluate((visible) => {
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
        const visit = async (forward) => {
          const link = document.querySelector(visible)
          const start = performance.now()
          if (forward) history.forward()
          else link.click()
          while (document.querySelectorAll('.party-gallery .party-tile').length !== 48) {
            if (performance.now() - start > 5500) throw Error('The first gallery page did not render')
            await frame()
          }
          await frame()
          const presented = performance.now()
          const images = [...document.querySelectorAll('.party-gallery img')].filter(image => {
            const rect = image.getBoundingClientRect()
            return rect.top < innerHeight && rect.bottom > 0
          })
          await Promise.all(images.map(image => image.decode()))
          await frame()
          return { paint: presented - start, decoded: performance.now() - start,
            thumbnails: images.length, sinceDocument: presented,
            start: performance.timeOrigin + start, end: performance.timeOrigin + performance.now(),
            first: document.querySelector('.party-tile strong').textContent }
        }
        const back = async () => {
          const start = performance.now()
          history.back()
          while (!document.querySelector(visible) || document.querySelector('.party-gallery .party-tile')) {
            if (performance.now() - start > 5500) throw Error('The library did not unmount')
            await frame()
          }
          await frame()
        }
        globalThis.__partyMeasure = {
          visit, back,
          async drain() {
            // Route effects and their cleanup can run in a task after paint.
            await frame()
            await new Promise(resolve => setTimeout(resolve, 0))
            if (!document.querySelector(visible) || document.querySelector('.party-gallery .party-tile')) {
              throw Error('The directory did not stay mounted during disposal')
            }
          },
          async batch() {
            const results = []
            for (let i = 0; i < 10; i++) {
              results.push(await visit(true))
              await back()
            }
            return results
          }
        }
      }, visible)
    })
    const verify = result => {
      assert.equal(result.first, '00100000.png')
      assert(result.thumbnails > 0)
      return result
    }
    const visit = async () => verify(await u.view('globalThis.__partyMeasure.visit(false)'))
    const leave = async () => {
      await u.click(title, { scope: '.party-breadcrumb' })
      await u.first(visible)
      assert.equal(await u.count(null, gallery), 0)
    }
    cold = await phase('cold gallery open', visit)
    await phase('cold gallery validation, screenshot and disposal', async () => {
      await headingCounts(u, count)
      await u.screenshot('library-100k')
      await leave()
    })
    baseline = await phase('post-cold checkpoint', () => checkpoint(0))
    for (let index = 10; index <= visitCount; index += 10) {
      const mode = index <= 60 ? 'ordinary links' : 'fixed history'
      await phase(`visits ${index - 9}-${index} (${mode})`, async () => {
        if (index <= 60) {
          for (let n = 0; n < 10; n++) {
            samples.push(await visit())
            if (samples.length === 60) await u.view('globalThis.__partyMeasure.back()')
            else await leave()
          }
        } else {
          const batch = await u.view('globalThis.__partyMeasure.batch()')
          assert.equal(batch.length, 10)
          samples.push(...batch.map(verify))
        }
      })
      // Record both checkpoints for every batch, even when the immediate
      // counts look stable. Compare like-for-like settled routes below.
      immediate.push(await phase(`immediate checkpoint after visit ${index}`, () => checkpoint(index)))
      if (heaps && index >= 70) await inventory(immediate.at(-1))
      await phase(`drain after visit ${index}`, async () => {
        await u.view('globalThis.__partyMeasure.drain()')
        // The two endpoints of the fixed-history comparison get the same
        // quiet period. Keep all immediate values, even at those endpoints.
        if (index === 70 || index === visitCount) await delay(500)
      })
      disposed.push(await phase(`checkpoint after visit ${index}`, () =>
        index === 70 || index === visitCount ? endpoint(index, 'disposed') : checkpoint(index)))
      if (heaps && index >= 70) await inventory(disposed.at(-1))
      if (heaps && [200, 600, 1000].includes(index)) {
        await phase(`synthetic heap after ${index}`, () =>
          u.cdp.snapshot(path.join(owned.run, `renderer-${index}.heapsnapshot`)))
      }
    }
    await phase('idle after final visit', () => delay(500))
    settled = await phase('idle checkpoint', () => endpoint(samples.length, 'settled'))
    await phase('remove renderer probe', () => u.view('delete globalThis.__partyMeasure'))
    withoutProbe = await phase('checkpoint after probe removal', () => endpoint(samples.length, 'withoutProbe'))
  } finally {
    // Flush a timer after the last active phase before asking the inspector
    // for the result. Inspector work can run ahead of an overdue timer.
    let main
    try {
      if (startup?.enabled) {
        await phase('drain before reading probes', () => delay(heartbeatMs * 3))
        main = await run('globalThis.__partyMeasureFinish()')
        statusTicks = main.statusTicks
      }
    } finally {
      const worker = stopWorker()
      const evidence = {
        items: count, sources: 250000, hotSources: 10000, pageSize: 48,
        samples: samples.length, cold,
        paintMs: statistics(samples.map(sample => sample.paint)),
        firstViewportDecodedMs: statistics(samples.map(sample => sample.decoded)),
        mainEventLoopMs: main?.histogram,
        diagnostics: {
          clock: 'Unix ms from each process monotonic performance clock and time origin',
          coverage: 'Inspector attachment through measurement. Earlier process startup is outside timer coverage.',
          host: { kernel: release(), cpu: cpus()[0]?.model, logicalCpus: cpus().length,
            availableParallelism: availableParallelism(), totalBytes: totalmem(), loadAverageAtFinish: loadavg() },
          runtime: startup?.versions,
          heartbeatMs, stallMs, mainStartedAt: main?.startedAt, mainEndedAt: main?.endedAt,
          mainUptimeSeconds: main?.uptimeSeconds,
          main: main && heartbeatEvidence(main.ticks, phases),
          worker: heartbeatEvidence(worker, phases),
          mainGc: main?.gc, mainMemory: main?.memory,
          warmVisits: samples,
          baseline, immediate, settled, withoutProbe, listeners, beforeStatus, statusTicks
        },
        disposed
      }
      await writeFile(path.join(owned.run, 'measurements.json'), JSON.stringify(evidence, null, 2),
        { flag: 'wx', mode: 0o600 })
    }
  }
  const fixed = disposed.filter(row => row.visits >= 70)
  assert.equal(samples.length, visitCount)
  assert.equal(immediate.length, visitCount / 10)
  assert.equal(disposed.length, immediate.length)
  assert.equal(beforeStatus.length, 4)
  for (const row of [fixed[0], fixed.at(-1), settled, withoutProbe]) {
    assert.equal(statusTicks.findLast(at => at <= row.domEnd), row.statusAt,
      'Another status poll overlapped a disposal endpoint')
  }
  assert([...fixed, ...beforeStatus, settled, withoutProbe, ...immediate.filter(row => row.visits >= 70)].every(row =>
    row.documents === 1 && row.entries === fixed[0].entries && row.key === fixed[0].key))
  assert.equal(fixed.at(-1).nodes, fixed[0].nodes)
  assert.equal(fixed.at(-1).jsEventListeners, fixed[0].jsEventListeners)
  for (const item of listeners) assert.deepEqual(item.connected, listeners[0].connected)
  assert.equal(settled.nodes, fixed[0].nodes)
  assert.equal(settled.jsEventListeners, fixed[0].jsEventListeners)
  assert.equal(withoutProbe.nodes, fixed[0].nodes)
  assert.equal(withoutProbe.jsEventListeners, fixed[0].jsEventListeners)
  const paint = statistics(samples.map(sample => sample.paint))
  assert(paint.p95 < 250, 'Gallery p95 exceeded 250ms')
  const audit = await observer.read()
  observer.check(audit)
  assert(audit.methods.filter(name => name === 'Parties.Library').length >= samples.length + 1)
  console.log(JSON.stringify({ visits: samples.length, paintMs: paint, evidence: path.join(owned.run, "measurements.json") }))
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await seed()
