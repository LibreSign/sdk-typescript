/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
// Compares two OpenAPI documents the way the SDK cares about them: whether the
// requests it sends changed (that alters runtime behavior) or only the
// responses it types (that alters types).
//
// What is compared per operation: method and path, the parameters of the path
// item and of the operation, the request body, security and servers for the
// request side, and the responses for the response side. Every `$ref` into
// `#/components` (nested pointers included) is followed, so a change inside a
// referenced schema marks the operations that use it. A reference that cannot
// be resolved (for example an external file) is compared by its text only.
import { createHash } from 'node:crypto'

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']

function stable(value) {
	if (Array.isArray(value)) {
		return `[${value.map(stable).join(',')}]`
	}
	if (value && typeof value === 'object') {
		return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`
	}
	return JSON.stringify(value)
}

const unescapePointer = (part) => part.replaceAll('~1', '/').replaceAll('~0', '~')

/** Follows a local `#/components/...` pointer one segment at a time. Undefined when any step is missing. */
function lookup(ref, components) {
	if (!ref.startsWith('#/components/')) {
		return undefined
	}
	let node = components
	for (const part of ref.slice('#/components/'.length).split('/').map(unescapePointer)) {
		if (!node || typeof node !== 'object' || !Object.hasOwn(node, part)) {
			return undefined
		}
		node = node[part]
	}
	return node
}

const digest = (text) => createHash('sha256').update(text).digest('hex')

/**
 * A fingerprint of a node with every local `$ref` followed, independent of
 * where a walk starts and of what was fingerprinted before.
 *
 * Each definition has a local digest: its content with every reference left
 * as the reference text. The fingerprint of a node is its own local digest
 * plus the local digests of every definition reachable from it, keyed by
 * reference. Every definition is visited once per fingerprint, so a cycle ends
 * without a marker and shared references cost their size, not the size of the
 * tree they would expand to. A `$ref` counts as a reference only when its value
 * is a string, so a property that happens to be named `$ref` is kept.
 */
function fingerprinter(components) {
	const locals = new Map()
	const scan = (node, refs) => {
		if (Array.isArray(node)) {
			return digest(`[${node.map((item) => scan(item, refs)).join(',')}]`)
		}
		if (!node || typeof node !== 'object') {
			return digest(JSON.stringify(node) ?? 'undefined')
		}
		const entries = Object.keys(node).sort().map((key) => {
			if (key === '$ref' && typeof node.$ref === 'string') {
				refs.add(node.$ref)
				return `"$ref":${digest(`ref:${node.$ref}`)}`
			}
			return `${JSON.stringify(key)}:${scan(node[key], refs)}`
		})
		return digest(`{${entries.join(',')}}`)
	}
	const localOf = (ref) => {
		if (!locals.has(ref)) {
			const refs = new Set()
			const found = lookup(ref, components)
			locals.set(ref, { refs, digest: found === undefined ? digest(`unresolved:${ref}`) : scan(found, refs) })
		}
		return locals.get(ref)
	}
	return (node) => {
		const pending = new Set()
		const own = scan(node, pending)
		const reached = new Map()
		for (const ref of pending) {
			if (!reached.has(ref)) {
				const local = localOf(ref)
				reached.set(ref, local.digest)
				for (const next of local.refs) {
					pending.add(next)
				}
			}
		}
		const definitions = [...reached].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([ref, value]) => `${ref}=${value}`)
		return digest(`${own}|${definitions.join(',')}`)
	}
}

/** The operationId, or the method and path for an operation that has none. */
function operations(spec) {
	const result = new Map()
	for (const [path, item] of Object.entries(spec.paths ?? {})) {
		for (const method of HTTP_METHODS) {
			const operation = item[method]
			if (operation && typeof operation === 'object') {
				const named = typeof operation.operationId === 'string' && operation.operationId !== ''
				result.set(named ? operation.operationId : `${method.toUpperCase()} ${path}`, { method, path, item, operation, named })
			}
		}
	}
	return result
}

export function diffContracts(before, after) {
	const a = operations(before)
	const b = operations(after)
	const added = [...b.keys()].filter((id) => !a.has(id)).sort()
	const removed = [...a.keys()].filter((id) => !b.has(id)).sort()
	const moved = []
	const requestChanged = []
	const responseChanged = []
	const statusChanges = []
	// Security requirements name their schemes instead of referencing them, so
	// the definitions of the schemes in use are compared along with the names.
	const schemesOf = (spec, security) => (security ?? []).flatMap((requirement) => Object.keys(requirement ?? {}))
		.sort().map((name) => [name, Object.hasOwn(spec.components?.securitySchemes ?? {}, name) ? spec.components.securitySchemes[name] : null])
	const fingerprints = new WeakMap()
	const fingerprint = (spec) => {
		if (!fingerprints.has(spec)) {
			fingerprints.set(spec, fingerprinter(spec.components))
		}
		return fingerprints.get(spec)
	}
	const requestSide = (spec, { item, operation }) => {
		const security = operation.security ?? spec.security
		return fingerprint(spec)([
			item.parameters,
			operation.parameters,
			operation.requestBody,
			security,
			schemesOf(spec, security),
			operation.servers ?? item.servers ?? spec.servers,
		])
	}
	const responseSide = (spec, { operation }) => fingerprint(spec)(operation.responses)
	for (const [id, old] of a) {
		const next = b.get(id)
		if (!next) {
			continue
		}
		const wasMoved = old.method !== next.method || old.path !== next.path
		if (wasMoved) {
			moved.push(id)
		}
		if (wasMoved || requestSide(before, old) !== requestSide(after, next)) {
			requestChanged.push(id)
		}
		if (responseSide(before, old) !== responseSide(after, next)) {
			responseChanged.push(id)
		}
		const from = Object.keys(old.operation.responses ?? {}).sort()
		const to = Object.keys(next.operation.responses ?? {}).sort()
		if (from.join() !== to.join()) {
			statusChanges.push({ id, from, to })
		}
	}
	const schemasBefore = before.components?.schemas ?? {}
	const schemasAfter = after.components?.schemas ?? {}
	return {
		operations: { before: a.size, after: b.size, added, removed, moved: moved.sort() },
		requestChanged: requestChanged.sort(),
		responseChanged: responseChanged.sort(),
		statusChanges: statusChanges.sort((x, y) => x.id.localeCompare(y.id)),
		schemas: {
			added: Object.keys(schemasAfter).filter((name) => !Object.hasOwn(schemasBefore, name)).sort(),
			removed: Object.keys(schemasBefore).filter((name) => !Object.hasOwn(schemasAfter, name)).sort(),
			changed: Object.keys(schemasBefore).filter((name) => Object.hasOwn(schemasAfter, name) && stable(schemasBefore[name]) !== stable(schemasAfter[name])).sort(),
		},
	}
}

const list = (items) => items.map((item) => `\`${item}\``).join(', ')

export function renderSummary(diff) {
	const lines = []
	const { operations: ops, schemas } = diff
	lines.push(`- Operations: ${ops.before} before, ${ops.after} after.`)
	if (ops.added.length) lines.push(`- Added: ${list(ops.added)}.`)
	if (ops.removed.length) lines.push(`- **Removed** (breaking for SDK users, the generated methods disappear): ${list(ops.removed)}.`)
	if (ops.moved.length) lines.push(`- Method or path changed: ${list(ops.moved)}.`)
	if (diff.requestChanged.length) {
		lines.push(`- **Request side changed**, which alters what the SDK sends: ${list(diff.requestChanged)}.`)
	} else {
		lines.push('- Request side: no difference found in method, path, parameters, request body, security (including the scheme definitions) or servers, with referenced schemas resolved, for the operations present in both versions.')
	}
	lines.push(`- Operations whose responses changed: ${diff.responseChanged.length}.`)
	for (const { id, from, to } of diff.statusChanges) {
		lines.push(`  - \`${id}\` statuses ${from.join(', ')} -> ${to.join(', ')}`)
	}
	lines.push(`- Schemas: ${schemas.added.length} added, ${schemas.removed.length} removed, ${schemas.changed.length} altered.`)
	if (schemas.added.length) lines.push(`  - Added: ${list(schemas.added)}`)
	if (schemas.removed.length) lines.push(`  - Removed: ${list(schemas.removed)}. Code that imports one of these types by name needs to adapt.`)
	return lines.join('\n')
}
