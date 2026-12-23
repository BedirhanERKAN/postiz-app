#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${POSTIZ_HARNESS724_SCHEMA_ROOT:?Set the absolute path to the trusted Harness 724 checkout}"
export H724_TEST_BUILD
H724_TEST_BUILD="$(mktemp -d "${TMPDIR:-/tmp}/postiz724-build.XXXXXX")"
export NODE_PATH="$H724_TEST_BUILD/modules:$PWD/node_modules${NODE_PATH:+:$NODE_PATH}"
node_modules/.bin/tsc -p tools/harness724/tsconfig.json --outDir "$H724_TEST_BUILD"
mkdir -p "$H724_TEST_BUILD/modules/@gitroom"
ln -s "$H724_TEST_BUILD/libraries/helpers/src" "$H724_TEST_BUILD/modules/@gitroom/helpers"
ln -s "$H724_TEST_BUILD/libraries/react-shared-libraries/src" "$H724_TEST_BUILD/modules/@gitroom/react"
ln -s "$H724_TEST_BUILD/apps/frontend/src" "$H724_TEST_BUILD/modules/@gitroom/frontend"
node --test tools/harness724/delivery.test.cjs tools/harness724/schedule.test.cjs tools/harness724/offline.test.cjs tools/harness724/local.test.cjs tools/harness724/inventory.test.cjs tools/harness724/panel.test.cjs tools/harness724/composer.test.cjs \
  tools/harness724/preview130-api.test.cjs tools/harness724/preview130-ui.test.cjs tools/harness724/preview130/bridge.test.mjs tools/harness724/preview130/final.test.mjs tools/harness724/pilot/*.test.mjs tools/harness724/platforms/*/*.test.mjs tools/harness724/preview130/foreground.test.mjs tools/harness724/preview130/real.test.mjs tools/harness724/lite/lite.test.mjs tools/harness724/cloud-link/cloud.test.cjs tools/harness724/cloud-link/cloud-panel.test.cjs
