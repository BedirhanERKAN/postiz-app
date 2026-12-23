#!/usr/bin/env bash
# Offline, but with everything real except Instagram and the owner: page server, controller, bridge, Browser Assistants 1.3.0,
# its extension and a throwaway headless Chrome. See rig130.mjs. Needs macOS, Google Chrome and Node 26 for Browser Assistants.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${POSTIZ_HARNESS724_SCHEMA_ROOT:?Set the absolute path to the Browser Assistants 1.3.0 checkout}" "${POSTIZ_HARNESS724_NODE:?Set the Node 26 that runs it}"
export H724_TEST_BUILD
H724_TEST_BUILD="$(mktemp -d "${TMPDIR:-/tmp}/postiz724-build.XXXXXX")"
export NODE_PATH="$H724_TEST_BUILD/modules:$PWD/node_modules${NODE_PATH:+:$NODE_PATH}"
node_modules/.bin/tsc -p tools/harness724/tsconfig.json --outDir "$H724_TEST_BUILD"
mkdir -p "$H724_TEST_BUILD/modules/@gitroom"
ln -s "$H724_TEST_BUILD/libraries/helpers/src" "$H724_TEST_BUILD/modules/@gitroom/helpers"
ln -s "$H724_TEST_BUILD/libraries/react-shared-libraries/src" "$H724_TEST_BUILD/modules/@gitroom/react"
ln -s "$H724_TEST_BUILD/apps/frontend/src" "$H724_TEST_BUILD/modules/@gitroom/frontend"
umask 077
exec "$POSTIZ_HARNESS724_NODE" --test tools/harness724/preview130-e2e.test.mjs
