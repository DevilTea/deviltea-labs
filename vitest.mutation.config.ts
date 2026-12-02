import { defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		include: ['packages/merifold/src/**/*.unit.test.ts'],
	},
})
