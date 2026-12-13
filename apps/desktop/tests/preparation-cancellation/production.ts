import { createServices } from 'electron-ipc-decorator'
import { TASK_QUEUE_DDL_V1 } from '../../../../packages/db/src/task-queue'
import { YtDlpExecutor } from '../../../../packages/downloader-core/src/yt-dlp-executor'
import { TaskQueueAPI } from '../../../../packages/task-queue/src/api/index'
import { SqlitePersistAdapter } from '../../../../packages/task-queue/src/persist/sqlite'
import { AppService } from '../../src/main/ipc/services/app-service'
import { BrowserCookiesService } from '../../src/main/ipc/services/browser-cookies-service'
import { DownloadService } from '../../src/main/ipc/services/download-service'
import { FileSystemService } from '../../src/main/ipc/services/file-system-service'
import { HistoryService } from '../../src/main/ipc/services/history-service'
import { SettingsService } from '../../src/main/ipc/services/settings-service'
import { ThumbnailService } from '../../src/main/ipc/services/thumbnail-service'
import { getDatabaseConnection } from '../../src/main/lib/database'
import { downloadEngine } from '../../src/main/lib/download-facade'
import {
  clearExtensionCookies,
  getExtensionCookieConnection,
  handleExtensionCookies
} from '../../src/main/lib/extension-cookies'
import { configureDevelopmentExtensionOrigins } from '../../src/main/lib/extension-origin'
import { ffmpegManager } from '../../src/main/lib/ffmpeg-manager'
import {
  getDesktopTaskQueue,
  isDesktopTaskQueuePersistent,
  startDesktopTaskQueue,
  stopDesktopTaskQueue
} from '../../src/main/lib/task-queue-host'
import { ytdlpManager } from '../../src/main/lib/ytdlp-manager'
import { settingsManager } from '../../src/main/settings'

export const production = {
  createServices,
  AppService,
  BrowserCookiesService,
  DownloadService,
  FileSystemService,
  HistoryService,
  SettingsService,
  ThumbnailService,
  getDatabaseConnection,
  downloadEngine,
  clearExtensionCookies,
  getExtensionCookieConnection,
  handleExtensionCookies,
  configureDevelopmentExtensionOrigins,
  ffmpegManager,
  getDesktopTaskQueue,
  isDesktopTaskQueuePersistent,
  startDesktopTaskQueue,
  stopDesktopTaskQueue,
  ytdlpManager,
  settingsManager,
  TASK_QUEUE_DDL_V1,
  YtDlpExecutor,
  TaskQueueAPI,
  SqlitePersistAdapter
}
