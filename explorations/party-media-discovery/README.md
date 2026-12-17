---
type: Exploration
title: Party identity, social accounts and media discovery
description: How can VidBee recognize a source worth reviewing while keeping attribution, relevance, event evidence and permission separate?
status: active
stage: shape
next: "Await the single VB2 receipt. Keep the key hidden through both reviews and score actual answers separately from model controls."
---

# Party identity, social accounts and media discovery

**Which sources merit a human look, and what would each add?** An official channel may repeat familiar photographs. A publisher with no mandate to represent the Party may offer the only new recording. Either may lack permission for the review itself.

Start with the [discussion brief](BRIEF.md), then [the fictional answer key](research/12-review-and-withdrawal.md) and [the reasons behind it](research/13-reconstructing-claims.md). [Benjamin’s request and replies](CAPTURE.md) define the scope. [The slug](decisions/2026-12-16-packet-name.md) is settled. All four passes returned under the conditions below. **Active, shaping.** No brief confirmation, goal, implementation, architecture or provider selection. Benjamin [requested the fictional comparison](CAPTURE.md#2026-12-16--source-review-experiment). The earlier examples serve as worked controls. Benjamin [will review two cases](decisions/2026-12-16-review-participants.md) alongside independent model controls. Keep the answer key hidden through both reviews.

## Resume here

The [two-case experiment](research/14-timed-review.md) is running. The instrument and key were separated before the first forecast. The independent controls have returned. Benjamin [chose a single receipt](decisions/2026-12-16-review-receipt.md) and [asked to finish with the key hidden](decisions/2026-12-16-review-disclosure.md). The outstanding evidence is the VB2 receipt. Neither selection supplied answers or times. Keep the results private through both reviews.

**Can a reviewer tell which work survived when the totals match?** In the [fictional comparison](research/12-review-and-withdrawal.md#when-two-permitted-sources-disagree), the same seven sources and fixed inventory give two different explanations. The figures are set arithmetic, with no measured human or model performance.

| Independent version of the same example | Eligible members | Established works | Added members | Added works | Which works remain? |
| --- | ---: | ---: | ---: | ---: | --- |
| Before changes | 7 | 4 | 5 | 2 | A, B, C, D |
| Archive retracts a cue and Wire’s review permission ends for member 13 | 6 | 3 | 4 | 1 | A, B, D. The montage still qualifies. |
| Instead, two sources disagree about the Party credited on member 12 | 6 | 3 | 4 | 1 | A, B, C. The credit on 12 is disputed. |

Try explaining **why** the result changes. [All eight combinations of the three changes](research/12-review-and-withdrawal.md#can-the-right-members-and-works-still-have-the-wrong-explanation) give just five different sets of totals. Two versions can even have the same members and works but differ on whether C survives the next withdrawal. Then compare [what happens when Wire copied Archive’s cue](research/13-reconstructing-claims.md#why-did-the-count-change). The [sponsor-wall check](research/09-scene-text-and-events.md) illustrates the same problem. Two readable repetitions and two matching event listings each come with reasons to question their independence. The paid and visual options do not establish a missing mandate, independent origin or grant. A new reader can check the example without any external account or private file. A later blinded exercise needs unseen fictional cases.

## What changed after reading the code

- VidBee at `654932a5` already has [person, organization and collective Parties](../../apps/desktop/src/shared/Parties.model.ts), a [current account assignment](../../docs/plans/party-library/00-status.md#d3--one-confirmed-owner-per-account), [tag and review rules](../../docs/plans/party-library/11-social-collection.md) and a [graph projection](../../apps/desktop/src/main/lib/parties/PartyGraph.ts). The [earlier curation packet](../party-lora-curation/README.md) concerns a selected pool. Neither a broad association nor that pool supplies the answer key for discovery.
- In [nine service checks](research/11-source-review-boundaries.md), the same publication placement left one or two member rows. A successful run could lose its receipt. A caption’s displayed time could describe a later arrival. Count separately adjudicated placements and works. Keep direct observation, interpretation and the right to retain them distinct.
- [Social-mapper](research/01-local-baseline.md) stores proposed links, but no running producer for those proposals was found. [Omoide](research/03-media-equivalence.md) uses different checks for perceptual grouping, bursts and frozen outputs. None establishes that a handle is still controlled, that another photograph depicts the same Party, or that an asset is licensed.

## What Benjamin settled

| Decision for this exploration | Consequence |
| --- | --- |
| [Review a source first](decisions/2026-12-16-review-question.md) and [separate control from representation](decisions/2026-12-16-account-evaluation-roles.md) | Either role may be unresolved. Keep the forecast of likely useful yield separate from attribution. D3 stays as written. |
| [Count permitted relevant references](decisions/2026-12-16-review-yield.md) with [explicit member-level evidence](decisions/2026-12-16-reference-relevance.md) | Broader post or event leads remain visible. A reference does not establish depiction, download, retention, redistribution or training rights. |
| [Measure members and underlying works](decisions/2026-12-16-review-counts.md) with [component-specific support](decisions/2026-12-16-composite-works.md) | Count a montage once. Credit only established relevant originals. Leave possible copies unresolved. [Report disputed references separately](decisions/2026-12-16-disputed-references.md). |
| [One fixed fictional start](decisions/2026-12-16-starting-set.md) and [one half-day](decisions/2026-12-16-review-appetite.md) | Compare standalone and additional yield side by side within one window. Include a withdrawal replay. |
| [Two human reviews with separate model controls](decisions/2026-12-16-review-participants.md) and [a single receipt](decisions/2026-12-16-review-receipt.md) | Only a returned human answer can establish what the reader found in the available time. |

## Research index

A–K refer to the seed questions in the request. V, S and O use [the revision key](research/01-local-baseline.md#what-was-inspected-on-2026-12-16). Work began with local evidence. The existing graph, incomplete history and limits on reuse moved time and rights ahead of further source expansion. Numbering groups questions, independent of researcher.

1. [Local capability and vocabulary comparison](research/01-local-baseline.md) · A and the starting constraints for B–J.
2. [Attribution and handle collisions](research/02-attribution-and-collisions.md) · F, de-identified local evidence, badge rules, common writers and a fictional challenge.
3. [Media equivalence](research/03-media-equivalence.md) · H, catalog versus curation and synthetic reproduction.
4. [Access and rights by operation](research/04-access-and-rights.md) · C, consent for human reading, import restrictions, retention, exceptions and withdrawal.
5. [Publisher, search and licensed-source landscape](research/05-source-landscape.md) · B/E, product conflicts, archived licenses, integration evidence and purpose mismatches.
6. [Metadata and data minimization](research/06-provenance-and-minimization.md) · B/C, EXIF and XMP experiment, signed assertions, jurisdiction and sensitive fields.
7. [Meaning of claims and vocabulary comparison](research/07-claims-and-vocabularies.md) · D, sole-holder semantics and reproducible entailment checks.
8. [Model and review economics](research/08-model-economics.md) · I, deterministic and model alternatives, processing terms, timing and cost sensitivity.
9. [Scene text and event retrieval](research/09-scene-text-and-events.md) · J, seven background checks, two OCR engines, an artwork comparison, a real venue rename and two synthetic controls.
10. [Visual labels and evaluation](research/10-visual-evaluation.md) · G, file versus frame judgments, quality, masks, tracking, consent and sampling error.
11. [Evidence loss and TypeScript boundaries](research/11-source-review-boundaries.md) · A/E/F/H, nine service tests of what counts, survives and can be undone.
12. [Fixed inventory and withdrawal replay](research/12-review-and-withdrawal.md) · F/H, seven fictional sources, four measures, graph expansion, a correction and a permission change.
13. [Reconstructing claims](research/13-reconstructing-claims.md) · K, three accounts of the same evidence and a test for independent support.
14. [Timed review and withdrawal experiment](research/14-timed-review.md) · New fictional cases and separate human and model evidence.

## Which comparisons are still useful?

| Test worth keeping | What would change the conclusion? |
| --- | --- |
| [Simple publisher and member evidence versus a review with dated roles, corrections and origins](BRIEF.md#sketch) | Count the specific useful references recovered or lost in the same time. A more detailed account that cannot improve the explanation or avert an error has no demonstrated advantage. |
| [A publisher’s own edition list, an independent archive and a syndication partner](research/05-source-landscape.md#editorial-corrections-scoped-previews-and-change-feeds) | A permitted reference available only through one route would show added coverage. Copied credits require tracing the original. Compare fictional versions first. Real use depends on [purpose-specific grants](research/04-access-and-rights.md#what-exactly-is-a-permitted-review). |
| [Exact files, visual neighbors and verified contributions](research/03-media-equivalence.md#one-publication-can-contain-several-originals) | A crop can elude a perceptual comparison. Two different images can share a fingerprint. A correct match to one excerpt can still omit other contributions. Test each relation against its own key. |
| [Literal visible text versus an inferred completion](research/09-scene-text-and-events.md#what-the-supplied-photograph-supports) | A partial reading earns a place in event discovery only if it retrieves additional independently supported occurrences within the same review budget. It cannot establish a person’s identity. |

**Set aside for this question.** [Maigret, Sherlock, Holehe and PhoneInfoga](research/05-source-landscape.md#a-negative-screen-for-the-original-tool-basket) cannot establish a current mandate or permission to review a publication. Their inputs or objectives also raise [necessity problems](research/06-provenance-and-minimization.md#necessity-test-for-sensitive-fields). [TypeSafe’s closed choices](research/08-model-economics.md#what-typesafe-actually-offers) cannot supply an unrestricted transcription. [A visual verification study](research/10-visual-evaluation.md#separate-the-predictions) would need separate authorization and reference labels. Its result would answer a different question.

## Open questions and dependencies

1. **Next investigation.** Can a reviewer reconstruct the equal-count cases above and predict the next withdrawal within the same window, without using the key to select sources? What evidence prevents a missed correction or an unsupported transfer? The arithmetic is reproducible. Human time, accuracy and benefit remain unknown.
2. **Event attribution is still open.** Benjamin [supplied the photograph](CAPTURE.md#2026-12-16--photograph-received) for [local background review](decisions/2026-12-16-photograph-scope.md). [All seven readings were checked](research/09-scene-text-and-events.md#what-the-supplied-photograph-supports). The repeated script and the upper graphic give brand leads. [Two listings repeat a promoter’s wording](research/09-scene-text-and-events.md#which-event-would-a-text-search-find), while a later rename explains the two venue labels. A dated record linking this exact design to a particular event and independently sourced evidence of occurrence are missing. The photo supplies no Party attribution or human-review labels. No further input is needed for this handoff.
3. **Before any real-source comparison.** Identify a provider, operation, applicable terms, purpose, subject permissions and deletion obligations. Four vendors’ archived terms, Meta’s login-specific coverage and the completeness of current listings need fresh evidence. No rights determination here. Practitioner coverage is also limited by the missing X search.
4. **Only after the fictional exercise, if Benjamin wants to expand.** First establish which cost or error matters when greater coverage brings more review time or false associations. Only then consider a named, separately authorized source and intended use. Any visual study needs its own consent, target definition, evaluation and retention decisions. These future choices are deferred because the present exercise measures none of their real trade-offs. There is no request to graduate.

## Research passes and verification

All four agreed passes returned on 2026-12-16. The later photograph checks were conducted by the lead alone. The lead was GPT-6.3 Astra at persistent effort, responsible for the baseline, primary-source checks, controlled experiments, topic integration and synthesis. The mode column distinguishes requested settings from tool use. No private fixture was sent to a worker or service.

| Pass | Actual route and limits | Change and remaining gap |
| --- | --- | --- |
| [1 · Landscape](decisions/2026-12-16-grok-research-scope.md) | Benjamin corrected the initial focus on the retired adapter. T3 reported provider `cursor`, configured model `grok-4.7` and effort `xhigh`. First run checked tools only. Second run returned findings using WebSearch. No separate executed-model or effective-effort readback. No headless CLI worker, separate WebFetch, native X search or `/deep-research`. | 04–06. Traced changing search coverage, licensing products, authority links and metadata. The lead checked direct sources. Reports of maintainer behavior without primary evidence remain leads. |
| [2 · Challenge](decisions/2026-12-16-claude-research-scope.md) | Claude Fable 5.2 high followed the installed `/deep-research` instructions manually. Slash invocation unavailable. Four Opus 5.5 medium researchers and one Opus 5.5 medium writer under T3, one round in scratch. Public HTTP, search, text conversion and labelled archives. | 02 and 04–06. Narrowed permission for import, retention and human reading. Separated shared writers from independent witnesses. The coordinator spot-checked the report. The lead rechecked underlying clauses. The helpers did not review 07–09. |
| [3 · Reconciliation](decisions/2026-12-16-astra-reconciliation.md) | GPT-6.3 Astra high, Codex subscription route, one authorized exception. Source, tests, manifests and Git objects. No runtime tests by the worker. | 01–03, 08, 11. The lead checked merge and binding paths, reproduced key collisions and exercised the services. No estimate of production frequency or packaged behavior. |
| [4 · Literature](decisions/2026-12-16-gemini-research-scope.md) | Three separate T3 assignments on Antigravity, each executed Gemini 4 Neon xhigh. They used alphaXiv and public search or primary texts for copy lineage, conflicting claims, and scene text and open-set evaluation. No native `/swarm` or connected Firecrawl tool. The lead separately used alphaXiv and free keyless [Firecrawl Research Index](https://docs.firecrawl.dev/features/research.md) paper operations. | 02–03, 07, 09–10 and later 13. A single retrieved original can leave other donors unknown. Joining reports can hide missing evidence. More readers can preserve the same wrong transcription while losing correct ones. None of these benchmarks measured VidBee. |

**Verification boundary.** [01](research/01-local-baseline.md#reproducible-local-checks) records the two focused test runs and SQLite cases. [11](research/11-source-review-boundaries.md) documents the nine independent service checks repeated on the committed base. At `654932a5`, `bun run deps:check`, `bun run port:check` and `bun run check` passed with existing diagnostics in the latter. `bun run test` first failed in a PartyStore timeout and PartyIntegration’s scan-settling assertion. An unchanged full rerun passed, including 181 Party tests. The separate Python Party suite reported 45 tests with three skips. Three subsequent paired-file runs recorded 54/55 (another scan-settling assertion), 55/55 and 55/55. Cause unproven. No timeouts, code or plans changed. No application launch or profile access. Run `bun run packets:check` from the worktree root after packet edits. The [photograph checks](research/09-scene-text-and-events.md#reproducing-the-readings) used only local CPU inference and temporary files. Their public text and artwork references were checked separately. The supplied file and the model weights are outside this packet.

## Trail

- 2026-12-16 — Benjamin chose the packet name. Opened research on an isolated branch of the existing packet installation. The original checkout and plans remain untouched.
- 2026-12-16 — [Benjamin chose local, background-only review of the original photograph](decisions/2026-12-16-photograph-scope.md).
- 2026-12-16 — Completed the three-repository baseline, abstracted the collision and tested perceptual grouping. The current implementation already exports a graph. Prioritize historical evidence and use permissions over adding more locators.
- 2026-12-16 — Grok Build preflight verified the model and effort. No X or deep-research run. Asked how to handle those limitations.
- 2026-12-16 — [Benjamin approved direct Grok Build web research and documenting both limitations](decisions/2026-12-16-grok-research-scope.md).
- 2026-12-16 — Checked platform terms and access changes. A listable post can lack an available asset. A display grant may exclude cataloging or model evaluation.
- 2026-12-16 — [Benjamin allowed Fable 5.2 high to coordinate pinned Opus 5.5 medium helpers in scratch for pass 2](decisions/2026-12-16-claude-research-scope.md).
- 2026-12-16 — Verified the Grok leads on platform changes, grant scope, stale authority links and search retirement in 04–05. Direct checks of several terms pages were blocked. Kept those reports qualified.
- 2026-12-16 — Integrated pass 1. Grok WebSearch surfaced changes in oEmbed, hashtag ranking and C2PA, plus the conflicting SDK claim. Checked against original texts. Four synthetic JPEGs had distinct file digests and identical decoded RGB. Packet check passed.
- 2026-12-16 — Replayed the local operator query with fictional data. The reported statement did not assert its underlying relation. Adding FOAF’s inverse-functional homepage axiom induced an unwanted merge in a separate hypothetical variant.
- 2026-12-16 — [Benjamin separated control from authorized representation for evaluation, with unresolved roles allowed](decisions/2026-12-16-account-evaluation-roles.md).
- 2026-12-16 — Compared FOAF, SIOC, PROV-O, ActivityStreams and alternatives using the local vocabulary and a fictional counterexample. At this stage the sponsor wall had only reported readings.
- 2026-12-16 — [Benjamin prioritized a human source-review question with attribution and likely useful yield assessed separately](decisions/2026-12-16-review-question.md).
- 2026-12-16 — Verified TypeSafe’s typed answers, prototype-only image description and always-returned box. Compared local and paid alternatives without uploading data or spending money.
- 2026-12-16 — Benjamin chose [“Allow GPT-6.3 Astra high for this pass only, using the available Codex subscription route”](decisions/2026-12-16-astra-reconciliation.md).
- 2026-12-16 — Logged all seven unresolved scene claims, repeated the synthetic OCR control and checked MediaEval. Enlarging a script word produced a more confident error. The photograph had yet to arrive.
- 2026-12-16 — Integrated the Claude challenge into 02 and 04–06. Prior permission can matter even for an import or a human reading. Kept four vendors’ archived restrictions distinct from live terms. The difference between a free API product and subscription narrows the Shutterstock conflict.
- 2026-12-16 — Benjamin chose [“Count distinct relevant references permitted for human review, tracking later rights separately”](decisions/2026-12-16-review-yield.md).
- 2026-12-16 — Benjamin chose [“Report distinct publication members and distinct underlying works side by side, leaving uncertain copies open”](decisions/2026-12-16-review-counts.md).
- 2026-12-16 — Integrated Astra high’s pass 3 in 01–03, 08 and 11. Rechecked V at `654932a5`, reproduced two URL-key collisions, a stale caption time, a lost correction history and a digest-timing difference. Five scoped service checks passed. Packet checker passed. The next pass depends on how to coordinate the literature challenges.
- 2026-12-16 — Benjamin chose [“Use Gemini 4 Neon xhigh with separate T3 research assignments, alphaXiv and public sources, and log both gaps”](decisions/2026-12-16-gemini-research-scope.md).
- 2026-12-16 — The [Research Index guide](https://docs.firecrawl.dev/features/research.md) and [authentication documentation](https://docs.firecrawl.dev/authentication.md) correct the Firecrawl premise in the routing question. The connector is absent. The lead obtained free, keyless paper search, metadata and passage responses, plus an empty related-paper result. alphaXiv supplied search and three full texts. No paid scrape, credential or native swarm.
- 2026-12-16 — Benjamin chose [“Count a member with explicit Party-specific evidence, reporting broader post and event leads separately”](decisions/2026-12-16-reference-relevance.md).
- 2026-12-16 — Four additional [service controls](research/11-source-review-boundaries.md) isolated the receipt loss to the unedited same-member case among the tested variants. Editing an uncertain observation preserved both member rows for one placement.
- 2026-12-16 — Benjamin chose [“One half-day for a fictional source-review comparison with a fixed review window and a withdrawal replay”](decisions/2026-12-16-review-appetite.md).
- 2026-12-16 — Benjamin [clarified composite counts](decisions/2026-12-16-composite-works.md). One eligible publication member can contribute several supported relevant originals, or none established yet.
- 2026-12-16 — Rebased this uncommitted exploration onto fork/main at `654932a5` after confirming an identical packet checker, guides and skill. The [installation PR](https://github.com/kriegcloud/VidBee/pull/38) remains separate. Repeated all nine synthetic service checks on the committed code successfully.
- 2026-12-16 — Integrated Gemini’s three literature challenges in 02–03, 07 and 09–10 and checked key sources. A separate six-case validation probe exposed a missing report hidden by union. Checker passed with 55 documents. Asked about a fixed comparison set for measuring additional yield.
- 2026-12-16 — Benjamin chose [both standalone and incremental yield](decisions/2026-12-16-starting-set.md) against one fixed starting set. Checked AP, Reuters, Europeana and IIIF. A preview for a purchase decision may exclude source evaluation.
- 2026-12-16 — [Repeated the fixed inventory comparison](research/12-review-and-withdrawal.md) across all 5,040 orders. C loses its last eligible support only after two independent changes. The montage remains relevant.
- 2026-12-16 — Benjamin [selected a local path](decisions/2026-12-16-photograph-delivery.md) for the photograph. No path accompanied the selection.
- 2026-12-16 — Added checked [magazine, tabloid, agency and authority-file sources](research/05-source-landscape.md#when-a-directory-and-a-newsroom-describe-the-same-publisher). The role of an imprint, the eligibility of an article and the reuse of a related photograph are separate questions.
- 2026-12-16 — Started lane K after A–J. Compared source, claim and activity descriptions. [Enumerated four combinations of dependencies](research/13-reconstructing-claims.md#why-did-the-count-change). A single correction can remove apparently separate support when both reports quote one cue.
- 2026-12-16 — Tested a direct challenge to the only new Local credit. Asked how disputed references should enter the comparison.
- 2026-12-16 — Benjamin [kept disputes outside established yield](decisions/2026-12-16-disputed-references.md). The two-change replay and the disputed Local credit give identical four counts but different surviving works. Compare the actual reasons and memberships.
- 2026-12-16 — Checked incomplete judgments, probability calibration and selective review in 12. Recovered the historical Illinois opinion in 06. The current statutory text remains unverified.
- 2026-12-16 — Drafted the [brief](BRIEF.md) and moved to shaping. No confirmation or graduation. The first full test rerun passed, with the separate intermittent scan failure documented above.
- 2026-12-16 — Verified TypeSafe’s single-document batching comparison in [08](research/08-model-economics.md). [Two correctly read fragments](research/09-scene-text-and-events.md#can-two-correct-fragments-make-a-false-wordmark) produced a pixel-perfect wordmark absent from both invented originals.
- 2026-12-16 — Rechecked the [Mastodon and Bluesky source texts](research/02-attribution-and-collisions.md#which-observation-could-still-support-a-role-tomorrow). Mastodon’s field setter can preserve a verification time by URL value across a change of label.
- 2026-12-16 — Checked [all eight combinations of correction, withdrawal and dispute](research/12-review-and-withdrawal.md#can-the-right-members-and-works-still-have-the-wrong-explanation). Two states with the same members and works would respond differently to losing Wire’s grant. The next question includes that prediction.
- 2026-12-16 — Benjamin supplied the missing photograph. The lead [checked all seven suggestions locally](research/09-scene-text-and-events.md#what-the-supplied-photograph-supports) and repeated Tesseract and PP-OCRv5. The lower line reproduced `NightLif`. The proposed pink `dr.` lacks a clear d.
- 2026-12-16 — [Compared obscured lettering with published artwork](research/09-scene-text-and-events.md#testing-an-artwork-hypothesis-against-the-gaps) and [checked competing event records](research/09-scene-text-and-events.md#which-event-would-a-text-search-find). Hilton documents a venue rename. A promoter disclaimer and shared wording limit what matching listings establish. No identification, exposure date or same-event link follows.
- 2026-12-16 — [The detector check](research/09-scene-text-and-events.md#can-a-detector-find-what-a-reader-can-transcribe) found a center inside the lower subline only after reversing the mask colors. [Synthetic CPU timings](research/08-model-economics.md#what-did-local-detection-and-reading-cost) separate proposing regions from reading a supplied line.
- 2026-12-16 — Compared the [current California text with the prospective edition](research/06-provenance-and-minimization.md#jurisdiction-and-the-authority-to-declare-a-use) and checked the purpose-change example. [Applied the three claim descriptions to a venue rename](research/13-reconstructing-claims.md#what-a-corrected-venue-label-would-change) without using the photograph as a review label.
- 2026-12-16 — Repeated all nine service checks and reconstructed the source tables, eight change cases and [four support alternatives](research/13-reconstructing-claims.md#why-did-the-count-change) from the written examples. Reviewed the completed task records and clarified which settings were verifiable.
- 2026-12-16 — Final review of the local copy checked 13 topic notes, 16 answers, quotation boundaries, internal links and tables. Packet checker passed with 61 documents across both roots. The code, dependency and port checks passed again, with existing diagnostics in the code check. No product or goal changes.
- 2026-12-16 — [Benjamin requested the experiment](CAPTURE.md#2026-12-16--source-review-experiment). Reproduced the eight earlier states. Totals distinguish five, member and work sets six, and surviving supports eight. At that point the reviewer was still open.
- 2026-12-16 — [Benjamin chose two short human reviews and separate model controls](decisions/2026-12-16-review-participants.md). The key stays hidden during the review.
- 2026-12-16 — Fixed the [two review cases](research/14-timed-review.md), view allocation, five-minute windows and scoring before the first response.
- 2026-12-16 — Benjamin [chose a single review receipt](decisions/2026-12-16-review-receipt.md). Delivery preference and measured results remain separate.
- 2026-12-16 — The 11 planned model contexts and four exploratory follow-ups returned. The [protocol](research/14-timed-review.md) distinguishes their evidence from the human receipt. The isolated full test command passed.
- 2026-12-16 — Benjamin [kept the review open with the key hidden](decisions/2026-12-16-review-disclosure.md). Reconstructed all 15 task texts and checked the form against the fixed cases without giving feedback.
