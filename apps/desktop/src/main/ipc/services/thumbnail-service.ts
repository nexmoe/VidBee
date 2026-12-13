import { type IpcContext, IpcMethod, IpcService } from 'electron-ipc-decorator'
import { thumbnailCache } from '../../lib/thumbnail-cache'
import { resolveUrlPreviewThumbnail } from '../../lib/url-preview-thumbnail'
import { settingsManager } from '../../settings'

class ThumbnailService extends IpcService {
  static readonly groupName = 'thumbnail'

  @IpcMethod()
  async getThumbnailPath(
    _context: IpcContext,
    url: string | null | undefined
  ): Promise<string | null> {
    if (!url) {
      return null
    }

    return thumbnailCache.getThumbnailUrl(url, settingsManager.get('proxy'))
  }

  @IpcMethod()
  async getUrlPreviewThumbnail(
    _context: IpcContext,
    url: string | null | undefined
  ): Promise<string | null> {
    return resolveUrlPreviewThumbnail(url, () => settingsManager.get('proxy'))
  }
}

export { ThumbnailService }
