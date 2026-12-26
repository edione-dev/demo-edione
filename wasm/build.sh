#!/bin/sh
# Builds the WebAssembly programs of the app: pb_hooks/as2.pb.wasm and pb_hooks/schematron.pb.wasm.
#   wasm/build.sh [as2|schematron]        (needs Rust and: rustup target add wasm32-wasip1)
# Always build with this script: a plain "cargo build" writes the paths of your home folder into the program.
set -eu
cd "$(dirname "$0")"
here=$(pwd)
RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo --remap-path-prefix=$here=/src --remap-path-prefix=$(rustc --print sysroot)=/rust"
export RUSTFLAGS
for name in ${1:-as2 schematron}; do
  (cd "$name" && cargo build --release --locked --target wasm32-wasip1)
  built="${CARGO_TARGET_DIR:-$name/target}/wasm32-wasip1/release/$name.wasm"
  if LC_ALL=C grep -q "$HOME" "$built"; then
    echo "$built still contains $HOME: not used" >&2
    exit 1
  fi
  cp "$built" "../pb_hooks/$name.pb.wasm"
  echo "pb_hooks/$name.pb.wasm"
done
