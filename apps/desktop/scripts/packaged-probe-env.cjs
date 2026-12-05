'use strict'

const { join } = require('node:path')

/** Keep Electron, yt-dlp, and their subprocesses away from the user's profile and caches. */
function packagedProbeEnv(directory) {
  const { ELECTRON_RUN_AS_NODE: _runAsNode, NODE_OPTIONS: _nodeOptions, ...env } = process.env
  return {
    ...env,
    HOME: directory,
    USERPROFILE: directory,
    TMPDIR: directory,
    TEMP: directory,
    TMP: directory,
    APPDATA: directory,
    LOCALAPPDATA: directory,
    XDG_CONFIG_HOME: join(directory, 'config'),
    XDG_CACHE_HOME: join(directory, 'cache')
  }
}

module.exports = { packagedProbeEnv }
