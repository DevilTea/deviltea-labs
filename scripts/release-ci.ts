import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { assertReleaseTagAllowed, packageEntry, packageIds, workspaceRoot } from './release-package.ts'

const stableVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/
const sha = /^[0-9a-f]{40}$/
const repository = 'DevilTea/deviltea-labs'

function git(args: string[], cwd: string) {
	return execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 15_000 })
}

export function isForwardStableVersion(before: string, after: string) {
	if (!stableVersion.test(before) || !stableVersion.test(after))
		return false
	const oldParts = before.split('.')
		.map(BigInt)
	const newParts = after.split('.')
		.map(BigInt)
	for (let i = 0; i < 3; i++) {
		if (oldParts[i] !== newParts[i])
			return newParts[i]! > oldParts[i]!
	}
	return false
}

// Compare actual bytes, not branch names, commit subjects or JSON values alone.
// A formatting, mode, dependency, lockfile or other edit invalidates reuse.
export function classifyVersionChange(before: string, after: string, cwd = workspaceRoot) {
	if (!sha.test(before) || !sha.test(after))
		return undefined
	git(['merge-base', '--is-ancestor', before, after], cwd)
	const raw = git(['diff', '--raw', '--no-renames', '--no-abbrev', before, after, '--'], cwd)
	const match = /^:100644 100644 [0-9a-f]{40} [0-9a-f]{40} M\t([^\n]+)\n$/.exec(raw)
	if (!match)
		return undefined
	const id = packageIds.find(id => `${packageEntry(id).directory}/package.json` === match[1])
	if (!id)
		return undefined
	const path = match[1]!
	const oldText = git(['show', `${before}:${path}`], cwd)
	const newText = git(['show', `${after}:${path}`], cwd)
	const oldManifest = JSON.parse(oldText)
	const newManifest = JSON.parse(newText)
	if (oldManifest.name !== packageEntry(id).name || newManifest.name !== oldManifest.name
		|| typeof oldManifest.version !== 'string' || typeof newManifest.version !== 'string'
		|| !isForwardStableVersion(oldManifest.version, newManifest.version)) {
		return undefined
	}
	assertReleaseTagAllowed(id, newManifest.version)
	const versionLine = /^(\s*"version"\s*:\s*)"([^"]+)"(,?[ \t]*)$/gm
	const lines = [...oldText.matchAll(versionLine)]
	if (lines.length !== 1 || lines[0]![2] !== oldManifest.version)
		return undefined
	const expected = oldText.replace(versionLine, (_, prefix, _value, suffix) => `${prefix}"${newManifest.version}"${suffix}`)
	if (expected !== newText)
		return undefined
	return { id, before: oldManifest.version as string, after: newManifest.version as string }
}

interface WorkflowRun {
	id: number
	head_sha: string
	head_branch: string
	event: string
	status: string
	conclusion: string | null
	head_repository?: { full_name: string }
	path: string
}

export function findVerifiedMainRun(runs: WorkflowRun[], commit: string) {
	const latest = runs.filter(run => run.head_sha === commit
		&& run.head_branch === 'main'
		&& run.event === 'push'
		&& run.head_repository?.full_name.toLowerCase() === repository.toLowerCase()
		&& run.path === '.github/workflows/ci.yml')
		.sort((a, b) => b.id - a.id)[0]
	return latest?.status === 'completed' && latest.conclusion === 'success' ? latest.id : undefined
}

export function verifyMainCI(commit: string) {
	if (!sha.test(commit))
		throw new Error('Expected an exact commit SHA.')
	const result = execFileSync('gh', ['api', `repos/${repository}/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${commit}&per_page=100`], {
		encoding: 'utf8',
		timeout: 30_000,
	})
	const run = findVerifiedMainRun(JSON.parse(result).workflow_runs, commit)
	if (!run)
		throw new Error(`No successful main CI for ${commit}.`)
	return run
}

function main() {
	const [command, before, after] = process.argv.slice(2)
	if (command === 'verify-main') {
		console.log(`Verified main CI run ${verifyMainCI(before ?? '')} for ${before}.`)
		return
	}
	if (command !== 'classify' || !process.env.GITHUB_OUTPUT)
		throw new Error('Usage: release-ci.ts classify <base> <head> | verify-main <commit>')
	let releaseOnly = false
	try {
		const change = classifyVersionChange(before ?? '', after ?? '')
		if (change) {
			const run = verifyMainCI(before!)
			console.log(`Verified version-only change: ${change.id} ${change.before} -> ${change.after}, base CI ${run}.`)
			releaseOnly = true
		}
	}
	catch (error) {
		console.log('Full CI required:', error instanceof Error ? error.message : error)
	}
	appendFileSync(process.env.GITHUB_OUTPUT, `release_only=${releaseOnly}\n`)
}

const entrypoint = process.argv[1]
if (entrypoint != null && resolve(entrypoint) === fileURLToPath(import.meta.url))
	main()
