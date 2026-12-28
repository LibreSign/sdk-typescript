/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
// Copies openapi-full.json from LibreSign, byte for byte, and records the
// commit and its SHA-256 in openapi/source.json.
//
//   node scripts/sync-contract.mjs [ref]     ref: branch, tag or commit (default: main)
//
// Writes build/sync-summary.md and, when GITHUB_OUTPUT is set, the outputs
// `changed` and `commit`. It never touches git.
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { diffContracts, renderSummary } from './contract-diff.mjs'

export function assertRef(ref) {
	if (!/^[A-Za-z0-9._/-]{1,200}$/.test(ref) || ref.includes('..') || ref.startsWith('-')) {
		throw new Error(`Not a usable ref: ${JSON.stringify(ref)}`)
	}
	return ref
}

export function parseRepository(url) {
	const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url)
	if (!match) {
		throw new Error(`openapi/source.json repository is not a GitHub URL: ${url}`)
	}
	return `${match[1]}/${match[2]}`
}

async function get(url, headers = {}) {
	const response = await fetch(url, { headers: { 'User-Agent': 'sdk-typescript-sync', ...headers } })
	if (!response.ok) {
		throw new Error(`${url} answered HTTP ${response.status}`)
	}
	return response
}

async function main() {
	const ref = assertRef(process.argv[2] || 'main')
	const source = JSON.parse(readFileSync('openapi/source.json', 'utf8'))
	const repository = parseRepository(source.repository)
	const token = process.env.GITHUB_TOKEN
	const commitInfo = await (await get(`https://api.github.com/repos/${repository}/commits/${encodeURI(ref)}`, {
		Accept: 'application/vnd.github+json',
		...(token ? { Authorization: `Bearer ${token}` } : {}),
	})).json()
	const commit = commitInfo.sha
	if (!/^[0-9a-f]{40}$/.test(commit)) {
		throw new Error(`Could not resolve ${ref} to a commit`)
	}
	const bytes = Buffer.from(await (await get(`https://raw.githubusercontent.com/${repository}/${commit}/${source.path}`)).arrayBuffer())
	const next = JSON.parse(bytes.toString('utf8'))
	if (!String(next.openapi).startsWith('3.') || typeof next.paths !== 'object') {
		throw new Error(`${source.path} at ${commit} is not an OpenAPI 3 document`)
	}
	const sha256 = createHash('sha256').update(bytes).digest('hex')
	const output = (name, value) => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`)
	output('commit', commit)
	if (sha256 === source.sha256) {
		console.log(`Already in sync with ${commit}`)
		output('changed', 'false')
		return
	}
	const previous = JSON.parse(readFileSync('openapi/openapi-full.json', 'utf8'))
	const summary = renderSummary(diffContracts(previous, next))
	writeFileSync('openapi/openapi-full.json', bytes)
	writeFileSync('openapi/source.json', `${JSON.stringify({ ...source, commit, sha256 }, null, 2)}\n`)
	mkdirSync('build', { recursive: true })
	writeFileSync('build/sync-summary.md', `${summary}\n`)
	console.log(`Synced to ${commit}\n${summary}`)
	output('changed', 'true')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error.message)
		process.exit(1)
	})
}
