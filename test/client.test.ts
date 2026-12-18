/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspect } from 'node:util'
import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { createClient, LibreSignError, unwrap, type ClientOptions } from '../src'

function fake(options: Partial<ClientOptions> = {}, status = 200, body: unknown = { ocs: { meta: {}, data: { ok: true } } }) {
	const requests: InternalAxiosRequestConfig[] = []
	const client = createClient({
		baseUrl: 'https://cloud.example.test/nextcloud/',
		...options,
		axios: {
			adapter: async (config) => {
				requests.push(config)
				const response = { data: body, status, statusText: '', headers: {}, config }
				if (status >= 400) {
					throw new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_REQUEST', config, undefined, response)
				}
				return response
			},
		},
	})
	return { client, requests }
}

test('sends the API version and the OCS header without the caller passing them', async () => {
	const { client, requests } = fake()
	await client.identity.accountMe()
	assert.equal(requests[0].url, 'https://cloud.example.test/nextcloud/ocs/v2.php/apps/libresign/api/v1/account/me')
	assert.equal(requests[0].headers['OCS-APIRequest'], 'true')
})

test('authenticates with an app password', async () => {
	const { client, requests } = fake({ auth: { username: 'alice', appPassword: 'secret' } })
	await client.identity.accountMe()
	assert.deepEqual(requests[0].auth, { username: 'alice', password: 'secret' })
	assert.equal(requests[0].headers.Authorization, undefined)
})

test('authenticates with an access token', async () => {
	const { client, requests } = fake({ auth: { accessToken: 'token' } })
	await client.identity.accountMe()
	assert.equal(requests[0].headers.Authorization, 'Bearer token')
	assert.equal(requests[0].auth, undefined)
})

test('unwrap returns ocs.data', async () => {
	const { client } = fake()
	assert.deepEqual(await unwrap(client.identity.accountMe()), { ok: true })
})

test('turns an HTTP error into LibreSignError with the server message', async () => {
	const body = { ocs: { meta: { message: 'meta' }, data: { errors: [{ message: 'Not allowed' }] } } }
	const { client } = fake({}, 422, body)
	await assert.rejects(client.identity.accountMe(), (error) => {
		assert.ok(error instanceof LibreSignError)
		assert.equal(error.status, 422)
		assert.equal(error.message, 'Not allowed')
		assert.deepEqual(error.body, body)
		return true
	})
})

test('does not expose the credentials in the error', async () => {
	for (const auth of [{ username: 'alice', appPassword: 'top-secret' }, { accessToken: 'top-secret' }]) {
		const { client } = fake({ auth }, 401, {})
		await assert.rejects(client.identity.accountMe(), (error) => {
			const logged = inspect(error, { depth: Infinity }) + JSON.stringify(error)
			assert.ok(!logged.includes('top-secret'))
			assert.ok(!logged.includes(Buffer.from('alice:top-secret').toString('base64')))
			return true
		})
	}
})

test('keeps cancellations recognizable', async () => {
	const { client } = fake()
	const controller = new AbortController()
	controller.abort()
	await assert.rejects(client.identity.accountMe({ signal: controller.signal }), (error) => axios.isCancel(error))
})

test('uploads files as multipart', async () => {
	const { client, requests } = fake()
	await client.documents.fileUpload({ name: 'contract', file: new File(['%PDF'], 'contract.pdf') })
	assert.ok(requests[0].data instanceof FormData)
})

/** Field names in the order they are sent; the DOM typings do not declare FormData as iterable */
const fieldNames = (data: FormData) => Array.from(data as unknown as Iterable<[string, unknown]>, ([name]) => name)

test('sends the upload fields under the names the server reads', async () => {
	const { client, requests } = fake()
	await client.documents.fileUpload({
		name: 'batch',
		settings: { folderName: 'contracts' },
		expectedFilesCount: '2',
		files: [new File(['a'], 'a.pdf'), new File(['b'], 'b.pdf')],
	})
	const data = requests[0].data as FormData
	// Order matters: PHP drops the parts over max_file_uploads from the end.
	assert.deepEqual(fieldNames(data), ['name', 'settings', 'expectedFilesCount', 'files[]', 'files[]'])
	assert.equal(data.get('name'), 'batch')
	assert.equal(data.get('expectedFilesCount'), '2')
	assert.equal(data.getAll('files[]').length, 2)
	const settings = data.get('settings') as File
	assert.equal(settings.type, 'application/json')
	assert.deepEqual(JSON.parse(await settings.text()), { folderName: 'contracts' })
})

test('sends a single document in the file field and leaves out what the caller omitted', async () => {
	const { client, requests } = fake()
	await client.documents.fileUpload({ file: new File(['%PDF'], 'contract.pdf') })
	assert.deepEqual(fieldNames(requests[0].data as FormData), ['file'])
})

test('exposes the six multipart operations of the contract', () => {
	const { client } = fake()
	for (const operation of [
		client.identity.accountUploadPfx,
		client.verification.fileValidateBinary,
		client.documents.fileUpload,
		client.documents.fileAddFileToEnvelope,
		client.appearance.adminSignatureBackgroundSave,
		client.certificates.adminSaveCertificatePolicy,
	]) {
		assert.equal(typeof operation, 'function')
	}
})
