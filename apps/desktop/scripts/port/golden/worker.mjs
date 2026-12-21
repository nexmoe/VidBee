import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  prepareBrowserCaptureOnly,
  runBrowserCaptureCases,
  runBrowserCaptureRestart
} from './browser-capture-cases.mjs'
import { capture } from './capture.mjs'
import { MCP_READ_TOOLS, runCases } from './cases.mjs'
import { runCliCases } from './cli.mjs'
import { createClient } from './client.mjs'
import { runDownloadsCases } from './downloads-cases.mjs'
import {
  collectDownloadsCases,
  selectDownloadsCases,
  valuedOption,
  verifyDownloadsRecordingBuild
} from './downloads-registration.mjs'
import { runExtensionBrowser } from './extension-browser.mjs'
import { extensionBrowserFixture } from './extension-browser-fixture.mjs'
import { compareBrowserRecordings } from './extension-browser-recordings.mjs'
import { startLoopback } from './loopback.mjs'
import { runLoopbackCases, runLoopbackRestart } from './loopback-cases.mjs'
import { differences, normalize } from './normalize.mjs'
import { normalizePartyDigests } from './party-cases.mjs'
import { runPhase8Cases } from './phase8-cases.mjs'
import { normalizeExtensionMetadata } from './phase8-normalize.mjs'
import { runSubscriptionsCases, runSubscriptionsRestart } from './subscriptions-core-cases.mjs'
import { runTranscriptionCases, runTranscriptionRestart } from './transcription-cases.mjs'
import { normalizeTranscription } from './transcription-normalize.mjs'

const args = process.argv.slice(2)
if (process.env.VIDBEE_TRANSCRIPTION_EXPLORE === '1' && !args.includes('--probe')) {
  if (args.includes('--update')) {
    throw new Error('Exploration cannot update goldens')
  }
  process.stdout.write(
    'EXPLORATION ONLY: NOT ACCEPTANCE; no ASR goldens are recorded or compared\n'
  )
}
const probe = args[0] === '--probe'
const runDir = args[probe ? 1 : 0]
const build = args[1]
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../../../../..')
const subset = valuedOption(args, '--subset')
const selectedDownloads = args.includes('--downloads-only')
  ? selectDownloadsCases(subset, args.includes('--update'))
  : undefined
