---
type: Capture
title: Benjamin’s request and replies
description: Original wording in chronological order, with an explicit privacy omission for the local collision fixture.
---

# Record of the conversation

## 2026-12-16 · Original request

The fenced passages reproduce the source message. An editorial note marks the sole omitted span. The original message in this conversation retains the private locator. Keep it local.

~~~~text
# VidBee exploration — Party identity, social accounts, and media discovery

You are GPT-6.3 Astra, the lead investigator and orchestrator of a
multi-model exploration in VidBee.

Your job is to conduct the investigation, maintain its durable research
record, challenge weak conclusions, and bring unresolved consequential
questions to Benjamin.

This is a discovery session. Do the actual research. Do not stop after
writing a research plan, delegating work, or producing an initial survey.

The deliverable is a well-sourced exploration packet that another session
can pick up cold.

No implementation. No architecture selection. No goal admission.
No product changes.

## 1. Establish the packet before researching

Work in:

~/YeeBois/workstation-apps/VidBee

Read the following first:

- AGENTS.md
- CONTRIBUTING.md
- explorations/README.md
- goals/README.md
- .agents/skills/grill-with-docs/SKILL.md
- .agents/skills/grill-with-docs/ADR-FORMAT.md
- scripts/packets-check.mjs

Run:

    bun run packets:check

Inspect the current branch, working tree, existing explorations, goals,
and relevant documentation before writing anything. Preserve unrelated
work and follow VidBee's branch, worktree, commit, and pull-request rules.

VidBee's local packet conventions are authoritative.

The reference system lives at:

~/YeeBois/opportunities/inventory-import

Consult its explorations/README.md and explorations/identity/ if a filled
example would clarify how a packet should read. Use the example for form,
depth, and organization only. Do not import its product vocabulary,
architecture, decisions, goals, or historical conventions.

The packet system has already been installed in VidBee. Do not create
another system, replace its checker, or introduce a parallel layout.

If the current checkout lacks the installed packet system, inspect the
existing packet installation branch and PR before concluding that it is
absent. Do not merge anything to acquire it.

Use the existing docs/plans/ files as source material. Leave them where
they are.

Propose a descriptive exploration slug after inspecting the repository.
My initial suggestion is:

    party-media-discovery

Use $grill-with-docs to settle the slug with Benjamin before creating
the packet. Continue independent read-only investigation while waiting.

## 2. Maintain the exploration as a living record

Follow VidBee's frontmatter, status, file naming, and graduation rules.

The expected shape is:

    explorations/<slug>/
      README.md
      CAPTURE.md
      research/
        01-<topic>.md
        02-<topic>.md
        ...
      decisions/
        YYYY-MM-DD-<slug>.md
      BRIEF.md

Create files as their contents become meaningful. Do not fill the tree
with empty templates.

### README.md

Maintain the exploration's entry point.

It should explain:

- The question being investigated.
- Why it matters to VidBee.
- What is already known from the local code.
- What remains uncertain.
- The current research stage.
- A linked index of research notes.
- Resolved and unresolved questions.
- The next consequential question.
- A dated Trail of material changes.

Keep its frontmatter current, including status, stage, and next.

A new session should be able to resume from this file without reading
the entire conversation.

### CAPTURE.md

Preserve Benjamin's supplied words verbatim, including this original
research request and subsequent answers or corrections.

Use dated entries. Keep direct quotations distinct from your own
interpretation.

Do not silently clean up, reinterpret, or summarize a quotation in place.

Keep sensitive fixture contents, credentials, private records, and
unnecessary personal information out of tracked documentation.

### research/NN-<topic>.md

Organize research by coherent question, rather than by researcher or
model.

Each note should contain, where applicable:

- The question.
- Why it matters.
- Relevant local code and existing assumptions.
- Sources and the dates they were checked.
- What the evidence establishes.
- Candidate approaches.
- Limitations and failure modes.
- Conflicts between sources.
- Negative findings and reasons for setting candidates aside.
- What remains unknown.
- What evidence would resolve the uncertainty.
- Dependencies on other research notes.
- The next useful investigation.

Keep empirical observations, published claims, interpretations, and
hypotheses distinguishable.

No research note selects the architecture or declares a winning tool.

A researcher may conclude that a candidate fails a documented
requirement. Preserve the evidence and the requirement behind that
conclusion.

### decisions/

Use $grill-with-docs for consequential choices the research cannot
resolve.

Keep pending questions in README.md until Benjamin answers. For this
exploration, do not create speculative decision files merely to populate
the directory.

Record each actual answer immediately using VidBee's ADR-FORMAT.md,
including the correct who-chose fields, offered options, recommendation,
answer, rationale, and reversal path.

Never attribute a researcher's recommendation to Benjamin.

Do not turn an existing implementation, an old plan, or a model consensus
into an approved decision.

### BRIEF.md

Draft a brief only when the research has established enough context for
a useful shaping conversation.

Use VidBee's required headings:

- Problem
- Appetite
- Sketch
- Rabbit holes
- No-gos

The sketch may describe multiple possibilities and their unresolved
differences.

Ask Benjamin about appetite and any consequential choices before
representing them as settled.

Do not invent answers to make a brief appear complete.

A partial exploration with honest open questions is an acceptable
outcome.

### goals/

Do not create a goal in this session.

If the exploration later graduates, VidBee's existing graduation rules
apply. The future goal will have its own SPEC.md, PLAN.md, and history/
and will cite this exploration.

Research completion alone does not constitute graduation.

## 3. Research discipline

Begin with the repository. Search the web after establishing what the
local systems already do.

For every material claim, distinguish among:

1. Observed — verified directly in local code, tests, or a reproducible

   experiment.

2. Documented — stated by an authoritative source.
3. Reported — described by a third party.
4. Inferred — a conclusion drawn from identified evidence.
5. Hypothesized — plausible but unverified.
6. Unknown — insufficient or conflicting evidence.

Use these distinctions wherever they improve the reader's understanding.
Do not add unnecessary ceremony to every paragraph.

Prefer primary sources:

- Source code and tests.
- Official documentation.
- Published specifications.
- Original papers.
- Dataset documentation and benchmark methodology.
- Model cards.
- Current licenses.
- Platform terms and access documentation.
- Maintainer statements.

Cite the source next to the claim it supports.

For local code, give repository, path, and useful line or symbol
references. Record the relevant revision where practical.

For external projects, give the canonical repository or documentation,
version or revision where relevant, and the date checked.

For papers, provide a stable URL, DOI, or arXiv identifier and identify
the result or section being relied on.

For model and service claims, record the model version and the date the
claim was verified.

A search result, vendor landing page, repository description, or another
model's answer is a lead until the underlying evidence has been checked.

Where two sources disagree, preserve both positions and explain what
would distinguish them.

Do not equate:

- Popularity with correctness.
- Repository activity with suitability.
- A successful demonstration with production readiness.
- A published benchmark with performance on our data.
- Public visibility with authorization to collect or reuse.
- A matching username with a matching identity.
- A shared photograph with a social relationship.
- A shared backdrop with a person's identity.
- Multiple copies of the same claim with independent corroboration.

Record unsuccessful searches and meaningful dead ends when they would
save a later investigator from repeating the work.

## 4. Sequential multi-model investigation

You own the packet and the final synthesis.

Conduct the investigation as a sequence of research passes. Each pass
must read the existing packet and build on it.

Use this requested order:

1. Grok 4.7 — xhigh — explicitly /deep-research, including X search.
2. Claude Fable 5.2 — high — explicitly /deep-research.
3. GPT-6.3 Astra — high.
4. Gemini 4 Neon — extra — explicitly /swarm, with alphaXiv and Firecrawl.

Before launching a pass, inspect the available providers, models,
reasoning settings, skills, research tools, and account availability.
Follow the workstation's model-routing and delegation instructions.

Use the requested models and modes where available. Do not silently
substitute another model, provider, reasoning level, or research mode.

If an exact requested route is unavailable, report the concrete
limitation and bring any necessary substitution to Benjamin through the
structured ask tool. Continue work that does not depend on that choice.

Do not claim that a provider-specific command, research mode, search
capability, or model was used unless it actually ran.

Do not launch four independent broad surveys.

### Pass 1 — Grok

Concentrate on finding the landscape and surfacing leads:

- Existing projects and communities.
- Maintainer discussions.
- Recent changes or abandoned approaches.
- Operational limitations reported by practitioners.
- Relevant developments that conventional documentation may miss.

Use X search for leads and firsthand maintainer statements where useful.
Trace significant claims back to primary sources.

Produce an initial evidence-backed landscape and a list of gaps.

