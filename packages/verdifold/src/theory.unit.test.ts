import type { FiniteEdge, FiniteValue } from './finite-theory'
import type { NumericNode, OrderEdge } from './numeric-theory'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { solveFinite } from './finite-theory'
import { solveNumeric } from './numeric-theory'
import { Budget, SolverLimit } from './solver-types'

describe('numeric theory boundaries', () => {
	it('preserves fixed integer and decimal anchors with valid canonical witness representation', () => {
		const nodes: NumericNode[] = [
			{ constant: { type: 'number', value: '-10.2000' }, membership: 'noninteger' },
			{ constant: { type: 'integer', value: '-3' }, membership: 'integer' },
			{ constant: { type: 'number', value: '-0.000' }, membership: 'integer' },
			{ constant: { type: 'number', value: '0.0001250' }, membership: 'any' },
			{ constant: { type: 'number', value: '1.200000' }, membership: 'any' },
		]
		const edges: OrderEdge[] = nodes.slice(1)
			.map((_, index) => ({ from: index, to: index + 1, strict: true }))
		expect(solveNumeric(nodes, edges, new Budget(10_000)))
			.toEqual([
				{ type: 'number', value: '-10.2' },
				{ type: 'integer', value: '-3' },
				{ type: 'integer', value: '0' },
				{ type: 'number', value: '0.000125' },
				{ type: 'number', value: '1.2' },
			])
	})
	it('respects non-strict equal anchors and integer boundaries at negative offsets', () => {
		const nodes: NumericNode[] = [
			{ constant: { type: 'number', value: '-2.1' }, membership: 'any' },
			{ membership: 'integer' },
			{ constant: { type: 'integer', value: '-2' }, membership: 'any' },
		]
		expect(solveNumeric(nodes, [{ from: 0, to: 1, strict: true }, { from: 1, to: 2, strict: false }], new Budget(10_000))?.[1])
			.toEqual({ type: 'integer', value: '-2' })
		expect(solveNumeric(nodes, [{ from: 0, to: 1, strict: true }, { from: 1, to: 2, strict: true }], new Budget(10_000)))
			.toBeUndefined()
		expect(solveNumeric([{ membership: 'integer' }, { membership: 'noninteger' }], [{ from: 0, to: 1, strict: false }, { from: 1, to: 0, strict: false }], new Budget(10_000)))
			.toBeUndefined()
	})
})
describe('finite theory boundaries', () => {
	it('checks domain intersections and inequalities against an independent exhaustive oracle', () => {
		const values = ['a', 'b', 'c'] as const
		const domains = fc.array(fc.subarray([...values]), { minLength: 4, maxLength: 4 })
		const edge = fc.record({ left: fc.integer({ min: 0, max: 3 }), right: fc.integer({ min: 0, max: 3 }), equal: fc.boolean() })
		fc.assert(fc.property(domains, fc.array(edge, { maxLength: 10 }), (nodes, edges) => {
			function accepts(assignment: readonly FiniteValue[], edge: FiniteEdge): boolean {
				return (assignment[edge.left] === assignment[edge.right]) === edge.equal
			}
			const oracle = nodes[0]!.flatMap(a => nodes[1]!.flatMap(b => nodes[2]!.flatMap(c => nodes[3]!.map(d => [a, b, c, d]))))
				.some(assignment => edges.every(edge => accepts(assignment, edge)))
			const result = solveFinite(nodes, edges, new Budget(10_000))
			expect(result !== undefined)
				.toBe(oracle)
			if (result) {
				expect(result)
					.toHaveLength(nodes.length)
				expect(result.every((value, index) => nodes[index]!.includes(value)))
					.toBe(true)
				expect(edges.every(edge => accepts(result, edge)))
					.toBe(true)
			}
		}), { numRuns: 500, seed: 20261206 })
	})
	it('distinguishes empty domains from an empty conjunction and supports mixed finite values', () => {
		expect(solveFinite([], [], new Budget(10_000)))
			.toEqual([])
		expect(solveFinite([[]], [], new Budget(10_000)))
			.toBeUndefined()
		expect(solveFinite([[false, true], ['a']], [{ left: 0, right: 1, equal: true }], new Budget(10_000)))
			.toBeUndefined()
		expect(solveFinite([[false, true], ['a']], [{ left: 0, right: 1, equal: false }], new Budget(10_000)))
			.toEqual([false, 'a'])
	})
})
describe('resource accounting', () => {
	it('allows using exactly the budget but fails closed on the next positive charge', () => {
		const budget = new Budget(3)
		budget.tick(2)
		budget.tick()
		budget.tick(0)
		expect(() => budget.tick())
			.toThrow(SolverLimit)
		expect(() => new Budget(0)
			.tick(1))
			.toThrow('Solver work limit exceeded')
	})
	it('charges for exact decimal precision and finite domain traversal before producing a witness', () => {
		const large = { type: 'number', value: `0.${'0'.repeat(10_000)}1` } as const
		expect(() => solveNumeric([{ membership: 'any', constant: large }], [], new Budget(100)))
			.toThrow(SolverLimit)
		expect(() => solveFinite([Array.from({ length: 100 }, (_, i) => String(i))], [], new Budget(10)))
			.toThrow(SolverLimit)
	})
})
