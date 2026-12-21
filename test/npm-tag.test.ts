/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, describe, it } from 'node:test'

const script = resolve('scripts/npm-tag.sh')
const directories: string[] = []
after(() => directories.forEach((directory) => rmSync(directory, { recursive: true, force: true })))

function git(cwd: string, ...args: string[]): string {
	return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim()
}

/** A local repository standing in for LibreSign, with one commit that is tagged and one that is not */
function contractRepository() {
	const directory = mkdtempSync(join(tmpdir(), 'sdk-npm-tag-'))
	directories.push(directory)
	const repository = join(directory, 'libresign')
	mkdirSync(repository)
	git(repository, 'init', '-q')
	git(repository, 'commit', '-q', '--allow-empty', '-m', 'tagged')
	const tagged = git(repository, 'rev-parse', 'HEAD')
	git(repository, 'tag', 'v1.0.0')
	git(repository, 'commit', '-q', '--allow-empty', '-m', 'untagged')
	const untagged = git(repository, 'rev-parse', 'HEAD')
	return { repository, tagged, untagged }
}

function run(version: string, source = { repository: 'file:///does-not-exist', commit: '0'.repeat(40) }) {
	const directory = mkdtempSync(join(tmpdir(), 'sdk-npm-tag-pkg-'))
	directories.push(directory)
	mkdirSync(join(directory, 'openapi'))
	writeFileSync(join(directory, 'package.json'), JSON.stringify({ version }))
	writeFileSync(join(directory, 'openapi', 'source.json'), JSON.stringify(source))
	return spawnSync('sh', [script], { cwd: directory, encoding: 'utf8' })
}

describe('npm dist-tag of a version', () => {
	for (const [version, tag] of [['0.0.1-alpha.0', 'alpha'], ['0.1.0-beta.3', 'beta'], ['1.0.0-rc.1', 'rc']]) {
		it(`publishes ${version} under ${tag}`, () => {
			const result = run(version)
			assert.equal(result.status, 0, result.stderr)
			assert.equal(result.stdout.trim(), tag)
		})
	}

	it('refuses a prerelease whose identifier is latest', () => {
		const result = run('1.0.0-latest.0')
		assert.notEqual(result.status, 0)
		assert.equal(result.stdout.trim(), '')
		assert.match(result.stderr, /reserved/)
	})

	it('publishes a stable version as latest when its contract commit is tagged', () => {
		const { repository, tagged } = contractRepository()
		const result = run('1.0.0', { repository, commit: tagged })
		assert.equal(result.status, 0, result.stderr)
		assert.equal(result.stdout.trim(), 'latest')
	})

	it('refuses a stable version whose contract commit is not tagged', () => {
		const { repository, untagged } = contractRepository()
		const result = run('1.0.0', { repository, commit: untagged })
		assert.notEqual(result.status, 0)
		assert.match(result.stderr, /not tagged/)
	})

	it('refuses a stable version when the tags cannot be listed', () => {
		const result = run('1.0.0')
		assert.notEqual(result.status, 0)
	})
})
