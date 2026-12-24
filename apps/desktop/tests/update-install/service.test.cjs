'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { fixture, evidenceDir } = require('./fixture.cjs')

const receipts = []
const setup = (context, options) => {
  const f = fixture(options)
  context.after(() => {
    receipts.push({ name: context.name, ...f.snapshot() })
    fs.writeFileSync(
      path.join(evidenceDir, 'service-results.json'),
      JSON.stringify(receipts, null, 2)
    )
    f.dispose()
  })
  return f
}

test('missing original AppImage must preserve normal application state', async (t) => {
  const f = setup(t)
  const result = await f.ipcClient.update.quitAndInstall()
  await f.settle()
  assert.equal(f.quitState.isAppQuitting(), false)
  assert.equal(f.quitState.isAppQuitPrepared(), false)
  assert.equal(result.success, false)
  assert.equal(result.reason, 'appimage-unavailable')
  assert.equal(f.trace.promptStops, 0)
  assert.equal(f.trace.agentStops, 0)
  assert.equal(f.trace.allowCalls, 0)
  assert.equal(f.trace.errors.length, 0)
  assert.equal(f.trace.renderer.length, 0)
  assert.equal(f.trace.commands.length, 0)
  assert.equal(f.trace.completedQuits, 0)
  assert.equal(f.updater.quitAndInstallCalled, false)
  assert.equal(f.quittingController.handleQuitAttempt(), 'defer')
  assert.deepEqual(f.closeToTray(), { prevented: true, hidden: true })
  assert.equal(f.trace.ipc[0].channel, 'update.quitAndInstall')
  assert.deepEqual(f.trace.ipc[0].args, [])
})

for (const file of ['unset', 'moved', 'directory', 'relative', 'nul', 'empty']) {
  test(`unavailable AppImage is recoverable: ${file}`, async (t) => {
    const f = setup(t, { file: file === 'unset' ? file : 'valid' })
    if (file === 'moved') {
      fs.renameSync(f.appImage, path.join(f.dir, 'moved.AppImage'))
    }
    if (file === 'directory') {
      fs.unlinkSync(f.appImage)
      fs.mkdirSync(f.appImage)
    }
    if (['relative', 'nul', 'empty'].includes(file)) {
      f.environment.APPIMAGE = { relative: 'relative.AppImage', nul: `${f.appImage}\0`, empty: '' }[
        file
      ]
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await f.ipcClient.update.quitAndInstall()
      assert.equal(result.reason, 'appimage-unavailable')
    }
    assert.equal(f.quitState.isAppQuitting(), false)
    assert.equal(f.quitState.isAppQuitPrepared(), false)
    assert.equal(f.trace.promptStops, 0)
    assert.equal(f.trace.agentStops, 0)
    assert.equal(f.trace.allowCalls, 0)
    assert.equal(f.trace.errors.length, 0)
    assert.equal(f.trace.commands.length, 0)
    assert.equal(f.quittingController.handleQuitAttempt(), 'defer')
    assert.deepEqual(f.closeToTray(), { prevented: true, hidden: true })
  })
}

for (const route of ['appimage', 'deb']) {
  test(`three concurrent ${route} requests delegate once with existing updater policy`, async (t) => {
    const f = setup(t, { route, file: route === 'deb' ? 'unset' : 'valid' })
    const results = await Promise.all([
      f.ipcClient.update.quitAndInstall(),
      f.ipcClient.update.quitAndInstall(),
      f.ipcClient.update.quitAndInstall()
    ])
    await f.settle()
    assert.equal(results.filter((result) => result.success).length, 1)
    assert.equal(results.filter((result) => result.reason === 'already-installing').length, 2)
    assert.equal(f.trace.errors.length, 0)
    assert.equal(f.trace.completedQuits, 1)
    assert.equal(f.trace.promptStops, 1)
    assert.equal(f.trace.agentStops, 1)
    assert.equal(f.updater.quitAndInstallCalled, true)
    assert.equal(f.updater.autoDownload, true)
    assert.equal(f.updater.autoInstallOnAppQuit, true)
    assert.equal(f.updater.channel, 'latest')
    assert.equal(f.updater.allowPrerelease, false)
    assert.equal(f.updater.allowDowngrade, false)
    if (route === 'appimage') {
      assert.equal(f.updater.constructor.name, 'AppImageUpdater')
      assert.ok(f.trace.events.indexOf('stop-prompts') < f.trace.events.indexOf('unlink-original'))
      assert.ok(f.trace.events.indexOf('stop-agents') < f.trace.events.indexOf('spawn-replacement'))
      assert.equal(f.trace.commands.filter((command) => command.command === 'mv').length, 1)
      assert.equal(fs.readFileSync(f.installer, 'utf8'), 'new-image')
    } else {
      assert.equal(f.updater.constructor.name, 'DebUpdater')
      assert.equal(f.trace.commands.filter((command) => command.command === 'dpkg').length, 1)
      assert.equal(f.trace.relaunches, 1)
    }
  })
}

test('restoring the original AppImage permits a successful retry', async (t) => {
  const f = setup(t)
  assert.equal((await f.ipcClient.update.quitAndInstall()).reason, 'appimage-unavailable')
  fs.writeFileSync(f.appImage, 'restored-original')
  assert.equal((await f.ipcClient.update.quitAndInstall()).success, true)
  await f.settle()
  assert.equal(f.trace.completedQuits, 1)
  assert.equal(f.trace.promptStops, 1)
  assert.equal(f.trace.agentStops, 1)
})

for (const disabled of [{ portable: true }, { store: true }]) {
  test(`disabled distribution preserves the existing route: ${JSON.stringify(disabled)}`, async (t) => {
    const f = setup(t, disabled)
    assert.equal(await f.ipcClient.update.isAutoUpdateEnabled(), false)
    assert.equal((await f.ipcClient.update.quitAndInstall()).reason, 'disabled')
    assert.equal(f.quitState.isAppQuitting(), false)
    assert.equal(f.trace.checks, 0)
    assert.equal(f.trace.promptStops, 0)
    assert.equal(f.trace.commands.length, 0)
  })
}

for (const config of [
  { noInstaller: true },
  { renameDuringInstall: true },
  { route: 'deb', packageFailure: true }
]) {
  test(`later failures remain delegated and outside the preflight repair: ${JSON.stringify(config)}`, async (t) => {
    const f = setup(t, { file: config.route === 'deb' ? 'unset' : 'valid', ...config })
    assert.equal((await f.ipcClient.update.quitAndInstall()).reason, 'updater-error')
    await f.settle()
    assert.equal(f.trace.errors.length, 1)
    assert.equal(f.trace.completedQuits, 0)
    assert.equal(f.quitState.isAppQuitting(), true)
    assert.equal(f.quitState.isAppQuitPrepared(), true)
    if (config.route === 'deb') {
      assert.equal(f.updater.constructor.name, 'DebUpdater')
      assert.equal(f.trace.commands[0].command, 'dpkg')
      assert.equal(f.trace.errors[0].code, 'EACCES')
    }
  })
}
