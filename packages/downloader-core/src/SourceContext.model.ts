import * as Option from "effect/Option";
import * as S from "effect/Schema";

const Locator = S.NonEmptyString.check(S.isMaxLength(1024), S.isPattern(/^(?!\w+:\/\/[^/]*@)[^\s?#]+$/u));

/** Source evidence captured by profile admission. Account may name a collection route. */
export const SourceContextV1 = S.Struct({
  version: S.Literal(1),
  site: S.NonEmptyString.check(S.isPattern(/^[a-z0-9-]+$/u), S.isMaxLength(32)),
  account: Locator,
  listing: S.optional(Locator),
  post: S.optional(Locator),
  member: S.optional(Locator),
});
export type SourceContextV1 = typeof SourceContextV1.Type;

/** Decode separately from task and executor options so future versions can replay. */
export const readSourceContext = (value: unknown): SourceContextV1 | undefined =>
  Option.getOrUndefined(S.decodeUnknownOption(SourceContextV1)(value));

export const sourceContextOptions = (value: unknown): { readonly sourceContext?: SourceContextV1 } => {
  const sourceContext = readSourceContext(value);
  return sourceContext === undefined ? {} : { sourceContext };
};
