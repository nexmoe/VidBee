# Parties interface inventory

21 December 2026 · desktop renderer at `a438f4ba2b` · before redesign

Benjamin asked for a clean, consistently spaced, plain-language experience across Parties and every subpage. This is the factual input to the independent design panel. The scope includes the desktop entry points, two URL patterns, nested views, conditional states and dialogs. The shared download dialog, profile mapper, player, transcript page and system pickers are integration boundaries. Their internals and the rest of the desktop shell are outside this feature.

## What people come here to do

| Object | Job | What must remain true |
| --- | --- | --- |
| Party | Find or create a person, organization or collective | A party may have no files or accounts |
| Account | Associate a profile and correct ownership | A link cannot silently transfer another party’s profile |
| Source | Decide whether a particular discovery belongs to an account | Account evidence and a person's appearance are independent |
| Post | Check what was saved from an account | Unknown, unavailable, never saved and missing are different |
| File | Find, open, move and inspect a local image, video or audio file | One file can have several copies and sources |
| Appearance | Answer who is in an image or video | The subject can differ from the account owner |
| Portrait, cover and reference | Represent a party or select a useful example | A portrait can come from disk. A reference and an appearance are separate decisions |
| Saved social information | Collect authorized records and search them | A tag alone cannot confirm an appearance |
| Download or recovery | Review the scope, costs and consequences before queuing work | Already queued jobs have their own lifecycle |
| Training selection | Inspect, compare, caption and approve images | Drafts, held-out evaluation images and final export have different consequences |
| Library record | Hide for one party, forget for everyone, or allow rediscovery | Forgetting removes records, preserves disk files and does not undo itself when rediscovery is allowed |

## Evidence and limits

- **N** means a native Linux accessibility snapshot and screenshot in a private Electron session. The computer-use plugin was unavailable. The equivalent agent-desktop workflow used an isolated display, D-Bus and temporary data. Sixty-two named PNGs include repeated states and returns. It used real renderer components with synthetic data. No personal library or running app was opened.
- **R** means an instrumented render or interaction at 1440 × 900, 768 × 1024 and 390 × 844. There were 31 scenarios at each width. This second pass used the complete Tailwind source set and corrected fixture totals. Measurements below come from that pass.
- **S** means source or contract inspection. A row marked N or R covers the screen and representative navigation. Conditional and consequential branches in the same row are S unless independently exercised. The fixture did not modify a real account, move a file, start a download or export user data.
- A syntax-tree census of the entry point, Parties components and two shared mapping controls found **54 functions with JSX elements, 880 element sites, 211 JSX event bindings and 462 translation calls**. Fragment-only `SourceReason`, hooks, helper functions, CSS, effects and imported controls are accounted for separately. The local audit bundle includes a per-site catalog with baseline file, line, props, handler, translation key and service call. Counts are source sites, never estimates of visible controls.

## From atoms to layouts

| Level | Inventory |
| --- | --- |
| Atoms | Headings, body, help, captions, counts, origin, source reason, timestamps, byte and quality values, paths, code, status text, error and loading announcements, focus ring, selected and disabled states, progress bar, separator, initials, photo, poster and media fallback. Links, native and shared buttons, menu items, close control, single-line text, search, number and multiline fields, select, option, native and shared checkbox, labels, legends, disclosures and summaries. |
| Icon atoms | Search, plus, minus, refresh, settings, users, camera, activity, download, scissors, network, close, left/right arrows, image, music and video. Icons can be decorative or the only visible button content. |
| Molecules | `PartyCover` tries portrait, cover then initials. `TilePreview`, `TileLabel`, `OriginLabel`, `SourceReason`, `DetailRow`, `ProfileOptions`, `Reference`, `TranscriptLink`, `PartyHistoryNotice`, `PartyShortcutItem`, `PartyShortcutButton`, `PartyError`, `EmptyPartyView`, `PartyPageFooter`, `MapAutoDownloadToggle`. Inline search and scope fields, segmented answers, item checkboxes, group headings, status counters and preview rows compose these primitives. |
| Organisms | `IndexControls`, `CreateParty`, `PartyPortrait`, `PortraitPicker`, `PartyMapped`, `PartyViewer`, `ReviewTarget`, `ItemDetails`, `PartyItemSocial`, `PartyAccounts`, `AccountDialog`, `PartyAccountsSources`, `PartyMapAccounts`, `ProfileMapBatchStatus`, `PartySocial`, `CollectForm`, `CollectionHistory`, `EvidenceBrowser`, `GraphExport`. |
| Organisms continued | `PartyHealth`, `HealthPanel`, `PartyDownloads`, `Planner`, `Review`, `Batch`, `PartyCuration`, `Workspace`, `Editor`, `PartyQualityPreflight`, `CaptionAudit`, `CoverageGaps`, `PartyUnavailable`, `PartyExclusions`, `ForgetPartyItem`, `PartyMaintenance`. |
| Layouts | `Parties` owns the page, index revision and maintenance. `Directory` owns a header, searchable list, pagination and footer. `PartyDetail` owns breadcrumb, object header, tab navigation, toolbar, selected viewer, result grid or grouped posts, secondary lists and footer. `PartyDialog` wraps seven dialog sites. Accounts, downloads, health, social and curation also use shared dialog primitives directly. Viewer and editor have separate split layouts. |
| Shared boundaries | Base UI dialog, title, description, trigger and close, router Link, DownloadDialog, ZoomPanImage, TranscriptVideoJsPlayer, profile mapper launch event, file chooser, save destination and history/subscription shortcuts. |

