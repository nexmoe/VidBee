'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { EventEmitter } = require('node:events')
const { createRequire } = require('node:module')

// Load production modules in a VM; only Electron, AI stops and install subprocesses are replaced.
const root = path.resolve(__dirname, '../../../..')
const desktop = path.join(root, 'apps/desktop')
const evidenceDir = path.join(root, '.cache/issue-432')
fs.mkdirSync(evidenceDir, { recursive: true })
const nativeRequire = createRequire(path.join(desktop, 'package.json'))
const esbuild = createRequire(nativeRequire.resolve('electron-vite'))('esbuild')
const updaterRoot = path.dirname(nativeRequire.resolve('electron-updater'))
const read = (name) => fs.readFileSync(path.join(desktop, 'src', name), 'utf8')
const indexSource = read('main/index.ts')
const beforeQuitSource = indexSource.slice(
  indexSource.indexOf("app.on('before-quit', (event) => {"),
  indexSource.indexOf('// Quit when all windows are closed')
)
const initSource = indexSource.slice(
  indexSource.indexOf('async function initAutoUpdater()'),
  indexSource.indexOf('const allowMultipleInstances')
)
const closeSource = indexSource.slice(
  indexSource.indexOf("  mainWindow.on('close', (event) => {"),
  indexSource.indexOf('  const rendererConsoleLog = createRendererConsoleLogGate')
)
const sourceRef = process.env.VIDBEE_UPDATE_SOURCE_REF
if (sourceRef) {
  assert.match(sourceRef, /^[a-f0-9]{40}$/)
}
const serviceSource = sourceRef
  ? require('node:child_process').execFileSync(
      'git',
      ['show', `${sourceRef}:apps/desktop/src/main/ipc/services/update-service.ts`],
      { cwd: root, encoding: 'utf8' }
    )
  : read('main/ipc/services/update-service.ts')

