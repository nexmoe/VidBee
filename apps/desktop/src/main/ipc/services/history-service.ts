import { type IpcContext, IpcMethod, IpcService } from 'electron-ipc-decorator'
import type { DownloadHistoryItem } from '../../../shared/types'
import { historyManager } from '../../lib/history-manager'
import { FileSystemService } from './file-system-service'

class HistoryService extends IpcService {
  static readonly groupName = 'history'

  @IpcMethod()
  getHistory(_context: IpcContext): DownloadHistoryItem[] {
    return historyManager.getHistory()
  }

  @IpcMethod()
  getHistoryById(_context: IpcContext, id: string): Promise<DownloadHistoryItem | undefined> {
    return historyManager.getHistoryById(id)
  }

  @IpcMethod()
  addHistoryItem(_context: IpcContext, item: DownloadHistoryItem): void {
    historyManager.addHistoryItem(item)
  }

  /** If requested, delete the resolved media file after dependent work has stopped. */
  @IpcMethod()
  removeHistoryItem(_context: IpcContext, id: string, filePath?: string): Promise<boolean> {
    if (filePath === undefined) {
      return historyManager.removeHistoryItem(id)
    }
    return historyManager.removeHistoryItem(id, async () => {
      if (!(await FileSystemService.deleteLocalFile(filePath, true))) {
        throw new Error('Failed to delete the media file')
      }
    })
  }

  @IpcMethod()
  removeHistoryItems(_context: IpcContext, ids: string[]): Promise<number> {
    return historyManager.removeHistoryItems(ids)
  }

  @IpcMethod()
  removeHistoryByPlaylistId(_context: IpcContext, playlistId: string): Promise<number> {
    return historyManager.removeHistoryByPlaylistId(playlistId)
  }

  @IpcMethod()
  clearHistory(_context: IpcContext): Promise<void> {
    return historyManager.clearHistory()
  }

  @IpcMethod()
  getHistoryCount(_context: IpcContext): {
    active: number
    completed: number
    error: number
    cancelled: number
    total: number
  } {
    return historyManager.getHistoryCount()
  }
}

export { HistoryService }
