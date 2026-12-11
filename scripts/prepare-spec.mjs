/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
// Removes the parameters that have a single possible value, so that callers do
// not repeat them: `apiVersion` is written into the path and the
// `OCS-APIRequest` header is sent by createClient().
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function prepareSpec(spec) {
	const paths = {}
	for (const [path, item] of Object.entries(spec.paths)) {
		let version
		const operations = {}
		for (const [method, operation] of Object.entries(item)) {
			const parameters = (operation.parameters ?? []).filter((parameter) => {
				if (parameter.in === 'header' && parameter.name === 'OCS-APIRequest') {
					return false
				}
				if (parameter.in === 'path' && parameter.name === 'apiVersion') {
					const values = parameter.schema?.enum ?? []
					if (values.length !== 1) {
						throw new Error(`${path}: expected one API version, got ${JSON.stringify(values)}. The SDK needs to expose it.`)
					}
					version = values[0]
					return false
				}
				return true
			})
			operations[method] = { ...operation, parameters }
		}
		const resolved = version ? path.replaceAll('{apiVersion}', version) : path
		if (paths[resolved]) {
			throw new Error(`Two paths resolve to ${resolved}`)
		}
		paths[resolved] = operations
	}
	return { ...spec, paths }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	const spec = JSON.parse(readFileSync('openapi/openapi-full.json', 'utf8'))
	mkdirSync('build', { recursive: true })
	writeFileSync('build/openapi.json', JSON.stringify(prepareSpec(spec), null, '\t'))
}
