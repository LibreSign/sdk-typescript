/*
 * SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
// Installs the packed tarball in an empty project and loads it as ESM and as
// CommonJS, which catches problems that the tests on the sources cannot see.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const directory = mkdtempSync(join(tmpdir(), 'libresign-sdk-'))
const run = (command, args, cwd = directory) => execFileSync(command, args, { cwd, encoding: 'utf8' })
try {
	const [{ filename }] = JSON.parse(run('npm', ['pack', '--json', '--pack-destination', directory], resolve('.')))
	writeFileSync(join(directory, 'package.json'), '{"private":true}')
	run('npm', ['install', '--silent', join(directory, filename)])
	const check = 'if (typeof createClient({ baseUrl: "https://x.test" }).identity.accountMe !== "function") process.exit(1)'
	run('node', ['--input-type=module', '-e', `import { createClient } from "@libresign/sdk-typescript"; ${check}`])
	// Tools read the package.json of their dependencies; exports must not hide it.
	run('node', ['--input-type=commonjs', '-e', 'if (require("@libresign/sdk-typescript/package.json").name !== "@libresign/sdk-typescript") process.exit(1)'])
	run('node', ['--input-type=commonjs', '-e', `const { createClient } = require("@libresign/sdk-typescript"); ${check}`])
	console.log(`PASS: ${filename} loads as ESM and CommonJS`)
} finally {
	rmSync(directory, { recursive: true, force: true })
}
