# Parties design panel and action plan

21 December 2026 · [Baseline inventory and screen questions](12-interface-inventory.md)

## Brief

Make the party, its files and the current task immediately recognizable, even in a narrow pane. Keep every supported action, confirmation and return path. The redesign covers the desktop renderer, the Parties text in all locales, visual and interaction checks, and the related acceptance scripts.

## Wide set

Five independent ADHD generators read the same inventory and produced six ideas each. C represents a first-time child user, L logistics, I inversion, G game design and R a regulator. The lead scored each on novelty, viability and fit out of ten before commissioning three independent follow-ups. The score is 35% novelty, 40% viability and 25% fit. Repeated proposals are kept so agreement is visible. These are design judgments, not participant research.

### Keep the current object in sight

- C1 `[N4 V10 F9]` 7.65 · Put the owner’s name in the same place on each page
- C4 `[N6 V8 F8]` 7.30 · Keep a finger on the selected file during detours
- I5 `[N6 V10 F9]` 8.35 · Carry the pending profile address through every step
- G3 `[N6 V9 F9]` 7.95 · Keep the address visible even in the create form
- G4 `[N7 V5 F5]` 5.70 · Use the source thumbnail as the transcript return control (trap)
- L4 `[N9 V3 F6]` 5.85 · Make the original post the hub for every related task (trap)

### Keep selection still and recoverable

- I1 `[N8 V10 F10]` 9.30 · Anchor each checkbox to its thumbnail and move actions to the bottom
- L3 `[N6 V9 F9]` 7.95 · Reveal a destination action only when files are checked
- G5 `[N8 V4 F6]` 5.90 · Retain each training image’s contact-sheet position across decisions (trap)
- C5 `[N8 V4 F6]` 5.90 · Make separate side-by-side training and evaluation piles (trap)
- L5 `[N7 V6 F8]` 6.85 · Show the party and local-copy check on a hidden file’s return

### Explain who, where and why

- C2 `[N8 V8 F9]` 8.25 · Distinguish who shared the file, who appears and where it lives
- I2 `[N8 V9 F10]` 8.90 · Ask about a named subject and place origin beside the media
- R1 `[N7 V6 F9]` 7.10 · Align independent publisher, tag and appearance claims per file (trap)
- C3 `[N6 V4 F5]` 4.95 · Leave a labelled hole where every missing image would be (trap)
- I3 `[N7 V2 F6]` 4.75 · Represent the entire original post with labelled gaps (trap)
- G2 `[N6 V2 F5]` 4.15 · Fill in a row of missing thumbnails as files arrive (trap)

### Keep review decisions understandable

- L1 `[N7 V4 F6]` 5.55 · Place a strip of recent answers next to the current review (trap)
- G1 `[N7 V4 F7]` 5.80 · Keep the previous answer editable beside the new image (trap)
- I6 `[N8 V8 F8]` 8.00 · Leave the just-reviewed file in place with a filter explanation
- R2 `[N7 V8 F8]` 7.65 · Explain when an answer removes a file from its former list

### Explain the scope of changes

- I4 `[N7 V10 F10]` 8.95 · Pair what changes with what stays the same before confirmation
- C6 `[N9 V3 F7]` 6.10 · Render tomorrow’s version of the entire library before changing it (trap)
- L2 `[N7 V8 F9]` 7.90 · Show what moves and what stays during a transfer
- G6 `[N7 V7 F8]` 7.25 · Place affected files between the two named account owners
- R3 `[N6 V8 F9]` 7.55 · Name retained links for the previous owner
- R4 `[N7 V9 F9]` 8.30 · Replace stale confirmation with a recheck in the same location
- R6 `[N7 V8 F9]` 7.90 · Distinguish keeping a file from allowing rediscovery
- L6 `[N7 V9 F9]` 8.30 · Divide items waiting to start from jobs already in Downloads
- R5 `[N6 V9 F9]` 7.95 · Put pause and cancel next to the work they still control

## Shortlist

1. **★ I1 · 9.30. Keep the gallery still.** An unexpected 67 px jump on a narrow screen is a precise problem with a measurable fix. Preserve direct access to preview and selection independently.
2. **I4 · 8.95. Explain both sides of a change.** A familiar decision area makes the different consequences of hiding, forgetting, restoring, linking and queuing easier to compare.
3. **I2 · 8.90. Ask about the subject.** The user can answer the right question when a publisher, library owner and subject differ.
4. **I5 · 8.35. Keep the address in view.** People arriving from a download or subscription can finish the task they began even if they have to create a party.

### Traps set aside

