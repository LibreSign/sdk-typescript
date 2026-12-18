#!/bin/sh
# SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Regenerates src/generated from openapi/openapi-full.json. Requires Docker.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
# OpenAPI Generator 7.29.0-SNAPSHOT from the LibreSign fork (branch libresign/release,
# commit 155b511fed32): upstream plus OpenAPITools/openapi-generator#25744, which adds
# generateAnyOfAsUnion. Same image as LibreSign's tests/sdk-generation/generate.sh.
# TODO: move to the first upstream release that includes #25744 (latest is v7.28.0).
# The image is public, multi-arch and pinned by digest.
image='ghcr.io/libresign/openapi-generator-cli@sha256:e47db9e75af65e8a36852017b9b6c16cc804366fdcbceabb4969734d998e0559'
node scripts/prepare-spec.mjs
rm -rf -- "$root/src/generated"
mkdir -p "$root/src/generated"
docker run --rm --user "$(id -u):$(id -g)" -v "$root:/local" "$image" generate \
	-i /local/build/openapi.json \
	-g typescript-axios \
	-o /local/src/generated \
	--additional-properties=useSingleRequestParameter=true,generateAnyOfAsUnion=true \
	--type-mappings any=unknown \
	--language-specific-primitives unknown \
	--global-property apis,models,supportingFiles,apiDocs=false,modelDocs=false
# The option is silently ignored by generators without it, so fail loudly.
if grep -rq '^export interface FileListResponseDataInner ' "$root/src/generated"; then
	echo 'generateAnyOfAsUnion had no effect: FileListResponseDataInner was generated as a merged interface' >&2
	exit 1
fi
