import type { EvaluationResult } from './evaluation-types'
import type { Definition, Expression, Literal, Predicate } from './types'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { orderDiscount } from '../fixtures/order-discount'
import { evaluateInternal, traceInternal } from './evaluation'
import { resolveStructure } from './structure'

const bool = (value: boolean): Literal => ({ type: 'boolean', value })
const integer = (value: string): Literal => ({ type: 'integer', value })
const decimal = (value: string): Literal => ({ type: 'number', value })
const enumeration = (value: string): Literal => ({ type: 'enum', value })
const call = (decision: string, args: Record<string, Expression> = {}): Expression => ({ op: 'call', decision, args })
const eq = (a: Expression, b: Expression): Predicate => ({ op: 'eq', args: [a, b] })
function decision(value: Expression = bool(true), extras: Partial<Definition> = {}): Definition {
	return {
		inputs: {},
		output: { type: 'boolean' },
		entry: 'return',
		nodes: { return: { kind: 'result', value } },
		...extras,
	}
}
function resolved(definition: Definition) {
	const result = resolveStructure(definition)
	if ('diagnostic' in result)
		throw new Error(JSON.stringify(result.diagnostic))
	expect(result.structure.diagnostics)
		.toEqual([])
	return result.structure
}
function output(result: EvaluationResult) {
	if (!result.success)
		throw new Error(JSON.stringify(result.diagnostics))
	return result.output
}

