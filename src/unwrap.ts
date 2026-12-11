/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/** Returns `ocs.data` from the response of an OCS operation */
export async function unwrap<T>(request: PromiseLike<{ data: { ocs: { data: T } } }>): Promise<T> {
	const response = await request
	return response.data.ocs.data
}
