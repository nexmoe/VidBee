import { createStore } from 'jotai'
import { ipcServices } from '../../../src/renderer/src/lib/ipc'
import { saveSettingAtom } from '../../../src/renderer/src/store/settings'

const store = createStore()
const probe = {
  async preferences(downloadPath: string, configPath: string) {
    for (const [key, value] of Object.entries({
      downloadPath,
      browserForCookies: 'none',
      cookiesPath: '',
      proxy: '',
      configPath,
      downloadSubtitles: false,
      embedSubs: false,
      writeAutoSubs: false,
      embedThumbnail: false,
      embedMetadata: false,
      embedChapters: false
    })) {
      await store.set(saveSettingAtom, { key, value })
    }
    return ipcServices.settings.getAll()
  },
  info(url: string) {
    return ipcServices.download.getVideoInfo(url)
  },
  start(id: string, url: string) {
    return ipcServices.download.startDownload(id, {
      url,
      type: 'video',
      format: 'best',
      containerFormat: 'original'
    })
  }
}
Object.assign(window, { probe })
document.body.innerHTML = '<output>Isolated desktop IPC diagnostic</output>'
