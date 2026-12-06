# Verdifold

Composable, verifiable decision graphs.

**M6 development preview** — not published. The R0 wire schema is accepted. Structural inspection does not grant a validated runtime handle. Synchronous semantic verification is required before public evaluation and trace. Graph projection, path enumeration, reachability, shadowing and assertions are available.

See [R0 baseline](docs/r0-spec.md), [R0 wire format](docs/wire-format.md), [M2 structural inspection](docs/m2-inspection.md), [M3 evaluation](docs/m3-evaluation.md), [M4 verification](docs/m4-verification.md), and [M5 analysis](docs/m5-analysis.md).

## Quick start

```ts
import type { Definition } from '@deviltea/verdifold'
import { analyze, createDefinition, evaluate } from '@deviltea/verdifold'

const definition = {
	inputs: { eligible: { type: 'boolean' } },
	output: { type: 'boolean' },
	entry: 'result',
	nodes: {
		result: { kind: 'result', value: { input: 'eligible' } },
	},
	assertions: {
		identity: {
			kind: 'forall',
			assert: { op: 'eq', args: [{ result: true }, { input: 'eligible' }] },
		},
	},
} satisfies Definition

const checked = createDefinition(definition)
if (checked.valid) {
	evaluate(checked.data, { eligible: { type: 'boolean', value: true } })
	analyze(checked.data, {
		kind: 'assertion',
		targets: [{ path: ['assertions', 'identity'], invocationPath: [] }],
	})
}
```

Creation can return `invalid` or `unverified`; neither grants an execution
handle. All public APIs are synchronous. Numeric literals use exact decimal
strings, not JavaScript floating-point values. For draft inspection use
`inspectDefinition`. See [M6 validation](docs/m6-validation.md) for verification
evidence, resource limits, and the remaining release gate.
