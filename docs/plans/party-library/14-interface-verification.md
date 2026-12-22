# Parties interface verification

The [inventory](12-interface-inventory.md) records the question and exits for each screen.
The [panel plan](13-interface-plan.md) explains why selection, confirmation, subject identity
and pending links came first. The screenshots compare the original renderer at
`a438f4ba2b` on the VidBeep fork with the redesign. The code review starts at
`02529c47ec`, which also includes the fork's default pictures from linked accounts.
The redesign covers the renderer, translated copy, tests and local Linux package.
It leaves storage, service contracts, file operations and the installed application unchanged.

## Finding your way

| Task | Where to go |
| --- | --- |
| Find or add a party | Search by name or account in **Parties**. **Create party** keeps a profile link you arrived with. |
| Check ownership | Open **Accounts**. Choose **Link profiles** to add an account or **Review sources** to decide which files belong to it. Check the named owners before a transfer. |
| Find a local file | Open **Library**. Search captions, comments, mentions and hashtags. Use **Filters** on a narrow screen. **Clear filters** restores the full library. |
| Move files | Use the corner checkboxes, then **Move**. **Clear selection** returns to the last checkbox. **Change account folder** names the entire account it affects, including future downloads. |
| Find gaps in saved posts | Open **Posts**. **Hide fully saved posts** keeps uncertain results in view. **Check files** distinguishes confirmed missing files from unavailable files and unknown totals. |
| Review who appears | Open **Appearances** or **Review who appears** from the viewer. Check the name in the question. **Change subject** changes whose answer is edited. The queue and its counts still refer to the party you opened. |
| Inspect or collect social information | Choose **Social records** from **Library**. Collection requires a separate action. The export disclosure explains that a copy includes the entire library. |
| Review or recover downloads | Open **Download posts** or **Check files**. Read the preview before committing. Pausing or cancelling a batch leaves jobs already in Downloads alone. |
| Choose pictures | A linked account can supply the default picture. Use the camera on the picture to choose or remove it. In the viewer, cover and reference choices are separate. **Training images** is available for people. |
| Hide, forget or recover | **Hide for this party** can be reversed from **Hidden files**. **Forget from library** affects all parties and preserves files on disk. **Find again…** permits rediscovery. It cannot restore lost answers. |

Secondary page actions move into **Tools** as the available width shrinks. Dialogs keep
the same title, close control, body and action order. Focus, hover, selection, disclosures
and opening or closing dialogs provide feedback. Selecting files leaves the gallery in place.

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

The create form used to focus its name field before the dialog remembered which
button opened it. The dialog now manages focus. The name comes first and Escape
returns to **Create party**. With the same check on picture, account, social,
file check, download, training, unavailable, hidden, forget and maintenance
dialogs, focus returned to the opener in 22 of 22 cases at 390 and 1440 px.

## Language and accessibility checks

- Comparing the eight related translation groups across all 14 languages
  found 585 strings per language. All 8,190 entries had content, with all
  1,428 substitution fields matching the English keys. This checks structure.
  It cannot measure how natural a translation sounds to a native speaker.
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
  accounts. The rendered data was synthetic. This is separate from packaged proof.
- **Rendered inspection.** The real renderer and translations were exercised with
  fixture services and media. The main set covers 45 scenarios at three widths.
  The translation pass covered 26 scenarios at 390 and 1440 px in each of 14
  languages, including Arabic in right-to-left layout. The directory and three
  library states also ran at 320, 360 and 768 px, bringing the total to 896
  cases. The 135 main renders and the translation pass had no flagged horizontal
  overflow, controls crossing viewport edges or undersized buttons. The design
  skill's source check and 15 rendered inspections across three widths reported
  no failures or warnings. Visual review also caught a clipped search hint,
  reversed name alignment, repeated notices and text showing through a newly
  opened dialog.
- **Component inventory.** With the same scope as the original source count, the
  redesigned renderer has 58 functions containing JSX elements, 1,007 element
  sites, 213 event bindings and 527 translation calls. A single source site can
  produce many rows or controls when the user opens a library.
- **Automated behavior.** [Workspace tests](../../../apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs)
  cover pending links, zero counts, retry, duplicate messages, file selection,
  focus, account scope, filters, guest answers and stale confirmations.
  [File checks](../../../apps/desktop/test/parties/PartyHealthScreen.spec.mjs) cover
  recovery and unknown totals. [Training tests](../../../apps/desktop/test/parties/PartyCurationScreen.spec.mjs)
  cover the editor and export decisions.
- **Packaged desktop.** The [offline harness](../../../scripts/desktop-foundation/README.md#parties-desktop-checks)
  uses a manifest of the unpacked build and a private profile per journey. Synthetic
  fixtures cover Turkish keyboard use, social records, indexing, restart, partial and
  unavailable libraries, file checks, training, download batches and a small training
  pilot. Personal library performance remains unmeasured. No live collection
  or installation was part of the review.

## Local verification, 21 December 2026

The five repository checks passed with Bun 1.4.4 and Node 22.23.4. The full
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
