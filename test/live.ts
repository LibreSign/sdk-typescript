/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
// Smoke test against a disposable instance with LibreSign enabled. It uploads
// a file. Never point it at an instance with real data.
//
//   LIBRESIGN_URL=http://localhost:8089 LIBRESIGN_USER=admin \
//   LIBRESIGN_APP_PASSWORD=... npm run test:live
import assert from 'node:assert/strict'
import { createClient, LibreSignError, unwrap } from '../src'

const { LIBRESIGN_URL: baseUrl, LIBRESIGN_USER: username, LIBRESIGN_APP_PASSWORD: appPassword } = process.env
if (!baseUrl || !username || !appPassword) {
	throw new Error('Set LIBRESIGN_URL, LIBRESIGN_USER and LIBRESIGN_APP_PASSWORD')
}
/** A one page PDF with a correct cross-reference table */
function minimalPdf(): string {
	const objects = [
		'<</Type/Catalog/Pages 2 0 R>>',
		'<</Type/Pages/Kids[3 0 R]/Count 1>>',
		'<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>',
	]
	let pdf = '%PDF-1.4\n'
	const offsets = objects.map((object, index) => {
		const offset = pdf.length
		pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
		return offset
	})
	const xref = pdf.length
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
	pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
	return `${pdf}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`
}

const client = createClient({ baseUrl, auth: { username, appPassword } })

const me = await unwrap(client.identity.accountMe())
assert.equal(me.account.uid, username)
console.log('PASS: authenticated request and unwrap')

const pdf = minimalPdf()
const uploaded = await unwrap(client.documents.fileUpload({
	name: 'SDK live test',
	file: new File([pdf], 'sdk-live-test.pdf', { type: 'application/pdf' }),
}))
assert.ok(uploaded.id > 0)
console.log('PASS: multipart upload')

await assert.rejects(
	client.documents.fileUpload({ name: 'not a pdf', file: new File(['text'], 'broken.pdf', { type: 'application/pdf' }) }),
	(error) => error instanceof LibreSignError && error.status === 422 && error.message !== '',
)
console.log('PASS: rejected upload carries the server message')

const batch = [1, 2, 3].map((n) => new File([pdf], `sdk-live-batch-${n}.pdf`, { type: 'application/pdf' }))
const envelope = await unwrap(client.documents.fileUpload({
	name: 'SDK live batch',
	settings: {},
	expectedFilesCount: String(batch.length),
	files: batch,
}))
assert.ok(envelope.id > 0)
assert.equal(envelope.nodeType, 'envelope')
// The generated FileRuntimeMetadata union does not declare filesCount (contract gap E2/E3).
assert.equal((envelope.metadata as Record<string, unknown> | undefined)?.filesCount, batch.length)
console.log('PASS: multipart upload of several files (files[])')

await assert.rejects(
	client.documents.fileUpload({ name: 'SDK live short batch', settings: {}, expectedFilesCount: String(batch.length + 2), files: batch }),
	(error) => error instanceof LibreSignError && error.status === 422 && error.message !== '',
)
console.log('PASS: an incomplete batch is rejected with the server message')

const list = await unwrap(client.documents.fileList({}))
assert.ok(list.pagination.total >= 2)
console.log('PASS: file list')

await assert.rejects(
	createClient({ baseUrl, auth: { username, appPassword: 'wrong' } }).identity.accountMe(),
	(error) => error instanceof LibreSignError && error.status !== undefined && error.status >= 400,
)
console.log('PASS: wrong password raises LibreSignError')
