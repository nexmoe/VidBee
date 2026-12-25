import { normalizeInstagramProfileUrl } from '@vidbee/downloader-core/instagram-url'
import { resolveMappedProfileSource } from '@vidbee/downloader-core/mapped-profile-source'
import { resolveDownloadWorkflow } from '@vidbee/ui/lib/download-workflow'
import * as S from 'effect/Schema'
import { requests } from '../../shared/Parties.model'
import { MapQueueState } from '../../shared/PartyMapQueue.model'
import { absolute, call, type FailureHints, read } from './party-tool-runtime'
import { type DesktopMcpTool, defineMcpSchemaTool } from './tool'

/** An empty struct has no object root in JSON Schema, so a tool without input takes a record without keys. */
const noInput = S.Record(S.String, S.Never)
const queueHints: FailureHints = {
  unavailable:
    'The saved mapping queue cannot be read or written. Ask the user to check that the drive with the VidBeep data has free space and is writable, then read get_map_queue again.'
}
const actions = ['start', 'pause', 'resume', 'retry', 'cancel', 'set_auto_download'] as const
/**
 * Every agent can read the queue, so its address must not hold a password. Not every such address parses, and
 * "user:12/password@host" even names a host and a port. So only an address of a profile that can be mapped counts.
 */
const mappable = S.makeFilter((address: string) => {
  const url = URL.parse(address)
  return (
    (url !== null &&
      ['http:', 'https:'].includes(url.protocol) &&
      url.username + url.password === '' &&
      (normalizeInstagramProfileUrl(address) !== null ||
        resolveMappedProfileSource(address) !== null ||
        resolveDownloadWorkflow(address).surface === 'browser-profile')) ||
    'Provide the full http or https address of a supported profile, without a user name and password'
  )
})
/** ControlMapQueue is a union; MCP needs an object root, so every action shares one struct. */
const queueInput = S.Struct({
  action: S.Literals(actions),
  partyId: S.optionalKey(requests.Get.fields.partyId),
  url: S.optionalKey(
    S.NonEmptyString.check(S.isMaxLength(2048))
      .annotate({ description: 'With start: one profile address, in place of partyId.' })
      .check(mappable)
  ),
  destination: S.optionalKey(absolute),
  runId: S.optionalKey(MapQueueState.fields.runId),
  enabled: S.optionalKey(S.Boolean)
}).check(
  S.makeFilter((input) => {
    if (input.action === 'start') {
      return (
        ((input.partyId === undefined) !== (input.url === undefined) &&
          (input.destination === undefined || input.url !== undefined) &&
          input.runId === undefined &&
          input.enabled === undefined) ||
        'start needs either partyId, or url with an optional destination, and no other field'
      )
    }
    const scoped =
      input.partyId !== undefined || input.url !== undefined || input.destination !== undefined
    if (input.action === 'set_auto_download') {
      return (
        (input.enabled !== undefined && input.runId === undefined && !scoped) ||
        'set_auto_download takes only enabled'
      )
    }
    return (input.enabled === undefined && !scoped) || `${input.action} takes only runId`
  })
)

/** The mapping queue that the window and every agent share. */
export function createMcpPartyMappingTools(): DesktopMcpTool[] {
  return [
    defineMcpSchemaTool(
      'get_map_queue',
      'Read the mapping queue that the window and agents share, and autoDownload, the choice to download what a map finds. queue is null when nothing is queued. Its runId names the run for control_map_queue; every start and every restart of VidBeep gives a new one. Its phase is loading, mapping, downloading, paused, finished or cancelled; processed and total count accounts, and current is the step under way. Poll it every few seconds until the phase is finished, cancelled or paused. stopping=true means that a pause or cancel waits for the current step to end. errors names the account and category that failed and why, for the first 100 of errorCount failures. An error without a label means that the accounts of the party could not be read: with state missing the party does not exist, so cancel the run; otherwise read get_party_status, then resume. finished with total 0 means that the party has no linked live accounts. problem=invalid means that saved progress could not be read: cancel it, then start again. problem=storageError means that progress could not be saved: resume or cancel once the disk has space and is writable. A finished map appears in list_party_mapped_posts after the library scan that follows it. If this tool fails with unavailable, the saved queue is unchanged.',
      noInput,
      (_input, signal) => call('MapQueue', {}, signal, queueHints),
      read
    ),
    defineMcpSchemaTool(
      'control_map_queue',
      "Control the shared mapping queue. start maps every category of all live accounts linked to partyId (from find_parties), or of the one profile at url (from list_party_profiles, or any supported profile address); with autoDownload on it also downloads what is new. It returns at once: follow the run with get_map_queue, which also reports an unknown party. Only one queue exists: accepted=false means that another run is active or paused, or that the action does not fit the phase, and nothing changed; the answer holds the current queue. Give runId with pause, resume, retry and cancel, because the user or another agent may have started a new run since you read the queue: if runId is not the current run, the action is refused, and without it the action applies to whichever run is current, also one you did not start. pause stops after saving progress, resume continues, retry repeats the failed steps of a finished run, and cancel stops a run or discards a paused or finished one. set_auto_download with enabled changes the choice for the window's maps too: turning it off also stops further downloads of the current run, and turning it on again lets a run that was started with it on download again; a run started with it off never downloads. The queue continues while the window is closed and is restored as paused after a restart. For one category of one account use map_party_account. If saving fails with unavailable, a choice set by set_auto_download lasts only until VidBeep closes.",
      queueInput,
      (input, signal) => {
        if (input.action === 'start') {
          return call(
            'ControlMapQueue',
            input.partyId === undefined
              ? {
                  action: 'start',
                  url: input.url ?? '',
                  ...(input.destination === undefined ? {} : { destination: input.destination })
                }
              : { action: 'start', partyId: input.partyId },
            signal,
            queueHints
          )
        }
        return call(
          'ControlMapQueue',
          input.action === 'set_auto_download'
            ? { action: 'autoDownload', enabled: input.enabled === true }
            : {
                action: input.action,
                ...(input.runId === undefined ? {} : { runId: input.runId })
              },
          signal,
          queueHints
        )
      },
      // A run visits the sites and may download, and cancel drops its saved progress.
      { openWorldHint: true, destructiveHint: true }
    )
  ]
}
