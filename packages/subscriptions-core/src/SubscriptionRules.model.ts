import { $SubscriptionsCoreId } from "@vidbee/identity/packages";
import * as A from "effect/Array";
import { dual } from "effect/Function";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import * as F from "./Feed.model.js";
import * as M from "./Subscription.model.js";

const $Rules = $SubscriptionsCoreId.create("SubscriptionRules.model");

/**
 * Legacy sentence returned when a profile subscription follows no offered category.
 *
 * **Example** (Read the required-category sentence)
 *
 * ```ts
 * import { strictEqual } from "node:assert"
 * import { CATEGORY_REQUIRED_MESSAGE } from "@vidbee/subscriptions-core/SubscriptionRules.model"
 *
 * strictEqual(CATEGORY_REQUIRED_MESSAGE, "Choose at least one category to follow.")
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const CATEGORY_REQUIRED_MESSAGE = "Choose at least one category to follow.";

/**
 * Schema for the one legacy empty-selection sentence.
 *
 * **Example** (Accept only the legacy sentence)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { CategoryRequiredMessage } from "@vidbee/subscriptions-core/SubscriptionRules.model"
 *
 * S.is(CategoryRequiredMessage)("Choose at least one category to follow.") // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CategoryRequiredMessage = S.Literal(CATEGORY_REQUIRED_MESSAGE).pipe(
  $Rules.annoteSchema("CategoryRequiredMessage", {
    description: "Legacy sentence for a profile subscription that follows no offered category.",
  })
);
/**
 * Type for {@link CategoryRequiredMessage}. {@inheritDoc CategoryRequiredMessage}
 *
 * @category models
 * @since 0.0.0
 */
export type CategoryRequiredMessage = typeof CategoryRequiredMessage.Type;

/**
 * Supplied profile catalog. Keys are platform ids and values are category ids in offer order.
 *
 * **Example** (Describe a two-platform catalog)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { ProfileCategoryCatalog } from "@vidbee/subscriptions-core/SubscriptionRules.model"
 *
 * S.is(ProfileCategoryCatalog)({ instagram: ["stories", "posts"], x: ["media"] }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const ProfileCategoryCatalog = S.Record(S.String, S.Array(S.String)).pipe(
  $Rules.annoteSchema("ProfileCategoryCatalog", {
    description: "Platform ids mapped to category ids in the order a profile subscription offers them.",
  })
);
/**
 * Type for {@link ProfileCategoryCatalog}. {@inheritDoc ProfileCategoryCatalog}
 *
 * @category models
 * @since 0.0.0
 */
export type ProfileCategoryCatalog = typeof ProfileCategoryCatalog.Type;

/**
 * Catalog-order category selection, or the legacy empty-selection failure.
 *
 * **Example** (Distinguish a selection from an empty selection)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { CategoryDecision } from "@vidbee/subscriptions-core/SubscriptionRules.model"
 *
 * S.is(CategoryDecision)({ _tag: "Selected", categories: ["posts"] }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const CategoryDecision = S.Union([
  S.TaggedStruct("Selected", {
    categories: S.Array(S.String).pipe(S.mutable),
  }),
  S.TaggedStruct("InvalidCategorySelection", {
    legacyMessage: CategoryRequiredMessage,
  }),
]).pipe(
  $Rules.annoteSchema("CategoryDecision", {
    description: "Profile categories kept in catalog order, or the legacy failure when none remain.",
  })
);
/**
 * Type for {@link CategoryDecision}. {@inheritDoc CategoryDecision}
 *
 * @category models
 * @since 0.0.0
 */
export type CategoryDecision = typeof CategoryDecision.Type;

/**
 * Create input after source-kind and category normalization.
 *
 * **Example** (Recognize a normalized feed create)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { SubscriptionCreateNormalization } from "@vidbee/subscriptions-core/SubscriptionRules.model"
 *
 * S.is(SubscriptionCreateNormalization)({
 *   _tag: "Normalized",
 *   input: {
 *     sourceUrl: "https://example.test/channel",
 *     feedUrl: "https://example.test/feed",
 *     platform: "youtube",
 *     sourceKind: "feed",
 *     categories: [],
 *   },
 * }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SubscriptionCreateNormalization = S.Union([
  S.TaggedStruct("InvalidCategorySelection", {
    legacyMessage: CategoryRequiredMessage,
  }),
  S.TaggedStruct("Normalized", {
    input: M.DesktopSubscriptionCreateInput,
  }),
]).pipe(
  $Rules.annoteSchema("SubscriptionCreateNormalization", {
    description: "Create normalization success carrying the spread input, or the legacy category failure.",
  })
);
/**
 * Type for {@link SubscriptionCreateNormalization}. {@inheritDoc SubscriptionCreateNormalization}
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionCreateNormalization = typeof SubscriptionCreateNormalization.Type;

type NormalizedCreate<Quality extends string, Container extends string> =
  | Extract<SubscriptionCreateNormalization, { readonly _tag: "InvalidCategorySelection" }>
  | {
      readonly _tag: "Normalized";
      readonly input: M.DesktopSubscriptionCreateInput<Quality, Container>;
    };

/**
 * Update patch after interval and category interpretation.
 *
 * **Example** (Recognize an interpreted patch)
 *
 * ```ts
 * import * as S from "effect/Schema"
 * import { SubscriptionUpdateInterpretation } from "@vidbee/subscriptions-core/SubscriptionRules.model"
 *
 * S.is(SubscriptionUpdateInterpretation)({
 *   _tag: "Interpreted",
 *   update: { title: "Morning feed" },
 * }) // => true
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const SubscriptionUpdateInterpretation = S.Union([
  S.TaggedStruct("InvalidCategorySelection", {
    legacyMessage: CategoryRequiredMessage,
  }),
  S.TaggedStruct("Interpreted", {
    update: F.StoredSubscriptionPatch,
  }),
]).pipe(
  $Rules.annoteSchema("SubscriptionUpdateInterpretation", {
    description: "Interpreted desktop patch, or the legacy failure when a category replacement matches nothing.",
  })
);
/**
 * Type for {@link SubscriptionUpdateInterpretation}. {@inheritDoc SubscriptionUpdateInterpretation}
 *
 * @category models
 * @since 0.0.0
 */
