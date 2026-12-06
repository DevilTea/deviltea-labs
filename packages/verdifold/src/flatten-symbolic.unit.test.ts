import type { Definition, Literal } from './types'
import { describe, expect, it } from 'vitest'
import { getStructure } from './definition'
import { EvaluationBudget } from './finite-inputs'
import { flattenSymbolic } from './flatten-symbolic'
import { analyze, createDefinition, evaluate } from './index'

const b = (value: boolean): Literal => ({ type: 'boolean', value })
const n = (value: string): Literal => ({ type: 'number', value })
const i = (value: string): Literal => ({ type: 'integer', value })
function valid(d: Definition) {
	const checked = createDefinition(d)
	if (!checked.valid)
		throw new Error(JSON.stringify(checked))
	return checked.data
}
const child: Definition = {
	inputs: { x: { type: 'integer' } },
	output: { type: 'number' },
	entry: 'choose',
	nodes: {
		choose: { kind: 'branch', cases: [{ condition: { op: 'gte', args: [{ input: 'x' }, i('1')] }, then: 'orig' }], fallback: 'constant' },
		orig: { kind: 'result', value: { input: 'x' } },
		constant: { kind: 'result', value: n('0.00') },
	},
}
const graph: Definition = {
	inputs: { x: { type: 'integer' }, ok: { type: 'boolean' } },
	output: { type: 'record', fields: { x: { type: 'number' }, ok: { type: 'boolean' } } },
	defs: { child },
	bindings: { a: { op: 'call', decision: 'child', args: { x: { input: 'x' } } } },
	entry: 'test',
	nodes: {
		test: { kind: 'branch', cases: [{ condition: { op: 'all', args: [{ op: 'eq', args: [{ input: 'ok' }, b(true)] }, { op: 'gte', args: [{ binding: 'a' }, i('1')] }] }, then: 'yes' }], fallback: 'no' },
		yes: { kind: 'result', value: { record: { x: { binding: 'a' }, ok: b(true) } } },
		no: { kind: 'result', value: { record: { x: n('0.00'), ok: b(false) } } },
	},
	assertions: { nonnegative: { kind: 'forall', assert: { op: 'gte', args: [{ field: 'x', of: { result: true } }, i('0')] } } },
}
describe('symbolic flattening candidate', () => {
	it('preserves exact numeric representations, lazy bindings, short circuit and assertions', () => {
		const original = valid(graph)
		const flat = flattenSymbolic(getStructure(original)!, original)
		if (flat.status !== 'complete')
			throw new Error(JSON.stringify(flat))
		expect(flat.data.definition.defs)
			.toBeUndefined()
		expect(flat.data.definition.bindings)
			.toBeUndefined()
		expect(flat.data.definition.assertions)
			.toEqual(graph.assertions)
		expect(flat.provenance.sources)
			.toContainEqual({ path: ['defs', 'child', 'nodes', 'orig'], invocationPath: [['bindings', 'a']] })
		for (const x of [i('-1'), n('-0.0'), i('0'), i('1'), n('1.00'), n('2.000'), i('999999999999999999999999')]) {
			for (const ok of [b(false), b(true)]) {
				const inputs = { x, ok }
				const before = evaluate(original, inputs)
				const after = evaluate(flat.data, inputs)
				expect(before.success && after.success)
					.toBe(true)
				if (before.success && after.success) {
					expect(after.output)
						.toEqual(before.output)
				}
			}
		}
		const query = { kind: 'assertion', targets: [{ path: ['assertions', 'nonnegative'], invocationPath: [] }] } as const
		expect(analyze(flat.data, query).results[0])
			.toMatchObject({ verdict: 'satisfied' })
	})
	it('rejects resource exhaustion and nested assertions', () => {
		const original = valid(graph)
		const structure = getStructure(original)!
		expect(flattenSymbolic(structure, original, new EvaluationBudget(0)).status)
			.toBe('incomplete')
		expect(flattenSymbolic(structure, original, undefined, 1).status)
			.toBe('incomplete')
		expect(flattenSymbolic(structure, original, undefined, undefined, 1).status)
			.toBe('incomplete')
		const nested = valid({ ...graph, defs: { child: { ...child, assertions: { a: { kind: 'forall', assert: { op: 'all', args: [] } } } } } })
		expect(flattenSymbolic(getStructure(nested)!, nested).status)
			.toBe('unsupported')
	})
})
