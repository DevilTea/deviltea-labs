# Merifold: event-effect test-plan coverage

Contract: [#112](https://github.com/DevilTea/deviltea-labs/issues/112), item 4, as narrowed on 2026-12-02 (see `research/specdesk-lifecycle-spike/README.md`). Merifold owns this because it extends the existing generator. A plan computed outside merifold cannot be passed to `analyzeTestPlanImpact`, which accepts only genuine plans.

## Contract

`generateTestPlan(definition, { coverage: { kind: 'effects' } })` explores the verified root graph with the same BFS and UTF-16 event order as global coverage. It emits one case per distinct event effect.

- **Effect.** An effect is the public event plus, for each direct member that receives the event or changes during the macrostep, the member state before and after. Route-driven changes are included and self-loops count. A member state is an FSM state or a nested composition snapshot. For an FSM root, the effect is the event with the root state's source and target.
- **Paths.** The first occurrence of an effect in BFS order gives the shortest path, with a lexical tie-break.
- **Initial case.** There is no initial empty case.
- **Negative probes.** With `includeDisabled`, one terminal probe is emitted per disabled event and current state of its receiving members.
- **Compaction.** `compact` drops a legal case whose path is a strict prefix of another case. A probe's legal prefix counts, as in global compaction. Probes are always retained.
- **Reporting.**
  - The plan reports a single `global` scope with the global denominators.
  - `planned` counts unique states, edges and probes over every step of the retained cases, which is the same meaning as for the other kinds. Partial plans keep this property.
  - Step keys are collected before a candidate is published, so a budget stop never leaves a partial case.
  - `statistics.generatedCases` is the number of effects (plus probes) before compaction.
- **Unchanged.** Config, schema, the runtime, the other coverage kinds and the plan format version (2) do not change.

The effect definition was chosen by measurement. On the SpecDesk change-set fixture, spike's receiver-only definition and this receiver-or-changed definition both give 52; the fixture has no routes. With routes, the receiver-or-changed definition also distinguishes route-dependent outcomes of the same event.

## Verification

- 9 new tests in `model-test-plan-effects.unit.test.ts`. They cover:
  - exact case paths for an FSM with self-loops and for routed compositions;
  - nested composition members keyed by their whole member snapshot;
  - probes;
  - compaction, including a legal case covered only by a probe prefix;
  - `planned` checked against an independent replay with the public API, for full plans and for partial plans stopped at several `maxCases` values;
  - every smaller work cap returning `incomplete` and replaying identically at the exact cap;
  - an empty model and unknown kinds rejected;
  - the impact analysis accepting the plan.
- Independent oracle: BFS with the public graph API, followed by a per-signature choice of the shortest path with lexical tie-break. It agrees on the routed fixtures, the SpecDesk fixture, and a fast-check property over random FSMs (seed 20261203, 200 runs).
- SpecDesk acceptance (`fixtures/specdesk-lifecycle/rename-before.json`):

  | Plan | Cases |
  | --- | --- |
  | Global compact | 160 |
  | Effects | 52 (longest path 10) |
  | Effects, compact | 40 |

  The 52 effects plan is about 159 KB of JSON, against 468 KB for global. Its retained cases exercise 54 of 187 root edges.
- Merifold suite: 371/371 after rebasing on #114 and #115; workspace unit tests 494 passed. Packed consumer contracts include an effects plan, and type contracts reject `pairs` on effects coverage.
- Stryker on `model-test-plan.ts`: 86.23% on this branch against 85.13% on main.