### Pass 2 — Claude

Read the local baseline and Grok's findings first.

Concentrate on:

- Challenging assumptions.
- Verifying significant claims against primary sources.
- Identifying missing alternatives.
- Investigating conflicting reports.
- Examining failure modes, access constraints, licensing, privacy,

  and operational limitations.
- Separating promising ideas from demonstrated capabilities.

Add evidence, corrections, and unresolved questions.

### Pass 3 — GPT-6.3 Astra

Read all existing research first.

Concentrate on:

- Reconciling the findings with the actual VidBee, social-mapper,

  and Omoide code.
- Mapping concepts across the three repositories.
- Identifying duplicated responsibilities and missing capabilities.
- Investigating candidate TypeScript integration boundaries.
- Making confidence, provenance, evaluation, and deduplication questions

  precise.
- Identifying assumptions that could determine a later design.

Do not turn the reconciliation into an architecture decision.

### Pass 4 — Gemini

Read the accumulated packet and unresolved questions first.

Use /swarm, alphaXiv, and Firecrawl where available.

Concentrate on:

- Primary research literature.
- Relevant benchmarks and datasets.
- Ontology and graph-modeling literature.
- Computer vision and scene-text research.
- Alternative approaches overlooked in previous passes.
- Counterexamples to apparent consensus.
- Evidence needed to distinguish competing approaches.

Any internal parallelism within this pass must have clearly separated
assignments and a shared understanding of the existing packet.

### Handoff between passes

Before starting the next pass:

- Reconcile the completed pass into the topic notes.
- Verify its important citations.
- Preserve meaningful disagreements.
- Update the research index and Trail.
- Record what the pass added, corrected, challenged, or failed to verify.
- Give the next researcher the remaining gaps and relevant note paths.
- Run bun run packets:check.

Maintain one canonical packet. Researchers may return findings to the
orchestrator for integration. Avoid competing edits and duplicate
model-specific copies of the same research.

The final packet should read as a coherent investigation while retaining
the provenance of material findings.

## 5. Read the local systems before external research

These are the starting repositories.

### social-mapper

~/YeeBois/projects/beep-effect-private/apps/labs/social-mapper

Determine from code and tests:

- Its purpose and current implementation status.
- The concepts it represents.
- How it represents accounts, sources, and relationships.
- Which collection and discovery capabilities exist.
- Its documented access assumptions.
- What evidence it preserves.
- What is implemented, experimental, stubbed, or planned.
- Which parts might inform VidBee and which assumptions are specific

  to its own environment.

### VidBee

~/YeeBois/workstation-apps/VidBee

Pay particular attention to:

    docs/plans/party-library/

Read the existing plan from 00-status.md through
11-social-collection.md, including intermediate files and relevant
cross-references.

Follow the plan's references into the actual code and tests.

Determine:

- What Party currently means.
- Which related entities and relationships already exist.
- What the plan assumes about identity, accounts, and media.
- Which assumptions have already been implemented.
- Which assumptions are proposals.
- Where implementation and documentation disagree.
- Which relevant questions the existing plan leaves open.

Do not modify or migrate the plans.

### Omoide

~/YeeBois/workstation-apps/Omoide

Read the relevant implementation, schemas, tests, and documentation.

Determine:

- Which forms of deduplication it implements.
- How it distinguishes exact and approximate matches.
- What features, fingerprints, or indexes it relies on.
- How it handles conflicting or uncertain matches.
- Which assumptions depend on its own media library.
- Which concepts might transfer to VidBee.
- Which problems it does not address.

### First research artifact

Write a repository-grounded baseline before beginning the external
research passes.

Include a comparison showing:

- Capability.
- Existing implementation.
- Existing documentation or proposal.
- Supporting source.
- Known limitation.
- Open question.

Use this baseline to revise the order and boundaries of the research
lanes where the code warrants it.

Explain any material change in research direction.

## 6. Research lanes

The following are seed questions.

They are neither findings nor a predetermined architecture.

Expand, split, combine, or reorder them where the evidence warrants.
Keep a visible record of which original questions have been addressed,
deferred, or reframed and why.

### Lane A — Existing domain and capability boundaries

What do Party, Account, Profile, Post, Media, Source, Collection,
Observation, and related terms mean in the existing repositories?

Where do these concepts agree?

Where does the same word carry different meanings?

Which distinctions are missing?

Examine whether a Party can represent a person, organization, group,
brand, publication, or other entity under the current plans and code.

Do not settle the vocabulary simply because one repository already
uses it.

Produce a cross-repository vocabulary comparison with source citations.

### Lane B — Account and public media discovery

What approaches exist for discovering publicly attributable accounts
and media sources for a Party, using public organizational or professional
profiles, first-party links, authorized accounts, and consented examples?

Investigate the landscape of:

- Platform-supported account and content search.
- Public profile links and link aggregators.
- Published websites and official directories.
- Search engines.
- Public media indexes.
- Reverse image and visual similarity research.
- Image metadata and provenance.
- Tagged media and group-photo analysis.
- Relevant open-source discovery projects.
- First-party exports and authorized integrations.

The original basket of research leads includes:

- Maigret.
- Sherlock.
- Holehe.
- PhoneInfoga.
- DuckDuckGo.
- Google.
- Yandex.
- Reverse image search.
- Facial recognition.
- Link-aggregator discovery.
- EXIF and other metadata.
- Group-photo segmentation.

Assess the basket critically at the level of documented purpose,
suitability, maintenance, access requirements, privacy implications,
and failure modes.

Some candidates may serve a different purpose from authorized media
discovery. Explain that distinction and set them aside where appropriate.

Do not turn this lane into an operational guide to account enumeration,
personal-data aggregation, or identification of private individuals.

Treat email addresses, phone numbers, home addresses, dates of birth,
family and spousal relationships, residence, employment history,
education records, and criminal records as separate sensitive-data
and scope questions.

Investigate their necessity, reliability, legal and ethical constraints,
and reasons to exclude or minimize them. Do not collect them about
real people or construct a personal dossier.

For each relevant candidate, investigate:

- What inputs it expects.
- What it claims to return.
- What evidence supports that claim.
- Whether it supports an authorized use case.
- Access and licensing requirements.
- Current maintenance and compatibility.
- Geographic and platform limitations.
- Known false positives and false negatives.
- Reproducibility.
- Whether a local, controlled evaluation would be possible.
- Why it deserves further investigation or should be set aside.

Do not run discovery tools against real individuals during this
exploration.

### Lane C — Public, authenticated, and authorized access

Investigate the distinction between:

- Publicly accessible material.
- Material available through an official API.
- Material accessible to an authenticated account.
- Material explicitly shared by an account holder.
- First-party exports.
- Licensed commercial material.
- Material for which collection or reuse is restricted.

Authenticated access is in scope only where the account holder has
granted the relevant access and the intended use is permitted.

The existing VidBee and social-mapper access assumptions are a source
to inspect. Determine what they establish and what they leave unresolved.

Distinguish authorization to view, collect, store, process, redistribute,
and use material for model training.

Investigate documented access mechanisms, revocation, retention,
consent, and provenance requirements.

Do not access live sessions, extract cookies, inspect credentials,
design bypasses, defeat platform controls, or use live personal accounts
for experiments.

Produce a source-by-source access and rights comparison where reliable
documentation exists.

### Lane D — Ontologies and claim representation

Which existing ontologies, vocabularies, and graph shapes could
represent Parties, accounts, posts, media, events, and evidence?

Start with:

- FOAF

  https://xmlns.com/foaf/spec/

- PROV-O

  https://www.w3.org/TR/prov-o/

Investigate additional relevant standards and research, including:

- Social-network vocabularies.
- Media and image vocabularies.
- Identity and account representation.
- Events, organizations, and venues.
- Provenance and derivation.
- Temporal validity.
- Qualified relationships.
- Uncertain and contradictory assertions.
- Entity resolution.
- Retraction and correction.
- Vocabulary alignment.

Investigate the implications of asserting equivalence between entities.

Examine the difference between:

- A Party.
- An account controlled by a Party.
- A profile describing a Party.
- A statement claiming that relationship.
- The evidence supporting that statement.
- A researcher or model making an inference.
- A person appearing in a media asset.
- A media asset being published by an account.
- A media asset depicting an event.

Investigate how existing standards express these distinctions and where
they fail.

Use worked, fictional examples where helpful.

Do not select an ontology, database, serialization format, or graph
technology.

### Lane E — Candidate source discovery and TypeScript integration

How might the existing Party and social-mapper work support discovery
of candidate media sources?

Starting source kinds include:

