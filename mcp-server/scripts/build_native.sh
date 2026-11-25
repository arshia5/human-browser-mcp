#!/usr/bin/env bash
# Builds a universal (arm64 + x86_64) ad-hoc-signed ghi-input helper into native/bin.
set -euo pipefail
cd "$(dirname "$0")/../native"; mkdir -p bin build
for arch in arm64 x86_64; do swiftc -O -swift-version 5 -target "$arch-apple-macos12.0" src/main.swift -o "build/ghi-input-$arch" -framework AppKit -framework Carbon -framework ApplicationServices; done
lipo -create build/ghi-input-arm64 build/ghi-input-x86_64 -output bin/ghi-input
codesign --force --sign - --identifier com.ghi.input bin/ghi-input
lipo -info bin/ghi-input; shasum -a 256 bin/ghi-input | tee bin/ghi-input.sha256
