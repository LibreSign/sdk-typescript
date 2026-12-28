/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
// Copies openapi-full.json from LibreSign, byte for byte, and records the
// commit and its SHA-256 in openapi/source.json.
//
//   node scripts/sync-contract.mjs [ref]     ref: branch, tag or commit (default: main)
//
// Writes build/sync-summary.md only when something changes (an in-sync run
// leaves the file as it was) and, when GITHUB_OUTPUT is set, the outputs
// `changed` and `commit`. It never touches git.
//
// "Changed" covers the contract bytes and also where they come from: the same
// bytes taken from another commit (for example a release tag) move the
// recorded commit in source.json, because the npm release gate reads it.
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
	const response = await fetch(url, {
		headers: { 'User-Agent': 'sdk-typescript-sync', ...headers },
		// A total deadline, body included: the transport default only covers the headers.
		signal: AbortSignal.timeout(120_000),
	})
	if (!response.ok) {
		throw new Error(`${url} answered HTTP ${response.status}`)
	}
	return response
}

export function assertOpenApi(document, where) {
	const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
	if (!isObject(document) || !String(document.openapi).startsWith('3.') || !isObject(document.paths)) {
		throw new Error(`${where} is not an OpenAPI 3 document`)
	}
	return document
}

/**
 * 'none' when the contract and its origin are already recorded, 'provenance'
 * when the bytes are the same but come from another commit, 'contract' when
 * the bytes differ from the recorded hash or from the file on disk.
 */
export function planSync({ source, localSha256, fetchedSha256, commit }) {
	if (localSha256 === fetchedSha256 && source.sha256 === fetchedSha256) {
		return source.commit === commit ? 'none' : 'provenance'
	}
	return 'contract'
}

const sha256Of = (bytes) => createHash('sha256').update(bytes).digest('hex')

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
	const next = assertOpenApi(JSON.parse(bytes.toString('utf8')), `${source.path} at ${commit}`)
	const sha256 = sha256Of(bytes)
	const output = (name, value) => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`)
	output('commit', commit)
	const localBytes = readFileSync('openapi/openapi-full.json')
	const plan = planSync({ source, localSha256: sha256Of(localBytes), fetchedSha256: sha256, commit })
	if (plan === 'none') {
		console.log(`Already in sync with ${commit}`)
		output('changed', 'false')
		return
	}
	const origin = `- Origin: \`${String(source.commit).slice(0, 10)}\` -> \`${commit.slice(0, 10)}\`.`
	const summary = plan === 'provenance'
		? `${origin}\n- The contract bytes are the same; only the recorded origin moves.`
		: `${origin}\n${renderSummary(diffContracts(JSON.parse(localBytes.toString('utf8')), next))}`
	// Order matters if a write fails halfway: the summary and the metadata go
	// first and the contract last, so a rerun still sees that the file on disk
	// is not the fetched one and compares against the contract it replaces.
	mkdirSync('build', { recursive: true })
	writeFileSync('build/sync-summary.md', `${summary}\n`)
	writeFileSync('openapi/source.json', `${JSON.stringify({ ...source, commit, sha256 }, null, 2)}\n`)
	if (plan === 'contract') {
		writeFileSync('openapi/openapi-full.json', bytes)
	}
	console.log(`Synced to ${commit}\n${summary}`)
	output('changed', 'true')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		console.error(error.message)
		process.exit(1)
	})
}
