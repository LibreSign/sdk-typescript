<!--
  - SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->

# @libresign/sdk-typescript

TypeScript client for the [LibreSign](https://github.com/LibreSign/libresign) API.

> **Alpha.** Versions `0.0.1-alpha.N` are test builds of the SDK, generated from the
> `main` branch of LibreSign, and can change without notice. Install them with the
> `alpha` tag. Releases generated from a LibreSign tag come after the tests pass.

## Install

```sh
npm install @libresign/sdk-typescript@alpha
```

Requires Node.js 20 or later, or a browser.

## Use

```ts
import { createClient, unwrap, LibreSignError } from '@libresign/sdk-typescript'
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

### Uploading several documents

`documents.fileUpload` sends `multipart/form-data`: `file` for one document,
`files` (sent as `files[]`) for several, plus the optional `name`, `settings`
and `expectedFilesCount`.

PHP discards, without any error, the parts that go over `max_file_uploads`
(20 by default). The generated client sends `settings` as a JSON part with a
file name, so it takes one of those slots. To avoid losing documents silently:

- Always send `expectedFilesCount` (a string, such as `String(files.length)`),
  so the server rejects an incomplete batch with a 422.
- Send `settings`, even as `{}`, when uploading a batch. Without it the server
  cannot tell empty settings from settings that PHP dropped, and rejects
  batches that fill the limit.
- Keep batches below the limit (19 documents with the default of 20) or upload
  in several requests.

```ts
await unwrap(libresign.documents.fileUpload({
	name: 'Batch',
	settings: {},
	expectedFilesCount: String(files.length),
	files,
}))
```

This follows the `upload` route of LibreSign and has not been exercised against
a live server limit yet.

## Develop

Needs Docker to run the code generator.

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

The **Sync contract** workflow starts in two ways: by hand (Actions > Sync
contract > Run workflow, giving the branch, tag or commit of LibreSign to take
`openapi-full.json` from; the default is `main`), or by LibreSign, whose merge
into `main` that changes `openapi-full.json` sends a `repository_dispatch` of
type `openapi-updated` with the commit in `client_payload.ref`. It always builds
on the default branch of this repository, whichever branch it is started from.

- `sync` has a read-only token. It copies the file without editing it and
  records the commit and its SHA-256 in `openapi/source.json`.
- `build` (`generate`, `typecheck`, `build`, `test:package`) and `test`
  (`generate`, `test`) run in parallel on that result, each with a read-only
  token.
- `publish` runs none of that code. It checks that only the contract files
  changed, that `openapi-full.json` matches the SHA-256 in `source.json`, and
  that it is byte for byte what LibreSign has at the recorded commit (fetched
  again, from the repository and path the default branch records). Then it
  pushes `chore/sync-contract` and opens the pull request, or updates the open
  one that has the same head and the default branch as base, using the token of
  the workflow App (`WORKFLOW_SYNC_APP_CLIENT_ID` variable and
  `WORKFLOW_SYNC_APP_PRIVATE_KEY` secret of this repository, with contents and
  pull requests write access to it).

The pull request lists what changed in the contract: operations added,
removed or moved, whether the request side differs, the responses and statuses
that changed, and the schemas. "Request side" is the method, path, parameters
(of the operation and of the path item), request body, security and servers,
with every `#/components` reference resolved. It never bumps the version, tags
or publishes.

Same bytes from another commit still count: if the contract is identical but
the commit you ask for is not the recorded one (for example a release tag of
the commit that was recorded from `main`), only the recorded commit in
`source.json` moves, because the stable release gate reads it.

Because the branch is pushed with the App token and not with `GITHUB_TOKEN`, the
CI of this repository runs on the pull request on its own.

The same copy can be done locally; it needs network access. Set
`GITHUB_TOKEN` to avoid the anonymous rate limit of the GitHub API:

```sh
node scripts/sync-contract.mjs main   # or a tag, a branch or a commit
npm run generate
```

`build/sync-summary.md` is written only when something changes. A run that
finds everything in sync leaves any older copy of that file as it was.

`npm test` fails when `openapi-full.json` does not match the hash in
`source.json`.

### Code generator

The client is generated with the LibreSign fork of OpenAPI Generator, the same
image LibreSign uses in `tests/sdk-generation/generate.sh`, pinned by digest in
[scripts/generate.sh](scripts/generate.sh):

```
ghcr.io/libresign/openapi-generator-cli@sha256:e47db9e75af65e8a36852017b9b6c16cc804366fdcbceabb4969734d998e0559
```

It is built from commit `155b511fed32` of the `libresign/release` branch of
[LibreSign/openapi-generator](https://github.com/LibreSign/openapi-generator)
(version `7.29.0-SNAPSHOT`): upstream plus the `generateAnyOfAsUnion` option of
`typescript-axios`, merged in
[OpenAPITools/openapi-generator#25744](https://github.com/OpenAPITools/openapi-generator/pull/25744)
but not in a release yet. `npm run generate` fails if the option has no effect.
Move to the official image when a release includes it.

## Provenance

- The contract is recorded in [openapi/source.json](openapi/source.json), which
  is published with the package: LibreSign repository, commit and SHA-256 of
  `openapi-full.json`.
- The generator is the image digest above.
- Releases are published from GitHub Actions with
  [npm provenance](https://docs.npmjs.com/generating-provenance-statements),
  which links each version to the commit and workflow that built it.

## Release

1. Set the version in `package.json` and merge it into `main`.
2. Push the tag `v<version>` (for example `v0.0.1-alpha.1`). The
   [publish workflow](.github/workflows/npm-publish.yml) checks that the tag
   matches the version, runs the checks and publishes to npm with provenance.
   It needs the `NPM_TOKEN` secret of the repository.

[scripts/npm-tag.sh](scripts/npm-tag.sh) picks the npm tag and runs before the
publish step:

- A prerelease version (`-alpha.N`, `-beta.N`) is published under the npm tag of
  its identifier (`alpha`, `beta`). The identifier `latest` is refused, so a
  prerelease never becomes `latest`.
- A version without a prerelease suffix becomes `latest`, and only if the
  commit in `openapi/source.json` is tagged in the LibreSign repository. Until
  then the contract comes from LibreSign `main` and only prereleases can be
  published.

## License

[AGPL-3.0-or-later](COPYING)
