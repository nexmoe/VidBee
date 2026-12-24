import * as S from 'effect/Schema'
import { requests } from '../../shared/Parties.model'
import { answerBytes, boundedRows, call, procedure, read } from './party-tool-runtime'
import { type DesktopMcpTool, defineMcpSchemaTool } from './tool'

const listedMembers = 20
const maxMembers = 500
const healthInput = S.Struct({
  ...requests.Health.fields,
  includeSources: S.optionalKey(
    S.Boolean.annotate({
      description:
        'false leaves out the counts per account and listing, which can be long. Default true.'
    })
  ),
  sourcesOffset: S.optionalKey(
    S.Int.check(S.isGreaterThanOrEqualTo(0)).annotate({
      description: 'Sources to skip: nextSourcesOffset of the previous answer. Default 0.'
    })
  )
})
const recoveryInput = S.Struct({
  ...requests.Recovery.fields,
  confirm: S.optionalKey(
    S.Boolean.annotate({
      description:
        'Required as true for restore: the user agreed to lose every library change made after the backup.'
    })
  )
}).check(
  S.makeFilter(
    (input) =>
      input.action !== 'restore' ||
      input.confirm === true ||
      'restore replaces the party library with the last backup. Every account link, appearance answer, reference and exclusion made after that backup is lost; media files stay on disk. Ask the user, then repeat with confirm=true'
  )
)

/** Coverage, file checks and recovery of the party library. */
export function createMcpPartyHealthTools(): DesktopMcpTool[] {
  return [
    defineMcpSchemaTool(
      'get_party_health',
      `Read how complete the saved files of the mapped posts are, for all parties or the given scope. counts holds the posts per state: present, missing (was saved, the file is gone), partial, never (not downloaded yet), unavailable, unknown and changed. sources repeats the counts per account and listing, up to 100 in one answer; pass nextSourcesOffset as sourcesOffset, or set includeSources=false once you know them. rows is one page of posts, filtered by state, which does not change counts; use offset (nextOffset of the page before) and limit (default 50, maximum 100). An answer has a size limit, so a page can be shorter than limit. A row lists up to ${listedMembers} missing files as members and their number as memberTotal; pass its mappedId to list up to ${maxMembers}. scan is the progress of scan_party_health. To get missing files back use preview_party_recovery, for new posts preview_party_downloads.`,
      healthInput,
      async ({ includeSources = true, sourcesOffset = 0, ...input }, signal) => {
        const report = await call('Health', input, signal)
        const memberLimit = input.mappedId === undefined ? listedMembers : maxMembers
        const rows = report.rows.map((row) => ({
          ...row,
          members: row.members.slice(0, memberLimit),
          memberTotal: row.members.length
        }))
        const sources = includeSources
          ? boundedRows(report.sources, sourcesOffset, 100)
          : { rows: [], nextOffset: null }
        const used = Buffer.byteLength(JSON.stringify(sources.rows))
        const page = boundedRows(rows, 0, rows.length, answerBytes - used)
        const end = (input.offset ?? 0) + page.rows.length
        return {
          ...report,
          sources: sources.rows,
          sourcesTotal: report.sources.length,
          nextSourcesOffset: sources.nextOffset,
          rows: page.rows,
          nextOffset: end < report.total && page.rows.length > 0 ? end : null
        }
      },
      read
    ),
    procedure(
      'scan_party_health',
      'ScanHealth',
      'Check on disk whether the saved files of the mapped posts still exist. action=start without filters checks every party and replaces a check that is running or paused. pause stops it, resume continues. Account changes, moving files, forgetting an item, recovery and an app restart also pause it; call resume afterwards. Returns at once: poll get_party_health and read scan until its phase is complete or failed. A check changes no file and starts no download.'
    ),
    procedure(
      'preview_party_recovery',
      'PreviewRecovery',
      "Count the downloads that would bring missing files back, for all parties or the given scope, without starting them. Recovery runs the original download again, so it may also download other files of the same gallery. eligible includes downloads whose last retry failed; queued ones are already under way; unavailable ones can't be repeated because their download record is gone. Show the counts to the user, then pass token to apply_party_recovery within five minutes. The token works once.",
      { readOnlyHint: true }
    ),
    procedure(
      'apply_party_recovery',
      'ApplyRecovery',
      'Queue the downloads counted by preview_party_recovery, using its token once. Do this only after the user agreed to the counts. Returns admitted, skipped and failed. Follow the downloads with list_tasks; the files appear in the library after they finish.',
      { openWorldHint: true }
    ),
    defineMcpSchemaTool(
      'run_party_recovery',
      'Look after the party library itself, not the media files. backup saves a copy of the library and replaces the previous backup. restore puts the last backup in place of the current library: every account link, appearance answer, reference and exclusion made after that backup is lost, while media files stay on disk; it needs confirm=true after the user agreed. retry opens the library again after a failure and finishes an interrupted cleanup, which other tools report as cleanup. get_party_status shows whether a backup exists (backup), and its recentMaintenance keeps the results of the last runs, also when the library cannot be read afterwards. restore and retry end every cursor and preview token.',
      recoveryInput,
      ({ action }, signal) => call('Recovery', { action }, signal),
      { destructiveHint: true }
    )
  ]
}
