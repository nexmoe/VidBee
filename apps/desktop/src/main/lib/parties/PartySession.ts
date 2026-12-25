import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as MutableHashMap from "effect/MutableHashMap";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import { PartyFailure } from "../../../shared/Parties.model.js";
import { fail, key } from "./PartyStore.js";
import type { AccountDraft, Delta, Page, Request } from "../../../shared/Parties.model.js";
import type { Metadata } from "./PartyStore.js";

/**
 * A stable sort key and unique tie breaker for seeking into the next page.
 *
 * @category models
 * @since 0.0.0
 */
export type Anchor = { readonly id: string; readonly rank: number | string };
type Bookmark = { readonly anchor: Anchor; readonly revision: number; readonly view: string; readonly client: number };
type Preview = {
  readonly client: number;
  readonly revision: number;
  readonly expires: number;
  readonly change:
    | { readonly kind: "accounts"; readonly draft: AccountDraft }
    | { readonly kind: "forget"; readonly draft: Request<"PreviewForget"> };
  result?: Delta;
};
/** The record a first read gave the file at this path. */
type Verified = { readonly itemId: string; readonly path: string };
const encodeJson = S.encodeEffect(S.fromJsonString(S.Unknown));
const encode = (value: unknown) =>
  encodeJson(value).pipe(Effect.mapError(() => PartyFailure.make({ code: "invalid" })));
const cache = <T>(limit: number) => {
  const values = MutableHashMap.empty<string, T>();
  return {
    get: (id: string) => O.getOrUndefined(MutableHashMap.get(values, id)),
    put: (entry: T, id = key()) => {
      if (MutableHashMap.size(values) >= limit) {
        for (const [id] of values) {
          MutableHashMap.remove(values, id);
          break;
        }
      }
      MutableHashMap.set(values, id, entry);
      return id;
    },
    clear: () => MutableHashMap.clear(values),
  };
};

/**
 * Whether a caller is an agent on the MCP server. Its client number is negative, a window's is positive. An agent
 * pages over minutes, so it continues over library changes where a window starts again.
 *
 * **Example** (Tell the two callers apart)
 *
 * ```ts
 * import { isAgent } from "./PartySession.js"
 * export const callers = [isAgent(-1), isAgent(7)]
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const isAgent = (client: number): boolean => client < 0;

/**
 * Keep document tokens, preview receipts and provisional-to-verified aliases in bounded memory. Store revisions invalidate stale requests.
 *
 * **Example** (Follow a selection after verification collapses two copies)
 *
 * ```ts
 * import { makeSession } from "./PartySession.js"
 * const session = makeSession()
 * session.rememberVerified("provisional", 1, { itemId: "verified", path: "/media/clip.mp4" })
 * export const target = session.resolved("provisional", 1)?.itemId
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeSession = () => {
  const ignores = cache<{ readonly client: number; readonly sha: string; readonly revision: number }>(2048);
  const previews = cache<Preview>(128);
  const cursors = cache<Bookmark>(2048);
  const verified = cache<{ readonly version: number; readonly file: Verified }>(2048);
  const forgotten = cache<{ readonly client: number; readonly expires: number; readonly delta: Delta }>(128);
  const preview = Effect.fnUntraced(function* (client: number, revision: number, change: Preview["change"]) {
    return previews.put({ client, revision, change, expires: (yield* Clock.currentTimeMillis) + 120_000 });
  });
  const selection = Effect.fnUntraced(function* (
    client: number,
    token: string,
    kind: Preview["change"]["kind"],
    revision: number
  ) {
    const entry = previews.get(token);
    if (
      entry === undefined ||
      entry.client !== client ||
      entry.change.kind !== kind ||
      entry.expires < (yield* Clock.currentTimeMillis) ||
      (entry.result === undefined && entry.revision !== revision)
    )
      return yield* fail("stalePreview");
    return entry;
  });
  const page = Effect.fnUntraced(function* <Row, Input extends { readonly cursor?: string; readonly limit?: number }>(
    client: number,
    name: string,
    input: Input,
    meta: Metadata,
    total: number,
    load: (after: Anchor | undefined, limit: number) => Effect.Effect<ReadonlyArray<Row>, PartyFailure>,
    anchor: (row: Row) => Anchor
  ): Effect.fn.Return<Page<Row>, PartyFailure> {
    const { cursor, limit = 48, ...filters } = input;
    const view = yield* encode([name, filters]);
    const mark = cursor === undefined ? undefined : cursors.get(cursor);
    if (cursor !== undefined && (mark === undefined || mark.view !== view || mark.client !== client))
      return yield* fail("staleCursor");
    const changed = mark !== undefined && mark.revision !== meta.revision;
    // Every list seeks behind the values of the last row, which stay meaningful after a change.
    if (changed && !isAgent(client)) return yield* fail("staleCursor");
    const candidates = yield* load(mark?.anchor, limit + 1);
    const rows: Row[] = [];
    let remaining = 252 * 1024;
    for (const row of candidates) {
      if (rows.length >= limit) break;
      const encoded = yield* encode(row);
      const size = Buffer.byteLength(encoded) + 1;
      if (size > remaining) {
        if (rows.length === 0) return yield* fail("oversize");
        break;
      }
      remaining -= size;
      rows.push(row);
    }
    const last = rows[rows.length - 1];
    const next =
      last !== undefined && candidates.length > rows.length
        ? cursors.put({ view, client, revision: meta.revision, anchor: anchor(last) })
        : null;
    return {
      rows,
      total,
      next,
      revision: meta.revision,
      partial: meta.partial === 1,
      ...(changed ? { changed } : {}),
    };
  });
  const rememberIgnore = (client: number, sha: string, revision: number) => ignores.put({ client, sha, revision });
  const ignoreDigest = (client: number, id: string, revision: number) => {
    const selection = ignores.get(id);
    return selection?.client === client && selection.revision === revision ? selection.sha : undefined;
  };
  return {
    preview,
    selection,
    page,
    rememberIgnore,
    ignoreDigest,
    rememberVerified: (id: string, version: number, file: Verified) => verified.put({ version, file }, id),
    resolved: (id: string, version: number) => {
      const item = verified.get(id);
      return item?.version === version ? item.file : undefined;
    },
    rememberForget: (token: string, client: number, expires: number, delta: Delta) =>
      forgotten.put({ client, expires, delta }, token),
    receipt: (token: string, client: number, now: number) => {
      const entry = forgotten.get(token);
      return entry?.client === client && entry.expires >= now ? entry.delta : undefined;
    },
    clear: () => {
      previews.clear();
      cursors.clear();
      ignores.clear();
      verified.clear();
      forgotten.clear();
    },
  };
};
/**
 * Bounded cursors, preview tokens and short-lived receipts for the current library lifetime.
 *
 * @category models
 * @since 0.0.0
 */
export type Session = ReturnType<typeof makeSession>;
