import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const core = resolve(root, 'packages/tiny-state-machine/core')
const adapter = resolve(root, 'packages/tiny-state-machine/vue')
const work = mkdtempSync(join(tmpdir(), 'deviltea-fsm-consumer-'))

function json(path) {
	return JSON.parse(readFileSync(path, 'utf8'))
}

function run(command, args, cwd) {
	execFileSync(command, args, {
		cwd,
		stdio: 'inherit',
		timeout: 120_000,
	})
}

function pack(directory, destination) {
	mkdirSync(destination)
	run('pnpm', ['pack', '--pack-destination', destination], directory)
	const files = readdirSync(destination)
		.filter(name => name.endsWith('.tgz'))
	assert.equal(files.length, 1)
	return join(destination, files[0])
}

try {
	const coreTar = pack(core, join(work, 'core'))
	const vueTar = pack(adapter, join(work, 'vue'))
	run(process.execPath, [join(root, 'scripts/verify-fsm-tarballs.mjs'), coreTar, vueTar], root)
	const consumer = join(work, 'consumer')
	mkdirSync(consumer)
	const vueVersion = json(join(adapter, 'node_modules/vue/package.json')).version
	const ajvVersion = json(join(core, 'node_modules/ajv/package.json')).version
	writeFileSync(join(consumer, 'package.json'), JSON.stringify({
		name: 'fsm-consumer',
		version: '0.0.0',
		private: true,
		type: 'module',
		packageManager: json(join(root, 'package.json')).packageManager,
		dependencies: {
			'@deviltea/tiny-state-machine': `file:../core/${readdirSync(join(work, 'core'))[0]}`,
			'@deviltea/tiny-state-machine-vue': `file:../vue/${readdirSync(join(work, 'vue'))[0]}`,
			'vue': vueVersion,
			'ajv': ajvVersion,
		},
	}, null, 2))
	// Pin direct dependencies to the installed workspace versions and retain
	// the repository's supply-chain policy in this isolated consumer.
	writeFileSync(join(consumer, 'pnpm-workspace.yaml'), readFileSync(join(root, 'pnpm-workspace.yaml')))
	writeFileSync(join(consumer, '.npmrc'), readFileSync(join(root, '.npmrc')))
	const store = dirname(execFileSync('pnpm', ['store', 'path'], { cwd: root, encoding: 'utf8' })
		.trim())
	run('pnpm', ['install', '--prefer-offline', '--store-dir', store, '--ignore-scripts', '--strict-peer-dependencies'], consumer)
	for (const [name, directory] of [['@deviltea/tiny-state-machine', core], ['@deviltea/tiny-state-machine-vue', adapter]]) {
		const installed = join(consumer, 'node_modules', name)
		const manifest = json(join(installed, 'package.json'))
		assert.deepEqual(manifest.exports, json(join(directory, 'package.json')).exports)
		assert.equal(manifest.type, 'module')
		assert.equal(manifest.version, json(join(directory, 'package.json')).version)
		assert.equal(existsSync(join(installed, 'src')), false)
		assert.equal(existsSync(join(installed, 'dist/index.mjs')), true)
		assert.equal(existsSync(join(installed, 'dist/index.d.mts')), true)
		assert.deepEqual(manifest.dependencies ?? {}, {})
	}
	const installedCore = join(consumer, 'node_modules/@deviltea/tiny-state-machine')
	assert.deepEqual(json(join(installedCore, 'schema.json')), json(join(core, 'schema.json')))
	writeFileSync(join(consumer, 'tsconfig.json'), JSON.stringify({
		compilerOptions: {
			module: 'NodeNext',
			target: 'ES2022',
			lib: ['ES2022', 'DOM'],
			strict: true,
			noUncheckedIndexedAccess: true,
			exactOptionalPropertyTypes: true,
			noEmit: true,
			types: [],
		},
		include: ['types.mts'],
	}, null, 2))
	writeFileSync(join(consumer, 'types.mts'), readFileSync(join(root, 'scripts/fixtures/fsm-consumer-types.mts')))
	writeFileSync(join(consumer, 'runtime.mjs'), readFileSync(join(root, 'scripts/fixtures/fsm-consumer-runtime.mjs')))
	run('pnpm', ['exec', 'tsc', '--project', join(consumer, 'tsconfig.json')], root)
	run(process.execPath, [join(consumer, 'runtime.mjs')], consumer)
	console.log('Packed FSM Core/Vue ESM, schema, types, peers and runtime contracts passed.')
}
finally {
	rmSync(work, { recursive: true, force: true })
}