- C3 would imply known order and image dimensions for missing files. The current data may only provide counts.
- C5 would squeeze two more galleries into a workspace that already contains a crop and comparisons.
- C6 would simulate a complete future library from paginated data. Preview only the guaranteed impact.
- L1 would create a second history of answers that could become stale in another window.
- L4 would require a new post detail route and aggregation of unrelated data.
- I3 assumes that a post exposes all members and thumbnail paths. It does not.
- G1 would create two active decision targets and make keyboard focus ambiguous.
- G2 relies on a known expected count even when the source cannot supply one.
- G4 would make the shared transcript page depend on party imagery and extra file access.
- G5 would need a second large image index in a paged editor.
- R1 implies complete per-file identity evidence. A tag or account source cannot prove who published a file or who appears.

## Focus

### Stable selection

Keep a real checkbox and preview button as siblings. Anchor the checkbox on a neutral backing at the image corner. Once selected, show a bottom action row with a count, clear action and destination chooser. Leave whole-account moving with the account scope. Let the action row wrap and reserve clearance for the final tile, paging and keyboard focus. Keep the existing 500-file limit, versions, cancellation and partial results.

**Risk** — A floating control can hide a tile or steal preview clicks. **First step** — Measure the same tile before, during and after selection at all three widths. **Variations** — Inset selection outline, named account scope, return focus on clear, explicit selection limit and a geometry regression check.

### Changes and guarantees

Keep detailed evidence and paging above the decision area. Name the records affected by the current preview, then say which files or associations are preserved. Carry the same order into account, restore, download and recovery flows where the operation provides that information. Let paired summaries stack in reading order when space runs out. Respect the existing invalidation and recheck rules before enabling confirmation.

**Risk** — A missing page or unknown result cannot justify a promise. **First step** — Reuse the five real forget totals with an explicit disk-file guarantee. **Variations** — Name the current owner, relate totals to existing detail sections, distinguish hiding from forgetting, show recheck results, separate queued jobs from batch controls.

### Subject-led review

Keep the media prominent and place the available account information close to it. Ask a single localized question beside a portrait or the actual subject’s initials. Keep subject selection and answer controls together. The answer group takes its accessible name from that question. Resolve switching, verification and error states before enabling a write. Preserve the existing party-scoped queue and omit visual review for audio.

**Risk** — The file’s publishing account, library owner and selected subject can all differ. **First step** — Bind the question to the existing target ID and test switching to another person. **Variations** — Larger comparison portrait, multiple source labels, repeated review of the same file for different people, named save announcement and optional reference comparison.

## Provocation

Could a user point at any action and say whose data would change, even if the rest of the screen were covered?

## Action plan

Use the **True-black flat** app direction, seed **1720973910**, with the existing Inter Variable type and black media ground. No redraws. Real portraits and local thumbnails are the signature. The chosen list example assumes complete type totals, while this directory returns pages of matches. Use the real result total and aligned rows for people, accounts and files. Keep the existing application shell. Invert the primary action, restrict status colour to meaningful information, retain a matching light theme and use a consistent 4 px spacing scale with 14–16 px gutters.

| Order | Work | Acceptance |
| --- | --- | --- |
| 1 | Directory and object header | Search and create are clear. Pending links remain visible. Related tools have an accessible compact layout. Long names wrap. |
| 2 | Files, posts and appearance views | Expose search and useful filters, show when filters apply, make reset reachable, distinguish confirmed appearances from queue totals. First file starts within the top half of a 390 × 844 view in the ordinary fixture. |
| 3 | Gallery, viewer and return paths | Selection changes the first tile position by 0 px. Preview and selection have different controls. Subject, origin and visibility are unambiguous. Preserve keyboard, transcript and playback behavior. |
| 4 | Account, social, maintenance, health, download, picture and training dialogs | Consistent title, close control, form fields, sections and action rows. Keep scope visible, distinguish reversible changes and check consequences with real preview data. |
| 5 | Language and states | Plain verbs and concrete nouns in all affected locales. Loading, failed, empty, partial, busy, stale, cancelled and successful paths remain meaningful. Preserve format placeholders. |
| 6 | Evidence and independent review | Check native and rendered behavior, focus, geometry, dark and light, translation expansion and RTL, then run repository gates and packaged synthetic checks. Commit locally, request independent review, fix and recheck until no required findings remain or three rounds are spent. |

The redesign changes no service contract, database, file semantics, profile or deployed build.
The visual baseline is `a438f4ba2b`. During verification the fork added default pictures
from linked accounts. The design branch fast-forwarded to `02529c47ec` for the repository
checks and code review. All 43 design files matched their pre-update checksums.
