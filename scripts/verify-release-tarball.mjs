import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { packageEntry, packageVersion, workspaceRoot } from './release-package.ts'

const [id, path, ...extra] = process.argv.slice(2)
assert(id && path && extra.length === 0, 'Expected package ID and exact tarball path.')
const tarball = resolve(path)
const entry = packageEntry(id)
const directory = join(workspaceRoot, entry.directory)

function json(path) {
	return JSON.parse(readFileSync(path, 'utf8'))
}

function run(command, args, cwd = workspaceRoot, env = {}) {
	execFileSync(command, args, {
		cwd,
		env: { ...process.env, ...env },
		stdio: 'inherit',
		timeout: 240_000,
	})
}

const packed = JSON.parse(execFileSync('tar', ['-xOf', tarball, 'package/package.json'], { encoding: 'utf8' }))
assert.equal(packed.name, entry.name)
assert.equal(packed.version, packageVersion(id))
assert.deepEqual(packed.exports, json(join(directory, 'package.json')).exports)
run('pnpm', ['exec', 'publint', 'run', tarball])

// Existing consumer contracts can consume the exact artifact that will be published.
switch (id) {
	case 'merifold':
		run(process.execPath, ['scripts/test-fsm-package.mjs'], workspaceRoot, { MERIFOLD_SMOKE_TARBALL: tarball })
		break
	case 'verdifold':
		run(process.execPath, ['tests/package-smoke.mjs'], directory, { VERDIFOLD_SMOKE_TARBALL: tarball })
		break
	case 'spec-tool':
		run(process.execPath, ['test/package-smoke.mjs'], directory, { SPEC_SMOKE_TARBALL: tarball })
		break
	case 'eslint-config':
		run(process.execPath, ['test/package-smoke.mjs'], directory, { ESLINT_SMOKE_TARBALL: tarball })
		break
	case 'tsconfig':
		run(process.execPath, ['scripts/test-contracts.mjs', '--typescript', '6.0.2'], directory, { TSCONFIG_SMOKE_TARBALL: tarball })
		break
	case 'vue-router-middleware':
	case 'vue-temp-var': {
		const work = mkdtempSync(join(tmpdir(), 'release-vue-consumer-'))
		try {
			const dependencies = {
				[entry.name]: 'file:./release.tgz',
				vue: json(join(directory, 'node_modules/vue/package.json')).version,
			}
			if (id === 'vue-router-middleware')
				dependencies['vue-router'] = json(join(directory, 'node_modules/vue-router/package.json')).version
			copyFileSync(tarball, join(work, 'release.tgz'))
			copyFileSync(join(workspaceRoot, 'pnpm-workspace.yaml'), join(work, 'pnpm-workspace.yaml'))
			copyFileSync(join(workspaceRoot, '.npmrc'), join(work, '.npmrc'))
			writeFileSync(join(work, 'package.json'), JSON.stringify({
				name: 'release-vue-consumer',
				private: true,
				type: 'module',
				packageManager: json(join(workspaceRoot, 'package.json')).packageManager,
				dependencies,
			}))
			run('pnpm', ['install', '--prefer-offline', '--strict-peer-dependencies', '--ignore-scripts'], work)
			const installed = json(join(work, 'node_modules', entry.name, 'package.json'))
			assert.equal(installed.version, packed.version)
			const smoke = id === 'vue-router-middleware'
				? 'import { handleMiddlewares } from \'@deviltea/vue-router-middleware\'; assert.equal(typeof handleMiddlewares, \'function\');'
				: 'import TempVar from \'vue-temp-var\'; assert.equal(typeof TempVar.setup, \'function\');'
			writeFileSync(join(work, 'smoke.mjs'), `import assert from 'node:assert/strict'; ${smoke}\n`)
			run(process.execPath, ['smoke.mjs'], work)
		}
		finally {
			rmSync(work, { recursive: true, force: true })
		}
		break
	}
	default:
		throw new Error(`No packed consumer validation for ${id}.`)
}
console.log(`Verified exact release tarball for ${packed.name}@${packed.version}.`)
