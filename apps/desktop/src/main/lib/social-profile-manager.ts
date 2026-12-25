import path from 'node:path'
import { SocialProfileManager } from '@vidbee/downloader-core-legacy/social-profile-manager'
import { app } from 'electron'
import { galleryDlManager } from './gallery-dl-manager'
import { announceSocialMaps } from './legacy/MappingEnds.driver'
import { announceAccountPicture } from './parties/AccountPictures'
import { sourceAdmission } from './task-queue-host'
import { ytdlpManager } from './ytdlp-manager'

let manager: SocialProfileManager | null = null

export const getSocialProfileManager = (): SocialProfileManager => {
  manager ??= announceSocialMaps(
    new SocialProfileManager({
      profilePicture: announceAccountPicture,
      storageDir: path.join(app.getPath('userData'), 'social-profiles'),
      resolveYtDlpPath: () => ytdlpManager.getPath(),
      runtime: {
        admission: sourceAdmission,
        resolveBinaryPath: () => galleryDlManager.getPath(),
        resolveExtraArgs: (settings, url) => galleryDlManager.getRuntimeArgs(settings, url)
      }
    })
  )
  return manager
}
