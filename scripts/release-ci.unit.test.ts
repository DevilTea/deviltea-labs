import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { classifyVersionChange, findVerifiedMainRun, isForwardStableVersion } from './release-ci'

const directories: string[] = []
const manifest = (version: string) => `{\n\t"name": "@deviltea/merifold",\n\t"version": "${version}",\n\t"type": "module"\n}\n`

function repo() {
	const cwd = mkdtempSync(join(tmpdir(), 'release-ci-'))
	directories.push(cwd)
	const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
		.trim()
	git('init', '-q')
	git('config', 'user.name', 'Release Test')
	git('config', 'user.email', 'test@example.test')
	git('config', 'core.filemode', 'true')
	const path = join(cwd, 'packages/merifold/package.json')
	mkdirSync(join(cwd, 'packages/merifold'), { recursive: true })
	writeFileSync(path, manifest('0.0.5'))
	writeFileSync(join(cwd, 'pnpm-lock.yaml'), 'baseline\n')
	const commit = () => {
		git('add', '.')
		git('commit', '-qm', 'fixture')
		return git('rev-parse', 'HEAD')
	}
	const base = commit()
	return { cwd, path, base, commit }
}

afterEach(() => {
	for (const path of directories.splice(0))
		rmSync(path, { recursive: true, force: true })
})

describe('release change classification', () => {
	it('accepts an exact version-only change for a known package', () => {
		const r = repo()
		writeFileSync(r.path, manifest('0.1.0'))
		expect(classifyVersionChange(r.base, r.commit(), r.cwd))
			.toEqual({ id: 'merifold', before: '0.0.5', after: '0.1.0' })
	})

	it.each(['dependency', 'formatting', 'mode', 'lockfile', 'unknown', 'duplicate', 'source', 'downgrade', 'prerelease'])('requires full CI for %s changes', (kind) => {
		const r = repo()
		writeFileSync(r.path, manifest(kind === 'downgrade' ? '0.0.4' : kind === 'prerelease' ? '0.1.0-rc.1' : '0.1.0'))
		switch (kind) {
			case 'dependency':
				writeFileSync(r.path, manifest('0.1.0')
					.replace('"type": "module"', '"dependencies": {"vue":"3.5.0"}, "type": "module"'))
				break
			case 'formatting':
				writeFileSync(r.path, manifest('0.1.0')
					.replaceAll('\t', '  '))
				break
			case 'mode':
				chmodSync(r.path, 0o755)
				break
			case 'lockfile':
				writeFileSync(join(r.cwd, 'pnpm-lock.yaml'), 'changed\n')
				break
			case 'unknown':
				writeFileSync(r.path, manifest('0.1.0')
					.replace('@deviltea/merifold', '@deviltea/other'))
				break
			case 'duplicate':
				writeFileSync(r.path, manifest('0.1.0')
					.replace('"version": "0.1.0",', '"version": "0.0.5",\n\t"version": "0.1.0",'))
				break
			case 'source':
				writeFileSync(join(r.cwd, 'packages/merifold/index.ts'), 'export const changed = true\n')
				break
		}
		expect(classifyVersionChange(r.base, r.commit(), r.cwd))
			.toBeUndefined()
	})

	it('requires a forward stable version and exact commit IDs', () => {
		expect(isForwardStableVersion('1.9.9', '2.0.0'))
			.toBe(true)
		expect(isForwardStableVersion('1.0.0', '1.0.0'))
			.toBe(false)
		expect(isForwardStableVersion('1.0.0', '0.99.99'))
			.toBe(false)
		expect(isForwardStableVersion('1.0.0', '1.01.0'))
			.toBe(false)
		expect(classifyVersionChange('main', 'HEAD'))
			.toBeUndefined()
	})
})

describe('main CI evidence', () => {
	const commit = 'a'.repeat(40)
	const run = {
		id: 1,
		head_sha: commit,
		head_branch: 'main',
		event: 'push',
		status: 'completed',
		conclusion: 'success',
		head_repository: { full_name: 'DevilTea/deviltea-labs' },
		path: '.github/workflows/ci.yml',
	}
	it('requires successful evidence for the exact main push commit and workflow', () => {
		expect(findVerifiedMainRun([run], commit))
			.toBe(1)
		for (const invalid of [
			{ head_sha: 'b'.repeat(40) },
			{ head_branch: 'release/example' },
			{ event: 'pull_request' },
			{ event: 'workflow_dispatch' },
			{ head_repository: { full_name: 'other/deviltea-labs' } },
			{ path: '.github/workflows/publish.yml' },
			{ status: 'in_progress' },
			{ conclusion: 'failure' },
		]) {
			expect(findVerifiedMainRun([{ ...run, ...invalid }], commit))
				.toBeUndefined()
		}
		expect(findVerifiedMainRun([], commit))
			.toBeUndefined()
	})

	it('does not reuse an older success when the newest matching run failed', () => {
		expect(findVerifiedMainRun([run, { ...run, id: 2, conclusion: 'failure' }], commit))
			.toBeUndefined()
		expect(findVerifiedMainRun([run, { ...run, id: 2 }], commit))
			.toBe(2)
	})
})
