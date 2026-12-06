import type { EffectiveCondition, ValidatedDefinition } from './index'
import type { Definition, Predicate } from './types'
import { describe, expect, it } from 'vitest'
import { orderDiscount } from '../fixtures/order-discount'
import { createDefinition, getGraph, getPaths, inspectDefinition } from './index'

const condition: Predicate = { op: 'eq', args: [{ input: 'x' }, { type: 'boolean', value: true }] }
const definition: Definition = {
	inputs: { x: { type: 'boolean' } },
	output: { type: 'boolean' },
	entry: 'branch',
	nodes: {
		branch: { kind: 'branch', cases: [{ condition, then: 'join' }, { condition, then: 'join' }], fallback: 'join' },
		join: { kind: 'result', value: { input: 'x' } },
		unused: { kind: 'result', value: { type: 'boolean', value: false } },
	},
}
function handle(source: Definition = definition) {
	const result = createDefinition(source)
	if (!result.valid)
		throw new Error(JSON.stringify(result))
	return result.data
}
function evaluateCondition(conditions: readonly EffectiveCondition[], id: number, value: boolean): boolean {
	const condition = conditions[id]!
	switch (condition.kind) {
		case 'always': return true
		case 'predicate': return value
		case 'not': return !evaluateCondition(conditions, condition.operand, value)
		case 'all': return condition.operands.every(id => evaluateCondition(conditions, id, value))
	}
}

describe('graph and structural paths', () => {
	it('projects all declared structures and does not expose mutable resolved graphs', () => {
		const validated = handle()
		const inspected = inspectDefinition(definition)
		if (inspected.status !== 'structurally-valid')
			throw new Error('Fixture invalid')
		const graph = getGraph(validated, 'control-flow')
		expect(graph)
			.toEqual({ success: true, graph: inspected.graphs.controlFlow })
		expect(getGraph(validated, 'data-dependency'))
			.toEqual({ success: true, graph: inspected.graphs.dataDependency })
		expect(getGraph(validated, 'decision-dependency'))
			.toEqual({ success: true, graph: inspected.graphs.decisionDependency })
		if (graph.success)
			(graph.graph.vertices as unknown[]).pop()
		expect(getGraph(validated, 'control-flow'))
			.toEqual({ success: true, graph: inspected.graphs.controlFlow })
	})
	it('preserves parallel edges and first-match effective conditions even when infeasible', () => {
		const report = getPaths(handle())
		expect(report.status)
			.toBe('complete')
		expect(report.paths.map(path => path.edges))
			.toEqual([
				[['entry'], ['nodes', 'branch', 'cases', 0, 'then']],
				[['entry'], ['nodes', 'branch', 'cases', 1, 'then']],
				[['entry'], ['nodes', 'branch', 'fallback']],
			])
		expect(report.paths.every(path => JSON.stringify(path.nodes) === JSON.stringify([['nodes', 'branch'], ['nodes', 'join']])))
			.toBe(true)
		expect(report.paths.map(path => evaluateCondition(report.conditions, path.condition, true)))
			.toEqual([true, false, false])
		expect(report.paths.map(path => evaluateCondition(report.conditions, path.condition, false)))
			.toEqual([false, false, true])
		expect(report.paths[0]!.result)
			.toEqual({ input: 'x' })
	})
	it('enumerates a declaration independently, never flattens calls', () => {
		const validated = handle(orderDiscount)
		const nested = getPaths(validated, { scope: ['defs', 'eligible'] })
		expect(nested)
			.toMatchObject({ status: 'complete', scope: ['defs', 'eligible'], paths: [{ nodes: [['defs', 'eligible', 'nodes', 'return']], edges: [['defs', 'eligible', 'entry']] }] })
		expect(getPaths(validated).paths)
			.toHaveLength(2)
	})
	it('distinguishes incomplete from exact limit and malformed queries', () => {
		const validated = handle()
		expect(getPaths(validated, { maxPaths: 3 }).status)
			.toBe('complete')
		expect(getPaths(validated, { maxPaths: 2 }))
			.toMatchObject({ status: 'incomplete', paths: [{}, {}], diagnostics: [{ code: 'PATH_LIMIT' }] })
		expect(getPaths(validated, { maxPaths: 0 }).paths)
			.toEqual([])
		expect(getPaths(validated, { maxPaths: -1 }).status)
			.toBe('invalid')
		expect(getPaths(validated, { scope: ['missing'] }).status)
			.toBe('invalid')
		expect(getGraph(validated, 'bad' as never))
			.toMatchObject({ success: false, diagnostics: [{ code: 'QUERY_INVALID' }] })
		expect(getPaths({} as ValidatedDefinition).status)
			.toBe('invalid')
		expect(getGraph({} as ValidatedDefinition, 'control-flow').success)
			.toBe(false)
	})
})

describe('public path option validation', () => {
	it('rejects null, non-record options and runtime-invalid fields instead of treating them as defaults', () => {
		const validated = handle()
		for (const options of [null, false, [], { scope: null }, { maxPaths: null }, { maxPaths: 1.5 }, { maxPaths: Number.NaN }, { scope: ['defs', -1] }]) {
			expect(getPaths(validated, options as never))
				.toMatchObject({ status: 'invalid', paths: [], diagnostics: [{ code: 'QUERY_INVALID' }] })
		}
	})
})

describe('path query diagnostics and work limits', () => {
	it('reports complete, nonempty diagnostics for invalid scope and budget values', () => {
		const validated = handle()
		for (const options of [{ scope: 'bad' }, { scope: [0.5] }, { scope: [Infinity] }, { scope: [null] }, { maxPaths: -1 }, { scope: ['defs', 'none'] }]) {
			const report = getPaths(validated, options as never)
			expect(report)
				.toMatchObject({ status: 'invalid', paths: [], conditions: [], scope: [], diagnostics: [{ severity: 'error', code: 'QUERY_INVALID', path: [] }] })
			expect(report.diagnostics[0]!.message.length)
				.toBeGreaterThan(0)
		}
		const limited = getPaths(validated, { maxPaths: 0 })
		expect(limited)
			.toMatchObject({ status: 'incomplete', paths: [], diagnostics: [{ code: 'PATH_LIMIT', severity: 'error', path: [] }] })
		expect(limited.diagnostics[0]!.message.length)
			.toBeGreaterThan(0)
	})
	it('bounds exponential structural path enumeration even with a large requested path count', () => {
		const nodes: Record<string, Definition['nodes'][string]> = {}
		for (let index = 0; index < 150; index++)
			nodes[String(index)] = { kind: 'branch', cases: [{ condition, then: String(index + 1) }], fallback: String(index + 1) }
		nodes['150'] = { kind: 'result', value: { input: 'x' } }
		const report = getPaths(handle({ ...definition, entry: '0', nodes }), { maxPaths: 100_000 })
		expect(report.status)
			.toBe('incomplete')
		expect(report.paths.length)
			.toBeGreaterThan(0)
		expect(report.paths.length)
			.toBeLessThan(100_000)
		expect(report.diagnostics)
			.toMatchObject([{ code: 'PATH_LIMIT' }])
		expect(report.paths[0]!.nodes)
			.toHaveLength(151)
	})
})
