#!/usr/bin/env bash
# Runs the Harness 724 panel alone on this computer: panel.sh offline | local | composer | cloud
set -euo pipefail
cd "$(dirname "$0")/../.."
mode="${1:-offline}"
[[ "$mode" == offline || "$mode" == local || "$mode" == composer || "$mode" == cloud ]] || { echo "Usage: panel.sh offline|local|composer|cloud" >&2; exit 2; }
[[ "$mode" == offline || "$mode" == cloud || "$(uname)" == Darwin ]] || { echo "This mode needs the owner's Mac." >&2; exit 2; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' || { echo "Node 24 or later is needed." >&2; exit 2; }
# The cloud rehearsal knows no Harness at all.
[[ "$mode" == cloud ]] || : "${POSTIZ_HARNESS724_SCHEMA_ROOT:?Set the absolute path to the trusted Harness 724 checkout}"
export H724_TEST_BUILD
H724_TEST_BUILD="$(mktemp -d "${TMPDIR:-/tmp}/postiz724-panel.XXXXXX")"
export NODE_PATH="$H724_TEST_BUILD/modules:$PWD/node_modules${NODE_PATH:+:$NODE_PATH}"
node_modules/.bin/tsc -p tools/harness724/tsconfig.json --outDir "$H724_TEST_BUILD"
mkdir -p "$H724_TEST_BUILD/modules/@gitroom"
ln -s "$H724_TEST_BUILD/libraries/helpers/src" "$H724_TEST_BUILD/modules/@gitroom/helpers"
ln -s "$H724_TEST_BUILD/libraries/react-shared-libraries/src" "$H724_TEST_BUILD/modules/@gitroom/react"
ln -s "$H724_TEST_BUILD/apps/frontend/src" "$H724_TEST_BUILD/modules/@gitroom/frontend"
umask 077
exec node tools/harness724/panel.cjs "$mode"
