import { expect, layer } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BrowserProfiles } from "../src/BrowserProfiles.service.js";
import { onlyFansAdapter } from "../src/onlyfans-profile.js";
import { ProfileExecutorDependencies, ProfileExecutorOptions } from "../src/ProfileExecutor.service.js";
import { ProfileExecutorNativeDependencies } from "../src/ProfileExecutorNative.layer.js";

const unused = Effect.die("unexpected qualification operation");
const profiles = Layer.succeed(BrowserProfiles, {
  command: Effect.fn("fixture.command")(() => unused),
  download: Effect.fn("fixture.download")(() => unused),
  enqueue: Effect.fn("fixture.enqueue")(() => unused),
  get: Effect.fn("fixture.get")(() => unused),
  list: unused,
  mapping: Effect.succeed(false),
  stop: Effect.void,
});
const options = Layer.succeed(ProfileExecutorOptions, {
  startAttemptsImmediately: true,
  adapter: onlyFansAdapter,
  defaultDirectory: unused,
  fallback: { run: Effect.fn("fixture.run")(() => unused) },
});
layer(ProfileExecutorNativeDependencies.pipe(Layer.provide(Layer.merge(profiles, options))))(
  "profile acquisition",
  (it) => {
    it.effect("starts the effect prefix before returning its handle and retains completion", () =>
      Effect.gen(function* () {
        const dependencies = yield* ProfileExecutorDependencies;
        const gate = yield* Deferred.make<void>();
        const trace: string[] = [];
        const handle = yield* dependencies.attempt(
          Effect.sync(() => {
            trace.push("prefix");
          }).pipe(
            Effect.andThen(Deferred.await(gate)),
            Effect.andThen(
              Effect.sync(() => {
                trace.push("complete");
              })
            )
          )
        );
        trace.push("returned");
        expect(trace).toEqual(["prefix", "returned"]);
        yield* Deferred.succeed(gate, undefined);
        yield* handle.wait;
        expect(trace).toEqual(["prefix", "returned", "complete"]);
      })
    );
  }
);
