/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
// @ts-expect-error plain JavaScript module
import { prepareSpec } from '../scripts/prepare-spec.mjs'

const operation = (values: string[]) => ({
	paths: {
		'/api/{apiVersion}/x': {
			get: {
				parameters: [
					{ name: 'apiVersion', in: 'path', schema: { enum: values } },
					{ name: 'OCS-APIRequest', in: 'header' },
					{ name: 'page', in: 'query' },
				],
			},
		},
	},
})

test('writes the only API version into the path and keeps the other parameters', () => {
	const { paths } = prepareSpec(operation(['v1']))
	assert.deepEqual(Object.keys(paths), ['/api/v1/x'])
	assert.deepEqual(paths['/api/v1/x'].get.parameters, [{ name: 'page', in: 'query' }])
})

test('refuses to hide a second API version', () => {
	assert.throws(() => prepareSpec(operation(['v1', 'v2'])), /expected one API version/)
})

test('the contract matches its recorded origin', () => {
	const { sha256 } = JSON.parse(readFileSync('openapi/source.json', 'utf8'))
	assert.equal(createHash('sha256').update(readFileSync('openapi/openapi-full.json')).digest('hex'), sha256)
})
