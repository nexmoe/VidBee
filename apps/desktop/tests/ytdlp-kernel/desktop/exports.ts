import { createServices } from 'electron-ipc-decorator'
import { probeRuntimeDiscovery, probeRuntimes } from '../../../scripts/check-packaged-ytdlp.cjs'
import { DownloadService } from '../../../src/main/ipc/services/download-service'
import { SettingsService } from '../../../src/main/ipc/services/settings-service'
import { resolveBundledResourcesPath } from '../../../src/main/lib/bundled-resources-path'
import { getDatabaseConnection } from '../../../src/main/lib/database'
import { downloadEngine } from '../../../src/main/lib/download-facade'
import { ffmpegManager } from '../../../src/main/lib/ffmpeg-manager'
import {
  getDesktopTaskQueue,
  isDesktopTaskQueuePersistent,
  startDesktopTaskQueue,
  stopDesktopTaskQueue
} from '../../../src/main/lib/task-queue-host'
import { runYtDlpMetadataCommand } from '../../../src/main/lib/yt-dlp-metadata-command'
import { resolveElectronNodePath } from '../../../src/main/lib/ytdlp-js-runtime'
import { runKernelCommand } from '../../../src/main/lib/ytdlp-kernel-command'
import { initializeYtDlpKernelService } from '../../../src/main/lib/ytdlp-kernel-host'
import { ytdlpManager } from '../../../src/main/lib/ytdlp-manager'
export const fixture = {
  probeRuntimes,
  probeRuntimeDiscovery,
  resolveElectronNodePath,
  createServices,
  SettingsService,
  DownloadService,
  downloadEngine,
  getDesktopTaskQueue,
  startDesktopTaskQueue,
  stopDesktopTaskQueue,
  isDesktopTaskQueuePersistent,
  getDatabaseConnection,
  ytdlpManager,
  runKernelCommand,
  runYtDlpMetadataCommand,
  initializeYtDlpKernelService,
  ffmpegManager,
  resolveBundledResourcesPath
}
