/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
// @ts-expect-error plain JavaScript module
import { diffContracts, renderSummary } from '../scripts/contract-diff.mjs'
// @ts-expect-error plain JavaScript module
import { assertOpenApi, assertRef, parseRepository, planSync } from '../scripts/sync-contract.mjs'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Spec = any

const spec = (): Spec => ({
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
})

/** An operation whose request body and 200 response point at components */
const withRefs = (body: Record<string, unknown>, response: Record<string, unknown> = { type: 'object' }): Spec => ({
	openapi: '3.0.3',
	paths: {
		'/r': {
			post: {
				operationId: 'r-post',
				requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Body' } } } },
				responses: { 200: { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Reply' } } } } },
			},
		},
	},
	components: { schemas: { Body: body, Reply: response } },
})

test('an identical contract has no differences', () => {
	const diff = diffContracts(spec(), spec())
	assert.deepEqual([diff.requestChanged, diff.responseChanged, diff.statusChanges, diff.schemas.added, diff.schemas.removed, diff.schemas.changed], [[], [], [], [], [], []])
	assert.match(renderSummary(diff), /Request side: no difference found/)
})

test('the order of keys does not count as a change', () => {
	const first = spec()
	first.components.schemas.A = { type: 'object', properties: { x: { type: 'string' }, y: { type: 'integer' } }, required: ['x', 'y'] }
	const second = spec()
	second.components.schemas.A = { required: ['x', 'y'], properties: { y: { type: 'integer' }, x: { type: 'string' } }, type: 'object' }
	assert.notEqual(JSON.stringify(first.components.schemas.A), JSON.stringify(second.components.schemas.A))
	assert.deepEqual(diffContracts(first, second).schemas.changed, [])
})

test('a new response status is reported without touching the request side', () => {
	const after = spec()
	after.paths['/a'].get.responses = { 200: { description: 'ok' }, 422: { description: 'bad' } }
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

test('a change inside a referenced schema marks the operations that use it', () => {
	const diff = diffContracts(
		withRefs({ type: 'object', properties: { name: { type: 'string' } } }),
		withRefs({ type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }, { type: 'object', properties: { id: { type: 'integer' } } }),
	)
	assert.deepEqual(diff.requestChanged, ['r-post'])
	assert.deepEqual(diff.responseChanged, ['r-post'])
	assert.deepEqual(diff.schemas.changed, ['Body', 'Reply'])
})

test('a change that is reached through another schema is found, and a cycle ends', () => {
	const cyclic = (extra: unknown) => {
		const document = withRefs({ $ref: '#/components/schemas/Node' })
		document.components.schemas.Node = { type: 'object', properties: { next: { $ref: '#/components/schemas/Node' }, extra } }
		return document
	}
	assert.deepEqual(diffContracts(cyclic({ type: 'string' }), cyclic({ type: 'string' })).requestChanged, [])
	assert.deepEqual(diffContracts(cyclic({ type: 'string' }), cyclic({ type: 'integer' })).requestChanged, ['r-post'])
})

test('a cycle does not hide a change from an operation that reaches it by another way', () => {
	// An earlier operation returns A (A -> B -> A) and a later one accepts B. A
	// change inside A must reach B's request side even though B was first
	// walked while A was still open.
	const mutual = (type: string): Spec => ({
		openapi: '3.0.3',
		paths: {
			'/a': { get: { operationId: 'a-get', responses: { 200: { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/A' } } } } } } },
			'/b': { post: { operationId: 'b-post', requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/B' } } } }, responses: { 200: { description: 'ok' } } } },
		},
		components: { schemas: {
			A: { type: 'object', properties: { b: { $ref: '#/components/schemas/B' }, value: { type } } },
			B: { type: 'object', properties: { a: { $ref: '#/components/schemas/A' } } },
		} },
	})
	const diff = diffContracts(mutual('string'), mutual('integer'))
	assert.deepEqual(diff.requestChanged, ['b-post'])
	assert.deepEqual(diff.responseChanged, ['a-get'])
	assert.deepEqual(diffContracts(mutual('string'), mutual('string')).requestChanged, [])
})

test('what a cycle contains does not depend on which operation walked it first', () => {
	// a-get returns A, b-post accepts B, A -> B -> A. Pointing a-get at B
	// instead changes its response only: b-post is the same operation.
	const mutual = (returns: string): Spec => ({
		openapi: '3.0.3',
		paths: {
			'/a': { get: { operationId: 'a-get', responses: { 200: { description: 'ok', content: { 'application/json': { schema: { $ref: `#/components/schemas/${returns}` } } } } } } },
			'/b': { post: { operationId: 'b-post', requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/B' } } } }, responses: { 200: { description: 'ok' } } } },
		},
		components: { schemas: {
			A: { type: 'object', properties: { b: { $ref: '#/components/schemas/B' } } },
			B: { type: 'object', properties: { a: { $ref: '#/components/schemas/A' } } },
		} },
	})
	const diff = diffContracts(mutual('A'), mutual('B'))
	assert.deepEqual(diff.requestChanged, [])
	assert.deepEqual(diff.responseChanged, ['a-get'])
})

test('a property named $ref is a property, and a large cyclic graph is walked in bounded time', () => {
	const named = (type: string) => withRefs({ type: 'object', properties: { $ref: { type } } })
	assert.deepEqual(diffContracts(named('string'), named('integer')).requestChanged, ['r-post'])
	const wide = (type: string) => {
		const document = withRefs({ $ref: '#/components/schemas/N0' })
		for (let index = 0; index < 40; index++) {
			document.components.schemas[`N${index}`] = {
				type: 'object',
				properties: { left: { $ref: `#/components/schemas/N${(index + 1) % 40}` }, right: { $ref: `#/components/schemas/N${(index + 2) % 40}` }, value: { type: index === 39 ? type : 'string' } },
			}
		}
		return document
	}
	assert.deepEqual(diffContracts(wide('string'), wide('string')).requestChanged, [])
	assert.deepEqual(diffContracts(wide('string'), wide('integer')).requestChanged, ['r-post'])
})

test('parameters of the path item, security and servers count as the request side', () => {
	const change = (edit: (document: Spec) => void) => {
		const after = spec()
		edit(after)
		return diffContracts(spec(), after).requestChanged
	}
	assert.deepEqual(change((d) => { d.paths['/a'].parameters = [{ name: 'tenant', in: 'header' }] }), ['a-get'])
	assert.deepEqual(change((d) => { d.security = [{ basic: [] }] }), ['a-get'])
	assert.deepEqual(change((d) => { d.servers = [{ url: 'https://other.example' }] }), ['a-get'])
	assert.deepEqual(change((d) => { d.paths['/a'].get.responses = { 200: { description: 'other' } } }), [])
})

test('an operation that moved is not reported as having the same request side', () => {
	const after = spec()
	after.paths = { '/b': after.paths['/a'] }
	const diff = diffContracts(spec(), after)
	assert.deepEqual([diff.operations.moved, diff.requestChanged], [['a-get'], ['a-get']])
	assert.doesNotMatch(renderSummary(diff), /no difference found/)
})

test('operations without an operationId are still counted and their removal is reported', () => {
	const before = spec()
	delete before.paths['/a'].get.operationId
	const after = spec()
	after.paths = {}
	const diff = diffContracts(before, after)
	assert.deepEqual([diff.operations.before, diff.operations.after, diff.operations.removed], [1, 0, ['GET /a']])
})

test('schema names that exist on every object are told apart', () => {
	const before = spec()
	const after = JSON.parse('{"openapi":"3.0.3","paths":{},"components":{"schemas":{"constructor":{},"toString":{},"__proto__":{}}}}')
	const diff = diffContracts(before, after)
	assert.deepEqual(diff.schemas.added, ['__proto__', 'constructor', 'toString'])
	assert.deepEqual(diffContracts(after, before).schemas.removed, ['__proto__', 'constructor', 'toString'])
})

test('added and removed operations and schemas are listed', () => {
	const after = spec()
	after.components.schemas = { B: {} }
	after.paths = { '/b': { post: { operationId: 'b-post', responses: {} } } }
	const diff = diffContracts(spec(), after)
	assert.deepEqual([diff.operations.added, diff.operations.removed], [['b-post'], ['a-get']])
	assert.deepEqual([diff.schemas.added, diff.schemas.removed], [['B'], ['A']])
	assert.match(renderSummary(diff), /imports one of these types by name/)
	assert.match(renderSummary(diff), /Removed\*\* \(breaking/)
})

test('only an OpenAPI 3 document with an object of paths is accepted', () => {
	assert.doesNotThrow(() => assertOpenApi({ openapi: '3.0.3', paths: {} }, 'x'))
	for (const document of [null, [], 'x', { openapi: '2.0', paths: {} }, { openapi: '3.0.3' }, { openapi: '3.0.3', paths: null }, { openapi: '3.0.3', paths: [] }]) {
		assert.throws(() => assertOpenApi(document, 'the contract'), /the contract is not an OpenAPI 3 document/)
	}
})

test('plans the sync from the contract on disk, its record and its origin', () => {
	const source = { sha256: 'aaa', commit: 'c1' }
	assert.equal(planSync({ source, localSha256: 'aaa', fetchedSha256: 'aaa', commit: 'c1' }), 'none')
	// same bytes from another commit, for example a release tag: only the origin moves
	assert.equal(planSync({ source, localSha256: 'aaa', fetchedSha256: 'aaa', commit: 'c2' }), 'provenance')
	// the file on disk was edited while the record still matches the fetched bytes
	assert.equal(planSync({ source, localSha256: 'zzz', fetchedSha256: 'aaa', commit: 'c1' }), 'contract')
	// the record is stale or the contract changed upstream
	assert.equal(planSync({ source, localSha256: 'aaa', fetchedSha256: 'bbb', commit: 'c2' }), 'contract')
	assert.equal(planSync({ source: { sha256: 'bbb', commit: 'c1' }, localSha256: 'aaa', fetchedSha256: 'aaa', commit: 'c1' }), 'contract')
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

test('a changed security scheme definition marks the operations that use it', () => {
	const make = (scheme: string): Spec => {
		const doc = spec()
		doc.security = [{ basic_auth: [] }]
		doc.components.securitySchemes = { basic_auth: { type: 'http', scheme } }
		return doc
	}
	const diff = diffContracts(make('basic'), make('bearer'))
	assert.deepEqual(diff.requestChanged, ['a-get'])
})

test('a change below a component reached by a nested pointer is seen', () => {
	const make = (max: number): Spec => {
		const doc = withRefs({ type: 'object' })
		doc.components.schemas.X = { properties: { value: { type: 'string', maxLength: max } } }
		doc.paths['/r'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/X/properties/value' }
		return doc
	}
	assert.deepEqual(diffContracts(make(5), make(9)).requestChanged, ['r-post'])
})

test('keywords next to a $ref count', () => {
	const make = (max: number): Spec => {
		const doc = withRefs({ type: 'string' })
		doc.paths['/r'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/Body', maxLength: max }
		return doc
	}
	assert.deepEqual(diffContracts(make(5), make(9)).requestChanged, ['r-post'])
})

test('schemas that reference each other twice per level do not blow up', () => {
	const make = (last: string): Spec => {
		const doc = withRefs({ type: 'object' })
		doc.components.schemas.S0 = { type: last }
		for (let i = 1; i <= 40; i++) {
			doc.components.schemas[`S${i}`] = { a: { $ref: `#/components/schemas/S${i - 1}` }, b: { $ref: `#/components/schemas/S${i - 1}` } }
		}
		doc.paths['/r'].post.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/S40' }
		return doc
	}
	assert.deepEqual(diffContracts(make('string'), make('string')).requestChanged, [])
	assert.deepEqual(diffContracts(make('string'), make('number')).requestChanged, ['r-post'])
})
