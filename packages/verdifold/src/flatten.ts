import type { ValidatedDefinition } from './definition'
import type { FlattenCandidateResult } from './flatten-common'
import { getStructure } from './definition'
import { finiteInputs } from './finite-inputs'
import { flattenFinite } from './flatten-finite'
import { flattenSymbolic } from './flatten-symbolic'

export type FlattenReport
	= | (Extract<FlattenCandidateResult, { status: 'complete' }> & { method: 'finite' | 'symbolic' })
		| Exclude<FlattenCandidateResult, { status: 'complete' }>
		| { status: 'invalid', reason: string }

/** Produce a separately verified call-free snapshot; never return an unproved candidate. */
export function flattenDefinition(definition: ValidatedDefinition): FlattenReport {
	const structure = getStructure(definition)
	if (!structure)
		return { status: 'invalid', reason: 'Flattening requires a validated definition' }
	if (finiteInputs(structure.definition.inputs)) {
		const finite = flattenFinite(structure, definition)
		if (finite.status === 'complete')
			return { ...finite, method: 'finite' }
		if (finite.status !== 'incomplete')
			return finite
	}
	const symbolic = flattenSymbolic(structure, definition)
	return symbolic.status === 'complete' ? { ...symbolic, method: 'symbolic' } : symbolic
}
