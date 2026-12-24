import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { requests } from '../../shared/Parties.model'
import { PartyChosenPath } from '../lib/parties/PartyChosenPath'
import { partyOperations } from '../lib/parties/PartyOperations'
import { absolute, MCP_PARTY_CLIENT, procedure, read, run } from './party-tool-runtime'
import { type DesktopMcpTool, defineMcpSchemaTool } from './tool'

const { partyId } = requests.Folders.fields
/** SetFolder is a union; MCP needs an object root, so both actions share one struct. */
const folderInput = S.Struct({
  partyId,
  accountId: S.optionalKey(
    partyId.annotate({
      description: 'Change the folder of this linked account instead of the folder of the party.'
    })
  ),
  action: S.Literals(['set', 'clear']),
  directory: S.optionalKey(absolute),
  moveExisting: S.optionalKey(
    S.Boolean.annotate({
      description: 'With set: also move the files that are already saved. Omitted means false.'
    })
  )
}).check(
  S.makeFilter((input) =>
    input.action === 'set'
      ? input.directory !== undefined || 'set needs directory'
      : (input.directory === undefined && input.moveExisting === undefined) ||
        'clear takes only partyId and accountId'
  )
)

/** The download folder of a party or a linked account, and downloads added on a party's page. */
export function createMcpPartyFolderTools(): DesktopMcpTool[] {
  return [
    procedure(
      'get_party_folders',
      'Folders',
      "Read where new downloads of a party go: the general download folder, the party's own folder (null when it has none) and the linked accounts with a folder of their own. An account folder wins over the party folder, and the party folder over the general folder.",
      read
    ),
    defineMcpSchemaTool(
      'set_party_folder',
      "Set or clear the folder for a party's new downloads, or for one linked account with accountId. A party folder replaces the general download folder and keeps the usual subfolders of each site; an account folder receives the files directly. A missing folder is created. The folder is used by every later download of the party's linked accounts and by add_party_links; a download that was given its own folder keeps it. moveExisting=true also moves the saved files, which can take a while: moved and incomplete count the files that moved and that stayed. If the call times out, read recentMaintenance in get_party_status before you repeat it. clear returns to the folder that applied before and moves nothing. The window asks with a folder dialog; here directory replaces it.",
      folderInput,
      ({ action, directory, moveExisting, ...target }, signal) =>
        run(
          partyOperations
            .SetFolder(
              action === 'set'
                ? { ...target, action: 'choose', moveExisting: moveExisting ?? false }
                : { ...target, action: 'clear' },
              MCP_PARTY_CLIENT
            )
            .pipe(Effect.provideService(PartyChosenPath, Option.fromUndefinedOr(directory))),
          signal
        )
    ),
    procedure(
      'add_party_links',
      'AddLinks',
      "Download up to 50 post or media links into a party, as pasting them on the party's page does: one-click settings, the party's folder, and each file linked to the party when its download has finished. started lists new download ids and existing the ones that were already saved or under way; read them with list_tasks or get_task. A skipped row with reason=profile is an account address: link it with preview_party_accounts. reason=collection is a playlist or gallery page without a single post."
    )
  ]
}
