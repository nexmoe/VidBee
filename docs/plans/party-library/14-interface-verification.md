# Parties interface verification

The [inventory](12-interface-inventory.md) records the question and exits for each screen.
The [panel plan](13-interface-plan.md) explains why selection, confirmation, subject identity
and pending links came first. The screenshots compare the original renderer at
`a438f4ba2b` on the VidBeep fork with the redesign. The code review starts at
`02529c47ec`, which also includes the fork's default pictures from linked accounts.
The redesign covers the renderer, translated copy, tests and local Linux package.
It leaves storage, service contracts, file operations and the installed application unchanged.

For the current result, start with [the third review](#the-third-review).
The [task guide](#finding-your-way), [keyboard paths](#focus-and-transitions)
and [before and after measurements](#measurements) cover the interface.
[Evidence boundaries](#evidence-boundaries) separates the desktop, renderer
and source inspections.

## Finding your way

| Task | Where to go |
| --- | --- |
| Find or add a party | Search by name or account in **Parties**. **Create party** keeps a profile link you arrived with. |
| Check ownership | Open **Accounts**. Choose **Link profiles** to add an account or **Review sources** to decide which files belong to it. Check the named owners before a transfer. **Preview undo** shows the change it can reverse. A later profile link can leave an earlier transfer available to undo. |
| Check for new posts | In **Accounts**, choose **Check all accounts for posts**. When another party or a separate profile already has a check in progress, a message explains which check the buttons control. |
| Find a local file | Open **Library**. Search captions, comments, mentions and hashtags. Use **Filters** on a narrow screen. **Clear filters** restores the full library. |
| Move files | Use the corner checkboxes, then **Move**. **Clear selection** returns to the last checkbox. **Move account files…** moves all available files for the named account, including those outside the filters. Images get new names. Future downloads use the chosen folder. |
| Find gaps in saved posts | Open **Posts**. **Hide fully saved posts** keeps uncertain results in view. **Check files** distinguishes confirmed missing files from unavailable files and unknown totals. |
| Review who appears | Open **Appearances** or **Review who appears** from the viewer. **Change subject** changes whose answer is edited. The queue, references, cover and visibility still belong to the party you opened. The viewer names the owner beside those actions when you review someone else. |
| Inspect or collect social information | Choose **Social records** from **Library**. Collection requires a separate action. The export disclosure explains that a copy includes the entire library. |
| Review or recover downloads | Open **Download posts** or **Check files**. A batch can span several parties. Pause, resume, cancel and retry apply to the whole batch. Pausing or cancelling leaves jobs already in Downloads alone. |
| Choose pictures | A linked account can supply the default picture. Use the camera on the picture to choose or remove it. In the viewer, cover and reference choices are separate. **Training images** is available for people. |
| Hide, forget or recover | **Hide for this party** can be reversed from **Hidden files**. **Forget from library** affects all parties and preserves files on disk. **Find again…** permits rediscovery. It cannot restore lost answers. |

Secondary page actions move into **Tools** as the available width shrinks. Dialogs keep
the same title, close control, body and action order. Focus, hover, selection, disclosures
and opening or closing dialogs provide feedback. Selecting files leaves the gallery in place.

## Focus and transitions

The [screen inventory](12-interface-inventory.md#page-and-transition-matrix)
lists the original entry and exit paths. These are the main keyboard paths in the redesigned screens.

| Action | What the user sees | Where the keyboard goes |
| --- | --- | --- |
| Reveal **Tools** or **Filters** | Extra controls appear below the button in a narrow pane. A wider pane shows them directly. | The button stays focused until the user tabs into the group. If resizing removes the button, the first available control takes its place. |
| Clear all filters | The library or review queue refreshes. The filter count and clear action disappear. | Library search or the account list in **Appearances**. |
| Select a file | The gallery keeps its layout. A check mark, selection outline and bottom action row show what changed. | The checkbox remains visible. **Clear selection** returns to the last checkbox when available. |
| Preview a file | The viewer opens above the gallery. Each file retains its own preview and selection controls. | **Close viewer** on entry. **Previous** and **Next** keep focus while available. **Close viewer** stays reachable while another page loads or a file cannot open. Closing returns to the tile or the gallery heading. |
| Change the review subject | A search and matching people appear alongside the question. | Search first. Choosing a result or pressing Escape returns to **Change subject**. During a save, Escape returns to the question while the button is disabled. |
| Open a dialog | The background dims. The dialog surface stays opaque. A second dialog dims the first. | Focus stays inside. On dismissal it returns to the opener when the opener still exists. |
| Cancel or complete a move | Cancelling leaves the selection intact. Success, an incomplete move and failure each give a distinct result. | The initiating button on cancellation, or the result message after an attempted move. When moving a selection fails, the error appears beside the retry controls. |
| Hide or forget a file | Hiding names the affected party. Forgetting confirms removal from all parties. Both actions leave the file on disk and remove it from the pending move selection. | Each successful removal focuses a fresh confirmation. This includes consecutive removals from **Unavailable files** in **Library** and **Posts**. |
| Check linked accounts | The status gives the current count. If the controls affect another check, they share the explanation shown above them. | If a focused button becomes unavailable, focus follows the status. When the status disappears, focus returns to **Check all accounts for posts**, the dialog title if that button is unavailable, or directory search. Background changes leave other controls alone. |

With motion enabled, the background fades in and the dialog grows from 99%
to full size over 140 ms. Text stays opaque. Closing is immediate. Reduced
motion skips both transitions. Before the change, seven of the eleven dialogs
opened instantly and four animated. The same opening now works whether the
dialog was already on the page or appeared in response to the action.

The renderer checks opened and closed all eleven dialogs at 390 px in the dark
theme and 1440 px in the light theme, with both motion settings. All 44 visits
returned focus. All 824 sampled frames kept the dialog opaque. Each of the
22 regular openings produced one scale transition and one backdrop fade.
The other 22 produced no transition events. The packaged Turkish journey
also verifies reduced motion in **Create party**.

## Measurements

These are CSS pixels from the top of a controlled renderer viewport to the first file,
using the same 13-file sample. The application sidebar is outside this measurement.
The selection column measures the change in position of that file after checking it.

| Viewport | Before | Redesigned | Selection before | Selection now | Long name before | Long name now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1440 × 900 | 424 | 273 | 0 | 0 | 487 | 286 |
| 768 × 1024 | 529 | 273 | 47 | 0 | 541 | 312 |
| 390 × 844 | 634 | 303 | 67 | 0 | 712 | 354 |

The baseline had 45 visible buttons narrower than 18 px across 93 captures. This counts
repeated appearances of controls, including dialog close buttons. The redesigned set had
none. This narrow-button check alone cannot establish touch or keyboard accessibility.

The first keyboard pass at 320 × 568 found that the action bar could cover part or
all of the focused control. The compact buttons now share a row and keyboard navigation
reserves clearance for the translated hint. If the bar would cover a newly checked box,
the pane scrolls just enough to reveal it. This changes the scroll position when needed
and leaves each file in its original place in the gallery.

The repeat pass checked 13 pairs of checkboxes and preview buttons, then the two actions,
at 320 × 568, 390 × 844, 768 × 768 and 1440 × 900 in all 14 languages. All 1,568 focused
controls were fully visible vertically. Clearing the selection returned focus to the
original checkbox in all 56 runs.

In the training editor, Chromium brought the text caret into view but left the
end of the caption below the window edge. The dialog now leaves room for the
field and its counter. A separate pass through the editor and the comparison
view found all 244 keyboard stops visible across the four sizes.

One early 390 px screenshot stopped 35 px short of the end because the
fixture scrolled before the fonts and dialog had settled. The repeat capture
waited for both. In 24 checks across four widths, three languages and two
motion settings, the last button had over 32 px of clearance at the bottom.
After checking the permission box, the tester could tab to the export button. No
export was triggered by those checks. Another 24 checks used Enter to open
**Preview recovery** and Escape to return to the visible preview button.

The create form used to focus its name field before the dialog remembered which
button opened it. The dialog now manages focus. The name comes first and Escape
returns to **Create party**. With the same check on picture, account, social,
file check, download, training, unavailable, hidden, forget and maintenance
dialogs, focus returned to the opener in 22 of 22 cases at 390 and 1440 px.

### Checks added after independent review

The first three reviewers identified 11 required fixes. The following checks
cover those changes and additional issues found while testing them.

- **Keyboard navigation.** Before the fixes, 15 of 42 checks failed when
  the window narrowed with a tool, filter or dialog in use, or when the
  user pressed Escape in the subject results. All 42 passed after the fixes
  in English, Arabic and German, including a forced-colors pass. A second
  sequence of 36 checks passed too.
- **Making the pane wider.** When a focused **Tools** or **Filters** button
  disappears, focus moves to the first control that replaces it. Narrowing the
  pane again keeps that control in view. All 18 cases failed before this change
  and passed afterward. The checks covered the directory, detail tools and
  filters, each open and closed, in English, Arabic and German. The packaged
  Turkish journey also checks both directions and closes **Check files** after
  a resize.
- **Viewing and reviewing.** Deferred page responses exercise both ordinary
  Next and returning to the previous file before the next page arrives.
  The viewer keeps the latest choice and its focus. A simulated update from
  another window replaces a guest's saved answer. The visible verdict, pressed
  buttons and version sent on the next edit agree. Saving a reference for
  the owner leaves the guest's answer visible. Hiding the file removes it from
  the owner's queue and puts focus on the confirmation.
- **File and account changes.** The tests verify that moving account files
  applies to the whole account, independent of active filters. Moving a
  selection uses only the checked file versions. A 48-file fixture exercises
  cancellation, success, incomplete moves and failure from the last two tiles.
  The result receives focus and remains clear of the sticky controls. These
  tests simulate moves. A separate temporary database verifies that undoing
  a transfer preserves a later, unrelated link.
- **Cancelling a move.** In three of 128 trials, a browser frame ran before
  the initiating button was enabled again. Focus went to the gallery heading.
  Focus now returns as soon as the button is available. The same 128 trials
  passed for selections and whole accounts across two widths and four languages.
  Separate tests delay the next frame while cancelling or hiding a file. They
  failed before the fix. All 48 rendered checks for closing the viewer, hiding
  and forgetting a file passed with both motion settings.
- **Checking linked accounts.** With three synthetic profiles and the real
  queue, focus originally dropped to the page in 108 of 144 states as
  controls became unavailable. A failed check could also put a row partly
  outside the window at 320 px. After the fix, 144 dialog states and 144
  keyboard actions kept the active controls in reach. A further 120 checks
  covered the directory, discarding, cancellation, retry and completion
  while the user was doing something else. The checks used 320, 390 and
  1440 px in English, German, Arabic and Japanese. A simulated reader
  supplied the responses. No profiles were contacted or files downloaded.
- **Naming the status.** Native inspection showed that the focused group
  was still named “Pause Cancel checks” after pausing or cancelling.
  [The progress group](../../../apps/desktop/src/renderer/src/components/download/ProfileMapBatchStatus.tsx)
  now gets its name from the current status. In a repeat native session
  the group changed from “Checking accounts” to “Paused”, back to
  “Checking accounts” and then “Cancelled”, with the corresponding count.
  Escape restored focus to **Accounts**. The accessibility tree records
  what the application exposes. It cannot show what every screen reader
  will speak.
- **Shared downloads and language.** The download controls describe a batch
  that can include other parties. Post-type filters alone still show **All
  parties**. Unavailable names fall back to counts. In Arabic, an account title
  keeps its separator between the title and name, the post author aligns with
  the title and the paging arrows follow reading order. The move, batch and
  direction checks passed in all 64 combinations of eight cases, two widths
  and four languages.

## Language and accessibility checks

- The first comparison of eight related translation groups across all 14 languages
  found 586 strings per language. All 8,204 entries had content, with all
  1,442 substitution fields matching the English keys. This checks structure.
  The second review added two messages per language about checks started
  elsewhere. At `53eb7929`, a new comparison found 588 strings per language.
  All 8,232 entries had content. Each language matched all 103 English
  substitution fields. These checks cannot measure how natural a translation
  sounds to a native speaker.
- The narrow dark and wide light checks used Tab and Shift+Tab in 24 dialog
  states in both English and Arabic. Focus began inside the dialog in all 96
  cases. Each of the 2,664 subsequent stops remained inside, fully visible
  and unobstructed at its centre. The test included the open account,
  transfer, recovery, download and comparison forms.
- The weakest measured border contrast against the surrounding surface was
  3.46 to 1 across 58 enabled fields in both themes. Text contrast was at
  least 16.58 to 1 in those fields. The search hint fitted in all 1,008
  combinations of language, width and field.
- axe-core 4.14.1 reported no violations in 89 of 90 scenarios. In the wide
  light audio viewer, the shared player names its `-0:08` control “Show duration,
  8 seconds remaining.” The visible label and accessible name also differed
  before this work. The [shared player](../../../apps/desktop/src/renderer/src/components/transcript/TranscriptVideoJsPlayer.tsx)
  remains a follow-up. Automated checks alone cannot settle contrast over
  changing media, captions, time semantics or the behavior of all assistive
  technology. The dialog traversal above checks the focus questions raised
  by the scanner.

## Visual review

1. **What reads first?** The directory gives most space to names and pictures. The
   detail header identifies the owner. The largest block is the gallery, post list,
   current file or editor. A named question sits beside the file being reviewed.
   In previews, affected records and the consequences lead to the decision.
2. **Do the edges line up?** Directory rows share columns, counts and a trailing
   arrow. Gallery controls, thumbnails and file labels use the same outer edges.
   The last file keeps its normal width on an incomplete row. Dialogs grow with
   their contents up to the viewport limit. Secondary tools wrap before they squeeze
   the primary content. A stable scrollbar prevents a brief reflow on selection.
3. **Where is colour useful?** The design uses True-black flat, seed `1720973910`,
   with no redraw. It retains Inter Variable, uses actual portraits and media for
   identification, and inverts the primary action. Text accompanies status colour.
   The light theme uses the same hierarchy. The shared sidebar retains its own theme.
4. **Do repeated numbers agree?** The directory has nine parties. Nora Reeves has
   three accounts with 9 + 2 + 2 files. Eleven images, one video and one audio file
   make 13. The visual queue has 8 unreviewed + 3 appears + 1 absent = 12. Two files
   are references and one of them is the cover. The 11 posts split 6 + 2 + 3 across
   accounts. File checks show 7 present, 1 partial, 1 never downloaded, 1 unavailable,
   1 unknown, 0 missing and 0 changed. The partial post has 2 of 3 files. Download
   activity shows 5 downloaded + 1 failed + 0 skipped, 3 waiting and 0 already in
   Downloads, for 9 jobs. File, post and job totals have distinct meanings. Directory
   numbers use right-aligned tabular figures in English.
5. **Can users distinguish zero from unknown?** Counts display zero when measured.
   Pending counts are omitted until known. An unknown post total shows only the
   saved count and its status. Partial results have one warning, an unavailable
   directory has one alert with a retry action, and the account review badge names
   the work awaiting a decision. A tag does not count as an appearance.
6. **Can labels be read without a key?** The only progress bar is paired with
   completed and total jobs. File states, answers and source names are written out.
   There is no chart legend. Long names wrap. Mixed-direction names keep their own
   reading direction while aligning with the rest of the row.
7. **What survives a narrow window?** At 390 px, compact rows still show type and
   totals. Tools and filters use labelled disclosures. The viewer and forms stack
   in reading order. Selection stays available at the bottom. At 320 px the search
   field takes a full row when needed to keep its hint readable.

The named people, organizations, account handles, dates, file paths, synthetic media,
post counts and download activity above belong to temporary fixtures. Production
components read the library and service responses. No sample data ships with the UI.

## Evidence boundaries

- **Native interaction.** The computer-use plugin was unavailable. The Linux
  agent-desktop accessibility and screenshot tools ran against an isolated Electron
  renderer on a private display and session bus. The 62 baseline and 26 redesigned
  captures include repeated states, opening and dismissing dialogs, moving through
  files, selecting and clearing, switching the subject, filtering posts and managing
  accounts. Another 28 captures after the fixes include the owner and guest
  descriptions, file navigation, profile linking and recovery confirmations.
  Cancelling restored focus to **Restore backup**, **Find again…** and
  **Create party** in the native accessibility tree. Nine further pairs of
  screenshots and accessibility snapshots followed focus through a narrow,
  wide and narrow pane. **Filters** handed focus to the account list. **Tools**
  handed focus to **Download posts** in the directory and **Social records** in
  the library. Eleven more pairs covered cancellation, clearing a selection,
  advancing and closing the viewer, and returning from the nested recovery
  preview. Two sets of 12 pairs covered account checks before and after
  naming the status group. An earlier disposable fixture exited during a
  keyboard event. After it stopped, a fresh private display used xdotool
  for keys and agent-desktop for screenshots and accessibility snapshots.
  Both complete sessions exited cleanly. All used synthetic data. Packaged
  checks ran separately.
- **Rendered inspection.** The real renderer and translations were exercised with
  fixture services and media. The main set covers 45 scenarios at three widths.
  The translation pass covered 26 scenarios at 390 and 1440 px in each of 14
  languages, including Arabic in right-to-left layout. The directory and three
  library states also ran at 320, 360 and 768 px, bringing the total to 896
  cases. The 135 main renders and the translation pass had no flagged horizontal
  overflow, controls crossing viewport edges or undersized buttons. The 364
  snapshots at 390 px also checked for controls missing accessible names.
  The design skill checked the source and ran 19 inspections at three widths
  without warnings or failures. Visual review also caught a clipped search
  hint, reversed name alignment, repeated notices and text showing through
  a newly opened dialog.
- **Component inventory.** With the same scope as the original source count,
  the renderer at `53eb7929` has 60 functions containing JSX elements,
  1,021 element sites, 222 event bindings and 533 translation calls.
  [PartyGallery](../../../apps/desktop/src/renderer/src/pages/parties/PartyUI.tsx)
  now groups each tile with its checkbox and keeps the move controls in reach.
  A single source site can produce many rows or controls in a library.
- **Automated behavior.** [Workspace tests](../../../apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs)
  cover pending links, zero counts, retry, duplicate messages, file selection,
  focus, account scope, progress status, filters, guest answers and stale
  confirmations.
  [Download controls](../../../apps/desktop/test/parties/PartyDownloadsScreen.spec.mjs)
  check global and shared batches. The [store tests](../../../apps/desktop/test/parties/PartyStore.spec.mjs)
  verify which correction is available to undo after linking a profile.
  [File checks](../../../apps/desktop/test/parties/PartyHealthScreen.spec.mjs) cover
  recovery and unknown totals. [Training tests](../../../apps/desktop/test/parties/PartyCurationScreen.spec.mjs)
  cover the editor and export decisions.
- **Packaged desktop.** The [offline harness](../../../scripts/desktop-foundation/README.md#parties-desktop-checks)
  uses a manifest of the unpacked build and a private profile per journey. Synthetic
  fixtures cover Turkish keyboard use, social records, indexing, restart, partial and
  unavailable libraries, file checks, training, download batches and a small training
  pilot. Personal library performance remains unmeasured. No live collection
  or installation was part of the review.

## First local build, 21 December 2026

The first reviewed commit was `3d78389314`. Its five repository checks
passed with Bun 1.4.4 and Node 22.23.4. The full
suite used byte-checked, memory-backed copies of frequently read inputs and
disposable output directories. The commands kept their original assertions,
timeouts and diagnostics.

| Command | Result |
| --- | --- |
| `bun run check` | Passed, including 21 package checks, desktop types and locale validation |
| `bun run test` | Passed, including 309 Parties tests, 4,334 transport tests and 31 package tasks |
| `bun run deps:check` | No dependency version issues |
| `bun run port:check` | 30 ported configurations, zero violations |
| `bun run packets:check` | 121 documents passed |

The default environment skips optional tests. With the additional reader
dependencies, `bun run test:parties` passed all 309 tests and all 45 reader
tests. A separate check using archived Chromium 157 and FFmpeg 9.0.2 passed
302 browser-capture tests and 28 browser audits without skips. These checks
do not cover optional services elsewhere in the repository. Existing
diagnostics include the download-history hook dependencies, a large
characterization fixture and unrelated package and extension warnings.

### Packaged Parties checks

The unpacked Linux build has 386 manifest entries. The SHA-256 digest of
`resources/app.asar` is
`a04ed6eb0d416bcbe91e98b8365ffeadc31c0b7b3666431f9194ddbed87a9317`.
All 14 packaged journeys passed on this build. The first training seed
stopped at version 11 after the linked-account picture change. The training
and measurement fixtures now apply the existing twelfth migration. Both
training journeys passed on the same package with a fresh seed. The checks
produced 36 screenshots for review.

The synthetic large library contained 100,000 files and 250,000 source
associations. Across 240 warm visits on a temporary filesystem, the first
48 tiles appeared in 50.3 ms at the median, 67.2 ms at the 95th percentile
and 102.6 ms at the maximum. The 95th percentile target was 250 ms.
Thumbnail decoding was measured separately.

### Comparison with the unmodified desktop

The wider [desktop comparison](../../effect-port/GOLDENS.md) used a second
package built with the original tracked inputs from `02529c47ec`. The two
package manifests differed only at `resources/app.asar`. All 577 primary
answers matched each other byte for byte, including all 44 Parties answers.
The separate unavailable-browser check also passed.

The complete command still exits with four differences against the older
saved answers on **both** packages. Auto-download, manual queue, remove and
requeue, and refresh revision include `tiktokSignIn: "auto"` in subscription
task settings. The [subscription settings](../../../apps/desktop/src/main/lib/SubscriptionEnqueue.model.ts)
have passed this field through since `a05373b3`. All 44 Parties answers
matched the saved expectations. No expectation or production setting changed.

The full command stops at those four differences. The original restart
steps were run separately against the same disposable redesign profile
and passed all four comparisons. The independent `--downloads-only` run
passed all 81 comparisons. The optional 21 local speech-recognition cases
require the exact external model archive, which was unavailable.

Both primary runs logged an unexpected background lookup by Brave inside
the isolated network. The focused browser check used Chrome for Testing
159.0.8154.6 with the [previously documented background requests](10-implementation.md#frozen-comparisons)
disabled on each browser feature flag in a private mount. With
`--browser-capture-only --subset browser-capture`, all 26 cases, two
restart cases and three DNS audits passed. The host browser and the list
of allowed names were unchanged.

## After the first review

The first three reviewers raised 11 required issues and five suggestions.
The [additional checks](#checks-added-after-independent-review) cover the
corrections. The first rerun passed 318 tests. A regression for cancellation
brought the count to 319. Two more tests cover progress and focus while
checking accounts. The first review's complete renderer run passed **321 Parties tests
in 35 files and all 45 reader tests** with optional dependencies installed.

### Packaged results by change

Each of these four unpacked Linux builds has 386 manifest entries. Each passed
all 14 journeys and the separate measurement. The journeys and measurement
produced 36 screenshots per build. The Turkish journey covers keyboard
navigation in both resize directions. The review journey checks the subject
and the library owner separately.

Each measurement used the same library size, 240 warm visits and the first
48 tiles. The 95th percentile stayed under 250 ms in every run. The machine
load varied, so the times cannot establish that one version is faster.

| Change | Median | 95th percentile | Maximum | SHA-256 of `resources/app.asar` |
| --- | ---: | ---: | ---: | --- |
| Review corrections | 83.1 ms | 103.4 ms | 164.5 ms | `b4b9f0c2c20d149dbcc89ce50b9d3e9b7924b99ad42903e6b4fc658c1b2c9a5f` |
| Widening the window | 50.2 ms | 56.9 ms | 61.2 ms | `d4eaf9ec653cb9ccfc2746f80a5fb3e02d97478b3ffe15e5fdb59b46db32406e` |
| Dialog and focus timing | 50.0 ms | 55.8 ms | 109.2 ms | `aa9a3256cb3b6a61829e3c57ef5ea2ff9555161e55000896098862b479ee56d4` |
| Account check focus | 50.4 ms | 78.9 ms | 269.9 ms | `c9a775b863c869219c5d59ff9f96a5a5261b8e1e4e858eaff8c269276f087dca` |

For the first three builds, all 577 primary responses matched the control
by digest, including all 44 Parties responses. The broad command still
exited with the same four subscription differences on all four builds.
The unavailable-browser comparison passed. With the isolated Chrome for
Testing configuration, the review and dialog timing builds also passed all
four separately run restart cases, 81 Downloads cases and five DNS audits.
No saved answers or lists of permitted names changed.

On the dialog timing build, the startup checks compared 15 packaged profiles.
The only changes were the 27 expected additions of **Parties** to the sidebar.
Logging and enabled telemetry passed. All 14 browser integration steps passed
across two visible documents and five hidden captures. No captures remained
open after completion or cancellation.

### Accessible status after the first review

The account focus package predates the change to the accessible name of
the progress group. Its 14 journeys demonstrate the preceding build.
The native follow-up exercised the name change in a separate renderer.
At `26a70b93` the Parties branch of the shared control used an explicit
`role="group"`. The next worker run flagged it for replacement with a
native element. The other download dialogs kept their original wrapper.

A separate Linux worker built the updated source with Node 22.23.4 and
Bun 1.4.4. Both targeted suites passed all 20 tests, including the status
relationship and resuming interrupted work. The worker also built the
synthetic fixture. Its package had 380 manifest entries and an archive digest
of `17e981457e3f2edf683c6b58dd81135f670e6f20a7978330aceae03ec55f3cf0`.
It had the pinned media encoder and probe, with fewer optional tools. The
worker could not launch the packaged journeys. The isolated encoder could
not find its system loader. The worker also lacked a virtual display server
and permission to create the required user namespace. Isolation remained
intact. This build provides compilation and packaging evidence only.

### Repository checks after review

The intermediate timing revision passed the static, dependency, port and
packet checks. A full run timed out on six unrelated bootstrap cases. A
retry passed all 181 bootstrap, 4,334 transport and 55 service tests, then
stopped on a file mode expectation in the legacy downloader. The test process
had inherited a restrictive file creation mask from the private log directory.
All 20 cases in that suite passed separately with the normal mask of `022`.
The retries retained the original timeouts and assertions.

## After the second review

The second panel rechecked the first panel's required fixes at `26a70b93`.
It cleared those 11 issues and identified eight more, plus four suggestions.
The repairs in `246dc117` and `53eb7929` cover the following paths.

- **Account checks.** The shared status now uses a named native fieldset in
  Parties. Its name follows the current count and state. When a different
  party or a separate profile started the check, the explanation is visible
  and also describes the group and each action. A profile address is never
  used to explain that distinction. Tests cover paused and failed checks,
  discarding with no linked accounts, a failed account read and focus
  already on another control.
- **Language.** All 14 languages include the two new explanations. Ten
  languages still described some steps in terms of processing sources or
  batches. They now use the same account-check language as the start button.
  The Arabic directory and detail views use consistent file counts.
- **File viewer.** Selecting a different file, navigating back, changing
  filters or closing the viewer ends the current visit. A late response can
  update the library without replacing a newer selection. Resolving a file
  to its verified identity keeps the pending action with that visit. Failed
  reads and a delayed next page have a keyboard destination. Escape from
  the subject search also works while an answer is being saved.
- **Appearances.** An explanation beside the question now requires a
  refreshed, editable file and a matching answer about the owner. A test
  moves the 48th file to the next page while it still matches the filter.
  That alone must never trigger a message saying the answer changed the list.
  Other cases cover a different subject and a failed read.
- **Selection and removal.** Cancelled and rejected removals preserve the
  selection. A successful hide or forget removes the affected file and
  preserves the versions of the others. The confirmation stays outside the
  individual tabs. Successful removal suppresses the dialog's usual return
  to its opener so the confirmation can receive focus. Cancelling keeps
  the usual return path.
- **Move controls.** The bar keeps its explanation at the 500-file limit.
  It reserves space for the actual height of the translated controls,
  including the error and retry actions. A failed selection move takes two
  Tab presses from the error to **Move**, regardless of the size of the gallery.

### Regression checks

The expanded workspace suite passed 16 of 37 cases against the preceding
source with the new tests overlaid. The first repair passed 30. Four cases
exposed an enabled-button selector mismatch in the test environment and
two caught the dialog reclaiming focus after a removal. A test that clicked
through 500 files exceeded the normal timeout. The revised fixture starts
with 499 checked files in a 501-file gallery and uses the real controls to
cross the limit and return. It passed in 612 ms. No timeout was raised.

All 37 cases passed on the follow-up patch, along with the desktop type
checks, formatting and lint checks on the four changed files, and the
locale check. The final test fixture also supplies the profile address
used as a list key. The preceding native captures predate the fieldset,
the two account messages and the change in position of the filter message.

### Renderer recheck at `53eb7929`

The committed source passed all 37 workspace tests again without the
fixture warning. Two offline Chromium runs each covered all 56 combinations
of 14 languages and four sizes. The narrow sizes used the dark theme and
the two wider sizes used the light theme. The measured run included CJK
fonts and Arabic right-to-left layout.

| Pane | Gallery shift on selection | Largest bar at the limit | Largest bar with an error at the limit |
| --- | ---: | ---: | ---: |
| 320 × 568 | 0 px | 228 px | 336 px |
| 390 × 844 | 0 px | 168 px | 276 px |
| 768 × 768 | 0 px | 109 px | 196 px |
| 1440 × 900 | 0 px | 67 px | 112 px |

Heights are rounded up to whole pixels. The gallery reserved the measured
bar height plus 12 px in all four sizes. The tallest translated error at
320 px can take more than half the pane. Keeping the buttons beside the
error lets the user retry or clear the selection without crossing the gallery.
The limit fixture mounted the last three checkboxes with 499 files already
selected. The separate workspace test mounted all 501.

The 1,568 gallery keyboard stops stayed visible and unobstructed at their
centres. The 448 account states passed the checks for accessible names,
descriptions, focus and overflow. The runs covered retry, checks for a
different party and a separate profile, returning from the dialog, and
removal confirmations in **Library** and **Posts**. The fixture used real
renderer components, translations and queue logic with synthetic data and
a simulated reader. All 560 measured requests stayed inside the fixture.
No downloads, script exceptions or browser console errors were recorded.
The fixture build logged a React compiler runtime directive warning.
This evidence covers the renderer in isolation.

### Packaged recheck at `53eb7929`

The first worker build at `26a70b93` lacked the download engine. Five
isolated starts reached the engine warning and could not reach the sidebar.
A later build at `246dc117` passed the localized steps and timed out waiting
for social collection to cancel. The synthetic database showed a failed
post check. Both the application revision and the available tools changed
for the next run, so the cause of that timeout remains uncertain.

The Linux worker rebuilt `53eb7929` with the bundled download tools, Node,
FFmpeg and ffprobe. A read-only runtime supplied the system loader, Xvfb,
ExifTool, xdotool and ImageMagick for the isolated runs. The unpacked
application archive had SHA-256
`763abf6465862d6b2f6e899d08cb17a5a87e06f382fbd2b2495542d69d19ec5e`.
All 14 journeys passed. The Turkish keyboard journey checked both resize
directions, long names and focus restoration. The social, index, missing
library, file checks, training, download and pilot journeys also completed.

In a separate run with 100,000 files and 250,000 source associations, the
first 48 tiles painted in 67.2 ms at the median and 171.3 ms at the 95th
percentile across 240 warm visits. The maximum was 525.8 ms. The 95th
percentile for decoding the first viewport was 191.1 ms. The 250 ms paint
target applies to the 95th percentile. At visits 70 and 240 the closed view
left one document, 297 DOM nodes and 185 event listeners in both samples.

### Reverse navigation and resizing

An additional 278 synthetic cases at `53eb7929` included reverse navigation
with the selection limit and a move error visible, plus resizing during a
paused account check. All checkbox centres and focus outlines stayed visible.
The first pass missed two issues because it moved forward or measured the
dialog at a fixed width.

- In Russian at 320 × 568, moving backwards could clip the top of a file
  tile by about 3 px. The bottom of the preview could lose about 5 px.
- In Japanese, shrinking the Accounts dialog after pausing a different
  party's check left **Resume** focused but hid its centre. About 28 px
  of the button lay outside the dialog until the next keystroke.

The first follow-up made room for the focus outline above each tile and
removed the extra padding around an error inside the move bar. It also
kept the active control in view when a dialog changed size. The observer
belongs to the open dialog and disconnects on dismissal. It never assigns
focus to a different control.

The repeat found no clipped focus outlines or obscured centres in 3,796
observations. All 56 forward cases passed again. The maximum height of
the move bar with the error and limit fell by 16 px at each width. The
Japanese **Resume** button stayed inside the dialog. The Turkish packaged
journey now also shrinks **Check files** to 680 × 360 with the last filter
focused. It checks the edges and centre of that filter before another
keystroke can scroll it back.

### Opening a preview on a short screen

Opening a file after a failed move clears the error and shortens the bar.
At 320 × 568, the focused button stayed visible while the bar covered
the bottom 17 px of the Russian preview and 6 px of the Japanese preview.
Scrolling to **Close viewer** revealed the media but left the Russian file
count above the pane. On a short, narrow screen, the viewer now leaves
more space for controls and scrolls the full heading into view when needed.

An additional check caught a second change in height. In seven languages,
the image controls appeared after the viewer had already measured the room
available. The new row overlapped the bar in 14 of 28 openings with motion
enabled or reduced. In German, the controls initially ended at 404 px.
They reached 456 px when the zoom buttons appeared. The bar began at
420 px. Tabbing into the controls would scroll them back into view,
so the check now measures the layout before the next key press.

The viewer reserves space for image controls while the file opens. The
buttons remain disabled during that initial check. With no files selected,
the bottom of the scroll pane takes the place of the move bar in the
calculation. The workspace test uses a delayed response and checks both
exact contact and a one-pixel overlap. It also clears the selection and
checks the lower edge of a short window.

### A short, single-column library

The next renderer run passed all 56 openings at 320 × 568. It checked the
counter, **Close viewer**, image, previous and next buttons and zoom controls
before the first Tab. All 4,224 backward keyboard stops across the main
sizes had visible focus and an unobstructed centre. One Portuguese navigation
attempt timed out and passed separately on retry.

At 320 × 480, a full-width thumbnail with its name and source could be
taller than the space above a failed move and the 500-file warning. In the
German example, the tile needed 226 px and only 219 px were available.
Scrolling to the top hid the bottom of the focus outline.

A comparison of both layouts covered 14 languages, both motion settings,
a long party name and the selection limit. The original tiles clipped at
208 of 924 backward stops. Compact rows clipped at none of the same 924
stops. The smallest gap was 7.55 px. All 448 measured rows stayed in place
on selection. All 28 returns from the preview restored focus to the file.

The library uses those rows when a short pane has room for only one column.
The layout stays the same before and after checking a file. A narrow move
bar gives its space to the action and count. Removing the decorative folder
icon stopped the German and Russian words for **Move** breaking in the
middle. When the bar is present on a short screen, the image preview leaves
room for zoom and navigation.

One control was still harder to hit. In English, **Fit** was 27 px wide
between two 44 px buttons. The viewer now gives all three controls the
same minimum width.

### Playback in a narrow preview

The first layout checks used an image placeholder for several media types.
With a real two-second MP3, the centre of **Play** was hidden in all 16
narrow cases. In Russian at 320 × 480, the artwork took 144 px of the
160 px preview. The clock wrapped one character per line. Pressing Tab
scrolled the player by 66 px and concealed the problem from a keyboard
check alone. A two-second WebM kept its controls visible in all 16 cases.

Giving the player 224 px covered part of **Previous** and **Next** with
the move bar. Keeping the time on one line still let the timeline cross
the speed control. The better layout lets the artwork shrink, reserves
192 px for audio on short screens and gives the timeline its own row in
a narrow pane. That leaves the rest of the shared player unchanged.

The comparison covered seven combinations of size, language and selection.
All 73 keyboard stops were visible with no scrolling inside the player.
At 320 × 480 the clock took one line and the navigation buttons cleared
the bar by 8.6 px. The packaged journey now checks the strip and the clock
with a synthetic WAV at 540 × 480 before sending another key.

The same comparison exposed a second issue at 390 px. The last letters of
the Russian words for **Library** and **Posts** fell onto a line by
themselves. A tab now keeps whole words together. On the smallest panes
the buttons can move to a second row.

### Results on earlier inputs

Each replacement build used a fresh copy of the source and synthetic data.
The table separates incomplete runs from checks on the final input. The
identifiers here are the first eight digits of the patch SHA-256, including
the final line break.

| Patch | Result and follow-up |
| --- | --- |
| `7b0ccfcd` | The first download orchestration run timed out at quit. All 14 journeys passed after the unchanged retry. The first 48 files painted in 156.1 ms at the 95th percentile. |
| `93045386` | All 14 journeys passed. Two measurements hit the eight-second deadline and the recovery tests timed out. Lint also identified a condition that could be written more simply. |
| `75574915` | Simplifying that condition cleared lint. All four static checks, 340 Parties tests and 45 readers passed. Ten startup comparisons differed in prompt order and nine timed out. A repeat stopped before reporting an exit code. The package passed the localized journey before timing out in social records. |
| `03436c5c` | All four static checks and six default package journeys passed. Five recovery cases timed out, then the unchanged retry passed 340 Parties tests and 45 readers. The operating system stopped the test process under memory pressure during startup tests. The renderer check exposed the audio issue above. |
| `9d3a9a99` | The four static checks, 340 Parties tests and 45 readers passed. Four of 181 desktop startup cases exceeded five seconds. A separate transport run passed 4,318 of 4,334 tests. Failures included timeouts and a difference in notification height between two runs of the unchanged base. |

The built-in prompts have the same file contents and modes on the original
and redesigned revisions. On the worker, ext4 returned those directories in
a different order from Git. The ten startup differences also occurred on
the unchanged control. The separate comparison used a memory-backed copy
of the same prompts in Git order. Test assertions, timeouts and saved
expectations stayed intact.

### First recheck with playable audio

The `9d3a9a99` renderer passed 56 combinations of language and size with
1,568 forward keyboard stops and 448 account states. No gallery shifted
on selection. One German page load timed out during a separate navigation
check and passed unchanged on retry. In the 320 × 480 Russian preview,
all ten keyboard stops were reachable. The 278 × 192 px preview held a
278 × 76 px playback strip and a 274 × 36 px timeline. The time stayed
on one line and the player did not scroll vertically.

The Linux package passed 14 distinct journeys. The first run passed the
Turkish dialog resize and the English WAV check before a second window
exceeded the eight-second limit while opening another party. All six
journeys in that group passed on an unchanged retry. The workers lost
their sessions after recording those results. The large-library timing
run had not started. The separate media sweep contained an Arabic page
load timeout and incomplete measurements near the 300 px layout change.
Those rows are excluded from the completed counts.

### Why the tabs need an 8 px gap

On one Linux system, the Russian labels appeared to need 305 px in a
300 px pane. On a second system, they fit. The app bundles the Latin
subset of Inter. Chromium reported Noto Sans for the Cyrillic letters
on the second system. The active button uses a heavier weight, so the
check measured all three buttons together with each one active in turn.

A separate font comparison reproduced the wider measurements with
DejaVu Sans. The table gives the distance the navigation extended beyond
the 300 px pane. No words split in either comparison.

| Active view | With 12 px gaps | With 8 px gaps |
| --- | ---: | ---: |
| Library | 5.23 px | 0 px |
| Posts | 5.88 px | 0 px |
| Appearances | 3.70 px | 0 px |

Noto Sans and Liberation Sans fit with both spacings. The change sets
a minimum gap and distributes spare space between buttons. With the
worker’s usual fonts, all three Russian buttons fit in a single 64 px
row at 300 and 301 px. At 299 px, the last button moved to a second row
and each row was 44 px high.

## Checks before the third review

On 24 December 2026 the follow-up patch moved onto `bb80528a`, the merge of
the reviewed branch. No incoming commit touched its files. These checks ran
on the workstation with Node 22.23.4.

| Check | Result |
| --- | --- |
| `check`, `port:check`, `deps:check`, `packets:check` | Passed |
| Parties tests | 340 passed in 35 files with a 40-second timeout |
| Reader tests | 42 passed, three skipped without the optional dependencies |
| Default packaged journeys | All six passed: localized, social, index, restart, negative and unavailable |

The first Parties run used the normal five-second limit while the machine was
under heavy load. Six database and integration cases failed, five of them by
timing out. All six passed with the longer limit.

The packaged run covers the shorter **Check files** dialog and the audio
preview at 540 × 480, including the time at the end of the timeline and
keyboard seeking. The `app.asar` SHA-256 was
`4a0599d31ffc5902915d6dd82c2be2ad85e355d4890af6e9adf9081c64f36efe`.

A fresh clone of `893ff26d` then ran every part of `bun run test`, the
extension build and the Linux package build. Two tests and one setup hook
timed out under load in the transport and services suites. All three passed
with longer limits.

The packaged goldens matched 573 of 577 cases. The other four are
subscription records from 19 November. They lack the `tiktokSignIn` setting
that `main` gained on 16 December in `a05373b3`.

The other eight packaged journeys, the large-library timing and the sweep of
14 languages were not repeated on this version. Their latest results are in
the sections above.

## The third review

The third and last review ran on 24 December 2026 against `4d36a060`, after
the media links and the drive-number fix had merged. These checks used the
package installed that day. Its `app.asar` SHA-256 is
`64faf3fb4b8514925c64a9fc06d15dccde9faa2e9c159c8293eb26ab6494ab50`.

| Check | Result |
| --- | --- |
| Packaged journeys, with restarts | All 11 passed |
| Library of 100,000 files | 240 visits, paint p95 62.6 ms against a limit of 250 ms |
| Layouts in 14 languages | 1,092 measured, none flagged |
| English screens, light and dark | 312 rendered, no problems |
| axe | 104 scenarios, no violations |
| Keyboard, dialogs and return of focus | No problems |

Three reviewers read the same revision. All repairs from the second round
held up. They raised 14 required findings, two about use and 12 about
behavior.

- Eleven are fixed: Undo after linking and pasting, repeated downloads of a
  saved post, links to Shorts and Live videos, forgetting a linked file,
  the party limit and the explanation next to **Unlink from party**.
- One needs no change. Training drafts saved by an older build would be
  reset, but none existed when the new build was installed.
- Two stay as [known limits](../../../explorations/party-media-links/README.md#known-limits)
  of media links.

The packaged journeys, the timing and the sweeps above ran before these
fixes. The pull request with the fixes holds the results of its own gate.
