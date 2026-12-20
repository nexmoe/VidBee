// Usage: node packaged-parties.mjs --build <linux-unpacked> --manifest <candidate.json>
//                                  --sha256 <app.asar hash> --scratch <lane scratch>
// Fixture-only: node packaged-parties.mjs --fixture-only --scratch <lane scratch>
// Add --orchestration for offline batch preview, admission, restart and resume.
// Add --health for isolated file loss, scan, restart and recovery admission.
// Add --curation for the two-launch synthetic still review and native export.
// Add --pilot to exercise isolated folder intake, review, restart and reporting.
// Add --measure for the 100,000-item rendering fixture. --measure --soak
// extends the original 240 visits to 1,000 with history held fixed after 60.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { admitBuild } from './build-admission.mjs'
import { containedLaunch } from './containment.mjs'
import { namespace, verifyWorker } from './isolation.mjs'
import { captureOwned, descendantPid, launchOwned, stopOwned } from './owned-process.mjs'
import { createFixture, verifyOriginals } from './packaged-parties-fixture.mjs'
import { offlineGallery } from './packaged-parties-social.mjs'
import { scratchIO } from './scratch-io.mjs'

const script = fileURLToPath(import.meta.url)
const checkout = fileURLToPath(new URL('../../', import.meta.url))
const kinds = ['net', 'user', 'mnt', 'pid', 'ipc', 'uts']
const args = process.argv.slice(2)
const option = (key) => {
  const index = args.indexOf(key)
  const value = index === -1 ? undefined : args[index + 1]
  assert(value && !value.startsWith('--'), `Missing ${key}`)
  return value
}
const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'"
const ownNamespaces = async (pid) =>
  Object.fromEntries(await Promise.all(kinds.map(async (kind) => [kind, await namespace(pid, kind)])))

async function runWorker() {
  const owned = await verifyWorker({ run: option('--run'), identity: option('--identity') })
  const variant = option('--journey')
  assert(['orchestration', 'orchestration-restart', 'health', 'health-restart', 'index', 'restart', 'negative', 'unavailable', 'localized', 'measure', 'social', 'curation', 'curation-restart', 'pilot', 'pilot-restart'].includes(variant))
  const root = path.join(path.dirname(owned.run), variant === 'negative' ? 'negative' : 'main')
  const fixture = JSON.parse(await fs.readFile(path.join(root, 'fixture.json'), 'utf8'))
  assert.equal(fixture.root, root)
  const { runJourney } = await import('./packaged-parties-journey.mjs')
  await runJourney(owned, variant, fixture, { soak: args.includes('--soak'), heaps: args.includes('--heaps') })
}

