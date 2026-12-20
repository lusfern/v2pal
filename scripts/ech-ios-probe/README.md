# iOS ECH 验证

这个可选探针链接 App 使用的 Rust 核心，直接检查五个域名的 Cloudflare SNI 状态和请求取消行为。它请求 Atlas 与公开诊断页，不读写账号或系统 Cookie。运行前启动一台 Apple Silicon iOS 模拟器，并从仓库根目录执行下列命令。

```sh
export IPHONEOS_DEPLOYMENT_TARGET=16.4
export CARGO_TARGET_DIR="$(mktemp -d)"
cargo build --locked --release --manifest-path modules/v2pal-ech/rust/Cargo.toml --target aarch64-apple-ios-sim
xcrun --sdk iphonesimulator swiftc -target arm64-apple-ios16.4-simulator \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -O \
  -import-objc-header modules/v2pal-ech/ios/V2PalEchCore.h \
  scripts/ech-ios-probe/main.swift "$CARGO_TARGET_DIR/aarch64-apple-ios-sim/release/libv2pal_ech_core.a" \
  -framework Security -o "$CARGO_TARGET_DIR/probe"
xcrun simctl spawn booted "$CARGO_TARGET_DIR/probe"
```

App 的原生构建通过 CocoaPods 脚本自动编译静态库。已有 Rust 环境可直接使用，建议配合 rustup 安装 iOS 目标。没有 Cargo 的 Apple Silicon 构建机首次构建会在用户缓存目录下载校验过的 rustup 和 Rust 工具链。需要网络访问 Rust 官方下载站与 crates.io。只运行 JS 不需要安装 Rust。
