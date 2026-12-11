#!/bin/sh
# SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Regenerates src/generated from openapi/openapi-full.json. Requires Docker.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
# The tag follows the Dockerfile, so a new pinned commit rebuilds the image.
image="libresign-sdk-generator:$(git hash-object generator/Dockerfile | cut -c1-12)"
docker image inspect "$image" >/dev/null 2>&1 || docker build -t "$image" generator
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
