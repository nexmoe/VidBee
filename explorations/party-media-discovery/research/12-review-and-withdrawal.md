---
type: Research
title: Would a source repay the same amount of review?
description: A reproducible fictional inventory separates direct and additional yield, edge choices, lost evidence, withdrawal and reviewer error.
tags: [evaluation, relevance, provenance, uncertainty]
---

# Would a source repay the same amount of review?

An official channel can repeat what the reviewer has already seen. An unfamiliar publisher can add the only independent work. What would let a reviewer tell them apart within a fixed window?

**What was done.** On 2026-12-16 the lead enumerated sets and review orders in temporary Python using invented labels only. This checks counting logic. Nobody was timed, no source was searched and no ranking algorithm, trained model, review session or estimate of real-world yield is represented here. The catalog and route choices below are the investigator’s test conditions. The later [timed experiment](14-timed-review.md) uses two new cases within the [half-day appetite](../decisions/2026-12-16-review-appetite.md).

## Four answers per source

[Benjamin chose human source review](../decisions/2026-12-16-review-question.md), [eligible references](../decisions/2026-12-16-review-yield.md), [individual member evidence](../decisions/2026-12-16-reference-relevance.md), [two units](../decisions/2026-12-16-review-counts.md), [component-specific evidence](../decisions/2026-12-16-composite-works.md) and [a fixed starting set](../decisions/2026-12-16-starting-set.md). The following is a way to test those choices.

- An eligible member is a distinct publication placement in the window, permitted for this human review, with explicit evidence for the Party at that member. A repeated receipt adds no placement. Broader leads stay visible. Keep the [two attribution roles](../decisions/2026-12-16-account-evaluation-roles.md) separate.
- Credit a distinct original only from an eligible placement with evidence for that contribution and its Party relevance. It can be credited by more than one source. Record unestablished origins and disputed links separately. No forced match, automatic split or inferred permission.
- Count the source’s own eligible members and established works. Also count the members and established works absent from the **same starting inventory**. Difference the two sets separately. A new placement can repeat an old work. New component evidence can reveal an additional work in an already known member.
- Keep ineligible, unknown, unresolved, never exposed and explicitly negative cases distinct. Eligibility here is a reference decision. It never asserts legal ownership, consent to model use, depiction or permission to acquire the file.

## Closed inventory

Glass Kite Press is the fictional Party. Each number below names one publisher/post/slot in an externally supplied key. Treat 1–2, 3–4 and 6–7 as three respective multi-member posts. All other numbers are separate posts. The authorized reference for 4 is only a notice that access is withheld. No other content of 4 is needed. Independent source grants cover exactly the other twelve references for this exercise. The full key supplies a check even for material no route returns. In a future blind exercise withhold the answers from the reviewer.

| Publisher | Members in the window | Supplied evidence for relevance and origin |
| --- | --- | --- |
| Press | 1, 2 | The Press controls this account. Member 1 explicitly credits the Press and uses still A. Member 2 has only a whole-post tag. |
| Agent | 3, 4 | An independent agency holds a dated mandate. Member 3 names the Press on a crop of A. Member 4 is blocked for this review. |
| Wire | 5, 13 | The wire’s two member notes name the Press. One uses A and the other a separately documented recording C. |
| Archive | 6, 7 | Member 6 explicitly credits the Press on a different still B from the same occasion. Member 7 is an explicitly Press-related montage with B and C. A cue sheet ties the relevant segment only to C. The archive has no mandate to represent the Press. |
| Bulletin | 8, 9, 10 | Member 8 is a program card for the same occasion. Members 9 and 10 use the same wall elsewhere. No member-specific Press evidence. |
| Other | 11 | A different organization uses a matching handle. No supporting link. |
| Local | 12 | A separately attested Press reference to D outside this event and account neighborhood. |

**Fixed start** is members 1 and 6 and their established originals A and B, both permitted throughout. This is a frozen comparison snapshot. It does not update when another publisher is reviewed. All intervals, grants and authorship facts here are stipulations. Neither the real library nor the private case supplied these labels.

| Source | Permitted to inspect | Own members | Own works | Additional members | Additional works |
| --- | ---: | ---: | ---: | ---: | ---: |
| Press | 2 | 1 | 1 | 0 | 0 |
| Agent | 1 | 1 | 1 | 1 | 0 |
| Wire | 2 | 2 | 2 | 2 | 1 |
| Archive | 2 | 2 | 2 | 1 | 1 |
| Bulletin | 3 | 0 | 0 | 0 | 0 |
| Other | 1 | 0 | 0 | 0 | 0 |
| Local | 1 | 1 | 1 | 1 | 1 |
| Union of all seven | 12 | 7 | 4 | 5 | 2 |