## Page and transition matrix

Each line captures the task, reachable states and exits. Triggers that run asynchronous tasks also have pending, success, failure and retry or dismissal paths where the existing contract permits them.

| Surface | User's question | Entry, transitions and return | Proof |
| --- | --- | --- | --- |
| History and subscriptions | Which party owns this account? | Resolve visible URLs in groups of 100. Owned opens detail. Unowned opens directory with a pending address. Unresolvable has no shortcut. A history deletion notice explains retained library data. | R, S |
| Directory, `/parties` | Where is the party I want? | Search by name or account, read type, account and file totals, load more, follow row, open global tools or refresh. Pending address survives selection or creation. Distinguish initial empty, no match, partial, loading and error. | N, R |
| Create | Who or what am I adding? | Enter name, choose person, organization or collective, cancel or submit. Guard empty and busy states. Success opens the new party. | N, R, S |
| Detail, `/parties/$partyId` | Whose files am I looking at? | Return to directory, inspect picture, choose Library, Mapped or Appearances. Linked-address entry opens accounts directly. Closing consumes the route parameter. | N, R |
| Picture | Which image represents this party? | Pick a library image, load more, open a disk picker, remove portrait or close. Pending write blocks conflicting exit. A failed image falls back to cover or initials. | N, R, S |
| Library | Which local files match? | Search captions, comments, mentions and hashtags. Filter by account, media, confirmed appearances, absent answers or references. Load accounts, reset filters, link accounts or load more results. Open a tile independently of selecting it for a move. | N, R, S |
| Move | What am I moving? | Check individual files or scope by account, choose a folder, cancel, complete or get a partial report. Filter changes clear checked versions. | N, R, S |
| Mapped | What has been saved from these accounts? | Group by account and listing, filter by account or missing files, inspect saved versus expected, recover one post, open account controls or link accounts. Explain automatic downloads. | N, R, S |
| Appearances | Who is visible in this file? | Choose account, image or video and answer filter. Auto-open first eligible row, keep a reviewed row pinned when it leaves a filter, close to queue or open another row. The queue belongs to the current party. Changing the subject changes whose answer is shown and edited. | N, R, S |
| Viewer | What is in this file? | Open and verify. Zoom, pan, fit or play, move to previous or next including page boundary, retry unavailable media. Close restores tile or gallery focus. Audio omits visual review. | N, R, S |
| Appearance answer | Whom am I reviewing? | Search another party, select subject, answer appears, absent or clear. A library file can lead to the review queue. Subject, reviewed file and account owner may differ. | N, R, S |
| Details and references | Where did it come from and how is it used? | Toggle a reference or cover. Switch sources, copies and parties, load more, open file-specific social details, inspect visibility, hide for this party or preview forgetting. | N, R, S |
| Transcript | Can I resume after reading? | Open the transcript for a matching download. Back restores route entry, filters, depth, target, scroll and viewer focus. A removed row falls back to the gallery. | S |
| Accounts | Which profiles belong here? | Inspect linked accounts, open a profile, start group mapping, change auto-download, undo the last change or enter correction. A count signals uncertain sources. | N, R, S |
| Link and transfer | What will change hands? | Paste up to 100 addresses or search and select saved profiles. Preview links or explicitly transfer a claimed profile. Inspect affected files, retained links, invalid and duplicate rows. Remove an input, recheck stale data, apply or cancel. | N, R, S |
| Account corrections | Did a handle change owners? | Join a renamed profile to a selected account, split reused handles by selected sources, unlink or undo. Preview, recheck affected data and confirm or return to linked accounts. | S |
| Source review | Which files belong with this account? | Filter uncertain, attached or dismissed rows. Page forward or restart, select current versions and attach, dismiss, reopen or preview split. Report results independently of appearance decisions. | N, R, S |
| Mapping queue | What is still running? | Start linked profiles, pause, resume, retry, cancel or discard when permitted. Show errors, stopping and completion. Profile mapper handoff is explicit. | S |
| Social collection | What may I collect? | Choose a supported linked account and record types. Explain permission and comment scope, start, show queued or error, switch panels or close. | N, R, S |
| Collection history | What was collected? | Refresh, inspect status, reason and count per run, request cancellation, paginate. | N, R, S |
| Saved social information | What did an account say or tag? | Search captions, comments, replies, tags, followers and following. Scope by account or file, load more and distinguish historical observations from identity decisions. | N, R |
| Export | Whose data will be saved? | Expand library-wide graph export, inspect scope, choose a destination or cancel, report saved or failed state. | N, S |
| Library Health | Which posts have missing files? | Open globally or per party. Scan, inspect progress and scan scope, filter by state, party, account or source. Expand sources and missing members, page, inspect one post or reset. | N, R, S |
| Recovery | What can actually be recovered? | Preview eligible, queued, unavailable and failed totals. Cancel or apply. Confirmed missing files alone qualify. | N, R, S |
| Batch downloads | What should I download? | Choose party, account and listing groups, policy and media type. Review estimates, free space and exclusions, then start. Edits invalidate the previous preview. | N, R, S |
| Download activity | What will pausing stop? | Inspect active, pending, completed, skipped and failed counts, pause, resume, retry or cancel future additions. Existing queue continues. | N, R, S |
| Training workspace | Which verified images are suitable? | Person only. Check originals, inspect quality, select an image, crop and reset, compare up to three references, label the session and framing, add captions and notes. | N, R, S |
| Selection and export | What have I approved or held out? | Save draft, skip, reserve or approve. Inspect gaps, repeated captions, duplicates and stale edits. Jump to a problem, retry, discard or keep working. Acknowledge warnings before exporting. | R, S |
| Unavailable and hidden | Can I get this file back? | Review missing local copies and preview forgetting. Separately list party-only exclusions and verify before restoring. | N, R, S |
| Forget | What will everyone lose? | Preview affected copies, sources, parties, answers and references. Page through details. Cancel or confirm against the matching preview. Preserve files on disk. | N, R, S |
| Library maintenance | Can I restore the library or rediscover an item? | Create a backup, confirm restore or retry recovery. Page through ignored identifiers, confirm allowing rediscovery or cancel. Expose cleanup and recovery status. | N, R, S |

