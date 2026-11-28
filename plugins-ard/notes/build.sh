#!/bin/bash
# build.sh: bundles the plugin against the SDK in this repo into dist/index.js (same options as the v2 showcase).
set -euo pipefail
cd "$(dirname "$0")"; sdk="../../packages/plugin-sdk/src"
npx --yes esbuild@0.28.2 src/index.tsx --outfile=dist/index.js --bundle --format=iife --platform=neutral --target=es2022 \
  --jsx=automatic --jsx-import-source=@ardia/plugin-sdk --legal-comments=none --charset=utf8 --log-level=warning \
  --alias:@ardia/plugin-sdk/jsx-runtime="$sdk/jsxRuntime.ts" --alias:@ardia/plugin-sdk/jsx-dev-runtime="$sdk/jsxRuntime.ts" \
  --alias:@ardia/plugin-sdk="$sdk/index.ts"