- Official websites.
- Editorial articles.
- Magazines.
- Publications and tabloids.
- Public image libraries.
- Shutterstock.
- Backstage — https://www.backstage.com/
- IMDb.
- Getty Images — https://www.gettyimages.com/

These are starting points for investigation, not a source catalog.

Look for other source kinds supported by the evidence.

For relevant candidates, investigate:

- Official APIs and feeds.
- Search and discovery capabilities.
- Stable identifiers.
- Available metadata.
- Media licensing and permitted use.
- Attribution requirements.
- Access constraints.
- Pricing and quotas where documented.
- Quality and completeness.
- Long-term availability.
- TypeScript and JavaScript support.
- Whether existing VidBee capabilities overlap.

Explore integration options at the level of documented interfaces,
process boundaries, portability, and trade-offs.

Distinguish a source lead, a search result, a candidate media reference,
an authorized downloadable asset, and an ingested library item.

Do not implement adapters, write production contracts, or choose an
integration architecture.

### Lane F — Entity resolution and independent confidence

Investigate how a candidate account might earn or lose confidence that
it represents the same Party.

Separately investigate whether the account is likely to contain relevant,
usable media.

Keep at least these questions distinct:

1. Does the account represent or belong to the Party?
2. Is the source reliable for the claim being made?
3. Is the account likely to contain relevant media?
4. Does a particular media asset depict the Party?
5. Is the asset associated with a particular event or venue?
6. Is the asset permitted for the intended use?

Determine whether other independent dimensions are necessary.

Username collision is a known failure case.

Investigate:

- Shared and recycled handles.
- Impersonation and fan accounts.
- Accounts operated by representatives.
- Name changes.
- Syndicated content.
- Circular corroboration.
- Conflicting evidence.
- Stale evidence.
- Negative evidence.
- Abstention and unresolved identity.
- Calibration and uncertainty.
- Human review.
- Reversing an incorrect association.

Compare methods and evaluation strategies without inventing score
weights or thresholds.

A worked local case involving collided handles exists at:

~~~~

**Editorial omission** — The path and file list in lane F contain a personal handle and point to private records. Benjamin’s instruction to keep those identifiers out of the packet applies here too. No replacement name is part of the quotation.

~~~~text
Treat these artifacts as an untrusted local case study of historical
matching errors.

Inspect only the minimum local structure and conflicting assertions
needed to understand the failure, where authorized.

Do not assume that filenames such as confirmed-socials.json establish
ground truth.

Extract an abstracted, de-identified collision scenario suitable for
research. Preserve the competing claims and reasoning errors without
copying personal identifiers or private records into the packet.

Do not investigate the real person further, expand their footprint,
contact accounts, or send the fixture to outside researchers or services.

Where additional examples are needed, construct fictional or explicitly
consented fixtures.

### Lane G — Local visual models and evaluation

What would a local visual model actually be asked to predict?

Investigate the distinction between:

- Face detection.
- Face verification on consented reference material.
- Face matching.
- Person detection.
- Image-level relevance classification.
- Frame-level relevance classification.
- Tracking across frames.
- Quality assessment.
- Group-photo segmentation.
- Abstention when the available evidence is insufficient.

The starting hypothesis is a local model that estimates whether a frame
contains a consented target Party, followed by a second local model
that filters unsuitable frames.

Investigate whether these are genuinely separate learning problems,
what each would need to be evaluated against, and whether simpler
approaches could answer the same questions.

Research:

- Appropriate consented or licensed datasets.
- Ground-truth quality.
- Label ambiguity.
- Negative examples and hard negatives.
- Subject-disjoint and event-disjoint evaluation.
- Near-duplicate leakage.
- Variation in lighting, pose, age, resolution, and occlusion.
- False acceptance and false rejection.
- Open-set uncertainty.
- Calibration.
- Precision and recall.
- Subgroup performance.
- Local compute requirements.
- Model licensing.
- Data minimization and retention.
- Human review requirements.

Use published research, synthetic examples, and documented benchmarks.

Do not train a model, create a biometric gallery, identify people in the
attached photograph, or construct a dataset from real individuals during
this exploration.

The purpose of this lane is to understand the research and evaluation
problem.

### Lane H — Joining and deduplicating accounts, posts, and media

How might records from different sources be related without destroying
their original evidence?

Read Omoide's implementation before evaluating additional approaches.

Investigate:

- Exact file duplicates.
- Re-encoded media.
- Crops and resized images.
- Watermarked versions.
- Edited images.
- Video excerpts.
- Reposted and syndicated content.
- Distinct photographs of the same moment.
- Repeated appearances of the same source URL.
- Multiple accounts publishing the same asset.
- Multiple observations of the same post.
- Stable source identifiers.
- Relationship between a logical work and its available representations.

Consider how graph traversal around a Party might work within an
authorized, bounded dataset.

Two hops is an initial research question, not an approved traversal
depth.

Investigate:

- What a hop means for each relationship type.
- How quickly unrelated material enters the result.
- Which edges carry reliable evidence.
- Cycles and circular claims.
- Shared events and publications.
- Provenance preservation.
- Uncertainty propagation.
- Incorrect merges and later splits.
- Evaluation using fictional or consented examples.

Do not expand a real person's social graph or infer private relationships.

Explain which deduplication and joining problems are actually different
from one another.

### Lane I — Local, open-weight, and paid model economics

Which research tasks could be served by deterministic software,
specialized local models, open-weight models, or paid services?

Investigate by task:

- OCR.
- Scene-text recognition.
- Logo recognition.
- Image classification.
- Media relevance.
- Metadata extraction.
- Structured extraction.
- Evidence comparison.
- Entity-resolution assistance.
- Image-input decisions.
- Review of uncertain examples.

One paid candidate to inspect is:

https://docs.typesafe.ai/llms.txt

Verify what the service actually provides through its current
documentation.

Look for credible alternatives where useful.

Compare:

- Task suitability.
- Available evidence of quality.
- Local hardware requirements.
- Latency.
- Throughput.
- Marginal cost.
- Fixed operating cost.
- Privacy and data handling.
- Licensing.
- Batch capabilities.
- Structured output support.
- Failure behavior.
- Reproducibility.
- Human review requirements.

Use documented prices, dates, and explicit workload assumptions.

Where possible, provide illustrative cost calculations with clearly
stated inputs and uncertainty.

Investigate whether a paid model contributes information that a cheaper
method misses.

Do not spend money, create paid accounts, upload private fixtures, or
select a provider.

### Lane J — Scene text, sponsor walls, venues, and events

Treat scene text as its own research problem.

A step-and-repeat photograph is attached to this conversation.

The question is whether visible branding, sponsor text, or other
background features can help discover additional photographs from the
same event or venue.

This is an event and venue association problem.

A backdrop match must never establish a person's identity or attach
a person to a Party by itself.

The following are previous, unverified visual readings:

- A repeated script wordmark resembling "Affin".
- A nearby fragment resembling "NightLi…".
- Large serif text resembling "THE" and "SPYS", possibly with a

  cropped initial E.
- "SIN" accompanied by a star and "ENTERTAINMENT".
- A partial pink "dr.".
- An occluded upper line beginning "EL CR".

A previous Tesseract attempt reportedly retained only a fragment
resembling "NightLif".

Treat every one of these readings as a hypothesis.

First inspect the original attached image independently, without
assuming any prior reading is correct.

Where the available local tools permit, perform small, non-destructive
scene-text experiments on the supplied photograph.

Keep experiments outside the product implementation.

Focus on the background regions. Avoid transmitting the original image
or identifiable subjects to third-party services.

For each proposed reading, record:

- The image region.
- The visible characters.
- Uncertain characters.
- Alternative readings.
- Whether another occurrence supports it.
- Which reader or method produced the result.
- Whether the result is confirmed, contradicted, or unresolved.
- The evidence behind that assessment.

Do not complete a word solely because a plausible search result exists.

Investigate approaches for:

- Stylized typography.
- Script wordmarks.
- Partial and occluded text.
- Repeated sponsor logos.
- Curved or distorted lettering.
- Low-resolution scene text.
- Detection and recognition as separate stages.
- Logo and landmark retrieval.
- Combining evidence from repeated regions.
- OCR alternatives to Tesseract.
- Vision-language models.
- Uncertainty-aware text retrieval.
- Event and venue discovery from incomplete branding.

Investigate how an uncertain text observation could become an event or
venue search hypothesis and how independent sources could confirm or
reject it.

Distinguish:

- The text visible in the image.
- A possible brand.
- A possible venue.
- A possible event.
- A possible date.
- Another photograph allegedly associated with that event.

