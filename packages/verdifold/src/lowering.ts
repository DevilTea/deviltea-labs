import type { Formula, Term } from './solver-types'
import type { ResolvedStructure } from './structure'
import type { Expression, OutputDomain, Predicate, ScalarDomain } from './types'
import { belongs } from './runtime-values'
import { Budget } from './solver-types'

type Scope = ResolvedStructure['root']
type Value = Term | { fields: ReadonlyMap<string, Term> }
interface Symbolic { value: Value, defined: Formula }
interface Truth { yes: Formula, no: Formula }
interface Invocation { contract: Truth, body: Symbolic }

export function not(arg: Formula): Formula {
	return typeof arg === 'boolean' ? !arg : arg.op === 'not' ? arg.arg : { op: 'not', arg }
}
function junction(op: 'and' | 'or', args: readonly Formula[]): Formula {
	const identity = op === 'and'
	const unique = [...new Set(args.filter(arg => arg !== identity))]
	if (unique.includes(!identity))
		return !identity
	if (unique.some(arg => typeof arg !== 'boolean' && arg.op === 'not' && unique.includes(arg.arg)))
		return !identity
	return unique.length === 0 ? identity : unique.length === 1 ? unique[0]! : { op, args: unique }
}
export const and = (...args: Formula[]): Formula => junction('and', args)
export const or = (...args: Formula[]): Formula => junction('or', args)
const eq = (left: Term, right: Term): Formula => left === right ? true : { op: 'eq', left, right }
function scalar(value: Value): Term {
	if ('fields' in value)
		throw new Error('Lowering invariant: expected scalar')
	return value
}
function fields(value: Value): ReadonlyMap<string, Term> {
	if (!('fields' in value))
		throw new Error('Lowering invariant: expected record')
	return value.fields
}
function pair(defined: Formula, atom: Formula): Truth {
	return { yes: and(defined, atom), no: and(defined, not(atom)) }
}
function sequence(items: Iterable<Truth>, all: boolean): Truth {
	let remaining: Formula = true
	let selected: Formula = false
	for (const item of items) {
		selected = or(selected, and(remaining, all ? item.no : item.yes))
		remaining = and(remaining, all ? item.yes : item.no)
		if (remaining === false)
			break
	}
	return all ? { yes: remaining, no: selected } : { yes: selected, no: remaining }
}
function member(value: Value, domain: OutputDomain): Formula {
	if (domain.type === 'record') {
		return and(...Object.entries(domain.fields)
			.map(([name, type]) => member(fields(value)
				.get(name)!, type)))
	}
	const term = scalar(value)
	if (!('variable' in term))
		return belongs(term, domain)
	if (domain.type === 'integer')
		return { op: 'integral', term }
	if (domain.type === 'enum')
		return { op: 'member', term, values: domain.values }
	return true
}
function equalValue(left: Value, right: Value): Formula {
	return 'fields' in left
		? and(...[...left.fields].map(([name, term]) => eq(term, fields(right)
				.get(name)!)))
		: eq(left, scalar(right))
}
export interface LoweredDefinition {
	variables: readonly ScalarDomain[]
	inputNames: readonly string[]
	auxiliary: Formula
	outputRelation: Formula
	contract: Truth
	body: Symbolic
}