**Reproduce.** From all members except 4, retain the keys `1→A, 3→A, 5→A, 6→B, 7→C, 12→D, 13→C`. For each publisher take the distinct left and right sets, then subtract {1,6} and {A,B} respectively. The answers can be found by hand. The lead tested all 7! = 5,040 orders. Exactly one full result table occurred with the fixed start. In a separate control that added each source to the starting set after processing it, Wire and Archive each received either zero or one new work depending on who came first. Wire got the extra work in 2,520 orders and Archive got it in the other 2,520. The sum of fixed-start publisher increments for works is three, while their union adds only C and D. Use the union for combined coverage. This example contains no dispute about whether two images share an original. For a disputed relation, report the known count and the unresolved overlap instead of counting a novelty by default.

## What does a hop cost?

Treat an edge as one **specified relationship in a permitted snapshot**. The following route memberships are given to reproduce the exercise. They are independent of the relevance key, except for the known seed. The use of a contracted edge means the intermediate evidence must already exist. Every route stops at the listed members. No real graph was traversed.

| Directed path from the Press | Returned membership before access check | Permitted | Eligible members / works | Additional members / works |
| --- | --- | ---: | ---: | ---: |
| Controller or principal → account → published post | Two posts after two edges, no member yet | — | — | — |
| The same plus post → member | 1–4 | 3 | 2 / 1 | 1 / 0 |
| Prior adjudication → A → placements derived from A | 1, 3, 5 | 3 | 3 / 1 | 2 / 0 |
| Sponsor → named event → indexed members | 1–8 | 7 | 5 / 3 | 3 / 1 |
| Sponsor → recurring panel design → indexed members | 1–10 | 9 | 5 / 3 | 3 / 1 |
| Closed catalog for comparison | 1–13 | 12 | 7 / 4 | 5 / 2 |

The work, event and panel searches each use two relations. An adjudicated work link can take more preparation than a poster credit. A direct “account published member” shortcut hides a post. A reified claim can add edges without adding any new real-world fact. [V’s tag projection](11-source-review-boundaries.md) and [the ontology probes](07-claims-and-vocabularies.md) show why neither a syntactic path length nor a path count is portable.

The named occasion returns two irrelevant but reviewable items. The wall returns four. Both miss member 12 and the unindexed placement 13. A site may publish the same occasion without indexing it. A narrower A-only route finds no new work. The role route has a valid mandate and still misses both novel works. A repeated visit through another path adds no corroboration. Cyclic quotes of the same cue sheet remain one origin. A broader approach would need to demonstrate incremental discoveries under the same time budget. These counts measure neither the cost of checking access nor the effectiveness of an actual route. **No traversal depth has been chosen.**

## Correction and withdrawal replay

Keep the starting set unchanged. In one change the Archive’s cue sheet is retracted. The independently supported member-specific caption survives, but there is now no established relevant segment in member 7. In another change the permission to review Wire member 13 is withdrawn. Apply them independently, then together.

| State | Eligible members | Established works | Additional members | Additional works | Explanation |
| --- | ---: | ---: | ---: | ---: | --- |
| Initial | 7 | 4 | 5 | 2 | C has two eligible placements with independent stipulated evidence. |
| Cue sheet corrected | 7 | 4 | 5 | 2 | Archive falls to one established work. Member 7 has an unresolved contribution. Wire still supports C. |
| Permission for 13 ends | 6 | 4 | 4 | 2 | Wire loses one member. Archive still supports C. |
| Both | 6 | 3 | 4 | 1 | C loses its last eligible support. D remains new. Member 7 stays in review with no supported relevant original attached. |

The replay checks logical consequences. It supplies no authority to keep restricted material for audit. For a real withdrawal, [the actual duty](04-access-and-rights.md) could also invalidate the starting set or prohibit storing the old counts. Such a window might no longer be comparable. End of a mandate alone would alter the role route but leave an independently relevant and permitted reference eligible. A correction of a false work merge could increase the number of distinct works without adding a member. Reviewers should be able to explain each difference.

## What a timed comparison would have to show

