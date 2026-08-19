#!/usr/bin/env bash
# dsh-plugin-compat build:pure ESM,no compile step,just pack the tgz.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -f ./*.tgz
node --check lib/index.js
node --check lib/rules.js
node --check lib/market-lifecycle.js
node --check lib/market-protect.js
node --check lib/patch-clean.js
npm pack --silent