## Cross-cutting transitions and baseline findings

- The query helpers poll status only while visible, accept newer revisions, discard late results, retry stale pagination and preserve loaded depth. Detail remembers filters per party for up to 20 parties in a window. Switching filters clears viewer and move selections. Route changes, modal focus, busy guards and the transcript return path are behavior contracts.
- With one synthetic person, three accounts and 13 files, the top of the first preview was **424, 529 and 634 px** at the three widths. At 390 px it moved to **701 px** after selecting a file. A long display name put it at **712 px** before selection. Five peer utility buttons occupied four rows at that width.
- Move checkboxes sat between grid rows. A disabled zero-selection button and repeated totals occupied space before any file was selected. Several cards extended 71 px beyond their text. The search hint clipped. The appearance count in navigation referred to confirmed answers while the review queue included unanswered files.
- The shell, filters and active panel had competing headings. Account management, training and the other dialogs used different gutters, header alignment, close targets and action treatments. Close icons in several dialogs had targets narrower than 18 px.
- Examples of language requiring product knowledge included “Mapped”, “LoRA curation”, “Collect / Social evidence”, “Clear ignore”, “fingerprint”, “judgments”, “profile controls”, “listings” and “library graph”. Some destructive and reversible actions appeared together despite different reach.

See [page semantics](01-party-page.md), [acceptance](09-acceptance.md), [implementation](10-implementation.md) and [social collection](11-social-collection.md) for the underlying rules.