Compare a simple review of permitted publisher information and explicit captions with review of the same inventory including scoped claim, component and change evidence. Keep the available time, authorization and starting inventory fixed. Preserve the distinction between the **forecast before review** and the independently adjudicated references found afterward. A forecast that uses hidden cues or final labels is circular. Evaluate broader leads separately. Do not credit an unauthorized read even when its label would have been correct.

A new reviewer would need the exact member context, effective date, source of the label, permitted actions, independent contradictory information, visible gaps and a way to abstain. Record time spent establishing eligibility and resolving disputes. Compare true and false role assignments, missed references, false relevance, inappropriate transfers, unresolved cases and unique additions on both units. Count completed reviews and the eligible cases never reached. Keep explicit objections or unavailable labels out of a forced yes/no table. A source with no permission to inspect needs its own status, distinct from a fully reviewed source with no yield.

If more evidence only exposes the same publications through more paths, an apparent gain in raw observations should disappear. If a method improves work coverage while increasing false associations, the trade-off remains visible. One short fictional session can expose confusing rules and counterexamples. It cannot estimate population precision, source prevalence, legal compliance, generalization, reviewer agreement or a product threshold.

## When two permitted sources disagree

**Sensitivity check, 2026-12-16.** Change just one fact about the inventory. An independent supplier says member 12 credits a different Press with the same abbreviated name. Its correction targets that exact slot, date and role, with no conclusive tie-breaker. The existing publisher still stands by the first attribution. This is a live dispute over relevance. It differs from an expired grant, a missing reference, a withdrawn caption or uncertainty about a crop. The [member evidence ruling](../decisions/2026-12-16-reference-relevance.md) leaves it open.

- If an explicit assertion suffices even while disputed, the catalog still yields 7 members and 4 works, including 5 and 2 beyond the fixed start.
- If unresolved disputes are reported separately, 6 members and 3 works count, with 4 and 1 additional, and one disputed placement that could add D. Local changes from one new work to none established. Its review grant stays intact.
- Make the same change to member 3 alone. Withholding that placement leaves 6 members but **all four** works because A has independent support. Conversely, a dispute confined to the cue sheet on 7 need not place the whole member in dispute.

