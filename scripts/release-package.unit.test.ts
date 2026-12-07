import { describe, expect, it } from 'vitest'
import { assertReleaseTagAllowed, packageEntry, packageIds, packageTag, packageVersion, verifyTag } from './release-package'

describe('release package policy', () => {
	it('keeps the Spec Tool 0.0.1 bootstrap untagged', () => {
		expect(() => assertReleaseTagAllowed('spec-tool', '0.0.1'))
			.toThrow('spec-tool@0.0.1 is the manual, untagged bootstrap release')
		expect(() => verifyTag('spec-tool@0.0.1'))
			.toThrow()
	})

	it('accepts the current Spec Tool version after the bootstrap', () => {
		const version = packageVersion('spec-tool')
		if (version === '0.0.1') {
			expect(() => packageTag('spec-tool'))
				.toThrow('spec-tool@0.0.1 is the manual, untagged bootstrap release')
		}
		else {
			expect(packageTag('spec-tool'))
				.toBe(`spec-tool@${version}`)
			expect(verifyTag(`spec-tool@${version}`))
				.toBe('spec-tool')
		}
	})

	it('allows normal tagged releases', () => {
		expect(() => assertReleaseTagAllowed('spec-tool', '0.0.2'))
			.not.toThrow()
		expect(() => assertReleaseTagAllowed('eslint-config', '9.0.1'))
			.not.toThrow()
	})
})

describe('release identifiers', () => {
	it('rejects packages that moved out of this repository', () => {
		for (const id of ['merifold', 'verdifold', 'tiny-state-machine', 'tiny-state-machine-vue', 'constructor']) {
			expect(packageIds)
				.not
				.toContain(id)
			expect(() => packageEntry(id))
				.toThrow('Unknown release package')
		}
		expect(() => verifyTag('merifold@0.3.0'))
			.toThrow('Unknown release package')
	})
	it('checks the actual manifest and release tag', () => {
		expect(packageEntry('eslint-config'))
			.toEqual({ directory: 'packages/eslint-config', name: '@deviltea/eslint-config' })
		expect(verifyTag(packageTag('eslint-config')))
			.toBe('eslint-config')
		expect(() => verifyTag('eslint-config@0.0.0'))
			.toThrow('does not match')
	})
})
