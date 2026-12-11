/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import axios, { type AxiosRequestConfig } from 'axios'
import { toLibreSignError } from './errors'
import {
	AppearanceApi,
	CertificatesApi,
	Configuration,
	DocumentsApi,
	IdentityApi,
	NotificationsApi,
	PoliciesApi,
	RequestsApi,
	SigningApi,
	SystemApi,
	VerificationApi,
} from './generated'

export type Auth =
	/** A user name and an app password created in the Nextcloud security settings */
	| { username: string, appPassword: string }
	/** An OAuth 2 / OpenID Connect access token */
	| { accessToken: string }

export interface ClientOptions {
	/** Address of the Nextcloud instance, including its subdirectory if it has one */
	baseUrl: string
	/** Omit to call only the public routes */
	auth?: Auth
	/** Extra Axios settings such as `timeout`, `headers` or `adapter` */
	axios?: AxiosRequestConfig
}

export function createClient({ baseUrl, auth, axios: axiosConfig }: ClientOptions) {
	const basePath = baseUrl.replace(/\/+$/, '')
	const http = axios.create(axiosConfig)
	http.interceptors.response.use(undefined, (error: unknown) => Promise.reject(toLibreSignError(error)))

	// Nextcloud rejects OCS requests without this header.
	http.defaults.headers.common['OCS-APIRequest'] = 'true'
	http.defaults.headers.common.Accept = 'application/json'

	const configuration = new Configuration({
		basePath,
		// Set as a header because the contract declares only basic auth for some
		// routes, and the generated client would then leave the token out.
		...(auth && 'accessToken' in auth ? { baseOptions: { headers: { Authorization: `Bearer ${auth.accessToken}` } } } : {}),
		...(auth && 'appPassword' in auth ? { username: auth.username, password: auth.appPassword } : {}),
	})
	const create = <T>(Api: new (configuration: Configuration, basePath: string, axios: typeof http) => T): T =>
		new Api(configuration, basePath, http)

	return {
		appearance: create(AppearanceApi),
		certificates: create(CertificatesApi),
		documents: create(DocumentsApi),
		identity: create(IdentityApi),
		notifications: create(NotificationsApi),
		policies: create(PoliciesApi),
		requests: create(RequestsApi),
		signing: create(SigningApi),
		system: create(SystemApi),
		verification: create(VerificationApi),
		/** The Axios instance used by every API, for interceptors or custom requests */
		http,
	}
}

export type LibreSignClient = ReturnType<typeof createClient>
