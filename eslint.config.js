// @ts-check
import deviltea from '@deviltea/eslint-config'

export default deviltea({
	ignores: [
		'**/dist/**',
		'packages/verdifold/reports/mutation/**',
		'**/.vitepress/cache/**',
		'**/.vitepress/dist/**',
		'packages/spec-tool/docs/**/*.md/**',
		// Frozen third-party spike evidence; kept byte-for-byte as recorded.
		'research/specdesk-lifecycle-spike/**',
	],
}, {
	files: ['packages/**/package.json'],
	rules: {
		'pnpm/json-enforce-catalog': 'off',
	},
})