if (selectedDownloads && args.includes('--update')) {
  await verifyDownloadsRecordingBuild(build)
}
const client = createClient(runDir)
await client.rpc('initialize', {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'vidbee-golden', version: '1' }
})
await client.rpc('notifications/initialized', {}, true)
if (probe) {
  await client.rpc('tools/list')
  process.exit(0)
}
if (args.includes('--extension-browser-only')) {
  const results = []
  let failed = false
  const fixturePage = path.join(runDir, 'userdata/phase8-fixtures/page.html')
  await writeFile(fixturePage, extensionBrowserFixture(await readFile(fixturePage, 'utf8')))
  const fixtureServer = await startLoopback(runDir, { phase8: true })
  try {
    for (const [label, extension] of [
      ['old', process.env.VIDBEE_EXTENSION_BEFORE],
      ['new', path.join(root, 'apps/extension/.output/chrome-mv3')]
    ]) {
      try {
        if (!extension) {
          throw new Error('VIDBEE_EXTENSION_BEFORE must name an archived, built pre-port extension')
        }
        results.push({
          label,
          ...(await runExtensionBrowser({
            runDir,
            extension,
            label,
            fixtureServer,
            normalizationRoots: [
              [build, '<build>'],
              [root, '<repo>']
            ]
          }))
        })
      } catch (error) {
        failed = true
        results.push({ label, status: 'failed', error: String(error) })
      }
    }
  } finally {
    await fixtureServer.close()
  }
  if (results.every((value) => value.status === 'passed')) {
    const changes = compareBrowserRecordings(results[0].recordings, results[1].recordings)
    await writeFile(
      path.join(runDir, 'extension-browser/parity.json'),
      JSON.stringify(
        {
          status: changes.length ? 'review-required' : 'equal',
          differences: changes,
          declaredChanges: []
        },
        null,
        2
      )
    )
    if (changes.length) {
      failed = true
    }
    const documents = path.join(root, 'apps/desktop/test/golden')
    for (const file of (await readdir(documents)).filter((value) =>
      /^extension-browser--.*\.json$/.test(value)
    )) {
      const name = file.slice('extension-browser--'.length, -5)
      const actual = results[1].recordings.find((value) => value.name === name)
      const expected = JSON.parse(await readFile(path.join(documents, file), 'utf8'))
      const differences = compareBrowserRecordings(expected, actual)
      if (differences.length) {
        failed = true
        process.stdout.write(`FAIL extension-browser/${name}\n${differences.join('\n')}\n`)
      }
    }
  }
  await mkdir(path.join(runDir, 'extension-browser'), { recursive: true })
  await writeFile(
    path.join(runDir, 'extension-browser/results.json'),
    JSON.stringify(results, null, 2)
  )
  process.stdout.write(
    `${JSON.stringify(results.map(({ recordings, attempts, ...value }) => value))}\n`
  )
  await new Promise((resolve) => process.stdout.write('', resolve))
  process.exit(failed ? 1 : 0)
}
const output = path.join(root, 'apps/desktop/test/golden')
const actualDir = path.join(runDir, 'actual')
await mkdir(actualDir, { recursive: true })
await mkdir(output, { recursive: true })
let count = 0
let failures = 0
const roots = [
  [(await readFile(path.join(runDir, 'tmp-root'), 'utf8')).trim(), '<run>/tmp'],
  [path.join(runDir, 'home'), '<fixture-home>'],
  [runDir, '<run>'],
  [path.dirname(runDir), '<work>'],
  [build, '<build>'],
  [root, '<repo>']
]
const record = async (name, value) => {
  if (subset && !name.includes(subset)) {
    return
  }
  const actual = normalize(
    name.startsWith('transcription/')
      ? normalizeTranscription(value)
      : name.startsWith('extension-api/')
        ? normalizeExtensionMetadata(value)
        : name.startsWith('mcp/') && name.includes('_part')
          ? normalizePartyDigests(value)
          : value,
    roots
  )
  const file = `${name.replaceAll('/', '--')}.json`
  const text = `${JSON.stringify(actual, null, 2)}\n`
  await writeFile(path.join(actualDir, file), text)
  if (process.env.VIDBEE_TRANSCRIPTION_EXPLORE === '1' && name.startsWith('transcription/')) {
    return
  }
  count++
  if (args.includes('--update')) {
    await writeFile(path.join(output, file), text)
    return
  }
  let expected
  try {
    expected = JSON.parse(await readFile(path.join(output, file), 'utf8'))
  } catch {
    failures++
    process.stdout.write(`FAIL ${name}: missing golden\n`)
    return
  }
  const changes = differences(expected, actual)
  if (changes.length) {
    failures++
    process.stdout.write(`FAIL ${name}\n${changes.slice(0, 30).join('\n')}\n`)
  }
}
if (selectedDownloads) {
  await collectDownloadsCases(
    selectedDownloads,
    (collect) =>
      runDownloadsCases({ client, runDir, build, record: collect, roots, command: capture }),
    record
  )
  process.stdout.write(
    `${args.includes('--update') ? 'Recorded' : 'Compared'} ${count} downloads cases; ${failures} failures\n`
  )
  await new Promise((resolve) => process.stdout.write('', resolve))
  process.exit(count > 0 && failures === 0 ? 0 : 1)
}
if (!(args.includes('--loopback-only') || args.includes('--subscriptions-only'))) {
  const listing = await client.rpc('tools/list')
  await record('mcp/tools-list', listing)
  const missingReads = listing.result.tools.filter(
    (tool) => tool.annotations?.readOnlyHint && !MCP_READ_TOOLS.includes(tool.name)
  )
  if (missingReads.length) {
    throw new Error(
      `Read tools require new cases: ${missingReads.map((tool) => tool.name).join(', ')}`
    )
  }
  for (const auth of ['none', 'bad']) {
    await record(
      `mcp/auth/${auth}`,
      await client.http(
        'POST',
        '/mcp',
        { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
        auth
      )
    )
  }
}
const mcp = client.mcp
const command = capture
if (!(args.includes('--loopback-only') || args.includes('--subscriptions-only'))) {
  const renderer = await command(process.execPath, [
    path.join(here, '../cdp-shots.mjs'),
    path.join(runDir, 'screenshots')
  ])
  if (renderer.code !== 0) {
    throw new Error(`Renderer smoke failed ${renderer.stdout} ${renderer.stderr}`)
  }
  await record('renderer/smoke', JSON.parse(renderer.stdout))
  const log = await readFile(path.join(runDir, 'userdata/logs/main.log'), 'utf8')
  const required = [
    'database initialized at',
    'ffmpeg initialized successfully',
    'Extension API listening on',
    'Automation descriptor written at',
    'Desktop MCP available at'
  ]
  const expectedOfflineErrors = [
    'Using fallback thinking options: TypeError: fetch failed',
    'Failed to cache thumbnail: TypeError: fetch failed'
  ]
  const boot = {
    lines: required.map((line) => ({ line, present: log.includes(line) })),
    errors: log
      .split('\n')
      .filter(
        (line) =>
          line.includes('[error]') &&
          !expectedOfflineErrors.some((expected) => line.includes(expected))
      )
  }
  if (boot.lines.some((line) => !line.present) || boot.errors.length) {
    throw new Error(`Unexpected boot log: ${JSON.stringify(boot)}`)
  }
  await runCases({ mcp, http: client.http, profileDir: path.join(runDir, 'userdata'), record })
  await runCliCases({ runDir, record, command, client, build, roots })
  const finalLog = await readFile(path.join(runDir, 'userdata/logs/main.log'), 'utf8')
  const unexpectedErrors = finalLog
    .split('\n')
    .filter(
      (line) =>
        line.includes('[error]') &&
        !expectedOfflineErrors.some((expected) => line.includes(expected))
    )
  if (unexpectedErrors.length) {
    throw new Error(`Unexpected application errors: ${JSON.stringify(unexpectedErrors)}`)
  }
  await record('boot/log', boot)
  await client.rpc('tools/list')
}
const phase8Only = ['--phase8-only', '--extension-api-only', '--cli-additions-only'].some((flag) =>
  args.includes(flag)
)
let browserCaptureSkipped = false
const subscriptionsOnly = args.includes('--subscriptions-only')
// A run narrowed to another package's documents leaves the browser alone: its cases change
// settings and occupy the queue, and none of their documents would be compared.
const browserCaptureSelected = !subscriptionsOnly && (!subset || subset.includes('browser-capture'))
const exists = (file) =>
  stat(file).then(
    () => true,
    () => false
  )
const restartIndex = args.indexOf('--loopback-restart')
if (phase8Only) {
  await runPhase8Cases({
    client,
    runDir,
    build,
    record,
    roots,
    command,
    extensionOnly: args.includes('--extension-api-only'),
    cliOnly: args.includes('--cli-additions-only')
  })
} else if (restartIndex >= 0) {
  const originalRun = args[restartIndex + 1]
  if (!subscriptionsOnly) {
    await runLoopbackRestart({ client, runDir, originalRun, record, roots })
  }
  // The restart worker always carries --loopback-only, so whether the first launch ran the
  // subscription cases is read from the state they leave behind.
  if (
    (subscriptionsOnly || !subset || subset.includes('subscriptions')) &&
    (await exists(path.join(originalRun, 'subscriptions-core/state.json')))
  ) {
    await runSubscriptionsRestart({ client, runDir, originalRun, record, roots })
  }
  if (browserCaptureSelected) {
    await runBrowserCaptureRestart({ runDir, record })
  }
  await runTranscriptionRestart({ client, runDir, originalRun, record, roots })
} else {
  if (args.includes('--browser-capture-only')) {
    await prepareBrowserCaptureOnly({ client, runDir, root })
  } else if (!subscriptionsOnly) {
    await runLoopbackCases({ client, runDir, build, record, roots, command })
  }
  if (!args.includes('--loopback-only') || subscriptionsOnly) {
    await runSubscriptionsCases({ client, runDir, build, record, roots, command })
  }
  if (browserCaptureSelected) {
    browserCaptureSkipped =
      (await runBrowserCaptureCases({ client, runDir, build, record, roots, command })) === false
  }
}
if (!phase8Only && restartIndex < 0 && !args.includes('--loopback-only') && !subscriptionsOnly) {
  await runPhase8Cases({ client, runDir, build, record, roots, command })
}
if (args.includes('--models') && restartIndex < 0) {
  await runTranscriptionCases({
    client,
    runDir,
    record,
    roots,
    command,
    build,
    contractOnly: args.includes('--transcription-contract-only')
  })
}
if (!args.includes('--models')) {
  process.stdout.write('SKIP local ASR golden: --models not supplied\n')
}
process.stdout.write(
  `${args.includes('--update') ? 'Recorded' : 'Compared'} ${count} cases; ${failures} failures\n`
)
if (
  (count === 0 &&
    restartIndex < 0 &&
    !(browserCaptureSkipped && subset === 'browser-capture') &&
    process.env.VIDBEE_TRANSCRIPTION_EXPLORE !== '1') ||
  failures
) {
  process.exitCode = 1
}

// CDP/Undici sockets can remain referenced after close on pinned Node 22.
// All case cleanup and evidence writes above have completed before worker exit.
await new Promise((resolve) => process.stdout.write('', resolve))
process.exit(process.exitCode ?? 0)
