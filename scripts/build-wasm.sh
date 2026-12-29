#!/usr/bin/env bash
# Builds the browser Graph API for wasm32-unknown-unknown. Tree-sitter's C
# sources need a wasm C toolchain; point WASI_SDK_PATH at a wasi-sdk install.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
sdk="${WASI_SDK_PATH:?set WASI_SDK_PATH to a wasi-sdk directory}"
include="$(find "${CARGO_HOME:-$HOME/.cargo}/registry/src" -maxdepth 4 -path '*tree-sitter-language-*/wasm/include' -type d | head -n 1)"
if [ -z "$include" ]; then
  echo "tree-sitter-language wasm headers not found; run cargo fetch first" >&2
  exit 1
fi
if command -v cygpath >/dev/null 2>&1; then
  include="$(cygpath -m "$include")"
fi
export CC="$sdk/bin/clang"
export AR="$sdk/bin/llvm-ar"
export CFLAGS_wasm32_unknown_unknown="-isystem $include"
cd "$root"
rustup target add wasm32-unknown-unknown >/dev/null
cargo build --locked --release --target wasm32-unknown-unknown -p glyphibe-browser
node scripts/wasm-smoke.mjs "${CARGO_TARGET_DIR:-$root/target}/wasm32-unknown-unknown/release/glyphibe_browser.wasm"