function fixture({
  route = 'appimage',
  file = 'missing',
  platform = 'linux',
  portable = false,
  store = false,
  packageFailure = false,
  noInstaller = false,
  moveFailure = false,
  renameDuringInstall = false
} = {}) {
  const dir = fs.mkdtempSync(path.join(evidenceDir, 'fixture-'))
  const resourcesPath = path.join(dir, 'resources')
  fs.mkdirSync(resourcesPath)
  if (route === 'deb') {
    fs.writeFileSync(path.join(resourcesPath, 'package-type'), 'deb\n')
  }
  const appImage = path.join(dir, 'vidbee-2.7.0.AppImage')
  const installer = path.join(dir, route === 'deb' ? 'vidbee-2.7.1.deb' : 'vidbee-2.7.1.AppImage')
  if (file !== 'missing' && file !== 'unset') {
    fs.writeFileSync(appImage, 'original-image')
  }
  if (file === 'moved') {
    fs.renameSync(appImage, path.join(dir, 'moved.AppImage'))
  }
  fs.writeFileSync(installer, 'new-image')
  const trace = {
    events: [],
    errors: [],
    renderer: [],
    commands: [],
    ipc: [],
    promptStops: 0,
    agentStops: 0,
    allowCalls: 0,
    dialogs: 0,
    quits: 0,
    completedQuits: 0,
    cleanups: 0,
    relaunches: 0,
    checks: 0
  }
  const fakeProcess = {
    platform,
    windowsStore: store,
    resourcesPath,
    arch: 'arm64',
    version: process.version,
    versions: process.versions,
    getuid: () => 1000,
    env: { PATH: '/usr/bin:/bin', ...(file === 'unset' ? {} : { APPIMAGE: appImage }) }
  }
  const app = new EventEmitter()
  app.isPackaged = true
  app.getVersion = () => '2.7.0'
  app.getName = () => 'VidBee'
  app.getPath = () => dir
  app.getAppPath = () => dir
  app.whenReady = async () => undefined
  app.relaunch = () => {
    trace.relaunches += 1
  }
  app.quit = () => {
    trace.quits += 1
    trace.events.push('app.quit')
    const event = {
      prevented: false,
      preventDefault() {
        this.prevented = true
      }
    }
    app.emit('before-quit', event)
    if (!event.prevented) {
      trace.completedQuits += 1
      trace.events.push('app.quit.completed')
      app.emit('quit', {}, 0)
    }
  }
  const nativeUpdater = new EventEmitter()
  nativeUpdater.on('before-quit-for-update', () => trace.events.push('before-quit-for-update'))
  const channels = new Map()
  const electron = {
    app,
    autoUpdater: nativeUpdater,
    BrowserWindow: { getAllWindows: () => [] },
    dialog: {
      showMessageBox: async () => {
        trace.dialogs += 1
        return { response: 0 }
      }
    },
    ipcMain: { handle: (channel, handler) => channels.set(channel, handler) },
    net: {},
    session: {}
  }
  const log = { info() {}, error() {}, warn() {}, transports: { file: {} } }
  const guardedPath = (filename) => {
    assert.equal(typeof filename, 'string')
    assert.ok(
      path.resolve(filename).startsWith(`${dir}${path.sep}`),
      `File outside fixture: ${filename}`
    )
  }
  const nativeFs = { ...fs }
  for (const name of [
    'unlinkSync',
    'readFileSync',
    'writeFileSync',
    'existsSync',
    'statSync',
    'accessSync'
  ]) {
    nativeFs[name] = (filename, ...args) => {
      guardedPath(filename)
      if (name === 'unlinkSync') {
        trace.events.push('unlink-original')
      }
      return fs[name](filename, ...args)
    }
  }
  const childProcess = {
    execFileSync: (command, args) => {
      trace.commands.push({ command, args })
      if (moveFailure) {
        throw Object.assign(new Error('Fixture move permission denied'), { code: 'EACCES' })
      }
      assert.equal(command, 'mv')
      guardedPath(args[1])
      guardedPath(args[2])
      fs.renameSync(args[1], args[2])
      return Buffer.from('')
    },
    spawn: (command, args) => {
      guardedPath(command)
      trace.events.push('spawn-replacement')
      trace.commands.push({ command, args, mocked: true })
      const child = new EventEmitter()
      child.pid = 1
      child.unref = () => undefined
      return child
    },
    spawnSync: () => {
      throw new Error('Unexpected subprocess outside fixture command boundary')
    }
  }
  const cache = new Map()
  let quitState
  let updateModule
  let quittingController
  const evaluate = (code, filename, extra = {}) => {
    const module = { exports: {} }
    const fileRequire = createRequire(filename)
    const customRequire = (specifier) => {
      if (specifier === 'electron') {
        return electron
      }
      if (specifier === 'child_process' || specifier === 'node:child_process') {
        return childProcess
      }
      if (specifier === 'fs' || specifier === 'node:fs') {
        return nativeFs
      }
      if (specifier === 'fs-extra') {
        return { ...fileRequire('fs-extra'), ...nativeFs }
      }
      if (specifier === 'electron-updater') {
        return updateModule
      }
      if (specifier === 'electron-ipc-decorator') {
        return load(fileRequire.resolve(specifier))
      }
      if (specifier === '../../lib/app-quit') {
        return quitState
      }
      if (specifier === '../../lib/app-update-policy') {
        return load(path.join(desktop, 'src/main/lib/app-update-policy.ts'))
      }
      if (specifier === '../portable') {
        return { isPortableMode: portable }
      }
      if (specifier === '../utils/logger') {
        return { default: log, __esModule: true }
      }
      if (specifier === './ai-prompt-runner') {
        return {
          stopAllPromptRuns: async () => {
            trace.promptStops += 1
            trace.events.push('stop-prompts')
          }
        }
      }
      if (specifier === './agent-chat-runner') {
        return {
          stopAllAgentRuns: async () => {
            trace.agentStops += 1
            trace.events.push('stop-agents')
          }
        }
      }
      if (specifier === './quit-confirmation-host') {
        return {
          allowAppQuit: () => {
            trace.allowCalls += 1
            quittingController.allow()
          }
        }
      }
      if (specifier.startsWith('.')) {
        let resolved
        try {
          resolved = fileRequire.resolve(specifier)
        } catch {
          resolved = fileRequire.resolve(`${specifier}.ts`)
        }
        if (resolved.startsWith(updaterRoot) || resolved.endsWith('quit-confirmation.ts')) {
          return load(resolved)
        }
        return fileRequire(specifier)
      }
      return fileRequire(specifier)
    }
    const compiled = filename.endsWith('.ts')
      ? esbuild.transformSync(code, {
          format: 'cjs',
          loader: 'ts',
          target: 'node22',
          supported: { 'dynamic-import': false },
          tsconfigRaw: { compilerOptions: { experimentalDecorators: true } }
        }).code
      : code
    const globals = {
      module,
      exports: module.exports,
      require: customRequire,
      process: fakeProcess,
      __filename: filename,
      __dirname: path.dirname(filename),
      Buffer,
      console,
      URL,
      setImmediate,
      clearImmediate,
      setTimeout,
      clearTimeout,
      ...extra
    }
    vm.runInNewContext(compiled, globals, { filename, timeout: 5000 })
    return module.exports
  }
  const load = (filename) => {
    if (cache.has(filename)) {
      return cache.get(filename)
    }
    const result = evaluate(fs.readFileSync(filename, 'utf8'), filename)
    cache.set(filename, result)
    return result
  }
  const quitConfirmation = load(path.join(desktop, 'src/main/lib/quit-confirmation.ts'))
  quittingController = quitConfirmation.createQuitConfirmationController({
    getInProgressCount: () => 1,
    confirmQuit: async () => {
      trace.dialogs += 1
      return false
    },
    quit: () => app.quit()
  })
  quitState = load(path.join(desktop, 'src/main/lib/app-quit.ts'))
  updateModule = load(path.join(updaterRoot, 'main.js'))
  const updater = updateModule.autoUpdater
  updater.downloadedUpdateHelper = noInstaller
    ? null
    : { file: installer, downloadedFileInfo: { isAdminRightsRequired: false } }
  if (!noInstaller && typeof updater.addQuitHandler === 'function') {
    updater.addQuitHandler()
  }
  updater.checkForUpdates = async () => {
    trace.checks += 1
    return { updateInfo: { version: '2.7.1' } }
  }
  updater.on('error', (error) => trace.errors.push({ code: error.code, message: error.message }))
  if (route === 'deb') {
    updater.hasCommand = (command) => command === 'dpkg'
    updater.runCommandWithSudoIfNeeded = (command) => {
      trace.commands.push({ command: command[0], args: command.slice(1), mocked: true })
      if (packageFailure) {
        throw Object.assign(new Error('Fixture package installation denied'), { code: 'EACCES' })
      }
    }
  }
  if (renameDuringInstall) {
    const originalInstall = updater.doInstall.bind(updater)
    updater.doInstall = (options) => {
      fs.renameSync(appImage, path.join(dir, 'moved-during-install.AppImage'))
      return originalInstall(options)
    }
  }
  const { UpdateService } = evaluate(
    serviceSource,
    path.join(desktop, 'src/main/ipc/services/update-service.ts')
  )
  const service = new UpdateService()
  const ipcClient = nativeRequire('electron-ipc-decorator/client').createIpcProxy({
    invoke: async (channel, ...args) => {
      trace.ipc.push({ channel, args })
      assert.ok(channels.has(channel), `Missing IPC channel ${channel}`)
      return channels.get(channel)({ sender: { send() {} } }, ...args)
    }
  })
  const policy = load(path.join(desktop, 'src/main/lib/app-update-policy.ts'))
  const scope = {
    app,
    canUseAppAutoUpdater: policy.canUseAppAutoUpdater,
    log,
    addMainBreadcrumb() {},
    captureMainException() {},
    sendToRenderer: (channel, value) => trace.renderer.push({ channel, value }),
    isRendererUnresponsive: false,
    mainWindow: null,
    isRendererUnavailable: () => false,
    deferAppQuitIfNeeded: () => quittingController.handleQuitAttempt() === 'defer',
    ...quitState,
    stopYtDlpKernelService: () => {
      trace.cleanups += 1
    },
    downloadEngine: { flushDownloadSession() {} },
    stopPlayerHost: async () => undefined
  }
  evaluate(
    `${beforeQuitSource}\n${initSource}\nmodule.exports = { initAutoUpdater }`,
    path.join(desktop, 'src/main/fixture-index.ts'),
    scope
  ).initAutoUpdater()
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) {
      await new Promise((resolve) => setImmediate(resolve))
    }
  }
  const snapshot = () => ({
    route: updater.constructor.name,
    quitting: quitState.isAppQuitting(),
    prepared: quitState.isAppQuitPrepared(),
    installerGuard: updater.quitAndInstallCalled,
    ...trace,
    policy: {
      autoDownload: updater.autoDownload,
      autoInstallOnAppQuit: updater.autoInstallOnAppQuit,
      channel: updater.channel,
      allowPrerelease: updater.allowPrerelease,
      allowDowngrade: updater.allowDowngrade
    }
  })
  const closeToTray = () => {
    let listener
    let hidden = false
    const window = {
      on: (_name, callback) => {
        listener = callback
      },
      hide: () => {
        hidden = true
      }
    }
    evaluate(closeSource, path.join(desktop, 'src/main/fixture-close.ts'), {
      ...scope,
      mainWindow: window,
      settingsManager: { get: () => true }
    })
    const event = {
      prevented: false,
      preventDefault() {
        this.prevented = true
      }
    }
    listener(event)
    return { prevented: event.prevented, hidden }
  }
  const dispose = () => fs.rmSync(dir, { recursive: true, force: true })
  return {
    environment: fakeProcess.env,
    dispose,
    dir,
    appImage,
    installer,
    updater,
    service,
    ipcClient,
    quitState,
    quittingController,
    trace,
    settle,
    snapshot,
    closeToTray
  }
}

module.exports = { fixture, root, desktop, evidenceDir, esbuild }