These are set differences on the supplied keys, checked in scratch. No truth label for either disputed assertion was assumed. [The current caption and time](11-source-review-boundaries.md) cannot decide a dispute by themselves. [Support and opposition can coexist](07-claims-and-vocabularies.md#what-does-a-report-preserve). Counting every conflict as a negative would conceal opportunities and a source of review cost.

[Benjamin chose to report unresolved disputes separately](../decisions/2026-12-16-disputed-references.md). For the challenge to 12, show **6 members, 3 established works, 4 additional members, 1 additional work** and the disputed reference. This is a separate variant from the two-change replay above. The same four numbers occur there for different reasons. In the dispute D is open and C survives. In the combined withdrawal C loses support and D survives. **Even a perfect match of all four totals can hide the wrong work.** Check the supporting members, work identities and unresolved reasons as well as counts.

### Can the right members and works still have the wrong explanation?

**Observed, 2026-12-16.** The lead checked all eight combinations of three changes in the closed inventory. For each combination start again with the seven eligible keys above. The Archive retraction removes only the link from 7 to C. The Wire permission change removes member 13 and its support. The [dispute ruling](../decisions/2026-12-16-disputed-references.md) moves 12 out of established yield with its support for D. The three changes are independent test inputs. No opportunities were sampled.

| Changes applied | Members, works, added members, added works | Surviving works | Members still supporting C |
| --- | --- | --- | --- |
| None | 7, 4, 5, 2 | A B C D | 7 and 13 |
| Archive | 7, 4, 5, 2 | A B C D | 13 |
| Wire | 6, 4, 4, 2 | A B C D | 7 |
| Local | 6, 3, 4, 1 | A B C | 7 and 13 |
| Archive and Wire | 6, 3, 4, 1 | A B D | None |
| Archive and Local | 6, 3, 4, 1 | A B C | 13 |
| Wire and Local | 5, 3, 3, 1 | A B C | 7 |
| All three | 5, 2, 3, 0 | A B | None |

There were **five** distinct combinations of the four totals. Comparing the actual sets of members and works distinguished **six** states. Adding the set of placements still supporting C distinguished **all eight** in this example. The key comparison is Local alone versus Archive and Local. Both have the same eligible members and works. A reviewer who still credits 7 for C in the second case will predict the wrong consequence if Wire’s grant ends next. The [shared-origin variant](13-reconstructing-claims.md#why-did-the-count-change) adds a different challenge even when the current supports appear identical. The ability to distinguish these invented states does not imply that one more field would suffice in a real archive.

## Can the review forecast be tested fairly?

The numbers above describe what was **available in the fictional key**. A forecast has to precede review. Before looking at a member, the observer might know a publisher's stated remit, an authorized edition list and whether this kind of reference may be reviewed. After looking, a cue sheet may establish that two sources supply the same recording. Using that discovery to select the first source retrospectively would leak the answer. Separate the chance of finding **any** eligible reference, the count of eligible placements and the number of distinct additions. A publisher certain to repeat one familiar item can still be a poor source of new works.

**Observed arithmetic on the initial inventory.** Suppose each permitted member on a route is nominated for review. On a fully adjudicated inventory, the account route finds 2 eligible members in 3 inspected, covering 2 of the 7 eligible members. The event route finds 5 in 7, covering 5 of 7. The repeated panel finds the same 5 in 9. These are nomination precision and member recall under the supplied key. None estimates per-minute yield. If only the account route supplied the answer key it could appear to find **both of two** known positives. The five missed positives would remain invisible. If the only supported new work were outside that pool, comparison against the pool could penalize the one route that actually found it.

**Competing evidence, checked 2026-12-16.** [Voorhees, *Overview of TREC 2004* §2.1.3](https://trec.nist.gov/pubs/trec13/papers/OVERVIEW13.pdf) reports small changes from omitting unique contributions in some existing pools and the benefit of recall-oriented submissions. [Buckley and Voorhees, §§2–5](https://tsapps.nist.gov/publication/get_pdf.cfm?pub_id=150469) study reduced judgments and compare preferences over judged pairs with measures sensitive to missing judgments. A large, varied pool can be useful for comparing methods even without total recall. Neither result clears a pool assembled from one publisher. With no independent inventory, label recall unknown. Keep blocked, unexamined and adjudicated negative items separate. [Saito and Rehmsmeier, Fig. 1 and the precision–recall baseline](https://doi.org/10.1371/journal.pone.0118432) show why opportunity prevalence matters. A balanced challenge cannot stand in for the actual review queue.

### What would confidence mean?

Use independently answered questions from [02](02-attribution-and-collisions.md#questions-a-confidence-assessment-must-keep-apart). A reviewer could compare categorical answers with abstentions first. If a method later offers probabilities, assess them against the **specific outcome and window** it claims to predict. Permissions still require an applicable basis. Assigning a probability to the existence of a license does not grant it.

- **Arithmetic control.** Imagine 20 fully reviewable source windows, ten in each of two publishing contexts. A constant forecast of 0.5 for “at least one eligible member” meets eight positives in one context and two in the other. It matches the overall frequency exactly, has no ranking power and misses each group’s frequency by 0.3. Mean binary squared error is 0.25 in each. This example supplies no threshold or evidence of actual prevalence.
- **Which error?** On held-out groups, compare a simple forecast from a separate eligible population with the candidate. For a probability report mean squared error against binary outcomes (Brier score) and observed frequency versus forecast with counts and uncertainty. For counts report signed over- or underestimation and absolute error per unit. For rankings show the identities, relevant yield and missed opportunities within the budget. A single average cannot recover those distinctions. [Ovadia et al. §§3–4](https://arxiv.org/abs/1906.02530v2) document the calibration and resolution distinction and deterioration under shifts. [Vaicenavicius et al. §§3–4](https://proceedings.mlr.press/v89/vaicenavicius19a/vaicenavicius19a.pdf) distinguish the object being calibrated. [Roelofs et al., Figs. 1–2 and §4](https://proceedings.mlr.press/v151/roelofs22a/roelofs22a.pdf) show how binning and sample size can change even the direction of bias.
- **Who is left out?** Compare error among decisions with the fraction decided, burden of referrals and the distribution of missed opportunities. Check performance separately by source type, field availability and relevant period. [Jones et al., §4](https://arxiv.org/abs/2010.14134v3) found cases where more abstention improved average accuracy while worsening it for a group. A decline in errors on retained items can coexist with lost coverage. Cluster related editions, syndicated descriptions and copied images when assessing uncertainty. Do not infer sensitive attributes or treat correlated repetitions as extra trials.

These are comparisons for any later claim of predictive value. The [half-day exercise](../decisions/2026-12-16-review-appetite.md) can test whether a reviewer can tell the cases apart. It cannot validate probabilities, infer a tolerable error rate or establish a source ranking for a real library.
