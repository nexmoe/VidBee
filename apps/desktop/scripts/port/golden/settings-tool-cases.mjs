import { FIXTURE_IDS as ids } from './build-fixture.mjs'

export const SETTINGS_READ_TOOLS = [
  'get_setting',
  'get_whats_new_status',
  'list_installed_browsers',
  'get_extension_connection',
  'inspect_cookie_health',
  'get_browser_profile_path',
  'validate_browser_profile_path',
  'get_cloud_transcription_models',
  'get_transcript_playback_cues',
  'get_transcript_source_cues',
  'get_transcript_partials',
  'get_transcription_model_prep'
]

export async function runSettingsToolCases(call) {
  const downloadId = ids.completed
  await call('permission', 'get_setting', { key: 'agentManagementTools' })
  const release = await call('default', 'get_whats_new_status')
  await call('current', 'mark_whats_new_seen', { id: release.id })
  await call('unconfirmed', 'reset_settings')
  await call('automatic', 'set_tiktok_sign_in', { mode: 'auto' })
  await call('after-selection', 'get_setting', { key: 'tiktokSignIn' })
  await call('default', 'list_installed_browsers')
  await call('default', 'get_extension_connection')
  await call('empty', 'set_extension_source_order', { sourceIds: [] })
  await call('missing', 'remove_extension_source', {
    sourceId: 'a'.repeat(64),
    revision: 'b'.repeat(64),
    confirm: true
  })
  await call('none', 'inspect_cookie_health', {
    input: { browser: 'none', profile: '', cookiesPath: '' }
  })
  await call('chrome', 'get_browser_profile_path', { browser: 'chrome' })
  await call('empty', 'validate_browser_profile_path', { browser: 'chrome', profilePath: '' })
  await call('invalid', 'get_cloud_transcription_models', { unexpected: true })
  await call('missing', 'prepare_transcript', { downloadId: 'golden-unknown' })
  await call('page', 'get_transcript_playback_cues', { downloadId, limit: 1 })
  await call('page', 'get_transcript_source_cues', { downloadId, key: 'captions:en', limit: 1 })
  await call('completed', 'get_transcript_partials', { downloadId })
  await call('default', 'get_transcription_model_prep')
  await call('unconfirmed', 'redownload_transcription_models')
  await call('invalid', 'ensure_asr_tier', { tier: 'invalid' })
  await call('invalid', 'set_asr_tier', { tier: 'invalid' })
  await call('unconfirmed', 'cancel_asr_tier', { tier: 'minimal' })
  await call('unconfirmed', 'cancel_subtitled_video_export')
}
