#!/usr/bin/env bash
# Independent offline QA. Temporary builds and ledgers are left in TMPDIR; nothing is deleted.
set -euo pipefail
cd "$(dirname "$0")/../../.."
: "${POSTIZ_HARNESS724_SCHEMA_ROOT:?Set the absolute path to the trusted Harness 724 checkout}"
export H724_TEST_BUILD
H724_TEST_BUILD="$(mktemp -d "${TMPDIR:-/tmp}/postiz724-qa-build.XXXXXX")"
export NODE_PATH="$PWD/node_modules${NODE_PATH:+:$NODE_PATH}"
node_modules/.bin/tsc -p tools/harness724/tsconfig.json --outDir "$H724_TEST_BUILD"
node --test tools/harness724/qa/*.test.cjs