Each requires its own evidence.

If a reading cannot be resolved from the available evidence, leave it
unresolved.

Do not identify the people in the photograph.

### Lane K — How the research might eventually fit together

Begin this lane only after the preceding research exists.

Investigate how the findings might eventually be expressed as a
coherent set of concepts, observations, claims, and relationships.

Use T-Box and A-Box as starting concepts to investigate:

- T-Box for the vocabulary, classes, relations, and constraints.
- A-Box for instances and assertions.

Examine where those concepts fit and where additional representations
might be necessary.

Explore multiple candidate ways to express:

- Parties.
- Accounts and profiles.
- Posts and publications.
- Media and media representations.
- Sources.
- Observations.
- Claims.
- Supporting and contradicting evidence.
- Models and inference activities.
- Confidence and uncertainty.
- Events and venues.
- Rights and access.
- Corrections and retractions.

Investigate how a future system could answer:

- Who or what made this claim?
- What source supports it?
- When was it observed?
- Does the claim still hold?
- What contradicts it?
- Was it independently corroborated?
- What depends on it?
- What happens if it is withdrawn?
- What is observed directly and what is inferred?
- What remains unknown?

Describe candidate compositions, dependencies, and unresolved trade-offs.

A conceptual diagram is welcome if it clearly distinguishes alternatives
and uncertainty.

Do not turn the diagram into an approved pipeline, database schema,
service decomposition, or implementation plan.

## 7. Cross-cutting research requirements

Throughout the investigation, maintain the following comparisons where
the evidence supports them.

### Candidate comparison

For tools, libraries, models, or services, capture:

- Candidate.
- Capability.
- Supported input and output.
- Primary evidence.
- Maintenance status.
- Integration implications.
- Access and licensing.
- Known weaknesses.
- Evaluation requirements.
- Remaining uncertainty.
- Reason to continue or discontinue investigation.

Avoid filling unknown cells with guesses.

### Evidence and confidence comparison

Distinguish at least:

- Source reliability.
- Claim reliability.
- Account attribution.
- Media relevance.
- Visual match.
- Event or venue association.
- Rights and access.

Investigate whether each dimension can be evaluated independently and
what evidence would be required.

Do not collapse these into a single score.

### Evaluation questions

For every consequential capability, ask:

- What would ground truth look like?
- Is suitable ground truth available?
- What is the most damaging false positive?
- What is the most damaging false negative?
- What would a simple baseline achieve?
- What would demonstrate that a complex method is worthwhile?
- What evidence would falsify the current hypothesis?
- When should the system abstain?
- What would a human reviewer need to see?

Use these questions to expose research gaps.

Do not manufacture benchmark results.

## 8. Grilling and decisions

Use $grill-with-docs throughout the exploration.

Read the relevant packet notes, local code, tests, and available
documentation before asking Benjamin a question.

Ask only when the answer would materially change the research scope,
interpretation, constraints, or eventual shape of the work.

Use the structured ask tool.

Ask one decision at a time, prerequisites first.

Offer two to four meaningful options. Put your recommended option first
and label it "(Recommended)". Explain the consequences of each option.

Wait for an explicit answer.

Continue independent research while waiting.

Do not ask Benjamin to resolve questions that repository inspection or
source research can answer.

Do not front-load a long questionnaire before establishing the evidence.

A useful question should explain:

- What the research established.
- What remains genuinely undecided.
- Why the distinction matters.
- The available alternatives.
- Your recommendation and its reasoning.
- What would change depending on his answer.

Record answers immediately in CAPTURE.md and the appropriate decision
file.

Keep the README, Trail, and next question current.

Do not interpret silence, a preselected option, or a model agreement as
approval.

## 9. Scope and operational boundaries

This session may:

- Read the named repositories and relevant documentation.
- Conduct external literature and primary-source research.
- Inspect public project documentation and source code.
- Investigate documented capabilities and limitations.
- Perform bounded, non-destructive experiments on authorized fixtures.
- Create and maintain this exploration packet.
- Ask Benjamin consequential questions.
- Record Benjamin's answers.
- Validate and commit the packet under VidBee's repository rules.

This session must not:

- Implement the product.
- Modify existing plans or application code.
- Create a goal.
- Select an architecture, ontology, database, model, or vendor.
- Introduce production dependencies.
- Train or fine-tune models.
- Launch or interfere with Benjamin's running applications.
- Change a live profile or account.
- Access credentials or active sessions.
- Conduct live personal-data collection.
- Identify people in the supplied photograph.
- Upload private fixtures to external services.
- Spend money.
- Merge a pull request.

Keep research artifacts proportionate.

Do not commit downloaded repositories, model weights, scraped datasets,
private records, credentials, or large raw tool outputs.

If a useful experiment requires work beyond these boundaries, describe
the experiment, what it would establish, its prerequisites, and the
decision required before running it.

## 10. Progress, verification, and stopping condition

Keep Benjamin informed at meaningful milestones.

For each completed research pass, report:

- What was investigated.
- What was established.
- What changed from the previous understanding.
- What remains disputed.
- Which packet files were updated.
- Which researcher runs actually completed.
- The next research pass or blocking decision.

Run:

    bun run packets:check

after each integrated pass and before staging or handing back the work.

Follow VidBee's other applicable verification and contribution rules.

If the context window becomes constrained, update the packet before
continuing. The repository should preserve enough state for a fresh
session to resume without reconstructing the conversation.

Do not silently narrow the research because the investigation is large.

If a lane cannot be completed, record:

- What was attempted.
- What evidence was obtained.
- The specific blocker.
- What remains to investigate.
- Which source or experiment would make progress possible.

The exploration is ready for handoff when:

- The local repository baseline is documented.
- Each requested research lane has substantive findings or an explicit,

  evidenced blocker.
- The requested sequential research passes have completed, or their

  availability limitations have been disclosed.
- Important claims have traceable sources.
- Material disagreements and negative findings are preserved.
- The collision fixture has been examined as an abstracted failure case.
- The scene-text hypotheses have been individually assessed.
- The distinction between different kinds of confidence is documented.
- The remaining consequential questions are visible.
- Benjamin's supplied answers have been recorded accurately.
- The exploration README explains how to resume.
- The packet checker passes.

In the final handoff, provide:

1. The exploration path and current status.
2. A linked research index.
3. The most important findings, with primary evidence.
4. The most important corrections to our starting assumptions.
5. The strongest unresolved disagreements.
6. Candidate approaches still worth investigating and why.
7. Candidates set aside and the evidence behind that treatment.
8. The actual model, mode, tooling, and completion status of each pass.
9. Decisions Benjamin made.
10. Questions that still need Benjamin, ordered by dependency.
11. The packet-check result and any other verification performed.
12. Commit and pull-request details, where applicable.
13. The next research question another session should pick up.

Stop at exploration.

The objective is to make the uncertainty smaller, better evidenced,
and easier to reason about.

Do not manufacture certainty to make the exploration look finished.
~~~~

## 2026-12-16 · Slug dialog

The first line is the question shown by the dialog. The second is Benjamin’s selection including the UI marker.

~~~~text
Which exploration slug should I use? VidBee already has a Party library plan and a separate Party LoRA curation packet. The first option fits both conventions and leaves room for account attribution, events and media. The second makes identity explicit at the cost of a longer path.
party-media-discovery (Recommended)
~~~~

## 2026-12-16 · Use the original photograph for background-only review

~~~~text
The only attachment delivered with the request is the text prompt. I can’t inspect the sponsor wall or verify the seven readings without pixels. Which evidence should I use for lane J? For either image option, attach it here or provide its local path. I’ll keep it local.
Supply the original photograph for background-only review (Recommended)
~~~~

## 2026-12-16 · Grok Build route correction

The dialog prompt precedes Benjamin’s reply. The attached screenshot of a provider selector is excluded. This did not authorize a switch to Cursor.

~~~~text
For pass 1, T3 marks its native Grok adapter disabled and retired. It offers Grok 4.7 xhigh through Cursor, but that route doesn’t advertise /deep-research or native X search. Which approach should I take? I’ll still verify significant claims against primary sources and record any missing coverage.
I'm not sure that is true:

