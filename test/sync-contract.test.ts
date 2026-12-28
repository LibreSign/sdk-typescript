/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
// @ts-expect-error plain JavaScript module
import { diffContracts, renderSummary } from '../scripts/contract-diff.mjs'
// @ts-expect-error plain JavaScript module
import { assertRef, parseRepository } from '../scripts/sync-contract.mjs'

const spec = (extra: Record<string, unknown> = {}) => ({
	openapi: '3.0.3',
	paths: {
		'/a': {
			get: {
				operationId: 'a-get',
				parameters: [{ name: 'page', in: 'query' }],
				responses: { 200: { description: 'ok' } },
			},
		},
	},
	components: { schemas: { A: { type: 'object' } } },
	...extra,
})

test('an identical contract has no differences', () => {
	const diff = diffContracts(spec(), spec())
	assert.deepEqual([diff.requestChanged, diff.responseChanged, diff.statusChanges, diff.schemas.added, diff.schemas.removed, diff.schemas.changed], [[], [], [], [], [], []])
	assert.match(renderSummary(diff), /Request side unchanged/)
})

test('key order does not count as a change', () => {
	const reordered = spec({ components: { schemas: { A: { type: 'object' } } } })
	assert.deepEqual(diffContracts(spec(), reordered).schemas.changed, [])
})

test('a new response status is reported without touching the request side', () => {
	const after = spec()
	after.paths['/a'].get.responses = { 200: { description: 'ok' }, 422: { description: 'bad' } } as never
	const diff = diffContracts(spec(), after)
	assert.deepEqual(diff.responseChanged, ['a-get'])
	assert.deepEqual(diff.requestChanged, [])
	assert.deepEqual(diff.statusChanges, [{ id: 'a-get', from: ['200'], to: ['200', '422'] }])
})

test('a changed parameter is reported as a request side change', () => {
	const after = spec()
	after.paths['/a'].get.parameters = [{ name: 'page', in: 'query' }, { name: 'limit', in: 'query' }]
	const diff = diffContracts(spec(), after)
	assert.deepEqual(diff.requestChanged, ['a-get'])
	assert.match(renderSummary(diff), /Request side changed/)
})

test('added and removed operations and schemas are listed', () => {
	const after = spec({ components: { schemas: { B: {} } } })
	after.paths = { '/b': { post: { operationId: 'b-post', responses: {} } } } as never
	const diff = diffContracts(spec(), after)
	assert.deepEqual([diff.operations.added, diff.operations.removed], [['b-post'], ['a-get']])
	assert.deepEqual([diff.schemas.added, diff.schemas.removed], [['B'], ['A']])
	assert.match(renderSummary(diff), /imports one of these types by name/)
	assert.match(renderSummary(diff), /Removed\*\* \(breaking/)
})

test('accepts branches, tags and commits, and refuses anything else', () => {
	for (const ref of ['main', 'stable33', 'v16.0.0', 'feat/openapi-x', '77fb2cbd07bc456ae447a0b0cb6c8d891c830b9d']) {
		assert.equal(assertRef(ref), ref)
	}
	for (const ref of ['', '--help', 'a b', 'a;b', '$(id)', 'a..b', 'x'.repeat(201)]) {
		assert.throws(() => assertRef(ref), /Not a usable ref/)
	}
})

test('reads the repository from the recorded origin', () => {
	assert.equal(parseRepository('https://github.com/LibreSign/libresign'), 'LibreSign/libresign')
	assert.equal(parseRepository('https://github.com/LibreSign/libresign.git'), 'LibreSign/libresign')
	assert.throws(() => parseRepository('git@github.com:LibreSign/libresign.git'), /not a GitHub URL/)
})
