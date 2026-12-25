import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as S from 'effect/Schema'
import { requests } from '../../shared/Parties.model'
import { PartyChosenPath } from '../lib/parties/PartyChosenPath'
import { partyOperations } from '../lib/parties/PartyOperations'
import { absolute, call, MCP_PARTY_CLIENT, procedure, read, run } from './party-tool-runtime'
import { type DesktopMcpTool, defineMcpSchemaTool } from './tool'

const { partyId } = requests.Folders.fields
/** Why the folder of one account can be refused. A folder is kept per site and name, not per account. */
export const sharedName =
  'An account of another party has the same name on this site, so the folder would apply to both.'
/** SetFolder is a union; MCP needs an object root, so both actions share one struct. */
const folderInput = S.Struct({
  partyId,
  accountId: S.optionalKey(
    partyId.annotate({
      description:
        'A linked account of the party, from list_party_profiles. Changes the folder of this account instead of the folder of the party.'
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

const hasSignIn = (value: string): boolean => {
  if (!URL.canParse(value)) {
    return false
  }
  const { username, password } = new URL(value)
  return username !== '' || password !== ''
}
/** The window takes an address with a sign-in. An agent must not pass one, because its transcript keeps every call. */
const linksInput = S.Struct({
  ...requests.AddLinks.fields,
  urls: requests.AddLinks.fields.urls.check(
    S.makeFilter((urls) =>
      urls.flatMap((url, index) =>
        hasSignIn(url)
          ? [
              {
                path: [index],
                issue:
                  "This address contains a user name or password. This tool refuses it, because an agent's calls stay in its transcript, where a sign-in must not appear. No link of this call was started. Leave the address out, or ask the user to paste it on the party's page in VidBeep."
              }
            ]
          : []
      )
    )
  )
})

/** The download folder of a party or a linked account, and downloads added on a party's page. */
export function createMcpPartyFolderTools(): DesktopMcpTool[] {
  return [
    procedure(
      'get_party_folders',
      'Folders',
      "Read where new downloads of a party go (partyId from find_parties): general is the general download folder, directory the party's own folder or null, and accounts lists the linked accounts with a folder of their own (accountId as in list_party_profiles). An account folder wins over the party folder, and the party folder over the general folder. Change them with set_party_folder.",
      read
    ),
    defineMcpSchemaTool(
      'set_party_folder',
      [
        'Set or clear the folder for new downloads of a party (partyId from find_parties), or of one linked account with accountId (from list_party_profiles).',
        'A party folder takes the place of the general download folder and keeps the usual subfolders of each site. An account folder always wins and receives the files directly; its change is refused while another party has an account with the same name on that site. A missing folder is created. The window asks with a folder dialog; here directory replaces it.',
        "The folder applies to every download of the party's linked accounts that starts from now on, queued ones and retries included. A download that was given a folder of its own keeps it only outside the general folder; a folder inside the general folder moves below the party folder.",
        'A single post link counts only if its address names a linked account, or if a finished mapping of that account lists the post and the party library was opened since VidBeep started, which this call does. For any other link use add_party_links.',
        'moveExisting=true also moves the saved files and can take a while. The result counts moved files, incomplete ones that failed and are still where they were, and kept ones that stay on purpose: those in a folder that someone chose outside the general folder, or in the care of an account or another party with a folder of its own. If the call times out, read recentMaintenance in get_party_status before you repeat it.',
        'clear returns to the folder that applied before and moves nothing. Check the result with get_party_folders.'
      ].join(' '),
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
          signal,
          {
            claimed: `${sharedName} Nothing was changed. The folder of the whole party does not replace it: while both parties hold the name, a download that names this account follows neither party's folder. Only downloads started from the party follow its folder, unless the account has one already. To free the name, join the two accounts or unlink one of them with preview_party_accounts.`
          }
        )
    ),
    defineMcpSchemaTool(
      'add_party_links',
      [
        "Download up to 50 post or media links into a party (partyId from find_parties), as pasting them on the party's page does: one-click settings, the party's folder, and each file linked to the party when its download has finished. Give full http or https addresses without a user name or password: one that contains them refuses the whole call.",
        'started lists the ids of new downloads and existing the ones that were already saved or under way. Follow them with get_task: status=starting means that the page is still being read, and the id appears in list_tasks after that; status=failed says why it never got that far. "Task not found" means that the download was removed, or that VidBeep restarted before it began; add the link again.',
        'link counts the downloads that are linked now (linked), that are linked when they finish (waiting) and that no longer exist (missing). link.already lists the ones that this party had before, and link.restored the files that were unlinked before and are back.',
        'unlinked appears only when the library refused a link: its code says why and its taskIds are downloads that the party does not have, although started or existing names them. Nothing after them was started. Link them with link_party_media, or stop the started ones with cancel_download.',
        'A skipped row with reason=profile is an account address: link it with preview_party_accounts. reason=collection is a playlist or gallery page without a single post. reason=failed could not be started; message says why when the app knows.',
        'To undo, stop the started ids with cancel_download and unlink started and existing ids with link_party_media linked=false, except those in link.already, then call unlink_party_item for each row of link.restored. If the call is interrupted, downloads that had begun stay linked; the same links then return them as existing.'
      ].join(' '),
      linksInput,
      (input, signal) => call('AddLinks', input, signal),
      { openWorldHint: true }
    )
  ]
}