export type SubscriptionUpdateInterpretation = typeof SubscriptionUpdateInterpretation.Type;

const catalogPlatform = (catalog: ProfileCategoryCatalog, platform: string): boolean => {
  const key = platform ?? "";
  return A.some(R.keys(catalog), (candidate) => candidate === key);
};

const CATALOG_ENTRY_MUST_BE_ARRAY = "Profile category catalog entries must be arrays.";

const isCatalogEntry = (offered: ReadonlyArray<string> | undefined): offered is ReadonlyArray<string> =>
  A.isArray(offered);

const catalogEntry = (offered: ReadonlyArray<string> | undefined): ReadonlyArray<string> => {
  if (isCatalogEntry(offered)) return offered;
  throw new TypeError(CATALOG_ENTRY_MUST_BE_ARRAY);
};

const filterOffered = (
  offered: ReadonlyArray<string> | undefined,
  categories: { readonly includes: (category: string) => boolean }
): Array<string> => A.filter(catalogEntry(offered), (category) => categories.includes(category));

const spreadOffered = (offered: ReadonlyArray<string> | undefined): ReadonlyArray<string> => [...catalogEntry(offered)];

/**
 * Keeps requested profile categories in catalog order.
 *
 * **Details**
 *
 * A platform absent from the supplied catalog selects nothing and does not read that catalog entry.
 * An empty selection fails with {@link CATEGORY_REQUIRED_MESSAGE}. The returned category array is a
 * new array. This reads `categories` with the same `includes` call the desktop layer used, including
 * a string substring check and a thrown `TypeError` when `includes` cannot be called. A catalog value
 * that is not an array throws a `TypeError` owned by this package. An array is filtered with `A.filter`.
 *
 * **Example** (Keep catalog order)
 *
 * ```ts
 * import { strictEqual } from "node:assert"
 * import { selectProfileCategories } from "@vidbee/subscriptions-core/SubscriptionRules.model"
 *
 * const selected = selectProfileCategories("instagram", ["reels", "stories"], {
 *   instagram: ["stories", "posts", "reels"],
 * })
 * strictEqual(selected._tag, "Selected")
 * ```
 *
 * @category filtering
 * @since 0.0.0
 */
export const selectProfileCategories: {
  (
    categories: { readonly includes: (category: string) => boolean },
    catalog: ProfileCategoryCatalog
  ): (platform: string) => CategoryDecision;
  (
    platform: string,
    categories: { readonly includes: (category: string) => boolean },
    catalog: ProfileCategoryCatalog
  ): CategoryDecision;
} = dual(
  3,
  (
    platform: string,
    categories: { readonly includes: (category: string) => boolean },
    catalog: ProfileCategoryCatalog
  ): CategoryDecision => {
    if (!catalogPlatform(catalog, platform)) return { _tag: "Selected", categories: [] };
    const offered = catalog[platform];
    const picked = filterOffered(offered, categories);
    if (picked.length === 0) return { _tag: "InvalidCategorySelection", legacyMessage: CATEGORY_REQUIRED_MESSAGE };
    return { _tag: "Selected", categories: picked };
  }
);

class CategorySelectionInterrupt {
  readonly legacyMessage: string;
  constructor(legacyMessage: string) {
    this.legacyMessage = legacyMessage;
  }
}

const categoriesAfterSpread = (
  platform: string,
  input: M.DesktopSubscriptionCreateInput,
  catalog: ProfileCategoryCatalog
): Array<string> => {
  const selected = selectProfileCategories(platform, input.categories ?? spreadOffered(catalog[platform]), catalog);
  if (selected._tag === "InvalidCategorySelection") throw new CategorySelectionInterrupt(selected.legacyMessage);
  return selected.categories;
};