async function runParent() {
  const requested = path.resolve(option('--scratch'))
  let lane = requested
  const pin = (await fs.readFile(path.join(checkout, '.node-version'), 'utf8')).trim()
  assert.equal(process.version, `v${pin}`, 'Use pinned Node')
  while (!await fs.stat(path.join(lane, 'BRIEF.md')).then((stat) => stat.isFile(), () => false)) {
    const parent = path.dirname(lane)
    assert.notEqual(parent, lane, 'Require scratch under a lane with BRIEF.md')
    lane = parent
  }
  // Check the nearest existing ancestor before mkdir so symlinks cannot redirect writes.
  let existing = requested
  while (!await fs.lstat(existing).then(() => true, (error) => {
    if (error.code !== 'ENOENT') throw error
    return false
  })) existing = path.dirname(existing)
  assert.equal(await fs.realpath(existing), existing, 'Scratch must have a canonical path')
  assert.equal(await fs.realpath(lane), lane, 'Lane must have a canonical path')
  await fs.mkdir(requested, { recursive: true })
  const work = await fs.mkdtemp(path.join(requested, 'foundation-parties-'))
  process.stdout.write(`Parties evidence directory ${work}\n`)

  const fixtureOnly = args.includes('--fixture-only')
  let build, sha256, selected, verify
  if (!fixtureOnly) {
    build = path.resolve(option('--build'))
    assert.equal(await fs.realpath(build), build, 'Candidate must use a canonical path')
    sha256 = option('--sha256')
    assert.match(sha256, /^[a-f0-9]{64}$/)
    ;({ selected, verify } = await admitBuild({ build, sha256, manifest: path.resolve(option('--manifest')) }))
  }
  const encoder = fixtureOnly ? '/usr/bin/ffmpeg' : path.join(build, 'resources/resources/ffmpeg/ffmpeg')
  const encode = async (parameters) => {
    const result = fixtureOnly
      ? await captureOwned(encoder, parameters, { cwd: work, env: { PATH: '/usr/bin:/bin', LANG: 'C' } })
      : await captureOwned('bwrap', containedLaunch(work, [encoder, ...parameters], [build], { privateTmp: true }), {
        env: { PATH: '/usr/bin:/bin', LANG: 'C', TMPDIR: '/tmp' }
      })
    assert.equal(result.code, 0, result.error?.message ?? result.stderr)
  }
  const main = await createFixture(work, 'main', encode)
  const curation = args.includes('--curation')
  const pilot = args.includes('--pilot')
  const health = args.includes('--health')
  const orchestration = args.includes('--orchestration')
  if (health || orchestration) {
    assert(!(health && orchestration) && !curation && !pilot &&
      !['--measure', '--social', '--localized'].some(flag => args.includes(flag)))
  }
  const orchestrationSeed = orchestration
    ? await (await import('./packaged-parties-orchestration.mjs')).createOrchestrationSeed(work, main)
    : undefined
  const healthSeed = health
    ? await (await import('./packaged-parties-health.mjs')).createHealthSeed(work, main)
    : undefined
  if (curation || pilot) {
    assert(!(curation && pilot) && !['--measure', '--social', '--localized'].some(flag => args.includes(flag)))
  }
  const runPilot = async (action, ...parameters) => {
    const result = await captureOwned('bwrap', containedLaunch(work, [
      process.execPath, '--import', 'tsx', 'scripts/desktop-foundation/packaged-parties-pilot.mjs',
      action, work, ...parameters
    ], [], { privateTmp: true }), { env: { PATH: '/usr/bin:/bin', LANG: 'C', TMPDIR: work } })
    assert.equal(result.code, 0, result.error?.message ?? result.stderr)
    return result.stdout.trim()
  }
  let pilotDirectory
  if (pilot) {
    const { createReviewStills } = await import('./packaged-parties-curation-fixture.mjs')
    await createReviewStills(work, main, encode, ['D', 'E', 'X'])
    pilotDirectory = await runPilot('seed')
    assert.match(pilotDirectory, /^vidbee-curation-pilot-[a-zA-Z0-9]{6}$/)
  }
  const reviewSeed = curation
    ? await (await import('./packaged-parties-curation-fixture.mjs')).createCurationSeed(work, main, encode)
    : undefined
  const negative = await createFixture(work, 'negative', encode)
  const unavailable = path.join(work, 'unavailable-seed')
  await fs.cp(main.seed, unavailable, { recursive: true, errorOnExist: true, force: false })
  await fs.writeFile(path.join(unavailable, 'parties.db'), 'invalid-party-store', { flag: 'wx', mode: 0o600 })
  if (fixtureOnly) {
    await verifyOriginals(main)
    await verifyOriginals(negative)
    return
  }

  const localized = path.join(work, 'localized-seed')
  await fs.cp(main.seed, localized, { recursive: true, errorOnExist: true, force: false })
  const settings = path.join(localized, 'config.json')
  const defaults = JSON.parse(await fs.readFile(settings, 'utf8'))
  await fs.writeFile(settings, JSON.stringify({ ...defaults, language: 'tr', theme: 'dark' }))

  const host = await ownNamespaces('self')
  const io = scratchIO(work)
  const wrapper = path.join(work, 'inspected-build')
  await fs.mkdir(wrapper)
  await fs.symlink(path.join(build, 'resources'), path.join(wrapper, 'resources'))
  await fs.writeFile(path.join(wrapper, 'vidbee'),
    `#!/bin/sh\nexec ${quote(path.join(build, 'vidbee'))} --inspect=127.0.0.1:9231 "$@" --ozone-platform=x11\n`, { mode: 0o700 })

  let active
  const stop = async () => {
    if (active) await stopOwned(active)
  }
  const interrupt = () => { void stop().finally(() => process.exit(1)) }
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  const social = ['social', main, main.seed]
  assert(!args.includes('--soak') || args.includes('--measure'), 'Use --soak with --measure')
  assert(!args.includes('--heaps') || args.includes('--soak'), 'Use --heaps with --measure --soak')
  await io.writeFile(path.join(work, 'synthetic-gallery'), offlineGallery, {mode:0o700})
  const journeys = orchestration
    ? [['orchestration', main, orchestrationSeed], ['orchestration-restart', main, '']]
    : health
    ? [['health', main, healthSeed], ['health-restart', main, '']]
    : pilot
    ? [['pilot', main, ''], ['pilot-restart', main, '']]
    : curation
    ? [['curation', main, reviewSeed], ['curation-restart', main, '']]
    : args.includes('--measure')
    ? [['measure', main, main.seed]] : args.includes('--social') ? [social] :
    args.includes('--localized') ? [['localized', main, localized]] : [
      ['localized', main, localized],
      social,
      ['index', main, main.seed],
      ['restart', main, path.join(work, 'index/userdata')],
      ['negative', negative, negative.seed],
      ['unavailable', main, unavailable]
    ]
  try {
    for (const [variant, fixture, seed] of journeys) {
      await verify()
      const run = path.join(work, variant === 'negative' ? 'incomplete' : variant)
      const prior = variant === 'orchestration-restart' ? 'orchestration' :
        variant === 'health-restart' ? 'health' : variant === 'pilot' ? pilotDirectory :
        variant === 'pilot-restart' ? 'pilot' : variant === 'curation-restart' ? 'curation' : null
      const setup = path.join(work, `${variant}-setup.sh`)
      await io.writeFile(setup, `mount -o remount,bind,ro "$(readlink -f /etc/resolv.conf)"
mount -o remount,bind,ro /etc/nsswitch.conf
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 TZ=UTC
cd ${quote(run)}
${prior ? `# Move the closed profile within this private mount. Copying would simulate a restore.
test -d ../${prior}/userdata && test ! -L ../${prior}/userdata || exit 1
rmdir userdata
mv -T ../${prior}/userdata userdata` : ''}
${variant === 'orchestration-restart' ? `# Snapshot the closed queue before the new process can admit work.
${quote(process.execPath)} -p "JSON.stringify(new (require('node:sqlite').DatabaseSync)('userdata/vidbee.db',{readOnly:true}).prepare('SELECT id FROM tasks ORDER BY id').all().map(row=>row.id))" > closed-queue.json` : ''}
${health || orchestration ? 'export GALLERY_DL_PATH=/usr/bin/false' : ''}
${variant === 'social' ? 'export GALLERY_DL_PATH=' + quote(path.join(work, 'synthetic-gallery')) : ''}
${variant === 'measure' ? quote(process.execPath) + ' ' + quote(path.join(checkout, 'scripts/desktop-foundation/packaged-parties-measure.mjs')) + ' --synthetic --schema-current' : ''}
Xvfb -displayfd 1 -screen 0 2400x1080x24 -nolisten tcp > display-number 2> display.log &
display_pid=$!
for i in {1..100}; do
  test -s display-number && break
  kill -0 "$display_pid"
  sleep 0.05
done
test -s display-number
export DISPLAY=":$(cat display-number)"
`)
      const launcher = launchOwned(work, [
        'bash', path.join(checkout, 'apps/desktop/scripts/port/offline-launch.sh'),
        wrapper, run, '300', seed, '', setup
      ], [build, path.join(lane, 'BRIEF.md')])
      active = launcher
      let stderr = ''
      launcher.stderr.on('data', (data) => { stderr += data })
      try {
        const deadline = Date.now() + 90_000
        let pid
        while (Date.now() < deadline) {
          assert.equal(launcher.exitCode, null, `Offline launch exited: ${stderr}`)
          try {
            await io.access(path.join(run, 'mcp.json'))
            pid = (await io.readFile(path.join(run, 'namespace.pid'), 'utf8')).trim()
            break
          } catch (error) {
            if (!String(error).includes('FileNotFoundError')) throw error
          }
          await delay(200)
        }
        assert(pid, `Offline readiness deadline: ${stderr}`)
        const appPid = (await io.readFile(path.join(run, 'app.pid'), 'utf8')).trim()
        const namespaceHostPid = await descendantPid(launcher, pid)
        assert(namespaceHostPid, 'Owned namespace process missing')
        const owned = await ownNamespaces(namespaceHostPid)
        for (const kind of kinds) assert.notEqual(owned[kind], host[kind], `Host ${kind} namespace`)
        const identity = randomUUID()
        await io.writeFile(path.join(run, 'identity.json'), JSON.stringify({
          identity, run, lane, host, owned, parentPid: process.pid, namespacePid: pid, appPid,
          build, asar: sha256, manifest: selected, executable: selected.vidbee
        }))
        const result = await captureOwned('nsenter', [
          '-t', namespaceHostPid, '-U', '-n', '-m', '-p', '-i', '-u', '--preserve-credentials',
          process.execPath, script, '--worker', '--run', run, '--identity', identity, '--journey', variant,
          ...(args.includes('--soak') ? ['--soak'] : []),
          ...(args.includes('--heaps') ? ['--heaps'] : [])
        ], { timeoutMs: 190_000, stop })
        assert.equal(result.code, 0, [result.error?.message ?? '', result.stderr, result.stdout].join('\n'))
        process.stdout.write(result.stdout)
        // A successful worker requests app.quit(). Wait for the owned launcher before reseeding.
        const exit = await Promise.race([launcher.completed, delay(10_000).then(() => null)])
        assert(exit && !exit.error, 'Candidate did not exit after its owned quit request')
      } finally {
        await stop()
        active = undefined
      }
      await verifyOriginals(fixture, io.readFile)
      await verify()
    }
    if (pilot) await runPilot('verify', pilotDirectory)
    await io.writeFile(path.join(work, 'passed.json'), JSON.stringify({
      sha256, build, node: process.version, timezone: 'UTC', journeys: journeys.map(([name]) => name)
    }, null, 2))
  } finally {
    process.removeListener('SIGINT', interrupt)
    process.removeListener('SIGTERM', interrupt)
  }
}

if (args.includes('--worker')) await runWorker()
else await runParent()
