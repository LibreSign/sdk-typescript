#!/bin/sh
# SPDX-FileCopyrightText: 2026 LibreCode coop and contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Prints the npm dist-tag to publish package.json's version under, or fails.
# Run it from the package root.
#
# - A prerelease goes under the tag of its identifier (alpha, beta). The
#   identifier "latest" is refused: only a stable version may become latest.
# - A stable version is accepted only if openapi/source.json points at a commit
#   that is tagged in the LibreSign repository, so that stable releases come
#   from a LibreSign release and not from main.
set -eu
version=$(node -p 'require("./package.json").version')
case "$version" in
	*-*)
		prerelease=${version#*-}
		tag=${prerelease%%.*}
		if [ "$tag" = latest ]; then
			echo "The prerelease identifier of $version is \"latest\", which is reserved for stable versions." >&2
			exit 1
		fi
		echo "$tag"
		;;
	*)
		repository=$(node -p 'require("./openapi/source.json").repository')
		commit=$(node -p 'require("./openapi/source.json").commit')
		# A lightweight tag lists the commit itself, an annotated one lists it as <tag>^{}.
		if ! git ls-remote --tags "$repository" | awk -v commit="$commit" '$1 == commit { found = 1 } END { exit !found }'; then
			echo "Stable version $version needs a contract from a tagged LibreSign release, but $commit is not tagged in $repository." >&2
			exit 1
		fi
		echo latest
		;;
esac
