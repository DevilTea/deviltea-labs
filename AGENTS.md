# AGENTS.md

## Monorepo guide

This pnpm workspace publishes reusable packages from `packages/**` and hosts the documentation site in `docs/site`. The Widget project (`@deviltea/widget-core`, `@deviltea/widget-vue`, and Widget Lab) moved to the separate `DevilTea/widget` repository; do not reintroduce it as a nested workspace here. Treat each package as independently releasable; preserve each package’s public exports, package boundary, and package-specific build/typecheck commands. Do not describe this repository as a collection of standalone repositories; workspace-wide commands and the root catalog are the source of truth.

## Commands

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test:unit
pnpm test
pnpm build
pnpm check
```

`pnpm test:unit` runs Vitest tests owned by the root configuration, including colocated `packages/**/src/**/*.unit.test.ts` files. `pnpm test` additionally builds publishable packages and runs their packed consumer/contract tests. `pnpm test:packages` assumes existing builds and validates exact tarballs; `pnpm check` adds full workspace quality and latest-supported consumer contracts. Use a package's own script when iterating on just that package; keep its smoke or contract command separate from fast unit tests.

## Releasing

Established-package releases are driven locally: `pnpm release <package> <release>` bumps the package and opens its release pull request with auto-merge enabled, and `pnpm release:tag <package>` pushes the annotated tag after that pull request merges. Merifold is one package with root Core and optional Vue subpath exports. A release-only CI fast path requires an exact version-only Git diff and successful CI for the source main commit. A main merge can also reuse the exact matching tested PR Git tree and successful whole-workflow evidence; otherwise run full CI. Manual ordinary CI always runs the full Linux validation plan. The required CI Gate is the only merge check and must validate successful full-mode jobs or an explicit verified reuse mode. The tag command and publish workflow require successful CI for the tagged main commit, then build and verify the exact target package tarball rather than rerunning workspace tests. Normally only the tag push triggers publishing, which happens in `publish.yml` via npm Trusted Publishing. The one-time first `@deviltea/spec-tool@0.0.1` publish is an explicit bootstrap exception: from clean merged `main`, run the full check, build before packing, verify the exact tarball contains the published CLI and skills, publish that tarball manually with npm web authentication, leave `0.0.1` untagged, then configure Trusted Publishing before returning to the normal tagged flow on the next version. Release commands and manual publishing affect `origin` or npm, so never run them without an explicit instruction to release. See [docs/migration/release-cutover.md](docs/migration/release-cutover.md).

## Testing policy

- Automatic CI runs on Linux. Node 24 owns full quality validation (`pnpm check`), Node 22 owns package builds/runtime and baseline consumer checks (`pnpm check:runtime`), and a separate Node 22 job tests the exact Node 24 Spec Tool tarball. Root scripts are included in Typecheck; only Node 24 enforces the workspace coverage gate. Build and pack each package once per validation environment and reuse its exact tarball for consumer contracts. Use the manual Platform compatibility workflow for macOS/Windows Spec Tool packed-consumer checks when changing filesystem, path, CLI, process, packaging or runtime compatibility contracts. These checks are not required merge gates.
- Mutation testing is optional and manual (`mutation.yml` or local `pnpm test:mutation`), independent of ordinary CI and release evidence. Use it for substantial behavioral changes or test-quality investigation; preserve the existing 90% failure threshold and reports.

- Write Vitest unit tests as `*.unit.test.ts` next to runtime source where practical. JSON-only configuration packages such as `packages/tsconfig` are validated instead by positive and negative compiler consumer contracts and do not participate in Vitest coverage.
- Test externally observable behavior with precise assertions: exact return values, options, rule settings, arguments, public exports, and precedence. Do not treat a coverage percentage as evidence of correctness.
- Include discriminating cases that reject plausible-but-wrong implementations: boundary values, false/disabled branches, user overrides versus defaults, preservation of unrelated input, and ordering/forwarding behavior.
- Exercise error or rejection paths whenever the product has one. For compiler/config products, retain consumer contract tests that prove both accepted and rejected programs; unit tests complement rather than replace them.
- Avoid snapshots of broad third-party output. Assert this repository's contract so upstream upgrades remain reviewable.
- Keep publish/install smoke tests and scripts when they validate packaging, declarations, peer dependencies, or actual tool integration; those are integration tests, not candidates for unit-test migration.
- Root Vitest V8 coverage reports every runtime source file in `eslint-config`, `merifold`, `vue-router-middleware`, and `vue-temp-var` (including Vue SFCs). Keep its explicit include/exclude list accurate when runtime files move; `packages/tsconfig` is intentionally excluded because its JSON presets are validated by contract tests instead. Do not hide fully covered files from the text report: package/file visibility is required for a trustworthy report. The global 90% coverage thresholds are a minimum regression guardrail, not a substitute for discriminating assertions or the testing policy above; never auto-update them to mask a regression.

## Conventions

- This repository is ESM (`"type": "module"`) and uses pnpm 10 with versions managed in `pnpm-workspace.yaml`'s catalog.
- Follow the nearest package `AGENTS.md` for package-specific constraints. `CLAUDE.md` mirrors it by reference for compatible agent tooling.
- Do not hand-edit generated `dist/` artifacts or TypeScript build-info files. Keep changes scoped to the package being changed.
- Before handoff, run the narrowest relevant unit test, then lint/typecheck or the package validation command when practical.

## Dependency maintenance

Use Node.js 24 LTS as the preferred workspace environment and TypeScript 6.x for the compiler baseline. Keep the root catalog and lockfile authoritative; published packages declare their own runtime and peer ranges. Follow [docs/dependency-maintenance.md](docs/dependency-maintenance.md) for routine dependency updates. Do not migrate to TypeScript 7 or introduce Renovate without a separate decision.
