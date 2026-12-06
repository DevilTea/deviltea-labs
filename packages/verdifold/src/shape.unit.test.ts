import Ajv2020 from 'ajv/dist/2020.js'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { orderDiscount } from '../fixtures/order-discount'
import { definitionSchema, inspectDefinition } from './index'
import { readDefinition } from './shape'

const validate = new Ajv2020({ strict: true })
	.compile(definitionSchema)
const minimal = { inputs: {}, output: { type: 'integer' }, entry: 'a', nodes: { a: { kind: 'result', value: { type: 'integer', value: '0' } } } }

describe('schema shape reader', () => {
	it('agrees with independent Ajv for representative valid and invalid definitions', () => {
		const cases = [
			minimal,
			orderDiscount,
			{ ...minimal, output: { type: 'enum', values: ['a', 'b'] } },
			{ ...minimal, output: { type: 'enum', values: ['a', 'a'] } },
			{ ...minimal, output: { type: 'enum', values: [] } },
			{ ...minimal, nodes: {} },
			{ ...minimal, extra: 0 },
			{ ...minimal, inputs: { '': { type: 'boolean' } } },
			{ ...minimal, nodes: { a: { kind: 'branch', cases: [], fallback: 'a' } } },
			{ ...minimal, nodes: { a: { kind: 'result', value: { type: 'integer', value: '1\n' } } } },
			{ ...minimal, constraints: [{ op: 'eq', args: [] }] },
			{ ...minimal, constraints: [{ op: 'all', args: [false] }] },
			{ ...minimal, constraints: [{ op: 'not', args: [{ op: 'all', args: [] }, { op: 'any', args: [] }] }] },
			{ ...minimal, nodes: { a: { kind: 'result', value: { type: 'boolean', value: 'true' } } } },
			{ ...minimal, nodes: { a: { kind: 'result', value: { type: 'bool', value: true } } } },
			{ ...minimal, entry: '' },
			{ ...minimal, entry: 0 },
		]
		for (const value of cases) {
			expect('definition' in readDefinition(value))
				.toBe(validate(value))
		}
	})
	it('compares the schema interpreter against Ajv using generated field replacements', () => {
		const key = fc.constantFrom('inputs', 'output', 'entry', 'nodes', 'defs', 'bindings', 'constraints', 'assertions')
		fc.assert(fc.property(key, fc.jsonValue(), (name, value) => {
			const candidate = { ...minimal, [name]: value }
			expect('definition' in readDefinition(candidate))
				.toBe(validate(candidate))
		}), { numRuns: 2000, seed: 20261206 })
	})
	it('rejects non-JSON and exotic objects without invoking accessors', () => {
		let called = false
		const accessor = {
			...minimal,
			get extra() {
				called = true
				return 1
			},
		}
		expect(inspectDefinition(accessor))
			.toMatchObject({ status: 'invalid', diagnostics: [{ code: 'JSON_INVALID', path: ['extra'] }] })
		expect(called)
			.toBe(false)
		for (const value of [undefined, 1n, Number.NaN, Infinity, new Date(), Symbol('x'), () => null, { ...minimal, extra: undefined }, { ...minimal, [Symbol('x')]: 1 }, { ...minimal, constraints: Array.from({ length: 2 }) }]) {
			expect(inspectDefinition(value).status)
				.toBe('invalid')
		}
		const cyclic: Record<string, unknown> = {}
		cyclic.self = cyclic
		expect(inspectDefinition(cyclic))
			.toMatchObject({ status: 'invalid', diagnostics: [{ code: 'JSON_INVALID', path: ['self'] }] })
		const nonEnumerable = Object.defineProperty({ ...minimal }, 'hidden', { value: 1 })
		expect(inspectDefinition(nonEnumerable))
			.toMatchObject({ status: 'invalid', diagnostics: [{ code: 'JSON_INVALID' }] })
		const sparse: unknown[] = Array.from({ length: 2 })
		delete sparse[0]
		expect(inspectDefinition({ ...minimal, constraints: sparse }).status)
			.toBe('invalid')
		const extra = Object.assign([1], { extra: 1 })
		expect(inspectDefinition({ ...minimal, constraints: extra }).status)
			.toBe('invalid')
	})
	it('distinguishes exhausted inspection limits from invalid definitions', () => {
		let nested: unknown = {}
		for (let n = 0; n < 300; n++)
			nested = { child: nested }
		expect(inspectDefinition(nested))
			.toMatchObject({ status: 'incomplete', diagnostics: [{ code: 'INSPECTION_LIMIT' }] })
	})
})