describe('internal evaluation and trace', () => {
	it('evaluates composed order fixture with exact decimal results and shared lazy bindings', () => {
		const structure = resolved(orderDiscount)
		const inputs = { total: decimal('1000.000'), member: bool(true) }
		const trace = traceInternal(structure, inputs)
		expect(trace.result)
			.toEqual(evaluateInternal(structure, inputs))
		expect(trace.result)
			.toEqual({
				success: true,
				output: { type: 'record', fields: { rate: decimal('0.1'), eligible: bool(true) } },
				terminal: { path: ['nodes', 'preferred'], invocationPath: [] },
			})
		expect(trace.status)
			.toBe('complete')
		const bindings = trace.events.filter(event => event.kind.startsWith('binding-'))
		expect(bindings.map(event => event.kind))
			.toEqual(['binding-evaluated', 'binding-reused'])
		expect(trace.events.filter(event => event.kind === 'invocation-start')
			.map(event => event.invocationPath))
			.toEqual([[], [['bindings', 'eligible']]])
		expect(trace.events.filter(event => event.kind === 'invocation-end')
			.map(event => event.invocationPath))
			.toEqual([[['bindings', 'eligible']], []])
		expect(trace.events.some(event => event.path[0] === 'assertions'))
			.toBe(false)
		expect(output(evaluateInternal(structure, { total: decimal('999.99999999999999'), member: bool(true) })))
			.toEqual({ type: 'record', fields: { rate: integer('0'), eligible: bool(true) } })
	})
	it('returns legitimate business denial successfully', () => {
		const trace = traceInternal(resolved(decision(bool(false))), {})
		expect(trace.result)
			.toEqual({ success: true, output: bool(false), terminal: { path: ['nodes', 'return'], invocationPath: [] } })
		expect(trace.events.map(event => event.kind))
			.toEqual(['invocation-start', 'input-checked', 'node-entered', 'result-produced', 'invocation-end'])
	})
	it('selects the first matching case, skips later predicates and lazy bindings', () => {
		const root = decision(bool(true), {
			defs: { bad: decision(bool(true), { inputs: { x: { type: 'integer' } } }) },
			bindings: { bad: call('bad', { x: decimal('1.5') }) },
			entry: 'start',
			nodes: {
				start: { kind: 'branch', cases: [
					{ condition: eq(bool(true), bool(false)), then: 'no' },
					{ condition: eq(bool(true), bool(true)), then: 'yes' },
					{ condition: eq({ binding: 'bad' }, bool(true)), then: 'no' },
				], fallback: 'no' },
				yes: { kind: 'result', value: bool(true) },
				no: { kind: 'result', value: bool(false) },
			},
		})
		const trace = traceInternal(resolved(root), {})
		expect(output(trace.result))
			.toEqual(bool(true))
		expect(trace.events.filter(event => event.kind === 'predicate-evaluated')
			.map(event => event.path))
			.toEqual([
				['nodes', 'start', 'cases', 0, 'condition'],
				['nodes', 'start', 'cases', 1, 'condition'],
			])
		expect(trace.events.filter(event => event.kind === 'branch-selected'))
			.toEqual([
				{ kind: 'branch-selected', invocationPath: [], path: ['nodes', 'start', 'cases', 1, 'then'], target: ['nodes', 'yes'] },
			])
		expect(trace.events.some(event => event.kind.startsWith('binding-')))
			.toBe(false)
	})
	it('short circuits all/any/not/in without fabricating skipped predicate events', () => {
		const bad = eq({ binding: 'bad' }, bool(true))
		const conditions: Predicate[] = [
			{ op: 'any', args: [eq(bool(true), bool(true)), bad] },
			{ op: 'not', args: [{ op: 'all', args: [eq(bool(true), bool(false)), bad] }] },
			{ op: 'in', args: [bool(true), [bool(true), { binding: 'bad' }]] },
		]
		const root = decision(bool(true), {
			constraints: conditions,
			defs: { invalid: decision(bool(true), { constraints: [eq(bool(true), bool(false))] }) },
			bindings: { bad: call('invalid') },
		})
		const trace = traceInternal(resolved(root), {})
		expect(output(trace.result))
			.toEqual(bool(true))
		expect(trace.events.filter(event => event.kind === 'predicate-evaluated')
			.map(event => [event.operator, event.value]))
			.toEqual([
				['eq', true],
				['any', true],
				['eq', false],
				['all', false],
				['not', true],
				['in', true],
			])
		expect(trace.events.filter(event => event.kind === 'invocation-start'))
			.toHaveLength(1)
	})
	it('preserves definition-site resolution, projection and invocation-local caches', () => {
		const shared = decision({ binding: 'v' }, { inputs: { x: { type: 'boolean' } }, bindings: { v: { input: 'x' } } })
		const root = decision({ record: { first: { field: 'ans', of: call('wrapper', { x: bool(true) }) }, second: { field: 'ans', of: call('wrapper', { x: bool(false) }) } } }, {
			output: { type: 'record', fields: { first: { type: 'boolean' }, second: { type: 'boolean' } } },
			defs: {
				shared,
				wrapper: decision({ record: { ans: call('shared', { x: { input: 'x' } }) } }, {
					inputs: { x: { type: 'boolean' } },
					output: { type: 'record', fields: { ans: { type: 'boolean' } } },
				}),
			},
		})
		const trace = traceInternal(resolved(root), {})
		expect(output(trace.result))
			.toEqual({ type: 'record', fields: { first: bool(true), second: bool(false) } })
		const bindings = trace.events.filter(event => event.kind === 'binding-evaluated')
		expect(bindings.map(event => event.invocationPath))
			.toEqual([
				[['nodes', 'return', 'value', 'record', 'first', 'of'], ['defs', 'wrapper', 'nodes', 'return', 'value', 'record', 'ans']],
				[['nodes', 'return', 'value', 'record', 'second', 'of'], ['defs', 'wrapper', 'nodes', 'return', 'value', 'record', 'ans']],
			])
	})
	it('shares constraint-evaluated bindings with the body', () => {
		const root = decision({ binding: 'v' }, { bindings: { v: bool(true) }, constraints: [eq({ binding: 'v' }, bool(true))] })
		const trace = traceInternal(resolved(root), {})
		expect(trace.events.filter(event => event.kind.startsWith('binding-'))
			.map(event => event.kind))
			.toEqual(['binding-evaluated', 'binding-reused'])
	})
	it('rejects malformed, missing, extra and out-of-domain input without coercion', () => {
		const structure = resolved(decision(bool(true), { inputs: { x: { type: 'integer' }, tag: { type: 'enum', values: ['a'] }, flag: { type: 'boolean' } } }))
		const good = { x: integer('1'), tag: enumeration('a'), flag: bool(true) }
		for (const input of [null, [], {}, { ...good, extra: bool(true) }, { ...good, x: 1 }, { ...good, x: decimal('1.5') }, { ...good, x: integer('1.0') }, { ...good, x: integer('1\n') }, { ...good, x: { type: 'integer', value: '1', extra: true } }, { ...good, tag: enumeration('b') }, { ...good, flag: { type: 'boolean', value: 'true' } }]) {
			const trace = traceInternal(structure, input)
			expect(trace.result)
				.toMatchObject({ success: false, diagnostics: [{ code: 'INPUT_DOMAIN' }] })
			expect(trace.events.map(event => event.kind))
				.toEqual(['invocation-start', 'input-checked', 'invocation-end'])
		}
		expect(evaluateInternal(structure, good).success)
			.toBe(true)
		expect(evaluateInternal(structure, { ...good, x: decimal('1.00') }).success)
			.toBe(true)
	})
	it('rejects non-JSON input safely and distinguishes resource limits', () => {
		const structure = resolved(decision())
		let invoked = false
		const raw = {
			get x() {
				invoked = true
				return 1
			},
		}
		expect(evaluateInternal(structure, raw))
			.toMatchObject({ success: false, diagnostics: [{ code: 'INPUT_INVALID' }] })
		expect(invoked)
			.toBe(false)
		let nested: unknown = {}
		for (let i = 0; i < 300; i++)
			nested = { child: nested }
		expect(evaluateInternal(structure, nested))
			.toMatchObject({ success: false, diagnostics: [{ code: 'INPUT_INSPECTION_LIMIT' }] })
	})
	it('reports failed root constraints and demanded call contracts with precise occurrence', () => {
		const callee = decision(bool(true), { inputs: { x: { type: 'integer' } }, constraints: [eq({ input: 'x' }, integer('0'))] })
		const root = decision(call('check', { x: { input: 'x' } }), { inputs: { x: { type: 'number' } }, defs: { check: callee } })
		const structure = resolved(root)
		expect(evaluateInternal(structure, { x: integer('0') }).success)
			.toBe(true)
		const failed = traceInternal(structure, { x: integer('1') })
		expect(failed.result)
			.toMatchObject({ success: false, diagnostics: [{
				code: 'INPUT_CONSTRAINT',
				path: ['defs', 'check', 'constraints', 0],
				details: { invocationPath: [['nodes', 'return', 'value']], phase: 'input', callPath: ['nodes', 'return', 'value'] },
			}] })
		expect(failed.events.filter(event => event.kind === 'invocation-end')
			.map(event => [event.invocationPath, event.success]))
			.toEqual([
				[[['nodes', 'return', 'value']], false],
				[[], false],
			])
		expect(evaluateInternal(structure, { x: decimal('1.5') }))
			.toMatchObject({ success: false, diagnostics: [{ code: 'INPUT_DOMAIN', path: ['defs', 'check', 'inputs', 'x'] }] })
		expect(evaluateInternal(resolved(decision(bool(true), { constraints: [eq(bool(true), bool(false))] })), {}))
			.toMatchObject({ success: false, diagnostics: [{ code: 'INPUT_CONSTRAINT', details: { invocationPath: [], phase: 'input' } }] })
	})
	it('does not mark the parent constraint false if a nested invocation fails during its evaluation', () => {
		const root = decision(bool(true), {
			defs: { child: decision(bool(true), { constraints: [eq(bool(true), bool(false))] }) },
			constraints: [eq(call('child'), bool(true))],
		})
		const trace = traceInternal(resolved(root), {})
		expect(trace.result.success)
			.toBe(false)
		expect(trace.events.filter(event => event.kind === 'predicate-evaluated')
			.map(event => event.path))
			.toEqual([['defs', 'child', 'constraints', 0]])
		expect(trace.events.filter(event => event.kind === 'input-checked')
			.map(event => event.invocationPath))
			.toEqual([[['constraints', 0, 'args', 0]]])
	})
	it('enforces demanded output narrowing and preserves exact representation', () => {
		const structure = resolved(decision({ input: 'x' }, { inputs: { x: { type: 'number' } }, output: { type: 'integer' } }))
		expect(output(evaluateInternal(structure, { x: decimal('-0.000') })))
			.toEqual(decimal('-0.000'))
		expect(evaluateInternal(structure, { x: decimal('0.0001') }))
			.toMatchObject({ success: false, diagnostics: [{ code: 'OUTPUT_DOMAIN', path: ['nodes', 'return', 'value'], details: { phase: 'body' } }] })
		const records = resolved(decision({ record: { tag: { input: 'x' } } }, {
			inputs: { x: { type: 'enum', values: ['a', 'b'] } },
			output: { type: 'record', fields: { tag: { type: 'enum', values: ['a'] } } },
		}))
		expect(output(evaluateInternal(records, { x: enumeration('a') })))
			.toEqual({ type: 'record', fields: { tag: enumeration('a') } })
		expect(evaluateInternal(records, { x: enumeration('b') }))
			.toMatchObject({ success: false, diagnostics: [{ code: 'OUTPUT_DOMAIN', details: { outputPath: ['tag'] } }] })
	})
	it('uses immutable value snapshots and supports prototype-named identifiers', () => {
		const structure = resolved(JSON.parse('{"inputs":{"__proto__":{"type":"number"}},"output":{"type":"record","fields":{"constructor":{"type":"number"}}},"entry":"return","nodes":{"return":{"kind":"result","value":{"record":{"constructor":{"input":"__proto__"}}}}}}'))
		const raw = JSON.parse('{"__proto__":{"type":"integer","value":"123"}}')
		const value = output(evaluateInternal(structure, raw))
		Object.getOwnPropertyDescriptor(raw, '__proto__')!.value.value = '999'
		expect(value)
			.toEqual({ type: 'record', fields: { constructor: integer('123') } })
		expect(Object.isFrozen(value))
			.toBe(true)
		if (value.type === 'record') {
			expect(Object.isFrozen(value.fields))
				.toBe(true)
			expect(Object.isFrozen(value.fields.constructor))
				.toBe(true)
		}
	})
	it('trace is deterministic and truncation cannot affect success or failure', () => {
		const structure = resolved(orderDiscount)
		for (const input of [{ total: integer('1000'), member: bool(true) }, { total: integer('-1'), member: bool(true) }]) {
			const full = traceInternal(structure, input)
			expect(traceInternal(structure, input))
				.toEqual(full)
			expect(full.result)
				.toEqual(evaluateInternal(structure, input))
			for (const limit of [0, 1, full.events.length - 1, full.events.length, full.events.length + 1]) {
				const limited = traceInternal(structure, input, limit)
				expect(limited.result)
					.toEqual(full.result)
				expect(limited.events)
					.toEqual(full.events.slice(0, limit))
				expect(limited.status)
					.toBe(limit < full.events.length ? 'incomplete' : 'complete')
			}
		}
		expect(() => traceInternal(structure, {}, -1))
			.toThrow(TypeError)
		expect(() => traceInternal(structure, {}, Number.POSITIVE_INFINITY))
			.toThrow(TypeError)
	})
	it('processes 3001 forward bindings and deep call chains without recursive execution', () => {
		const bindings: Record<string, Expression> = {}
		for (let i = 0; i < 3000; i++)
			bindings[String(i)] = { binding: String(i + 1) }
		bindings['3000'] = bool(true)
		expect(output(evaluateInternal(resolved(decision({ binding: '0' }, { bindings })), {})))
			.toEqual(bool(true))
		const defs: Record<string, Definition> = {}
		for (let i = 0; i < 1000; i++)
			defs[String(i)] = decision(call(String(i + 1)))
		defs['1000'] = decision()
		expect(output(evaluateInternal(resolved(decision(call('0'), { defs })), {})))
			.toEqual(bool(true))
	})
	it('agrees with an independent priority/fallback reference over generated DAGs', () => {
		fc.assert(fc.property(fc.array(fc.tuple(fc.integer({ min: -20, max: 20 }), fc.boolean()), { maxLength: 12 }), fc.integer({ min: -30, max: 30 }), fc.boolean(), (rules, x, fallback) => {
			const cases = rules.map(([threshold], i) => ({ condition: { op: 'gte', args: [{ input: 'x' }, integer(String(threshold))] } as Predicate, then: String(i) }))
			const nodes: Record<string, Definition['nodes'][string]> = { fallback: { kind: 'result', value: bool(fallback) } }
			for (const [i, [, outcome]] of rules.entries())
				nodes[String(i)] = { kind: 'result', value: bool(outcome) }
			if (cases.length)
				nodes.start = { kind: 'branch', cases, fallback: 'fallback' }
			const root = decision(bool(true), { inputs: { x: { type: 'integer' } }, entry: cases.length ? 'start' : 'fallback', nodes })
			const structure = resolved(root)
			const expected = rules.find(([threshold]) => x >= threshold)?.[1] ?? fallback
			const actual = evaluateInternal(structure, { x: integer(String(x)) })
			expect(output(actual))
				.toEqual(bool(expected))
			expect(traceInternal(structure, { x: integer(String(x)) }, 3).result)
				.toEqual(actual)
		}), { numRuns: 1000, seed: 20261206 })
	})
	it('rejects internally supplied structurally invalid definitions as invariant failures', () => {
		const invalid = resolveStructure(decision({ input: 'missing' }))
		if ('diagnostic' in invalid)
			throw new Error('unexpected shape failure')
		expect(() => evaluateInternal(invalid.structure, {}))
			.toThrow('invariant')
	})
})
