# Reviewer Roles

Read-only reviewer/critic panel for the quality-review-fix loop (Phase 2).
Each reviewer receives the initiative summary, the `base_ref` commit and the
head commit to review, changed-surface list, source-of-truth list, baseline
results, and the inventory item format from `templates.md`.

## Reviewer Contract

Every reviewer must:

- stay read-only
- never launch, stop or signal the owner's application or touch its live
  profile, including through the `vidbee` MCP tools
- rely on the recorded baseline results and run only focused commands, never a
  full check, test, build or golden lane
- cite source standards and concrete file/command evidence
- classify each finding as `blocking`, `non-blocking`, `question`, or `note`
- distinguish changed-scope blockers from historical repo debt
- include suggested fixes and acceptance commands
- return `0 required findings` when no blockers remain

## Roles

Paths are relative to the repository root. With fewer agents, pair related
roles and keep every checklist.

1. Quality Gate Reviewer
   - Checks the quality commands, failed lanes, warnings, the port ratchet,
     the dependency catalog, that the tracked CLI bundle in `apps/cli/dist`
     matches its source, and that no suppression, lowered diagnostic, or
     allowlist entry was added.

2. Architecture Boundary Reviewer
   - Checks package home, dependency direction, public subpaths, file roles
     (`*.model.ts`, `*.errors.ts`, `*.service.ts`, `*.layer.ts`,
     `*.driver.ts`), Promise adapters in drivers only, runtime execution in
     entrypoints and `legacy/` only, and that desktop, CLI and extension
     remain the only apps.
   - Standard: `docs/effect-port/PORT-GUIDE.md` and the package's design.

3. Schema And Domain Reviewer
   - Checks schema-first models, `S.Class`, annotations, same-name schema/type
     exports, `LiteralKit` from `@vidbee/schema`, `OptionFrom*`, schema
     defaults/transforms, decoding at boundaries, entity invariants, and
     database row models.
   - Standard: `standards/schema-first-development-prompt.md`.

4. Effect Law Reviewer
   - Checks APIs against the installed Effect version, A/O/P/R/S aliases,
     typed errors, no unsafe TypeScript, no native `Object`/`Map`/`Set`/
     `Date`/`String` helpers in domain logic, `Effect.fn`, `Context.Service`,
     `Layer`, `Config`, `Redacted`, `Path`, `HttpClient`, resource handling,
     interruption, retries, timeouts, and concurrency.
   - Standard: `standards/effect-first-development.md` and the defect classes
     in `docs/effect-port/PORT-GUIDE.md`.

5. Error Boundary Reviewer
   - Checks that technical errors are translated in the layer that owns them,
     legacy facades keep the original error object, class, message and code,
     errors crossing IPC, RPC, MCP or HTTP carry no secrets or row content,
     and dropped technical detail is logged at the translation boundary.

6. Testing Reviewer
   - Checks `@effect/vitest`, Effect test services, contract tests,
     differential oracles for ports, negative type fixtures, targeted
     coverage, untouched goldens unless behavior changed on purpose, and no
     `bun test` usage for repo tests.

7. Observability Reviewer
   - Checks named spans on service operations, low-cardinality attributes,
     `Effect.log*` in ported code (only logger layers and drivers touch the
     sinks), the existing `logger` modules in unported code, logging vs
     tracing vs console, error-translation logs, and that no cookie, token, or
     profile content reaches logs or spans.

8. Documentation And API Reviewer
   - Checks public exports, JSDoc/TSDoc, compilable examples, canonical
     kebab-case `@category`, `@since`, useful conditional tags, docs that match
     behavior, and doctrine updates when code changed architecture.
   - For interface changes, checks that text goes through i18n with real
     translations in every affected locale, and that controls have names,
     keyboard access and visible focus.
   - Standard: `standards/jsdoc-documentation.md` and `AGENTS.md` rule 10.

9. Reuse And Duplication Reviewer
   - Checks duplication, missed existing modules, and proposed abstractions.
     Rejects vague `common`, `core`, `utils`, or `lib` gravity. Accepts new
     shared code in `packages/` only with multiple real consumers.

10. Evolution And Compatibility Reviewer
    - Checks parity with the legacy behavior, signatures and import side
      effects, additions to the frozen IPC surface, database migrations and
      saved settings an older build must still open, removal triggers for
      transitional code, and whether an `OWNER-REVIEW.md` entry or a logged
      decision is actually warranted.
    - Standard: the parity boundary in `docs/effect-port/PORT-GUIDE.md` and
      `docs/effect-port/PLAN.md`.