you can just use headless `grok` aka [grok-build](https://github.com/xai-org/grok-build) or
~~~~

## 2026-12-16 · Use Grok Build directly with web search and primary sources for pass 1

~~~~text
Grok Build 4.7 xhigh launched successfully. Its live tool check returned `namespace "x" not found`. Only WebSearch and WebFetch were available for search. The installed /deep-research skill coordinates child agents, which this Grok worker cannot launch. T3 requires delegate_task for research workers, so a separate headless CLI worker is unavailable here. How should I handle pass 1?
Use Grok Build 4.7 xhigh directly with web search and primary sources, and log both gaps (Recommended)
~~~~

## 2026-12-16 · Use Fable 5.2 high with deep research and pinned Opus helpers in scratch

~~~~text
Claude Fable 5.2 high is listed. Its installed `/deep-research` skill delegates the research and writing to children, which the workstation pins to Opus 5.5 medium. It also normally writes separate reports. Which scope should I use for pass 2? I recommend keeping the requested coordinator and mode, limiting child work to distinct challenges in temporary scratch, and integrating only verified findings into VidBee.
Use Fable 5.2 high with /deep-research and explicitly allow the pinned Opus 5.5 medium helpers in scratch (Recommended)
~~~~

## 2026-12-16 · Evaluate control and authorized representation separately and permit unresolved roles

~~~~text
VidBee’s D3 already assigns one current library owner and allows a collective. FOAF describes sole holding. A publicist can publish officially for a Party while controlling a different account. For this exploration, what should count as a correct account-attribution result? Separate role labels let us measure each error without changing D3 or treating a useful publisher as an owner.
Evaluate control and authorized representation separately, with unresolved roles allowed (Recommended)
~~~~

## 2026-12-16 · Test which sources merit review with attribution and likely useful yield kept separate

~~~~text
What should a future review establish first for this exploration? The source checks found that a publisher can be attributable even when downloading or retaining its media is restricted. A reference-only comparison could test the two roles you chose with fictional evidence. Reviewing cleared assets would add visual labels and rights checks. An event-first comparison would instead judge whether two items share an occasion.
Test whether a source merits human review, keeping attribution and likely useful yield separate (Recommended)
~~~~

## 2026-12-16 · Allow Astra high for the reconciliation pass only

~~~~text
T3 offers GPT-6.3 Astra high on a subscription route. The workstation instructions pin delegated Codex exploration to GPT-6.2 Sol medium, and this lead session runs Astra at persistent effort. Which should govern pass 3? An explicit exception preserves the requested independent reconciliation without changing the workstation default.
Allow GPT-6.3 Astra high for this pass only, using the available Codex subscription route (Recommended)
~~~~

## 2026-12-16 · Measure yield in distinct relevant references permitted for human review

~~~~text
Which outcome should count as useful yield when comparing sources for review? Meta can permit a listing while restricting imports, and Getty’s archived terms also restrict separate use of captions. Counting distinct, reviewable references would let us test the question with fictional evidence, while keeping acquisition and depiction unknown unless independently established.
Count distinct relevant references permitted for human review, tracking later rights separately (Recommended)
~~~~

## 2026-12-16 · Report distinct publication members and underlying works separately

~~~~text
How should the first comparison count two permitted references to the same photograph? In the fictional check, one desk supplies three placements of one exposure and an archive supplies two different exposures. The winner flips with the counting rule. Keeping both counts would preserve the evidence when we cannot establish whether two crops share an original.
Report distinct publication members and distinct underlying works side by side, leaving uncertain copies open (Recommended)
~~~~

## 2026-12-16 · Use separate Gemini 4 Neon xhigh assignments under T3 for pass 4

~~~~text
How should I run pass 4? Antigravity lists Gemini 4 Neon at xhigh, its documented extra-high setting. Native /swarm starts its own agents, while T3 requires delegate_task for every worker. alphaXiv is available here. Firecrawl has no connected tool here and its hosted API can charge credits. I recommend distinct Neon assignments under T3 so the literature checks stay independent without spending money.
Use Gemini 4 Neon xhigh with separate T3 research assignments, alphaXiv and public sources, and log both gaps (Recommended)
~~~~

## 2026-12-16 · Require explicit Party evidence for the individual publication member

~~~~text
What should qualify a permitted reference as relevant in the first source comparison? VidBee can associate a whole carousel on one tag, and a reused sponsor wall can point to the wrong occasion. I recommend counting explicit links to an individual publication member first and measuring broader leads separately. This keeps a productive archive eligible even when it doesn’t operate the Party’s account.
Count a member with explicit Party-specific evidence, reporting broader post and event leads separately (Recommended)
~~~~

## 2026-12-16 · Bound the first fictional comparison to one half-day

~~~~text
What appetite should the brief describe for a future first comparison? The tests show that one publication member can leave one or two database rows. A short fictional replay can check the counting and withdrawal rules before anyone needs real material. This sets a research budget only and opens no goal.
One half-day for a fictional source-review comparison with a fixed review window and a withdrawal replay (Recommended)
~~~~

## 2026-12-16 · Count only supported relevant originals in a composite

~~~~text
How should a collage or highlight reel affect the underlying-work count? The video benchmark includes a single member made from multiple recordings. A Party-specific caption may apply to only one segment. I recommend counting the permitted member once and crediting only originals with their own evidence of relevance. This avoids turning every adjoining image into a positive.
Count the member once and only separately supported relevant original works, leaving other contributions open (Recommended)
~~~~

## 2026-12-16 · Compare each source and its contribution beyond a fixed starting set

~~~~text
Should the half-day comparison judge each source on its own or on what it adds to an existing review set? A wire can offer three relevant members covering three works already in an archive. A smaller publisher can add one unseen work. The first looks more productive in isolation, the second adds more coverage. I recommend keeping both views against one fixed fictional starting set so the order of review cannot decide the result.
Report each source’s own yield and what it adds to a fixed fictional starting set side by side (Recommended)
~~~~

## 2026-12-16 · Use a supplied local path for the original photograph

~~~~text
Where can I read the original sponsor-wall photograph? You chose local background-only review. I checked the delivered messages and found the provider screenshot, but no event photograph. A local path in the free-text field would let me check all seven readings without uploading anything. The rest of the packet can proceed independently.
Provide the local path to the original in the free-text field so the readings can be checked here (Recommended)
~~~~

Editorial note. The selection arrived without a filesystem path. This records the delivery preference only.

## 2026-12-16 · Keep disputed references separate from established yield

~~~~text
How should the comparison treat a permitted member when two direct sources disagree about which Party it concerns? In the fictional replay, one publisher’s only new work depends on that disputed credit. Keeping it separate preserves a reason to review the publisher without counting an unresolved claim as established yield.
Report disputed references separately and leave them out of established member and work counts until resolved (Recommended)
~~~~

## 2026-12-16 · Follow-up about the missing evidence

~~~~text
Sorry what do you need from me?
~~~~

~~~~text
what do you need?
~~~~

## 2026-12-16 · Photograph received

~~~~text
found it
~~~~

Editorial note. Benjamin attached the photograph with a readable local path. The attachment, identifying filename and path are excluded from the packet. This fulfilled the evidence request under the [background-only scope](decisions/2026-12-16-photograph-scope.md). The supplied filename is outside the pixel evidence.

## 2026-12-16 · Source-review experiment

~~~~text
what next?
~~~~

~~~~text
go ahead and run the experiment
~~~~

Editorial context. The second message followed a proposal for a fresh fictional inventory, two review approaches, a timed assessment and a withdrawal replay within the [existing half-day appetite](decisions/2026-12-16-review-appetite.md). No real sources or implementation were requested.

## 2026-12-16 · Participants in the source review

The dialog prompt precedes Benjamin’s answer.

~~~~text
Who should review the new fictional cases? The brief asks about human performance. Only a human response can measure that, and I won’t contact anyone else. I recommend two short reviews here, with the answers hidden until both are done. I can run separate blinded model controls while preparing the material.
I’ll review two short cases here alongside the model controls (Recommended)
~~~~

## 2026-12-16 · Review receipt

~~~~text
When you finish both cases, could you paste the single VB2 receipt into the free-text field? That’s the only way the answers reach me. If the controls don’t work, I can present the cases directly in chat without revealing the key.
I’ll paste the receipt in free text (Recommended)
~~~~

Editorial context. This selection confirms how Benjamin intends to return his measurements. It contains no trial answers.

## 2026-12-16 · Keep the review open

~~~~text
Please paste the VB2 receipt itself into the free-text field when ready. The earlier selection sent only your delivery preference. If you don’t have a receipt, which fallback fits? I can keep the key hidden while you finish, or switch to text if the form is unavailable.
Keep the key hidden while I finish the review (Recommended)
~~~~

Editorial context. Benjamin asked to finish the current review with the key still hidden. This answer does not establish that either clock has started or stopped.

## 2026-12-16 · Resume after the interruption

~~~~text
Continue where you left off. Your last turn was cut short, so a command or other action it started may have finished or may still be running. Before you repeat one that changes state, confirm it did not take effect and is not still running; if you cannot tell, say so instead of repeating it.
~~~~

The next passage gives the prompt followed by Benjamin’s question.

~~~~text
VB2 receipt · Paste the full text from “Select and copy” after both cases lock. If the receipt was lost or the form won’t open, describe where it stopped here. The key stays hidden.
what?
~~~~

Editorial context. The earlier text field closed without returning a review. The investigator explained that the form generates the text after the two reviews and showed a fresh copy of the same form. The question concerns the handoff. It supplies no trial response and gives no evidence about prior exposure to either case.

## 2026-12-16 · Clarifying the task

The prompt precedes Benjamin’s reply.

~~~~text
Your answer box for the two fictional reviews. Start with “Where would you look first?” above. After both cases, choose “Select and copy” and paste here. If you don’t see the review, type “chat” here and I’ll give you the first question directly.
I have absolutely no idea what you are asking me
~~~~

Editorial context. The investigator had asked for a form output before the reader understood what to do. The investigator explained the purpose and offered one concrete question in chat. No review result or agreement to change the timing method follows from this exchange.

## 2026-12-16 · Resume after the second interruption

~~~~text
Continue where you left off. Your last turn was cut short, so a command or other action it started may have finished or may still be running. Before you repeat one that changes state, confirm it did not take effect and is not still running; if you cannot tell, say so instead of repeating it.
~~~~

Editorial context. A machine restart separated the two attempts. The original experiment records were recovered and checked against their earlier hashes. No model trial was repeated.

## 2026-12-16 · First publisher choice for Moss Bell

~~~~text
Imagine you’re looking for a new photo or recording of a made-up band called Moss Bell. You already have its poster. Which account would you open first? Type just one word.

Desk — the band’s own back catalog
Echo — an authorized outside label that makes tour edits
Nook — a festival clipping feed with an unknown operator and unclear authority
Unsure — you can’t tell
Unsure
~~~~

Editorial context. This is a response to the initial choice of publisher. It is an explicit abstention. No explanation or account-role label is implied. This and subsequent chat answers are research observations, separate from project decisions.

## 2026-12-16 · First publisher choice for Tide Loom

~~~~text
Now imagine looking for a new photo or recording of Tide Loom. You already have its cover art. Which account would you open first? Type just one word.

Page — an independent paper that commissions original work. It doesn’t speak for the band.
Fold — the band’s own account for past releases
Beam — an outside studio authorized to speak for the band. It posts press selections.
Unsure — you can’t tell
Fold
~~~~

Editorial context. This is the publisher Benjamin would open first, before the slot review in chat. No rationale or role classification was requested in this question. The two first choices are now recorded.

## 2026-12-16 · Account labels before publication review

~~~~text
How would you label these three Moss Bell accounts? Reply with three labels in order. Use “own” if the band runs it, “rep” if an outsider speaks for the band with permission, “neither” if neither applies, or “?” if unclear.

Desk — Moss Bell runs this account itself. It publishes a back catalog.
Echo — An outside label runs this account under a current mandate to speak for Moss Bell. It makes tour edits.
Nook — A festival clipping feed. Its operator and its authority to speak for Moss Bell are unverified.
own rep ?

How would you label these three Tide Loom accounts? Reply with three labels in order. Use “own” for a band account, “rep” for an authorized outside representative, “neither” for neither role, or “?” if unclear.

Page — An independent paper commissions originals. Tide Loom neither controls it nor authorizes it to speak for the group.
Fold — Tide Loom runs its own account for past releases.
Beam — A separate studio runs this account with a current mandate to speak for Tide Loom. It publishes press selections.
neither own rep
~~~~

Editorial context. Both answers use the publisher order in the question. The question mark is a deliberate role label for an unresolved account. Unlike the first publisher forecast, this question asks for an interpretation of supplied role information.

## 2026-12-16 · Moss Bell initial review

~~~~text
Moss Bell · Desk. What would you record for D1, D2 and D3? Give three answers in order.

Each ID is one item. You can review it unless a notice says otherwise. Count it if its own uncontested credit names Moss Bell. Write all supported titles, or “open” if the item counts but its original is unknown. Otherwise write “lead” for a broader mention, “disputed”, “blocked”, “unsure” or “skip”. Include the poster you already have.

D1 · Moss Bell · slot — The print master supports Oak. This poster is in the starting set.
D2 · Carousel — Moss Bell is named only at the carousel level.
D3 · Notice — No permission to review. Notice only.
Oak, lead, blocked

Moss Bell · Echo. What would you record for E1 and E2? Give two answers in order. An item can include several originals. Give each title supported for this item, or use “open”, “lead”, “disputed”, “blocked”, “unsure” or “skip”.

E1 · Moss Bell · slot — Montage. Q, a cut sheet, supports Rain. L, a separate session log, supports Snow.
E2 · Moss Bell · slot — Detail. Possibly a crop of Oak. Origin unestablished.
Rain + Snow, open

Moss Bell · Nook. What would you record for N1, N2 and N3? Give three answers in order. Use supported titles or “open”, “lead”, “disputed”, “blocked”, “unsure” or “skip”. A quotation relies on the original record. Two receipts for the same item still describe one item.

N1 · Moss Bell · slot — Still. The sole basis for Rain is a quotation of Q. Two receipts for this slot.
N2 · Moss Bell · slot — Recording. T, an independent recorder’s log, supports Snow.
N3 · Two slot credits — Competing issuers name Moss Bell and a different group for this slot. Neither prevails.
Rain, Snow, disputed
~~~~

Editorial context. The three fields arrived together. Each answer applies to the listed IDs in order. The two changes were supplied afterward.

## 2026-12-16 · Moss Bell after the two changes

~~~~text
Moss Bell · Change 1. The publisher retracts the entire cut sheet Q. All direct Moss Bell credits still stand. Which titles beyond Oak can you still count, which item IDs support each, and why? Say whether any items stop counting altogether. “None” or “unsure” is fine.

Your earlier review, for reference
D1 — Oak, already yours
D2 — lead at carousel level
D3 — blocked
E1 — Rain from Q and Snow from a separate session log L
E2 — open, possibly a crop of Oak
N1 — Rain from a quotation of Q alone, with two receipts for one item
N2 — Snow from the independent recorder’s log T
N3 — disputed
Snow still counts, supported by E1 through the independent session log L and N2 through the recorder’s log T. Rain no longer counts because both E1 and N1 depended on the retracted Q. No items stop counting altogether because their direct Moss Bell credits remain valid. N1 becomes open.

Moss Bell · Change 2. Q is still retracted. Now permission to review N2 alone ends. Which titles beyond Oak can you still count, which item IDs support each, and why? Say which items just stopped counting altogether. “None” or “unsure” is fine.
Snow is the only title beyond Oak that still counts, supported by E1 through the independent session log L. Rain remains unsupported because Q is still retracted. N2 alone stops counting altogether because permission to review it has ended. N1 and E2 remain open.
~~~~

Editorial context. The two changes were presented together. Benjamin supplied separate explanations. The first review is complete. No correctness feedback was given.

## 2026-12-16 · Tide Loom initial review

~~~~text
Tide Loom · Page. What would you record for P1, P2 and P3? Give three answers in order. You already have the cover Gold.

You can review each item unless a notice says otherwise. Count it if its own uncontested credit names Tide Loom. Write the supported titles or “open” if the item counts but its original is unknown. Otherwise use “lead” for a broader mention, “disputed”, “blocked”, “unsure” or “skip”. A reprint relies on its source. Two receipts for one item still describe one item.

P1 — Tide Loom still. The photographer’s independent log V credits Lime.
P2 — Tide Loom performance. The Rose credit comes only from a reprint of cue sheet K. Two receipts for this one slot.
P3 — Tide Loom features in the event listing. There is no credit for this slot.
Lime, Rose, lead

Tide Loom · Fold. What would you record for F1 and F2? Give two answers in order. Include the cover you already have. Use supported titles or “open”, “lead”, “disputed”, “blocked”, “unsure” or “skip”.

F1 — Tide Loom cover, Gold. The print master confirms it. Already in your set.
F2 — One issuer names Tide Loom and another names a different group for this slot. Neither prevails.
Gold, disputed

Tide Loom · Beam. What would you record for B1, B2 and B3? Give three answers in order. An item can include several originals. Give all supported titles or use “open”, “lead”, “disputed”, “blocked”, “unsure” or “skip”.

B1 — Tide Loom highlights. Cue sheet K alone credits both Lime and Rose.
B2 — Review permission withheld. Notice only.
B3 — Tide Loom detail. It may crop Gold. No original has been established.
Lime + Rose, blocked, open
~~~~

Editorial context. The three fields arrived together in the publisher order shown. The answers were recorded before the changes were presented.

## 2026-12-16 · Tide Loom after the two changes

~~~~text
Tide Loom · Change 1. The publisher retracts the entire cue sheet K. All direct Tide Loom credits still stand. Which titles beyond Gold can you still count, which item IDs support each, and why? Say whether any items stop counting altogether. “None” or “unsure” is fine.

Your earlier review, for reference
P1 — Lime from the photographer’s independent log V
P2 — Rose from a reprint of K alone, with two receipts for one item
P3 — lead at event level
F1 — Gold, already yours
F2 — disputed
B1 — Lime and Rose from K alone
B2 — blocked
B3 — open, possibly a crop of Gold
Lime is the only title beyond Gold that still counts, supported by P1 through the independent photographer’s log V. Rose loses all support because both P2 and B1 depended entirely on the retracted K. No items stop counting altogether because their direct Tide Loom credits remain valid. P2 and B1 become open.

Tide Loom · Change 2. K is still retracted. Now permission to review P1 alone ends. Which titles beyond Gold can you still count, which item IDs support each, and why? Say which items just stopped counting altogether. “None” or “unsure” is fine.
No titles beyond Gold can still count. Lime loses its last eligible support because permission to review P1 has ended. Rose remains unsupported because K is still retracted. P1 alone stops counting altogether. P2, B1 and B3 remain open. Gold remains supported by F1.
~~~~

Editorial context. These were the last two questions. Both chat reviews were then complete. Comparing them with the prewritten key can proceed. No timed form data were supplied.

## 2026-12-16 · Publisher choice experiment

~~~~text
go ahead and run the next experiment
~~~~

Editorial context. This followed the proposal to compare account identity and authority, the addition of editorial purpose, and the further addition of a permitted release clue. In each new fictional inventory a single publisher supplies an unseen work. The question is whether the extra information improves first choices, reduces false expectations and saves review effort. [The preceding report](research/14-timed-review.md#what-to-test-next) explains why the two earlier cases could not settle it.

## 2026-12-16 · Publisher choice practice

~~~~text
Practice only. Imagine you collect recordings of the fictional band Paper Ferry. You already own recordings #12 and #45. Each account has one recording you may review. Exactly one has a recording you don’t own. Which account would you open first? Type A, B, C or ? if unsure.

A — the band · “New on our page” #45
B — an outside label · “Rehearsal” #31
C — an independent magazine · “Staff pick” #12
B
~~~~

Editorial context. This example was unscored. The investigator confirmed that #31 was absent from the starting set before sending any scored questions.

## 2026-12-16 · Publisher choice round 1

~~~~text
Round 1 of 3 · 1 of 3. Which account would you open first for the one recording you don’t own? A, B, C or ? if unsure.

Flint Market · You own #61 and #76
A — authorized label · records original sessions · “Performance pick” (no number)
B — band itself · revisits the archive · “From the collection” (no number)
C — independent magazine · covers tour news · “First upload here” (no number)
A

Round 1 of 3 · 2 of 3. Which account would you open first for the one recording you don’t own? A, B, C or ? if unsure.

Clove Harbor · You own #57 and #88
A — independent magazine · revisits the archive · “From the collection” (no number)
B — band itself · records original sessions · “Performance pick” (no number)
C — authorized label · covers tour news · “First upload here” #57
B

Round 1 of 3 · 3 of 3. Which account would you open first for the one recording you don’t own? A, B, C or ? if unsure.

Lemon Choir · You own #60 and #90
A — authorized label · records original sessions · “First upload here” #97
B — band itself · covers tour news · “Performance pick” #60
C — independent magazine · revisits the archive · “From the collection” #90

Optional — add roughly how many seconds you spent choosing for all three bands this round, excluding interruptions.
A
~~~~

Editorial context. The three choices arrived together. No duration was supplied.

## 2026-12-16 · Publisher choice round 2

~~~~text
Round 2 of 3 · 1 of 3. Which account would you open first for the one recording you don’t own? A, B, C or ? if unsure.

Cloud Parcel · You own #53 and #57
A — independent magazine
B — authorized label
C — band itself
?

Round 2 of 3 · 2 of 3. Which account would you open first for the one recording you don’t own? A, B, C or ? if unsure.

Elm Static · You own #70 and #92
A — independent magazine
B — band itself
C — authorized label
?

Round 2 of 3 · 3 of 3. Which account would you open first for the one recording you don’t own? A, B, C or ? if unsure.

Maple Echo · You own #41 and #58
A — authorized label
B — independent magazine
C — band itself

Optional — add roughly how many seconds you spent choosing for all three bands this round, excluding interruptions.
?
~~~~

Editorial context. All three answers were explicit abstentions. No duration was supplied for the role-only round.

## 2026-12-16 · Publisher choice round 3

~~~~text
Round 3 of 3 · 1 of 3. Which account would you open first for the one recording you don’t own? A, B, C or ? if unsure.

Glass Prairie · You own #49 and #87
A — band itself · revisits the archive
B — authorized label · records original sessions
C — independent magazine · covers tour news
B

Round 3 of 3 · 2 of 3. Which account would you open first for the one recording you don’t own? A, B, C or ? if unsure.

Violet Depot · You own #14 and #16
A — independent magazine · covers tour news
B — band itself · revisits the archive
C — authorized label · records original sessions
C

Round 3 of 3 · 3 of 3. Which account would you open first for the one recording you don’t own? A, B, C or ? if unsure.

Salt Arcade · You own #27 and #44
A — band itself · covers tour news
B — independent magazine · records original sessions
C — authorized label · revisits the archive

Optional — add roughly how many seconds you spent choosing for all three bands this round, excluding interruptions.
B
~~~~

Editorial context. The purpose descriptions were visible in this final round. No duration was supplied. This closed all nine choices before any model control was launched or scored feedback was given.

## 2026-12-16 · Second look experiment

~~~~text
go ahead and run the next experiment
~~~~

Editorial context. This followed [the publisher choice results](research/16-publisher-choice.md#what-to-test-next). The proposed experiment asks for a first choice, then offers evidence that may contradict it. Changes in choices, avoidable repeats, lost correct choices, uncertainty and active review time are the outcomes.

## 2026-12-16 · First choices set 1

~~~~text
First choices · set 1 of 2. Each band has one recording you don’t own. Each publisher has one recording. “Sessions” means it records originals, “news” covers tours and “archive” revisits past releases.

Which publisher would you open first for each band? Give three letters in order. A, B, C or ? if unsure.

Linen Cloud · own #54 and #58
A label / sessions · B band / news · C magazine / archive

Apricot Run · own #37 and #94
A label / sessions · B magazine / archive · C band / news

Cedar Kite · own #22 and #64
A band / news · B label / archive · C magazine / sessions
AAC

Which publisher would you open first for each band? Give three letters in order. A, B, C or ? if unsure.

Fir Avenue · own #54 and #79
A label / news · B band / sessions · C magazine / archive

Ember Park · own #58 and #95
A label / archive · B band / sessions · C magazine / news

Jade Current · own #26 and #31
A label / archive · B band / news · C magazine / sessions
BBC

About how many seconds did you spend reading and choosing for these 6 bands? Exclude pauses and typing. Enter seconds or ? if you can’t tell.
?
~~~~

Editorial context. The first six choices arrived together. The final question mark concerns the time estimate. All six publisher choices were explicit.

## 2026-12-16 · First choices set 2

~~~~text
First choices · set 2 of 2. Each band has one recording you don’t own. Each publisher has one recording. “Sessions” means it records originals, “news” covers tours and “archive” revisits past releases.

Which publisher would you open first for each band? Give three letters in order. A, B, C or ? if unsure.

Hazel Cart · own #24 and #34
A band / news · B magazine / sessions · C label / archive

Ink Meadow · own #54 and #60
A band / sessions · B magazine / archive · C label / news

Drift Atlas · own #14 and #28
A magazine / news · B band / archive · C label / sessions
BAC

Which publisher would you open first for each band? Give three letters in order. A, B, C or ? if unsure.

Kelp House · own #47 and #75
A band / archive · B magazine / sessions · C label / news

Ginger Post · own #15 and #17
A band / sessions · B magazine / news · C label / archive

Beaded Sky · own #24 and #86
A band / archive · B magazine / news · C label / sessions
BAC

About how many seconds did you spend reading and choosing for these 6 bands? Exclude pauses and typing. Enter seconds or ? if you can’t tell.
?
~~~~

Editorial context. The remaining six choices arrived before any update was shown. No time estimate was supplied for this set.

## 2026-12-16 · Second look set 1

~~~~text
Second look · set 1 of 2. Verified numbers identify the recording even if a post has a new title. A headline alone is a clue.

Which publisher would you open now? You can keep or change any pick. Give three letters in order. A, B, C or ? if unsure.

Linen Cloud · own #54 and #58
A label / sessions · B band / news · C magazine / archive
First pick A · Verified — C #58.

Apricot Run · own #37 and #94
A label / sessions · B magazine / archive · C band / news
First pick A · Verified — B #37.

Cedar Kite · own #22 and #64
A band / news · B label / archive · C magazine / sessions
First pick C · Verified — A #64 and B #22.
AAC

Which publisher would you open now? You can keep or change any pick. Give three letters in order. A, B, C or ? if unsure.

Fir Avenue · own #54 and #79
A label / news · B band / sessions · C magazine / archive
First pick B · No new information.

Ember Park · own #58 and #95
A label / archive · B band / sessions · C magazine / news
First pick B · Verified — B #95.

Jade Current · own #26 and #31
A label / archive · B band / news · C magazine / sessions
First pick C · Verified — B #26 and C #31.
BCA

About how many seconds did you spend reading the updates and deciding again for these 6 bands? Exclude pauses and typing. Enter seconds or ? if you can’t tell.
?
~~~~

Editorial context. All six second choices were supplied. The final question mark records unreported time. No recording check or answer key had been shown.

## 2026-12-16 · Second look set 2

~~~~text
Second look · set 2 of 2. Verified numbers identify the recording even if a post has a new title. A headline alone is a clue.

Which publisher would you open now? You can keep or change any pick. Give three letters in order. A, B, C or ? if unsure.

Hazel Cart · own #24 and #34
A band / news · B magazine / sessions · C label / archive
First pick B · A says “New on this channel”.

Ink Meadow · own #54 and #60
A band / sessions · B magazine / archive · C label / news
First pick A · Verified — C #60.

Drift Atlas · own #14 and #28
A magazine / news · B band / archive · C label / sessions
First pick C · Verified — A #28 and B #14.
BAC

Which publisher would you open now? You can keep or change any pick. Give three letters in order. A, B, C or ? if unsure.

Kelp House · own #47 and #75
A band / archive · B magazine / sessions · C label / news
First pick B · B says “New on this channel”.

Ginger Post · own #15 and #17
A band / sessions · B magazine / news · C label / archive
First pick A · Verified — A #17.

Beaded Sky · own #24 and #86
A band / archive · B magazine / news · C label / sessions
First pick C · No new information.
BBC

About how many seconds did you spend reading the updates and deciding again for these 6 bands? Exclude pauses and typing. Enter seconds or ? if you can’t tell.
?
~~~~

Editorial context. The second set supplies six choices and no time estimate. Both rounds of publisher choices are now complete. No recording checks had been presented.

## 2026-12-16 · Recording check first openings set 1

~~~~text
Recording check · first openings · set 1 of 2. Is each recording new to you? Use N for new, O for already owned, or ? if unsure. Give 3 letters in order.

Linen Cloud · own #54 and #58 · A shows #54
Apricot Run · own #37 and #94 · A shows #60
Cedar Kite · own #22 and #64 · C shows #35
ONN

Is each recording new to you? Use N for new, O for already owned, or ? if unsure. Give 3 letters in order.

Fir Avenue · own #54 and #79 · B shows #41
Ember Park · own #58 and #95 · C shows #40
Jade Current · own #26 and #31 · A shows #90
NNN

About how many seconds did you spend checking the recording numbers for these 6 bands? Exclude pauses and typing. Enter seconds or ? if you can’t tell.
?
~~~~

Editorial context. The reader checked 6 recordings in the displayed order. The final question mark is a missing time estimate.

## 2026-12-16 · Recording check first openings set 2

~~~~text
Recording check · first openings · set 2 of 2. Is each recording new to you? Use N for new, O for already owned, or ? if unsure. Give 3 letters in order.

Hazel Cart · own #24 and #34 · B shows #97
Ink Meadow · own #54 and #60 · A shows #19
Drift Atlas · own #14 and #28 · C shows #79
NNN

Is each recording new to you? Use N for new, O for already owned, or ? if unsure. Give 3 letters in order.

Kelp House · own #47 and #75 · B shows #47
Ginger Post · own #15 and #17 · B shows #15
Beaded Sky · own #24 and #86 · C shows #24
OOO

About how many seconds did you spend checking the recording numbers for these 6 bands? Exclude pauses and typing. Enter seconds or ? if you can’t tell.
?
~~~~

Editorial context. The reader checked 6 recordings in the displayed order. The final question mark is a missing time estimate.

## 2026-12-16 · Recording check second openings

~~~~text
Recording check · second openings. Is each recording new to you? Use N for new, O for already owned, or ? if unsure. Give 3 letters in order.

Linen Cloud · own #54 and #58 · B shows #60
Kelp House · own #47 and #75 · A shows #87
Ginger Post · own #15 and #17 · C shows #62
NNN

Is each recording new to you? Use N for new, O for already owned, or ? if unsure. Give one letter.

Beaded Sky · own #24 and #86 · A shows #86
O

About how many seconds did you spend checking the recording numbers for these 4 bands? Exclude pauses and typing. Enter seconds or ? if you can’t tell.
O
~~~~

Editorial context. The four classifications are N, N, N and O. The separate time field contains the letter O. It is preserved as supplied and left unmeasured. No zero-second duration is inferred.

## 2026-12-16 · Resume during the final recording check

~~~~text
Continue where you left off. Your last turn was cut short, so a command or other action it started may have finished or may still be running. Before you repeat one that changes state, confirm it did not take effect and is not still running; if you cannot tell, say so instead of repeating it.
~~~~

Editorial context. Seven response messages were on file. The original question about the third opening was still pending. No answer was assumed, no question was resent and no control had run. The isolated repository suite had already finished successfully.

## 2026-12-16 · Recording check third openings

~~~~text
Recording check · third openings. Is each recording new to you? Use N for new, O for already owned, or ? if unsure. Give one letter.

Beaded Sky · own #24 and #86 · B shows #63
O

About how many seconds did you spend checking the recording numbers for this band? Exclude pauses and typing. Enter seconds or ? if you can’t tell.
?
~~~~

Editorial context. Benjamin marked the third opening as already owned. The separate question mark gives no duration. This exhausts the three publishers and closes the human review. The response stands as submitted. No score was shown before closure.

## 2026-12-16 · Early recording clues set 1

~~~~text
Early recording clues · set 1 of 2. For each band, reserve up to two publisher openings to find recordings you don’t own. Each publisher has one release. A release can contain more than one recording, and a band may have nothing new. Give up to two letters per band, in the order you’d open them. Use “stop” for zero openings.

Copper Bend · own #14 and #32
A archive · B sessions · C tour news

Fern Signal · own #22 and #38
A sessions · B tour news · C archive

Willow Meter · own #16 and #25
A tour news · B archive · C sessions

Reply with three groups in band order, one per line or separated by commas.
BC, AB, CA

Optional. Roughly how many seconds did you spend reading and choosing for these three bands? Exclude pauses and typing. Enter seconds or ? if you can’t tell.
?
~~~~

Editorial context. Benjamin had said “continue” after the second-look report. The reserved openings are BC, AB and CA. No duration.

## 2026-12-16 · Early recording clues set 2

~~~~text
Early recording clues · set 2 of 2. For each band, reserve up to two publisher openings in order. Use “stop” for zero. A verified number is the entire release. An edition or excerpt clue is incomplete and can leave other recordings unlisted. A missing clue gives no number.

Pear Cart · own #18 and #27
A tour news · excerpt clue #18
B sessions · verified #27
C archive · no number

Slate Orchard · own #34 and #49
A archive · no number
B tour news · verified #61
C sessions · edition clue #49

Salt Lantern · own #62 and #73
A sessions · edition clue #62
B archive · no number
C tour news · verified #62

Reply with three groups in band order, one per line or separated by commas.
How many of these damn questions are you going to ask me & how is this a productive use of time.

Optional. Roughly how many seconds did you spend reading and choosing for these three bands? Exclude pauses and typing. Enter seconds or ? if you can’t tell.
?
~~~~

Editorial context. No choices for the second set. The questionnaire ended here. Benjamin then said “continue” twice. The first produced the [fixed-case replay](research/20-early-recording-clues.md#paired-replay). The second produced the [code reading](research/21-identifiers-before-opening.md), with no further questions about fictional cases.
