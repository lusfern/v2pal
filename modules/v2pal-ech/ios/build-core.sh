#!/bin/bash
set -euo pipefail
cd "$PODS_TARGET_SRCROOT/../rust"
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
# On clean EAS hosts, keep the pinned toolchain in the build cache, outside the project.
if ! command -v cargo >/dev/null; then
  cache="$HOME/Library/Caches/V2Pal/ECH"
  export CARGO_HOME="$cache/cargo" RUSTUP_HOME="$cache/rustup"
  export PATH="$CARGO_HOME/bin:$PATH"
  if ! command -v cargo >/dev/null; then
    [[ "$(uname -m)" == arm64 ]] || { echo 'Install Rust with rustup before building this target.'; exit 1; }
    mkdir -p "$cache"
    curl --fail --silent --show-error --retry 3 -o "$cache/rustup-init" https://static.rust-lang.org/rustup/archive/1.29.4/aarch64-apple-darwin/rustup-init
    echo "217d1f3386b158fa54c14e234bf59b060abfb955d511e2603e94ace0467796f8  $cache/rustup-init" | shasum -a 256 --check
    chmod +x "$cache/rustup-init"
    "$cache/rustup-init" -y --profile minimal --no-modify-path --default-toolchain 1.100.1
  fi
fi
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PROJECT_TEMP_DIR/ech-rust}"
# Xcode sets iOS flags globally. Cargo also runs macOS build scripts.
unset SDKROOT CFLAGS CXXFLAGS LDFLAGS CC CXX AR LD
libs=()
for arch in $ARCHS; do
  case "$PLATFORM_NAME-$arch" in
    iphoneos-arm64) target=aarch64-apple-ios ;;
    iphonesimulator-arm64) target=aarch64-apple-ios-sim ;;
    iphonesimulator-x86_64) target=x86_64-apple-ios ;;
    *) echo "Unsupported iOS target $PLATFORM_NAME-$arch"; exit 1 ;;
  esac
  if ! test -d "$(rustc --print target-libdir --target "$target")"; then
    rustup target add "$target"
  fi
  cargo build --locked --release --target "$target"
  libs+=("$CARGO_TARGET_DIR/$target/release/libv2pal_ech_core.a")
done
xcrun lipo -create "${libs[@]}" -output "$CONFIGURATION_BUILD_DIR/libv2pal_ech_core.a"
