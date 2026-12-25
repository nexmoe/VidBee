import * as vm from "node:vm";
import { assert, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as O from "effect/Option";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import {
  CATEGORY_REQUIRED_MESSAGE,
  CategoryDecision,
  interpretSubscriptionUpdate,
  normalizeSubscriptionCreate,
  SubscriptionCreateNormalization,
  SubscriptionUpdateInterpretation,
  selectProfileCategories,
} from "../src/SubscriptionRules.model.js";

const FROZEN = "9adc3e5e335de1d09eab6575ba84b65f5a08b4e9";

const isRecord = (value: unknown): value is { readonly [key: string]: unknown } =>
  typeof value === "object" && value !== null && !A.isArray(value);

const gitText = (args: ReadonlyArray<string>): string => {
  const runtime = Reflect.get(globalThis, "Bun");
  if (!isRecord(runtime) || typeof runtime.spawnSync !== "function")
    throw new Error("Bun.spawnSync is required to read the frozen subscription source");
  const result = runtime.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe" });
  if (!isRecord(result) || result.exitCode !== 0) throw new Error(`git ${A.join(args, " ")} failed`);
  if (typeof result.stdout === "string") return result.stdout;
  if (result.stdout instanceof Uint8Array) return new TextDecoder().decode(result.stdout);
  throw new Error("git stdout was empty");
};

const show = (path: string): string => gitText(["show", `${FROZEN}:${path}`]);

const captured = (value: string, pattern: RegExp, group: number, label: string): string => {
  const found = Str.match(pattern)(value);
  if (O.isNone(found)) throw new Error(`frozen snippet missing: ${label}`);
  const text = found.value[group];
  if (text === undefined || text.length === 0) throw new Error(`frozen snippet missing: ${label}`);
  return text;
};

const layer = show("packages/subscriptions-core/src/Subscriptions.layer.ts");
const types = show("packages/subscriptions-core/src/types.ts");
const catalogLiteral = captured(
  types,
  /export const PROFILE_SUBSCRIPTION_CATEGORIES = (\{[\s\S]*?\}) as const satisfies/,
  1,
  "catalog"
);
const profileSource = captured(
  types,
  /export const isProfilePlatform = \(value: string \| null \| undefined\): value is ProfilePlatform =>\r?\n\s*\(PROFILE_PLATFORMS as readonly string\[\]\)\.includes\(value \?\? ""\);/,
  0,
  "isProfilePlatform"
);
const validateBody = captured(
  layer,
  /const validateCategories = Effect\.fnUntraced\(function\* \(platform: string, categories: string\[\]\) \{\r?\n([\s\S]*?)\r?\n\}\);/,
  1,
  "validateCategories"
);
const addSource = captured(
  layer,
  /const platform = input\.platform;\r?\n\s*input = isProfilePlatform\(platform\)\r?\n\s*\? \{[\s\S]*?\r?\n\s*: \{ \.\.\.input, sourceKind: "feed", categories: \[\] \};/,
  0,
  "add"
);
const updateSource = captured(
  layer,
  /if \(patch\.categories !== undefined && Boolean\(patch\.categories\)\)\r?\n\s*patch\.categories = yield\* validateCategories\(existing\.platform, patch\.categories\);\r?\n\s*const \{ checkIntervalMs, \.\.\.rest \} = patch;\r?\n\s*const update: F\.StoredSubscriptionPatch = rest;\r?\n\s*if \(checkIntervalMs !== undefined\) update\.checkIntervalMs = checkIntervalMs \?\? undefined;\r?\n\s*if \(checkIntervalMs !== undefined \|\| Boolean\(patch\.categories\) \|\| patch\.enabled === true\)\r?\n\s*update\.nextCheckAt = undefined;/,
  0,
  "update"
);

const validateSource = Str.replaceAll(
  'return yield* InvalidCategories.make({ legacyMessage: "Choose at least one category to follow." });',
  'return { _tag: "InvalidCategorySelection", legacyMessage: "Choose at least one category to follow." };'
)(Str.replaceAll(": readonly string[]", "")(validateBody));
if (
  Str.includes("yield*")(validateSource) ||
  !Str.includes("categories.includes")(validateSource) ||
  !Str.includes("A.filter")(validateSource) ||
  !Str.includes("onlyDownloadLatest: false")(addSource) ||
  !Str.includes("keywords: []")(addSource) ||
  !Str.includes("checkIntervalMs ?? undefined")(updateSource) ||
  !Str.includes("posts-with-media")(catalogLiteral)
)
  throw new Error("frozen snippet did not contain the desktop rule text");

const oracleSource = `
let PROFILE_SUBSCRIPTION_CATEGORIES = (${catalogLiteral});
let activeCatalog = PROFILE_SUBSCRIPTION_CATEGORIES;
${Str.replace(
  "PROFILE_PLATFORMS as readonly string[]",
  "PROFILE_PLATFORMS"
)(
  Str.replace(
    "export const isProfilePlatform = (value: string | null | undefined): value is ProfilePlatform =>",
    "const isProfilePlatform = (value) =>"
  )(profileSource)
)}
let PROFILE_PLATFORMS = R.keys(activeCatalog);
const validateCategories = (platform, categories) => {
${validateSource}
};
const callValidate = (platform, categories) => {
  const selected = validateCategories(platform, categories);
  if (selected !== null && typeof selected === "object" && !Array.isArray(selected) && selected._tag === "InvalidCategorySelection") throw selected;
  return selected;
};
const frozenNormalize = (input) => {
  try {
    ${Str.replaceAll("yield* validateCategories", "callValidate")(addSource)}
    return input;
  } catch (error) {
    if (error !== null && typeof error === "object" && error._tag === "InvalidCategorySelection") return error;
    throw error;
  }
};
const frozenInterpret = (existing, patch) => {
  try {
    ${Str.replace(
      "const update: F.StoredSubscriptionPatch = rest;",
      "const update = rest;"
    )(Str.replaceAll("yield* validateCategories", "callValidate")(updateSource))}
    return update;
  } catch (error) {
    if (error !== null && typeof error === "object" && error._tag === "InvalidCategorySelection") return error;
    throw error;
  }
};
const useCatalog = (catalog) => {
  activeCatalog = catalog;
  PROFILE_SUBSCRIPTION_CATEGORIES = catalog;
  PROFILE_PLATFORMS = R.keys(catalog);
};
const capture = (run) => {
  try {
    return { thrown: false, value: run() };
  } catch (error) {
    const prototype = Object.getPrototypeOf(error);
    return {
      thrown: true,
      name: error !== null && typeof error === "object" && "name" in error ? String(error.name) : "",
      message: error !== null && typeof error === "object" && "message" in error ? String(error.message) : String(error),
      constructorName: prototype !== null && prototype.constructor ? String(prototype.constructor.name) : "",
      ownPrototype: prototype === (error !== null && typeof error === "object" && "constructor" in error ? error.constructor.prototype : undefined),
    };
  }
};
const portedNormalize = (input, catalog) => normalizeSubscriptionCreate(input, catalog);
const portedInterpret = (existing, patch, catalog) => interpretSubscriptionUpdate(existing, patch, catalog);
const portedSelect = (platform, categories, catalog) => selectProfileCategories(platform, categories, catalog);
const portedNormalizeLast = (input, catalog) => normalizeSubscriptionCreate(catalog)(input);
const portedInterpretLast = (existing, patch, catalog) => interpretSubscriptionUpdate(patch, catalog)(existing);
const portedSelectLast = (platform, categories, catalog) => selectProfileCategories(categories, catalog)(platform);
const captureError = (run) => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};
const probeEffects = (run) => {
  let timers = 0;
  let intervals = 0;
  let microtasks = 0;
  const originalTimeout = globalThis.setTimeout;
  const originalInterval = globalThis.setInterval;
  const originalMicrotask = globalThis.queueMicrotask;
  globalThis.setTimeout = function() { timers += 1; return originalTimeout.apply(this, arguments); };
  globalThis.setInterval = function() { intervals += 1; return originalInterval.apply(this, arguments); };
  globalThis.queueMicrotask = function(callback) { microtasks += 1; return originalMicrotask(callback); };
  try {
    const value = run();
    return {
      timers,
      intervals,
      microtasks,
      promise: value instanceof Promise,
      thenable: value !== null && typeof value === "object" && typeof value.then === "function",
      value,
    };
  } finally {
    globalThis.setTimeout = originalTimeout;
    globalThis.setInterval = originalInterval;
    globalThis.queueMicrotask = originalMicrotask;
  }
};
globalThis.oracle = {
  frozenNormalize,
  frozenInterpret,
  validateCategories,
  useCatalog,
  capture,
  portedNormalize,
  portedInterpret,
  portedSelect,
  portedNormalizeLast,
  portedInterpretLast,
  portedSelectLast,
  captureError,
  probeEffects,
  baseCatalog: PROFILE_SUBSCRIPTION_CATEGORIES,
};
`;

const context = vm.createContext({
  A,
  R,
  normalizeSubscriptionCreate,
  interpretSubscriptionUpdate,
  selectProfileCategories,
});
const evaluated: unknown = vm.runInContext(oracleSource, context);
void evaluated;

const oracleRecord = Reflect.get(context, "oracle");
if (!isRecord(oracleRecord)) throw new Error("frozen oracle did not publish its record");
const readOracle = (key: string): unknown => {
  const value = Reflect.get(oracleRecord, key);
  if (value === undefined) throw new Error(`frozen oracle missing ${key}`);
  return value;
};
const baseCatalog: unknown = readOracle("baseCatalog");
if (!isRecord(baseCatalog)) throw new Error("frozen catalog was not an object");

const callNormalize = readOracle("frozenNormalize");
const callInterpret = readOracle("frozenInterpret");
const callValidate = readOracle("validateCategories");
const useCatalog = readOracle("useCatalog");
const capture = readOracle("capture");
const callPortedNormalize = readOracle("portedNormalize");
const callPortedInterpret = readOracle("portedInterpret");
const callPortedSelect = readOracle("portedSelect");
const callPortedNormalizeLast = readOracle("portedNormalizeLast");
const callPortedInterpretLast = readOracle("portedInterpretLast");
const callPortedSelectLast = readOracle("portedSelectLast");
const callCaptureError = readOracle("captureError");
const callProbe = readOracle("probeEffects");
if (
  typeof callNormalize !== "function" ||
  typeof callInterpret !== "function" ||
  typeof callValidate !== "function" ||
  typeof useCatalog !== "function" ||
  typeof capture !== "function" ||
  typeof callPortedNormalize !== "function" ||
  typeof callPortedInterpret !== "function" ||
  typeof callPortedSelect !== "function" ||
  typeof callPortedNormalizeLast !== "function" ||
  typeof callPortedInterpretLast !== "function" ||
  typeof callPortedSelectLast !== "function" ||
  typeof callCaptureError !== "function" ||
  typeof callProbe !== "function"
)
  throw new Error("frozen oracle exports were not functions");

const frozenNormalize = (input: unknown, catalog: unknown = baseCatalog): unknown => {
  useCatalog(catalog);
  return callNormalize(input);
};
const frozenInterpret = (existing: unknown, patch: unknown, catalog: unknown = baseCatalog): unknown => {
  useCatalog(catalog);
  return callInterpret(existing, patch);
};
const frozenValidate = (platform: unknown, categories: unknown, catalog: unknown = baseCatalog): unknown => {
  useCatalog(catalog);
  return callValidate(platform, categories);
};
const frozenCapture = (run: () => unknown): unknown => capture(run);

const compare = (left: unknown, right: unknown, path: string): void => {
  if (typeof left === "number" && typeof right === "number") {
    assert.strictEqual(Object.is(left, right), true, path);
    return;
  }
  if (typeof left === "string" || typeof left === "boolean" || left === null || left === undefined) {
    assert.strictEqual(left, right, path);
    return;
  }
  if (A.isArray(left) || A.isArray(right)) {
    assert.strictEqual(A.isArray(left), true, path);
    assert.strictEqual(A.isArray(right), true, path);
    if (!A.isArray(left) || !A.isArray(right)) return;
    assert.strictEqual(left.length, right.length, path);
    for (const [index, value] of left.entries()) compare(value, right[index], `${path}[${index}]`);
    return;
  }
  if (isRecord(left) && isRecord(right)) {
    assert.deepStrictEqual(R.keys(left), R.keys(right), path);
    for (const key of R.keys(left)) compare(Reflect.get(left, key), Reflect.get(right, key), `${path}.${key}`);
    return;
  }
  assert.strictEqual(left, right, path);
};

const watch = <T extends object>(label: string, value: T, reads: Array<string>): T =>
  new Proxy(value, {
    get(target, property, receiver) {
      if (typeof property === "string") reads.push(`${label}.${property}`);
      return Reflect.get(target, property, receiver);
    },
  });

const portedNormalize = (input: unknown, catalog: unknown): unknown => {
  useCatalog(catalog);
  return callPortedNormalize(input, catalog);
};
const portedInterpret = (existing: unknown, patch: unknown, catalog: unknown): unknown => {
  useCatalog(catalog);
  return callPortedInterpret(existing, patch, catalog);
};
const portedSelect = (platform: unknown, categories: unknown, catalog: unknown): unknown => {
  useCatalog(catalog);
  return callPortedSelect(platform, categories, catalog);
};
const portedNormalizeLast = (input: unknown, catalog: unknown): unknown => {
  useCatalog(catalog);
  return callPortedNormalizeLast(input, catalog);
};
const portedInterpretLast = (existing: unknown, patch: unknown, catalog: unknown): unknown => {
  useCatalog(catalog);
  return callPortedInterpretLast(existing, patch, catalog);
};
const portedSelectLast = (platform: unknown, categories: unknown, catalog: unknown): unknown => {
  useCatalog(catalog);
  return callPortedSelectLast(platform, categories, catalog);
};

const unwrapNormalize = (value: unknown): unknown => {
  if (isRecord(value) && value._tag === "Normalized") return value.input;
  return value;
};
const unwrapInterpret = (value: unknown): unknown => {
  if (isRecord(value) && value._tag === "Interpreted") return value.update;
  return value;
};
const tagOf = (value: unknown): string => (isRecord(value) && typeof value._tag === "string" ? value._tag : "");

it("matches the frozen desktop rules for values, order, reads, and empty selections", () => {
  assert.strictEqual(Str.trim(gitText(["rev-parse", FROZEN])), FROZEN);
  const instagram = { sourceUrl: "https://example.test/ig", feedUrl: "vidbee-profile:ig", platform: "instagram" };
  const invalid = portedNormalize({ ...instagram, categories: [] }, baseCatalog);
  const again = portedNormalize({ ...instagram, categories: ["reels", "stories"] }, baseCatalog);
  assert.strictEqual(S.is(SubscriptionCreateNormalization)(invalid), true);
  assert.strictEqual(tagOf(invalid), "InvalidCategorySelection");
  assert.strictEqual(tagOf(again), "Normalized");
  if (!isRecord(again) || !isRecord(again.input)) throw new Error("profile normalization was empty");
  assert.deepStrictEqual(again.input.categories, ["stories", "reels"]);
  assert.strictEqual(again.input.onlyDownloadLatest, false);
  assert.deepStrictEqual(again.input.keywords, []);

  const keywords = ["live"];
  const note = { keep: true };
  const feed = {
    sourceUrl: "https://example.test/channel",
    feedUrl: "https://example.test/feed",
    platform: "youtube",
    keywords,
    onlyDownloadLatest: true,
    note,
  };
  const frozenFeed = frozenNormalize({ ...feed, keywords, note });
  const portedFeed = unwrapNormalize(portedNormalize({ ...feed, keywords, note }, baseCatalog));
  compare(frozenFeed, portedFeed, "feed");
  if (!isRecord(portedFeed)) throw new Error("feed normalization was empty");
  assert.strictEqual(portedFeed.keywords, keywords);
  assert.strictEqual(portedFeed.note, note);

  const frozenProfile = frozenNormalize({ ...instagram, categories: ["tagged", "posts", "missing"] });
  const portedProfile = unwrapNormalize(
    portedNormalize({ ...instagram, categories: ["tagged", "posts", "missing"] }, baseCatalog)
  );
  compare(frozenProfile, portedProfile, "profile");

  const frozenDefault = frozenNormalize({ ...instagram });
  const portedDefault = unwrapNormalize(portedNormalize({ ...instagram }, baseCatalog));
  compare(frozenDefault, portedDefault, "default-categories");
  const frozenNull = frozenNormalize({ ...instagram, categories: null });
  const portedNull = unwrapNormalize(portedNormalize({ ...instagram, categories: null }, baseCatalog));
  compare(frozenNull, portedNull, "null-categories");
  const frozenEmptyCategories = frozenNormalize({ ...instagram, categories: "" });
  const portedEmptyCategories = portedNormalize({ ...instagram, categories: "" }, baseCatalog);
  compare(frozenEmptyCategories, portedEmptyCategories, "empty-string-categories-create");
  assert.strictEqual(tagOf(portedEmptyCategories), "InvalidCategorySelection");
  assert.strictEqual(isRecord(portedEmptyCategories) && portedEmptyCategories.legacyMessage, CATEGORY_REQUIRED_MESSAGE);

  const frozenInvalid = frozenNormalize({ ...instagram, categories: ["missing"] });
  const portedInvalid = portedNormalize({ ...instagram, categories: ["missing"] }, baseCatalog);
  compare(frozenInvalid, portedInvalid, "invalid-create");
  assert.strictEqual(isRecord(portedInvalid) && portedInvalid.legacyMessage, CATEGORY_REQUIRED_MESSAGE);

  const intervalPatch = { title: "Morning", checkIntervalMs: -0, enabled: false, keywords };
  compare(
    frozenInterpret({ platform: "youtube" }, { ...intervalPatch }, baseCatalog),
    unwrapInterpret(portedInterpret({ platform: "youtube" }, { ...intervalPatch }, baseCatalog)),
    "negative-zero"
  );
  const nanPatch = { checkIntervalMs: Number.NaN };
  compare(
    frozenInterpret({ platform: "youtube" }, { ...nanPatch }, baseCatalog),
    unwrapInterpret(portedInterpret({ platform: "youtube" }, { ...nanPatch }, baseCatalog)),
    "nan"
  );
  const nullInterval = { checkIntervalMs: null, title: "Morning" };
  const frozenNullInterval = frozenInterpret({ platform: "youtube" }, { ...nullInterval }, baseCatalog);
  const portedNullInterval = unwrapInterpret(
    portedInterpret({ platform: "youtube" }, { ...nullInterval }, baseCatalog)
  );
  compare(frozenNullInterval, portedNullInterval, "null-interval");
  if (!isRecord(portedNullInterval)) throw new Error("null interval was empty");
  assert.strictEqual(R.has(portedNullInterval, "checkIntervalMs"), true);
  assert.strictEqual(portedNullInterval.checkIntervalMs, undefined);

  const enabled = frozenInterpret({ platform: "youtube" }, { enabled: true, title: "Morning" }, baseCatalog);
  compare(
    enabled,
    unwrapInterpret(portedInterpret({ platform: "youtube" }, { enabled: true, title: "Morning" }, baseCatalog)),
    "enable"
  );
  compare(
    frozenInterpret({ platform: "youtube" }, { enabled: "true", title: "Morning" }, baseCatalog),
    unwrapInterpret(portedInterpret({ platform: "youtube" }, { enabled: "true", title: "Morning" }, baseCatalog)),
    "string-enabled"
  );
  compare(
    frozenInterpret({ platform: "instagram" }, { categories: null, title: "Morning" }, baseCatalog),
    unwrapInterpret(portedInterpret({ platform: "instagram" }, { categories: null, title: "Morning" }, baseCatalog)),
    "null-patch-categories"
  );
  compare(
    frozenInterpret({ platform: "instagram" }, { category: ["posts"], title: "Morning" }, baseCatalog),
    unwrapInterpret(portedInterpret({ platform: "instagram" }, { category: ["posts"], title: "Morning" }, baseCatalog)),
    "wrong-field"
  );
  compare(
    frozenInterpret({ platform: "instagram" }, { categories: "stories", title: "Morning" }, baseCatalog),
    unwrapInterpret(
      portedInterpret({ platform: "instagram" }, { categories: "stories", title: "Morning" }, baseCatalog)
    ),
    "substring-categories"
  );
  const frozenEmpty = frozenInterpret(
    { platform: "instagram" },
    { categories: [], checkIntervalMs: 5, title: "Morning" },
    baseCatalog
  );
  const portedEmpty = portedInterpret(
    { platform: "instagram" },
    { categories: [], checkIntervalMs: 5, title: "Morning" },
    baseCatalog
  );
  compare(frozenEmpty, portedEmpty, "empty-update");
  assert.strictEqual(S.is(SubscriptionUpdateInterpretation)(portedEmpty), true);
  const followed = portedInterpret({ platform: "instagram" }, { categories: ["posts"], title: "Morning" }, baseCatalog);
  assert.strictEqual(tagOf(followed), "Interpreted");
  assert.strictEqual(S.is(CategoryDecision)({ _tag: "Selected", categories: ["posts"] }), true);

  const thrownCategories = [undefined, null, 1, true];
  for (const categories of thrownCategories) {
    const frozenThrown = frozenCapture(() => frozenValidate("instagram", categories, baseCatalog));
    const portedThrown = frozenCapture(() => portedSelect("instagram", categories, baseCatalog));
    compare(frozenThrown, portedThrown, `throw:${String(categories)}`);
  }

  const readsOf = (
    runFrozen: (input: object, existing: object) => unknown,
    runPorted: (input: object, existing: object) => unknown,
    input: object,
    existing: object,
    added?: string
  ): void => {
    const frozenReads: Array<string> = [];
    const portedReads: Array<string> = [];
    runFrozen(watch("value", input, frozenReads), watch("existing", existing, frozenReads));
    runPorted(
      watch("value", structuredClone(input), portedReads),
      watch("existing", structuredClone(existing), portedReads)
    );
    assert.deepStrictEqual(
      A.filter(portedReads, (read) => read === added),
      added === undefined ? [] : [added]
    );
    assert.deepStrictEqual(
      frozenReads,
      A.filter(portedReads, (read) => read !== added)
    );
  };
  readsOf(
    (input) => frozenNormalize(input, baseCatalog),
    (input) => portedNormalize(input, baseCatalog),
    { ...instagram, categories: ["posts"], keywords },
    { platform: "instagram" }
  );
  readsOf(
    (input) => frozenNormalize(input, baseCatalog),
    (input) => portedNormalize(input, baseCatalog),
    { ...instagram },
    { platform: "instagram" }
  );
  // The frozen update judged categories by the saved platform alone; the rule asks the patch first.
  readsOf(
    (input, existing) => frozenInterpret(existing, input, baseCatalog),
    (input, existing) => portedInterpret(existing, input, baseCatalog),
    { categories: [], checkIntervalMs: 5, enabled: true, title: "Morning" },
    { platform: "instagram" },
    "value.platform"
  );
  readsOf(
    (input, existing) => frozenInterpret(existing, input, baseCatalog),
    (input, existing) => portedInterpret(existing, input, baseCatalog),
    { categories: ["posts"], title: "Morning", enabled: false },
    { platform: "instagram" },
    "value.platform"
  );

  const probed = callProbe(() => portedNormalize(feed, baseCatalog));
  if (!isRecord(probed)) throw new Error("effect probe was empty");
  assert.strictEqual(probed.timers, 0);
  assert.strictEqual(probed.intervals, 0);
  assert.strictEqual(probed.microtasks, 0);
  assert.strictEqual(probed.promise, false);
  assert.strictEqual(probed.thenable, false);
  assert.strictEqual(selectProfileCategories.length > 0, true);

  compare(frozenFeed, unwrapNormalize(portedNormalizeLast({ ...feed, keywords, note }, baseCatalog)), "data-last-feed");
  compare(
    frozenProfile,
    unwrapNormalize(portedNormalizeLast({ ...instagram, categories: ["tagged", "posts", "missing"] }, baseCatalog)),
    "data-last-profile"
  );
  compare(
    frozenInterpret({ platform: "youtube" }, { ...intervalPatch }, baseCatalog),
    unwrapInterpret(portedInterpretLast({ platform: "youtube" }, { ...intervalPatch }, baseCatalog)),
    "data-last-interval"
  );
  compare(
    frozenValidate(
      "instagram",
      { includes: (category: string) => category === "posts" || category === "reels" },
      baseCatalog
    ),
    (() => {
      const selected = portedSelectLast(
        "instagram",
        { includes: (category: string) => category === "posts" || category === "reels" },
        baseCatalog
      );
      return isRecord(selected) ? selected.categories : selected;
    })(),
    "data-last-select"
  );
  const selectedFirst = portedSelect(
    "instagram",
    { includes: (category: string) => category === "posts" || category === "reels" },
    baseCatalog
  );
  const selectedLast = portedSelectLast(
    "instagram",
    { includes: (category: string) => category === "posts" || category === "reels" },
    baseCatalog
  );
  compare(selectedFirst, selectedLast, "data-last-select-same");

  compare(
    frozenInterpret({ platform: "instagram" }, { categories: "", title: "Morning" }, baseCatalog),
    unwrapInterpret(portedInterpret({ platform: "instagram" }, { categories: "", title: "Morning" }, baseCatalog)),
    "empty-string-categories"
  );

  const categoryReads = (run: (patch: object) => unknown): number => {
    let reads = 0;
    const patch = new Proxy(
      { checkIntervalMs: 1, title: "Morning" },
      {
        get(target, property, receiver) {
          if (property === "categories") reads += 1;
          return Reflect.get(target, property, receiver);
        },
      }
    );
    run(patch);
    return reads;
  };
  const frozenCategoryReads = categoryReads((patch) => frozenInterpret({ platform: "youtube" }, patch, baseCatalog));
  const portedCategoryReads = categoryReads((patch) => portedInterpret({ platform: "youtube" }, patch, baseCatalog));
  assert.strictEqual(frozenCategoryReads, portedCategoryReads, "category-read-parity");
  assert.strictEqual(portedCategoryReads, 1, "category-read-once");

  const presentCategoryReads = (run: (patch: object) => unknown): number => {
    let reads = 0;
    const patch = new Proxy(
      { categories: "", checkIntervalMs: 1, title: "Morning" },
      {
        get(target, property, receiver) {
          if (property === "categories") reads += 1;
          return Reflect.get(target, property, receiver);
        },
      }
    );
    run(patch);
    return reads;
  };
  const frozenPresentReads = presentCategoryReads((patch) =>
    frozenInterpret({ platform: "youtube" }, patch, baseCatalog)
  );
  const portedPresentReads = presentCategoryReads((patch) =>
    portedInterpret({ platform: "youtube" }, patch, baseCatalog)
  );
  assert.strictEqual(frozenPresentReads, portedPresentReads, "present-falsy-category-read-parity");
  // The guard reads `categories` twice. The rest copy reads it a third time. Swapping the `&&` reads it once before that copy.
  assert.strictEqual(portedPresentReads, 3, "present-falsy-category-reads");

  const catalogReads = (categories: unknown): number => {
    let reads = 0;
    const catalog = new Proxy(
      { instagram: ["stories", "posts", "reels"] },
      {
        get(target, property, receiver) {
          if (property === "instagram") reads += 1;
          return Reflect.get(target, property, receiver);
        },
      }
    );
    const input = {
      sourceUrl: "https://example.test/ig",
      feedUrl: "vidbee-profile:ig",
      platform: "instagram",
      ...(categories === undefined ? {} : { categories }),
    };
    portedNormalize(input, catalog);
    return reads;
  };
  assert.strictEqual(catalogReads(["posts"]), 1, "catalog-read-provided");
  assert.strictEqual(catalogReads(undefined), 2, "catalog-read-default");

  const holeReads = (): number => {
    let reads = 0;
    const catalog = new Proxy(
      { instagram: undefined },
      {
        get(target, property, receiver) {
          if (property === "instagram") reads += 1;
          return Reflect.get(target, property, receiver);
        },
      }
    );
    frozenCapture(() => portedSelect("instagram", { includes: () => true }, catalog));
    return reads;
  };
  assert.strictEqual(holeReads(), 1, "catalog-hole-read-once");
  const ownedCatalogTypeError = "Profile category catalog entries must be arrays.";
  const assertOwnedTypeError = (run: () => unknown, label: string): void => {
    const error: unknown = callCaptureError(run);
    assert.strictEqual(error instanceof TypeError, true, label);
    assert.strictEqual(Object.getPrototypeOf(error), TypeError.prototype, `${label}.prototype`);
    if (!(error instanceof TypeError)) return;
    assert.strictEqual(error.name, "TypeError", `${label}.name`);
    assert.strictEqual(error.message, ownedCatalogTypeError, `${label}.message`);
  };
  assertOwnedTypeError(
    () => portedSelect("instagram", { includes: () => true }, { instagram: undefined }),
    "filter-hole"
  );
  assertOwnedTypeError(
    () =>
      portedNormalize(
        { sourceUrl: "https://example.test/ig", feedUrl: "vidbee-profile:ig", platform: "instagram" },
        { instagram: undefined }
      ),
    "spread-hole"
  );
});

it("judges the categories of a moved subscription by its new platform", () => {
  const moved = (platform: string, patch: object): unknown => {
    const interpreted = portedInterpret({ platform }, patch, baseCatalog);
    return isRecord(interpreted) && isRecord(interpreted.update) ? interpreted.update.categories : tagOf(interpreted);
  };
  assert.deepStrictEqual(moved("youtube", { platform: "instagram", categories: ["reels", "posts"] }), [
    "posts",
    "reels",
  ]);
  assert.deepStrictEqual(moved("tiktok", { platform: "instagram", categories: ["posts", "reels"] }), [
    "posts",
    "reels",
  ]);
  assert.deepStrictEqual(moved("instagram", { platform: "x", categories: ["media"] }), ["media"]);
  assert.deepStrictEqual(moved("instagram", { platform: "youtube", categories: [] }), []);
  assert.strictEqual(moved("instagram", { platform: "x", categories: ["reels"] }), "InvalidCategorySelection");
});
