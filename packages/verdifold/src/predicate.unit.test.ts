import type { Expression, Literal, Predicate } from './types'
import { describe, expect, it } from 'vitest'
import { evaluatePredicate } from './predicate'

const integer = (value: string): Literal => ({ type: 'integer', value })
const bool = (value: boolean): Literal => ({ type: 'boolean', value })
function resolve(expression: Expression): Literal {
	if ('type' in expression)
		return expression
	throw new Error('unexpected demand')
}
const yes: Predicate = { op: 'eq', args: [bool(true), bool(true)] }
const no: Predicate = { op: 'eq', args: [bool(true), bool(false)] }
const poison: Predicate = { op: 'eq', args: [{ binding: 'poison' }, bool(true)] }

describe('predicate semantics', () => {
	it.each([
		['eq', false, true, false],
		['neq', true, false, true],
		['gt', false, false, true],
		['gte', false, true, true],
		['lt', true, false, false],
		['lte', true, true, false],
	] as const)('%s truth table', (op, less, equal, greater) => {
		expect(evaluatePredicate({ op, args: [integer('1'), integer('2')] }, resolve))
			.toBe(less)
		expect(evaluatePredicate({ op, args: [integer('2'), integer('2')] }, resolve))
			.toBe(equal)
		expect(evaluatePredicate({ op, args: [integer('3'), integer('2')] }, resolve))
			.toBe(greater)
	})
	it('short-circuits in declared order', () => {
		expect(evaluatePredicate({ op: 'all', args: [yes, no, poison] }, resolve))
			.toBe(false)
		expect(evaluatePredicate({ op: 'any', args: [no, yes, poison] }, resolve))
			.toBe(true)
		expect(() => evaluatePredicate({ op: 'all', args: [yes, poison, no] }, resolve))
			.toThrow('unexpected demand')
		expect(() => evaluatePredicate({ op: 'any', args: [no, poison, yes] }, resolve))
			.toThrow('unexpected demand')
	})
	it('handles membership, not and empty logical operators', () => {
		expect(evaluatePredicate({ op: 'all', args: [] }, resolve))
			.toBe(true)
		expect(evaluatePredicate({ op: 'any', args: [] }, resolve))
			.toBe(false)
		expect(evaluatePredicate({ op: 'not', args: [yes] }, resolve))
			.toBe(false)
		expect(evaluatePredicate({ op: 'not', args: [no] }, resolve))
			.toBe(true)
		expect(evaluatePredicate({ op: 'in', args: [integer('2'), [integer('1'), integer('2'), { binding: 'poison' }]] }, resolve))
			.toBe(true)
		expect(evaluatePredicate({ op: 'in', args: [integer('2'), [integer('1')]] }, resolve))
			.toBe(false)
		expect(evaluatePredicate({ op: 'in', args: [integer('2'), []] }, resolve))
			.toBe(false)
	})
	it('does not treat incompatible operands as a legal predicate', () => {
		expect(() => evaluatePredicate({ op: 'gt', args: [bool(true), bool(false)] }, resolve))
			.toThrow(TypeError)
		expect(() => evaluatePredicate({ op: 'eq', args: [integer('1'), bool(true)] }, resolve))
			.toThrow(TypeError)
	})
})
