<!--
  - SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->

# @libresign/sdk

TypeScript client for the [LibreSign](https://github.com/LibreSign/libresign) API.

> Version 0.x: the API of this package can change between minor versions.

## Install

```sh
npm install @libresign/sdk
```

Requires Node.js 20 or later, or a browser.

## Use

```ts
import { createClient, unwrap, LibreSignError } from '@libresign/sdk'
import { readFile } from 'node:fs/promises'

const libresign = createClient({
	baseUrl: 'https://cloud.example.com',
	auth: { username: 'alice', appPassword: process.env.LIBRESIGN_APP_PASSWORD! },
})

try {
	const file = await unwrap(libresign.documents.fileUpload({
		name: 'Contract',
		file: new File([await readFile('contract.pdf')], 'contract.pdf', { type: 'application/pdf' }),
	}))
	console.log(file.id)
} catch (error) {
	if (error instanceof LibreSignError) {
		console.error(error.status, error.message)
	}
	throw error
}
```

- **Authentication**: `{ username, appPassword }` with an
  [app password](https://docs.nextcloud.com/server/latest/user_manual/en/session_management.html#managing-devices),
  or `{ accessToken }` for a bearer token.
- **APIs**: `appearance`, `certificates`, `documents`, `identity`,
  `notifications`, `policies`, `requests`, `signing`, `system` and
  `verification`. The method names and types come from the LibreSign OpenAPI
  contract.
- **Responses**: methods resolve to the Axios response. `unwrap()` returns the
  `ocs.data` of an OCS response; use the response directly for routes that
  return a file.
- **Errors**: failed requests reject with `LibreSignError`, which has `status`,
  `message`, `body` and `code`.
- **Axios options**: pass `axios: { timeout: 10_000 }` to `createClient`.

## Develop

Needs Docker to build the code generator.

```sh
npm ci
npm run generate    # writes src/generated, which is not committed
npm run typecheck
npm test
npm run build
npm run test:package
```

`npm run test:live` runs against a disposable Nextcloud instance; see
[test/live.ts](test/live.ts).

### Update the API contract

Copy `openapi-full.json` from LibreSign to `openapi/`, record its commit and
SHA-256 in `openapi/source.json`, then run `npm run generate`.

### Code generator

The client is generated with
[LibreSign's fork of OpenAPI Generator](https://github.com/LibreSign/openapi-generator),
pinned by commit in [generator/Dockerfile](generator/Dockerfile). The fork adds
`generateAnyOfAsUnion`, proposed upstream in
[OpenAPITools/openapi-generator#25744](https://github.com/OpenAPITools/openapi-generator/pull/25744).

## Release

1. Set the version in `package.json`.
2. Publish a GitHub release tagged `v<version>`. The
   [publish workflow](.github/workflows/npm-publish.yml) sends it to npm.

## License

[AGPL-3.0-or-later](COPYING)
