import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { getBrowserProfileBaseDirs, getBrowserProfileCandidates } from './cookie-browser-paths'
import {
  buildDownloadArgs,
  buildPlaylistInfoArgs,
  buildVideoInfoArgs,
  normalizeBrowserCookiesSettingForYtDlp
} from './yt-dlp-args'

test('preserves explicit absolute Chromium profile paths across POSIX, Windows, and UNC formats (#521)', () => {
  assert.equal(
    normalizeBrowserCookiesSettingForYtDlp(
      'brave:/home/example/.config/BraveSoftware/Brave-Origin/Default'
    ),
    'brave:/home/example/.config/BraveSoftware/Brave-Origin/Default'
  )

  const chromiumBrowsers = ['brave', 'chrome', 'chromium', 'edge', 'opera', 'vivaldi', 'whale']
  for (const browser of chromiumBrowsers) {
    assert.equal(
      normalizeBrowserCookiesSettingForYtDlp(`${browser}:/opt/profiles/${browser}/Default`),
      `${browser}:/opt/profiles/${browser}/Default`
    )
    assert.equal(
      normalizeBrowserCookiesSettingForYtDlp(
        `${browser}:C:\\Users\\demo\\AppData\\Local\\${browser}\\User Data\\Default`
      ),
      `${browser}:C:\\Users\\demo\\AppData\\Local\\${browser}\\User Data\\Default`
    )
    assert.equal(
      normalizeBrowserCookiesSettingForYtDlp(
        `${browser}:C:/Users/demo/AppData/Local/${browser}/User Data/Default`
      ),
      `${browser}:C:/Users/demo/AppData/Local/${browser}/User Data/Default`
    )
    assert.equal(
      normalizeBrowserCookiesSettingForYtDlp(
        `${browser}:\\\\fileserver\\profiles\\${browser}\\Default`
      ),
      `${browser}:\\\\fileserver\\profiles\\${browser}\\Default`
    )
  }
})

test('preserves named profiles, relative path fallback, safari, and disabled cookie settings', () => {
  assert.equal(normalizeBrowserCookiesSettingForYtDlp(undefined), 'none')
  assert.equal(normalizeBrowserCookiesSettingForYtDlp(''), 'none')
  assert.equal(normalizeBrowserCookiesSettingForYtDlp('none'), 'none')
  assert.equal(normalizeBrowserCookiesSettingForYtDlp('brave'), 'brave')
  assert.equal(normalizeBrowserCookiesSettingForYtDlp('brave:Default'), 'brave:Default')
  assert.equal(normalizeBrowserCookiesSettingForYtDlp('chrome:Profile 1'), 'chrome:Profile 1')
  assert.equal(
    normalizeBrowserCookiesSettingForYtDlp('safari:/Users/demo/Library/Safari'),
    'safari'
  )
  assert.equal(
    normalizeBrowserCookiesSettingForYtDlp('brave:Brave-Origin/Default'),
    'brave:Default'
  )
})

test('keeps Firefox absolute-path check gated on cookies.sqlite presence', () => {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'vidbee-ff-cookie-'))
  try {
    assert.equal(
      normalizeBrowserCookiesSettingForYtDlp(`firefox:${tempRoot}`),
      `firefox:${path.basename(tempRoot)}`
    )
    writeFileSync(path.join(tempRoot, 'cookies.sqlite'), '')
    assert.equal(
      normalizeBrowserCookiesSettingForYtDlp(`firefox:${tempRoot}`),
      `firefox:${tempRoot}`
    )
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
})

test('propagates Brave Origin absolute profile path through metadata, playlist, and download args', () => {
  const originCookieSetting = 'brave:/home/example/.config/BraveSoftware/Brave-Origin/Default'
  const settings = {
    browserForCookies: originCookieSetting,
    downloadPath: '/tmp/downloads'
  }

  const videoArgs = buildVideoInfoArgs('https://www.youtube.com/watch?v=dBQOH_tepB4', settings)
  const videoCookieIdx = videoArgs.indexOf('--cookies-from-browser')
  assert.notEqual(videoCookieIdx, -1)
  assert.equal(videoArgs[videoCookieIdx + 1], originCookieSetting)

  const playlistArgs = buildPlaylistInfoArgs(
    'https://www.youtube.com/playlist?list=PL123',
    settings
  )
  const playlistCookieIdx = playlistArgs.indexOf('--cookies-from-browser')
  assert.notEqual(playlistCookieIdx, -1)
  assert.equal(playlistArgs[playlistCookieIdx + 1], originCookieSetting)

  const downloadArgs = buildDownloadArgs(
    { url: 'https://www.youtube.com/watch?v=dBQOH_tepB4', type: 'video' },
    '/tmp/downloads',
    settings
  )
  const downloadCookieIdx = downloadArgs.indexOf('--cookies-from-browser')
  assert.notEqual(downloadCookieIdx, -1)
  assert.equal(downloadArgs[downloadCookieIdx + 1], originCookieSetting)
})

test('auto-detects Brave-Origin after Brave-Browser on Linux, macOS, and Windows (#521)', () => {
  assert.deepEqual(getBrowserProfileBaseDirs('linux', '/home/example', 'brave'), [
    '/home/example/.config/BraveSoftware/Brave-Browser',
    '/home/example/.config/BraveSoftware/Brave-Origin'
  ])
  assert.deepEqual(getBrowserProfileCandidates('linux', '/home/example', 'brave'), [
    '/home/example/.config/BraveSoftware/Brave-Browser/Default',
    '/home/example/.config/BraveSoftware/Brave-Browser/Profile 1',
    '/home/example/.config/BraveSoftware/Brave-Origin/Default',
    '/home/example/.config/BraveSoftware/Brave-Origin/Profile 1'
  ])

  assert.deepEqual(getBrowserProfileBaseDirs('darwin', '/Users/example', 'brave'), [
    '/Users/example/Library/Application Support/BraveSoftware/Brave-Browser',
    '/Users/example/Library/Application Support/BraveSoftware/Brave-Origin'
  ])

  assert.deepEqual(getBrowserProfileBaseDirs('win32', 'C:\\Users\\example', 'brave'), [
    'C:\\Users\\example\\AppData\\Local\\BraveSoftware\\Brave-Browser\\User Data',
    'C:\\Users\\example\\AppData\\Local\\BraveSoftware\\Brave-Origin\\User Data'
  ])
})