/** Lower one invocation per static demand, sharing lazy bindings within each invocation. */
export function lowerDefinition(structure: ResolvedStructure, maxWork = 100_000): LoweredDefinition {
	const budget = new Budget(maxWork)
	const variables: ScalarDomain[] = []
	const auxiliary: Formula[] = []
	const enumValues = new Set<string>()
	function collect(domain: OutputDomain): void {
		if (domain.type === 'enum') {
			domain.values.forEach(value => enumValues.add(value))
		}
		else if (domain.type === 'record') {
			Object.values(domain.fields)
				.forEach(collect)
		}
	}
	for (const scope of structure.scopes) {
		Object.values(scope.definition.inputs)
			.forEach(collect)
		collect(scope.definition.output)
	}
	structure.expressionTypes.forEach(collect)
	const universe = [...enumValues]
	function fresh(domain: ScalarDomain): Term {
		budget.tick()
		const variable = variables.length
		variables.push(domain)
		return { variable }
	}
	function freshOutput(domain: OutputDomain): Value {
		if (domain.type === 'record') {
			return { fields: new Map(Object.entries(domain.fields)
				.map(([name, field]) => [name, scalar(freshOutput(field))])) }
		}
		return fresh(domain.type === 'enum' ? { type: 'enum', values: universe } : domain.type === 'integer' ? { type: 'number' } : domain)
	}
	function invoke(scope: Scope, inputs: ReadonlyMap<string, Term>, relations = auxiliary): Invocation {
		budget.tick()
		const bindings = new Map<string, Symbolic>()
		const { definition } = scope
		function expression(expr: Expression): Symbolic {
			budget.tick()
			if ('type' in expr)
				return { value: expr, defined: true }
			if ('input' in expr)
				return { value: inputs.get(expr.input)!, defined: true }
			if ('binding' in expr) {
				const cached = bindings.get(expr.binding)
				if (cached)
					return cached
				const value = expression(definition.bindings![expr.binding]!)
				bindings.set(expr.binding, value)
				return value
			}
			if ('record' in expr) {
				const entries = Object.entries(expr.record)
					.map(([name, field]) => [name, expression(field)] as const)
				return { value: { fields: new Map(entries.map(([name, field]) => [name, scalar(field.value)])) }, defined: and(...entries.map(([, field]) => field.defined)) }
			}
			if ('field' in expr) {
				const base = expression(expr.of)
				return { value: fields(base.value)
					.get(expr.field)!, defined: base.defined }
			}
			if ('op' in expr) {
				const target = structure.callTargets.get(expr)!
				const args = Object.entries(expr.args)
					.map(([name, arg]) => [name, expression(arg)] as const)
				const acceptable = and(...args.map(([name, arg]) => and(arg.defined, member(arg.value, target.definition.inputs[name]!))))
				const callee = invoke(target, new Map(args.map(([name, arg]) => [name, scalar(arg.value)])))
				return { value: callee.body.value, defined: and(acceptable, callee.contract.yes, callee.body.defined) }
			}
			throw new Error('Lowering invariant: result reference outside assertion')
		}
		function* predicates(items: readonly Predicate[]): Iterable<Truth> {
			for (const item of items)
				yield predicate(item)
		}
		function predicate(pred: Predicate): Truth {
			budget.tick()
			switch (pred.op) {
				case 'all':
				case 'any': return sequence(predicates(pred.args), pred.op === 'all')
				case 'not': {
					const value = predicate(pred.args[0])
					return { yes: value.no, no: value.yes }
				}
				case 'in': {
					const subject = expression(pred.args[0])
					const alternatives = pred.args[1]
					function* candidates(): Iterable<Truth> {
						for (const candidate of alternatives) {
							const value = expression(candidate)
							yield pair(value.defined, eq(scalar(subject.value), scalar(value.value)))
						}
					}
					const result = sequence(candidates(), false)
					return { yes: and(subject.defined, result.yes), no: and(subject.defined, result.no) }
				}
				default: {
					const left = expression(pred.args[0])
					const right = expression(pred.args[1])
					const a = scalar(left.value)
					const b = scalar(right.value)
					const atom: Formula = pred.op === 'eq'
						? eq(a, b)
						: pred.op === 'neq'
							? not(eq(a, b))
							: pred.op === 'gt'
								? { op: 'lt', left: b, right: a }
								: pred.op === 'gte'
									? { op: 'lte', left: b, right: a }
									: { op: pred.op, left: a, right: b }
					return pair(and(left.defined, right.defined), atom)
				}
			}
		}
		const contract = sequence(predicates(definition.constraints ?? []), true)
		const indegree = new Map(Object.keys(definition.nodes)
			.map(name => [name, 0]))
		function targets(name: string): string[] {
			const node = definition.nodes[name]!
			return node.kind === 'branch' ? [...node.cases.map(branch => branch.then), node.fallback] : []
		}
		for (const name of indegree.keys()) {
			budget.tick()
			for (const target of targets(name))
				indegree.set(target, indegree.get(target)! + 1)
		}
		const queue = [...indegree].filter(([, count]) => count === 0)
			.map(([name]) => name)
		const reach = new Map<string, Formula>([[definition.entry, true]])
		const value = freshOutput(definition.output)
		const faults: Formula[] = []
		function route(target: string, guard: Formula): void {
			reach.set(target, or(reach.get(target) ?? false, guard))
		}
		for (let index = 0; index < queue.length; index++) {
			budget.tick()
			const name = queue[index]!
			for (const target of targets(name)) {
				const count = indegree.get(target)! - 1
				indegree.set(target, count)
				if (count === 0)
					queue.push(target)
			}
			let guard = reach.get(name) ?? false
			if (guard === false)
				continue
			const node = definition.nodes[name]!
			if (node.kind === 'result') {
				const result = expression(node.value)
				const defined = and(result.defined, member(result.value, definition.output))
				const good = and(guard, defined)
				faults.push(and(guard, not(defined)))
				relations.push(or(not(good), equalValue(value, result.value)))
			}
			else {
				for (const branch of node.cases) {
					if (guard === false)
						break
					const truth = predicate(branch.condition)
					faults.push(and(guard, not(or(truth.yes, truth.no))))
					route(branch.then, and(guard, truth.yes))
					guard = and(guard, truth.no)
				}
				route(node.fallback, guard)
			}
		}
		return { contract, body: { value, defined: not(or(...faults)) } }
	}
	const inputNames = Object.keys(structure.definition.inputs)
	const rootRelations: Formula[] = []
	const root = invoke(structure.root, new Map(inputNames.map(name => [name, fresh(structure.definition.inputs[name]!)])), rootRelations)
	return { variables, inputNames, auxiliary: and(...auxiliary), outputRelation: and(...rootRelations), ...root }
}
