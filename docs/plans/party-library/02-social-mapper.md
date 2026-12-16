# What VidBee can reuse from Social Mapper

The most useful part of the lab is the distinction between **who owns an
account**, **where a file was found** and **who appears in that file**.
These are independently editable facts. The lab does not already have
VidBee's proposed combined local gallery.

All source paths below are relative to `apps/labs/social-mapper` at the
[recorded private checkout](00-status.md#evidence-baseline). The design
record is `research/party-redesign.md`. Source and tests qualify that record.

## What the lab represents

| Concept | How it works | Why it matters to VidBee |
| --- | --- | --- |
| Party | A person, organization or collective. The party record carries a label and ID. Its profile adds reference images. | A name, picture or social handle can change without changing the party. |
| Account and link | An account has its own ID and platform. An explicit declaration or accepted suggestion claims it. The database enforces a single confirmed claim per account. | A party can have two Instagram accounts and an X account. An unclaimed profile is still usable in VidBee. |
| Surface | A listing such as Posts, Reels or Tagged on one account. One post can be seen on several surfaces. | Preserve where the post was found even if someone else wrote it. |
| Post and slot | The author, collaborators and listing memberships are distinct. Each ordered media slot can name a native media ID, tags and an asset. | One carousel can contain three different people. A post-wide judgment would be wrong. |
| Asset | A file identified by its SHA-256 in the lab. Many slots can refer to it. | A second source should add evidence without requiring another copy of the file. |
| Appearance | The lab calls this a depiction. It records a verdict for one party and one asset. Clearing the row restores the unjudged state. | A single image can show two people. Neither needs to own the account that posted it. |

Source anchors include `src/core/party.ts:61–153`, `account.ts:27–89`,
`link.ts:151–296`, `database.ts:24–137` and `depiction.layer.ts:158–190`
under `src/core`. The partial unique index `links_claim` and the conflicting
owner test in `test/link.layer.test.ts:53` give D3 a concrete precedent.

## Capabilities worth adapting

**Account links.** A declared link takes effect immediately. Proposed and
dismissed links confer no ownership. A conflicting claim names the current
holder, so the UI can take the operator directly to that party. The store
retains previous handles and redirects absorbed account IDs. An observed
handle alone is weak evidence. In `src/core/account.layer.ts:179–268`, a
native account can absorb a handle record and a losing claim can become a
read-only notice. That is risky when a handle changes hands. VidBee should
preserve the evidence for the operator to resolve.

**Review.** The lab orders evidence from most specific to least specific.
A tag on this slot outranks a tag elsewhere in the post, then co-authorship,
a tagged listing, authorship and discovery on an owned listing. The reason
does not set the verdict. Keep only the reasons VidBee can substantiate. A
Tagged-category import cannot justify a badge saying a particular person was
tagged in frame three. See `src/core/depiction.ts:260–269` and
`src/core/depiction.layer.ts:49–70`.

The lab shows counts, offers explicit controls and keyboard navigation, and
keeps a just-judged tile in place until the filter changes. This avoids
skipping the next item while moving through the grid. Its page size is 48.
Its server reconstructs the review before slicing the page
(`src/core/depiction.layer.ts:192–232`). True bounded queries are important
for a large local library.

**Reference images.** The lab requires one picture at creation and exactly
one canonical image thereafter. An existing still can be promoted. The UI
blocks one judged absent (`src/view/Review.tsx:144–164,272–277`). The write
path in `src/core/party.layer.ts:161–176` does not provide the same verdict
guard. [D10](00-status.md#d10--create-with-a-name-and-kind) makes the first
picture optional. A cover or reference is a deliberate visual aid. There is
no working facial recognition feature here. Any restriction on promoting a
picture should be enforced at write time as well as in the UI.

**Copies.** The lab keeps byte identity separate from similarity. Its image
comparison uses a 144-bit difference hash and groups images differing by at
most 12 bits through connected components. A can resemble B and B resemble C
even if A and C exceed the threshold. Flat pictures can also collide. The
lead copy is for display. The operator can apply an agreed verdict to the
unjudged copies. The client issues individual writes, so interruption can
leave a partial result. There is no equivalent video similarity pass.
See `src/core/asset.ts:34–91,356–375`, `asset.layer.ts:120–144,242–244`,
`duplicate.ts:214–227` and `src/client/Review.atoms.ts:390`.

## Where the README overstates what runs

| Claim or tempting inference | Evidence at the baseline |
| --- | --- |
| Accounts will be suggested automatically | The lab implements `Links.suggest`, Confirm and Dismiss. Searches of `src` and `server` found no runtime producer or suggest RPC. Tests create proposals themselves. `Profile.elsewhere` is a helper. |
| One authoritative party gallery already exists | The hard-link view follows authorship, review uses several reasons, and duplicate groups also consider references and positive judgments. They return different sets. See `src/core/asset.layer.ts:298–349`, `post.layer.ts:472–486` and `depiction.layer.ts:192–209`. |
| A per-party directory is always available | `Assets.rebuildView` is tested in `test/asset.layer.test.ts`. No production caller or exposed RPC was found. A generated directory would also lose source distinctions. |
| A recognized site has a working mapper | The lab has readers for Instagram, OnlyFans, TikTok and VSCO. `src/core/sites/unmapped.ts` handles ten other platforms with a typed failure. VidBee already supplies several of the route conventions in `research/route-sources.md`. |
| A model already assigns appearances | A model producer is representable in `src/core/depiction.ts`. The live review is manual. Tagged-post evidence, model output and owner judgments must stay distinct. |

## Reuse boundary

VidBee's [port plan](../../effect-port/PLAN.md) D18–D19 keeps the app
standalone and reserves additional copied helpers for a design decision.
The lab's own `AGENTS.md` and private architecture chapter 15 prohibit
production imports of its internals. Re-express the behavior and test cases
with VidBee's own schemas, UI and Effect runtime. No package link, Tauri
shell, loopback server, browser session import, private asset directory,
hard-link tree or lab database is needed. D4 also removes the need for any
transfer protocol. Keep the existing VidBee download and sign-in paths.
