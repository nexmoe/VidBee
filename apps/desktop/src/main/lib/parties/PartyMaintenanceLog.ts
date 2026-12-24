import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import type { PartyFailure, Status } from "../../../shared/Parties.model.js";
import type { Maintenance, MaintenanceKind, MaintenanceOutcome } from "../../../shared/PartyMaintenance.model.js";

type Entry = { readonly kind: MaintenanceKind; readonly since: number; startedAt?: number };
const Files = S.Struct({
  moved: S.optionalKey(S.Int),
  incomplete: S.optionalKey(S.Int),
  cancelled: S.optionalKey(S.Boolean),
});
const files = S.decodeUnknownOption(Files);
const outcome = <A>(exit: Exit.Exit<A, PartyFailure>) => {
  if (Exit.isFailure(exit))
    return {
      result: "failed",
      error: O.match(Cause.findErrorOption(exit.cause), {
        onNone: () => "unavailable",
        onSome: (failure) => failure.code,
      }),
    } as const;
  const { cancelled, ...counts } = O.getOrElse(files(exit.value), (): typeof Files.Type => ({}));
  return { result: cancelled === true ? "cancelled" : "done", ...counts } as const;
};

/**
 * Remember which exclusive operation holds the library, how the latest one ended, and the last status read before it.
 * A caller that must not wait for the library reads its answer from here.
 *
 * **Example** (Record one operation around the lock that it takes)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { makeMaintenanceLog } from "./PartyMaintenanceLog.js"
 * const log = makeMaintenanceLog()
 * export const backup = log.track("backup", (observe) => observe(Effect.succeed(1)))
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const makeMaintenanceLog = () => {
  const line: Entry[] = [];
  let last: MaintenanceOutcome | undefined;
  let known: Status | undefined;
  const track = Effect.fnUntraced(function* <A>(
    kind: MaintenanceKind,
    hold: (
      observe: (job: Effect.Effect<A, PartyFailure>) => Effect.Effect<A, PartyFailure>
    ) => Effect.Effect<A, PartyFailure>
  ): Effect.fn.Return<A, PartyFailure> {
    const entry: Entry = { kind, since: yield* Clock.currentTimeMillis };
    const leave = Effect.sync(() => {
      const position = line.indexOf(entry);
      if (position >= 0) line.splice(position, 1);
    });
    line.push(entry);
    const observe = Effect.fnUntraced(function* (
      job: Effect.Effect<A, PartyFailure>
    ): Effect.fn.Return<A, PartyFailure> {
      const startedAt = yield* Clock.currentTimeMillis;
      entry.startedAt = startedAt;
      const exit = yield* Effect.exit(job);
      // Written before the lock opens, so the next reader already finds it.
      last = { kind, startedAt, finishedAt: yield* Clock.currentTimeMillis, ...outcome(exit) };
      yield* leave;
      return yield* exit;
    });
    return yield* hold(observe).pipe(Effect.ensuring(leave));
  });
  const current = (): Maintenance | undefined => {
    const entry = O.getOrElse(
      A.findFirst(line, (candidate) => candidate.startedAt !== undefined),
      () => line[0]
    );
    return entry === undefined
      ? undefined
      : { kind: entry.kind, state: entry.startedAt === undefined ? "waiting" : "running", since: entry.since };
  };
  const annotate = (status: Status): Status => {
    const maintenance = current();
    return {
      ...status,
      ...(maintenance === undefined ? {} : { maintenance }),
      ...(last === undefined ? {} : { lastMaintenance: last }),
    };
  };
  return {
    track,
    annotate,
    busy: () => line.length > 0,
    remember: (status: Status) => {
      known = status;
      return status;
    },
    isKnown: () => known !== undefined,
    /** The status before the operation. Without one the counts are zero and marked as partial. */
    snapshot: (backup: boolean) =>
      annotate({
        ...(known ?? {
          revision: 0,
          partial: true,
          pending: 0,
          verified: 0,
          withheld: false,
          cleanup: false,
          lastRefresh: null,
        }),
        scanning: false,
        backup,
      }),
  };
};
/**
 * The record of exclusive operations kept by one library host.
 *
 * @category models
 * @since 0.0.0
 */
export type MaintenanceLog = ReturnType<typeof makeMaintenanceLog>;
