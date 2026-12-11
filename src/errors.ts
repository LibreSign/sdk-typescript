/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { isAxiosError } from 'axios'

/**
 * A request that LibreSign or Nextcloud answered with an error, or that got no answer.
 *
 * It deliberately does not keep the Axios error: that one holds the request
 * headers, so logging it would write the credentials to the log.
 */
export class LibreSignError extends Error {
	override name = 'LibreSignError'

	constructor(
		message: string,
		/** HTTP status, or undefined when there was no response */
		readonly status: number | undefined,
		/** Response body, as received */
		readonly body: unknown,
		/** Axios error code, such as `ECONNREFUSED` or `ECONNABORTED` */
		readonly code?: string,
	) {
		super(message)
	}
}

function text(value: unknown): string | undefined {
	return typeof value === 'string' && value !== '' ? value : undefined
}

function messageFrom(body: unknown): string | undefined {
	const ocs = (body as { ocs?: { meta?: { message?: unknown }, data?: { message?: unknown, error?: unknown, errors?: unknown } } } | undefined)?.ocs
	const first = Array.isArray(ocs?.data?.errors) ? ocs.data.errors[0] : undefined
	return text(first?.message)
		?? text(first)
		?? text(ocs?.data?.message)
		?? text(ocs?.data?.error)
		?? text(ocs?.meta?.message)
}

export function toLibreSignError(error: unknown): unknown {
	// Cancellations keep their own type so that axios.isCancel() still works.
	if (!isAxiosError(error) || error.code === 'ERR_CANCELED') {
		return error
	}
	const body = error.response?.data
	return new LibreSignError(messageFrom(body) ?? error.message, error.response?.status, body, error.code)
}
