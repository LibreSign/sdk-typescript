/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
// Compares two OpenAPI documents the way the SDK cares about them: whether the
// requests it sends changed (that alters runtime behavior) or only the
// responses it types (that alters types).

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

function operations(spec) {
	const result = new Map()
	for (const [path, item] of Object.entries(spec.paths ?? {})) {
		for (const method of HTTP_METHODS) {
			const operation = item[method]
			if (operation?.operationId) {
				result.set(operation.operationId, { method, path, operation })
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
	for (const [id, old] of a) {
		const next = b.get(id)
		if (!next) {
			continue
		}
		if (old.method !== next.method || old.path !== next.path) {
			moved.push(id)
		}
		if (stable([old.operation.parameters, old.operation.requestBody]) !== stable([next.operation.parameters, next.operation.requestBody])) {
			requestChanged.push(id)
		}
		if (stable(old.operation.responses) !== stable(next.operation.responses)) {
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
			added: Object.keys(schemasAfter).filter((name) => !(name in schemasBefore)).sort(),
			removed: Object.keys(schemasBefore).filter((name) => !(name in schemasAfter)).sort(),
			changed: Object.keys(schemasBefore).filter((name) => name in schemasAfter && stable(schemasBefore[name]) !== stable(schemasAfter[name])).sort(),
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
		lines.push(`- **Request side changed** (parameters or body), which alters what the SDK sends: ${list(diff.requestChanged)}.`)
	} else {
		lines.push('- Request side unchanged for every operation present in both versions, so what the SDK sends is the same.')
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
