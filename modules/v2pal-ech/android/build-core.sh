#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
RUST_DIR="$SCRIPT_DIR/../rust"
cd "$RUST_DIR"

export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

# On clean EAS hosts (Linux/macOS), keep the pinned toolchain in a cache directory outside the repo.
if ! command -v cargo >/dev/null 2>&1; then
  host_os="$(uname -s)"
  host_arch="$(uname -m)"
  if [[ "$host_os" == "Darwin" ]]; then
    cache="$HOME/Library/Caches/V2Pal/ECH"
  else
    cache="${XDG_CACHE_HOME:-$HOME/.cache}/v2pal/ech"
  fi
  export CARGO_HOME="$cache/cargo" RUSTUP_HOME="$cache/rustup"
  export PATH="$CARGO_HOME/bin:$PATH"
  if ! command -v cargo >/dev/null 2>&1; then
    case "$host_os-$host_arch" in
      Linux-x86_64)
        rustup_triple="x86_64-unknown-linux-gnu"
        rustup_sha256="dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13"
        ;;
      Linux-aarch64|Linux-arm64)
        rustup_triple="aarch64-unknown-linux-gnu"
        rustup_sha256="62688ed6e38d7331725d3d7d6029811188350be85d74f07f6edf22929a8a9125"
        ;;
      Darwin-arm64)
        rustup_triple="aarch64-apple-darwin"
        rustup_sha256="217d1f3386b158fa54c14e234bf59b060abfb955d511e2603e94ace0467796f8"
        ;;
      *)
        echo "Install Rust with rustup before building V2PalEch on $host_os-$host_arch." >&2
        exit 1
        ;;
    esac
    mkdir -p "$cache"
    curl --fail --silent --show-error --retry 3 \
      -o "$cache/rustup-init" \
      "https://static.rust-lang.org/rustup/archive/1.29.4/${rustup_triple}/rustup-init"
    if command -v sha256sum >/dev/null 2>&1; then
      echo "${rustup_sha256}  $cache/rustup-init" | sha256sum --check
    else
      echo "${rustup_sha256}  $cache/rustup-init" | shasum -a 256 --check
    fi
    chmod +x "$cache/rustup-init"
    "$cache/rustup-init" -y --profile minimal --no-modify-path --default-toolchain 1.100.1
  fi
fi

OUT_DIR="${OUT_DIR:-$SCRIPT_DIR/build/generated/jniLibs}"
MIN_SDK="${MIN_SDK:-26}"
ABIS_RAW="${ABIS:-arm64-v8a}"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$SCRIPT_DIR/build/ech-rust}"

if [[ -z "${ANDROID_NDK_HOME:-}" ]]; then
  SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
  if [[ -d "$SDK_ROOT/ndk" ]]; then
    ANDROID_NDK_HOME="$(ls -1d "$SDK_ROOT"/ndk/* 2>/dev/null | sort -V | tail -n 1 || true)"
  fi
fi

if [[ -z "${ANDROID_NDK_HOME:-}" || ! -d "$ANDROID_NDK_HOME" ]]; then
  echo "ANDROID_NDK_HOME is not set and no NDK was found under Android SDK." >&2
  exit 1
fi

TOOLCHAIN_BIN=""
for candidate in "$ANDROID_NDK_HOME"/toolchains/llvm/prebuilt/*/bin; do
  if [[ -d "$candidate" ]]; then
    TOOLCHAIN_BIN="$candidate"
    break
  fi
done

if [[ -z "$TOOLCHAIN_BIN" ]]; then
  echo "Unable to locate LLVM toolchain under $ANDROID_NDK_HOME" >&2
  exit 1
fi

unset SDKROOT CFLAGS CXXFLAGS LDFLAGS CC CXX AR LD

IFS=', ' read -r -a ABI_LIST <<< "$ABIS_RAW"
mkdir -p "$OUT_DIR"

for abi in "${ABI_LIST[@]}"; do
  [[ -n "$abi" ]] || continue
  case "$abi" in
    arm64-v8a)
      target="aarch64-linux-android"
      cargo_env="AARCH64_LINUX_ANDROID"
      cc_env="aarch64_linux_android"
      clang_prefix="aarch64-linux-android"
      ;;
    armeabi-v7a)
      target="armv7-linux-androideabi"
      cargo_env="ARMV7_LINUX_ANDROIDEABI"
      cc_env="armv7_linux_androideabi"
      clang_prefix="armv7a-linux-androideabi"
      ;;
    x86)
      target="i686-linux-android"
      cargo_env="I686_LINUX_ANDROID"
      cc_env="i686_linux_android"
      clang_prefix="i686-linux-android"
      ;;
    x86_64)
      target="x86_64-linux-android"
      cargo_env="X86_64_LINUX_ANDROID"
      cc_env="x86_64_linux_android"
      clang_prefix="x86_64-linux-android"
      ;;
    *)
      echo "Unsupported Android ABI: $abi" >&2
      exit 1
      ;;
  esac

  clang_cc="$TOOLCHAIN_BIN/${clang_prefix}${MIN_SDK}-clang"
  clang_cxx="$TOOLCHAIN_BIN/${clang_prefix}${MIN_SDK}-clang++"
  if [[ ! -x "$clang_cc" ]]; then
    echo "Missing NDK compiler: $clang_cc" >&2
    exit 1
  fi

  if ! test -d "$(rustc --print target-libdir --target "$target" 2>/dev/null)"; then
    rustup target add "$target"
  fi

  export "CARGO_TARGET_${cargo_env}_LINKER=$clang_cc"
  export "CARGO_TARGET_${cargo_env}_RUSTFLAGS=-C link-arg=-Wl,-z,max-page-size=16384"
  export "CC_${cc_env}=$clang_cc"
  export "CXX_${cc_env}=$clang_cxx"
  export "AR_${cc_env}=$TOOLCHAIN_BIN/llvm-ar"
  export "RANLIB_${cc_env}=$TOOLCHAIN_BIN/llvm-ranlib"

  cargo rustc --locked --release --target "$target" --lib --crate-type=cdylib

  src_so="$CARGO_TARGET_DIR/$target/release/libv2pal_ech_core.so"
  dst_dir="$OUT_DIR/$abi"
  mkdir -p "$dst_dir"
  cp "$src_so" "$dst_dir/libv2pal_ech_core.so"
  if [[ -x "$TOOLCHAIN_BIN/llvm-strip" ]]; then
    "$TOOLCHAIN_BIN/llvm-strip" --strip-unneeded "$dst_dir/libv2pal_ech_core.so" || true
  fi
done
