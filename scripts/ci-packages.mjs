import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { packageEntry, packageIds, workspaceRoot } from './release-package.ts'

const args = process.argv.slice(2)
assert(args.length === 0 || (args.length === 1 && args[0] === '--latest'), 'Usage: ci-packages.mjs [--latest]')
const latest = args.includes('--latest')
const work = mkdtempSync(join(tmpdir(), 'ci-packages-'))

function run(command, args, cwd = workspaceRoot, env = {}) {
	execFileSync(command, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit', timeout: 240_000 })
}

// All publishable packages have already been built by the caller. Pack each
// once and use exactly that tarball for all of its independent consumers.
try {
	for (const id of packageIds) {
		const directory = join(workspaceRoot, packageEntry(id).directory)
		const destination = join(work, id)
		mkdirSync(destination)
		run('pnpm', ['pack', '--pack-destination', destination], directory)
		const files = readdirSync(destination)
			.filter(file => file.endsWith('.tgz'))
		assert.equal(files.length, 1, `Expected exactly one tarball for ${id}`)
		const tarball = join(destination, files[0])
		run(process.execPath, ['scripts/verify-release-tarball.mjs', id, tarball])
		if (id === 'spec-tool') {
			for (const name of ['v1-process-race', 'v1-resource-smoke', 'v1-contract-smoke', 'v1-lifecycle-smoke'])
				run(process.execPath, [`test/${name}.mjs`], directory)
			if (process.env.CI_SPEC_TARBALL_DIR) {
				const output = resolve(process.env.CI_SPEC_TARBALL_DIR)
				mkdirSync(output, { recursive: true })
				copyFileSync(tarball, join(output, files[0]))
			}
		}
		if (latest && id === 'eslint-config') {
			run(process.execPath, ['test/package-smoke.mjs'], directory, {
				ESLINT_SMOKE_TARBALL: tarball,
				ESLINT_VERSION: '^10.4.0',
				TYPESCRIPT_VERSION: '6',
			})
		}
		if (latest && id === 'tsconfig') {
			run(process.execPath, ['scripts/test-contracts.mjs', '--typescript', '6'], directory, {
				TSCONFIG_SMOKE_TARBALL: tarball,
			})
		}
	}
}
finally {
	rmSync(work, { recursive: true, force: true })
}