/**
 * Applies the desktop create normalization for source kind, categories, and profile keyword defaults.
 *
 * **Details**
 *
 * Reads `platform` once, then spreads the input before reading `categories` again. A nullish
 * category list spreads the catalog value. A catalog value that is not an array throws a `TypeError`
 * owned by this package. Profile creates
 * replace categories with the catalog-ordered selection, force `onlyDownloadLatest` off, and replace
 * keywords with a new empty array. Feed creates keep the spread keywords and replace categories with
 * a new empty array. An empty profile selection returns before producing a create input.
 *
 * **Example** (Normalize a feed create)
 *
 * ```ts
 * import { strictEqual } from "node:assert"
 * import { normalizeSubscriptionCreate } from "@vidbee/subscriptions-core/SubscriptionRules.model"
 *
 * const normalized = normalizeSubscriptionCreate(
 *   {
 *     sourceUrl: "https://example.test/channel",
 *     feedUrl: "https://example.test/feed",
 *     platform: "youtube",
 *     keywords: ["live"],
 *   },
 *   { instagram: ["stories"] },
 * )
 * strictEqual(normalized._tag, "Normalized")
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const normalizeSubscriptionCreate: {
  (
    catalog: ProfileCategoryCatalog
  ): <Quality extends string, Container extends string>(
    input: M.DesktopSubscriptionCreateInput<Quality, Container>
  ) => NormalizedCreate<Quality, Container>;
  <Quality extends string, Container extends string>(
    input: M.DesktopSubscriptionCreateInput<Quality, Container>,
    catalog: ProfileCategoryCatalog
  ): NormalizedCreate<Quality, Container>;
} = dual(
  2,
  <Quality extends string, Container extends string>(
    input: M.DesktopSubscriptionCreateInput<Quality, Container>,
    catalog: ProfileCategoryCatalog
  ): NormalizedCreate<Quality, Container> => {
    const platform = input.platform;
    if (catalogPlatform(catalog, platform)) {
      try {
        return {
          _tag: "Normalized",
          input: {
            ...input,
            sourceKind: "profile",
            categories: categoriesAfterSpread(platform, input, catalog),
            onlyDownloadLatest: false,
            keywords: [],
          },
        };
      } catch (error) {
        if (error instanceof CategorySelectionInterrupt)
          return { _tag: "InvalidCategorySelection", legacyMessage: CATEGORY_REQUIRED_MESSAGE };
        throw error;
      }
    }
    return { _tag: "Normalized", input: { ...input, sourceKind: "feed", categories: [] } };
  }
);

/**
 * Applies the desktop update interpretation for categories, check interval, and the next-check reset.
 *
 * **Details**
 *
 * Category replacement runs only when `categories` is present and truthy, and it reads `platform`
 * only on that path. A patch that moves the subscription to another address carries the platform of
 * that address, so its categories are judged by the platform of the patch before the saved one.
 * An empty selection returns before the interval destructure, leaving the patch unchanged.
 * Otherwise the returned `update` is the same object produced by removing `checkIntervalMs`.
 * A present interval is copied back, with `null` stored as an explicit `undefined`. The next check is
 * cleared when an interval is present, the category value is truthy, or `enabled` is exactly `true`.
 *
 * **Example** (Clear the next check when enabling)
 *
 * ```ts
 * import { strictEqual } from "node:assert"
 * import { interpretSubscriptionUpdate } from "@vidbee/subscriptions-core/SubscriptionRules.model"
 *
 * const interpreted = interpretSubscriptionUpdate({ platform: "youtube" }, { enabled: true }, {})
 * strictEqual(interpreted._tag, "Interpreted")
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
export const interpretSubscriptionUpdate: {
  (
    patch: M.DesktopSubscriptionUpdateInput,
    catalog: ProfileCategoryCatalog
  ): (existing: { readonly platform: string }) => SubscriptionUpdateInterpretation;
  (
    existing: { readonly platform: string },
    patch: M.DesktopSubscriptionUpdateInput,
    catalog: ProfileCategoryCatalog
  ): SubscriptionUpdateInterpretation;
} = dual(
  3,
  (
    existing: { readonly platform: string },
    patch: M.DesktopSubscriptionUpdateInput,
    catalog: ProfileCategoryCatalog
  ): SubscriptionUpdateInterpretation => {
    if (patch.categories !== undefined && Boolean(patch.categories)) {
      const selected = selectProfileCategories(patch.platform ?? existing.platform, patch.categories, catalog);
      if (selected._tag === "InvalidCategorySelection") return selected;
      patch.categories = selected.categories;
    }
    const { checkIntervalMs, ...rest } = patch;
    const update: F.StoredSubscriptionPatch = rest;
    if (checkIntervalMs !== undefined) update.checkIntervalMs = checkIntervalMs ?? undefined;
    if (checkIntervalMs !== undefined || Boolean(patch.categories) || patch.enabled === true)
      update.nextCheckAt = undefined;
    return { _tag: "Interpreted", update };
  }
);
