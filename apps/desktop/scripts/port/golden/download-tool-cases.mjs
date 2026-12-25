import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { FIXTURE_IDS as ids } from './build-fixture.mjs'

export const DOWNLOAD_READ_TOOLS = [
  'list_active_downloads',
  'get_download_queue_status',
  'resolve_download_url',
  'get_video_info',
  'get_playlist_info',
  'get_download_history_item',
  'get_download_history_count',
  'get_default_download_path',
  'file_exists',
  'validate_cookies_file',
  'preview_delete_download_file'
]

/** Use synthetic records and missing IDs so the shared profile remains intact for later cases. */
export async function runDownloadToolCases(call, profileDir, mcp) {
  // Three seeded downloads fail offline during startup. Wait for them to leave the live
  // queue before observing active jobs and terminal history in separate requests.
  for (let attempt = 0; attempt < 120; attempt++) {
    const state = (await mcp('get_queue_stats')).result?.structuredContent?.result?.byStatus
    if (state && state.running === 0 && state.processing === 0 && state.queued === 0) {
      break
    }
    if (attempt === 119) {
      throw new Error('Offline download fixture did not settle')
    }
    await delay(250)
  }
  const id = 'golden-unknown'
  const filePath = path.join(profileDir, 'golden-media', 'thumbnail.png')
  await call('default', 'list_active_downloads')
  await call('default', 'get_download_queue_status')
  await call('public', 'resolve_download_url', {
    url: 'https://example.org/watch?v=abc&token=private'
  })
  for (const tool of ['get_video_info', 'get_playlist_info']) {
    await call('invalid-url', tool, { url: 'file:///private' })
  }
  // Without a selection the whole playlist is queued, so only half a range is refused offline.
  await call('half-range', 'start_playlist_download', {
    url: 'https://example.org/list',
    type: 'video',
    startIndex: 1
  })
  await call('missing', 'cancel_download', { id })
  await call('unconfirmed', 'cancel_all_downloads')
  await call('completed', 'get_download_history_item', { id: ids.completed })
  await call('default', 'get_download_history_count')
  await call('missing', 'remove_download_history_item', { id, confirm: true })
  await call('missing', 'remove_download_history_items', { ids: [id], confirm: true })
  await call('missing', 'remove_download_history_by_playlist', { playlistId: id, confirm: true })
  await call('stale', 'clear_download_history', { expectedTotal: 0, confirm: true })
  await call('default', 'get_default_download_path')
  await call('existing', 'file_exists', { filePath })
  await call('binary', 'validate_cookies_file', { filePath })
  await call('missing', 'preview_delete_download_file', { downloadId: id })
  await call('unconfirmed', 'delete_download_file', {
    downloadId: id,
    expectedPath: filePath,
    revision: 'unknown'
  })
  await call('missing', 'open_download_file', { downloadId: id })
  await call('missing', 'save_edited_image_copy', {
    downloadId: id,
    editedPath: filePath,
    format: 'png'
  })
  await call('missing', 'export_skill_document', { name: id })
}
