#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PWD/.deps/buildtools/cmake/data/bin:$PATH"
for version in 30 29; do
  support="${DEVKIT_ROOT:-$PWD/.deps}/$version/Support"
  cmake -S . -DAC_ADDON_FOR_DISTRIBUTION=ON -B "build$version" -DAC_VERSION="$version" -DAC_API_DEVKIT_DIR="$support" -DCMAKE_BUILD_TYPE=Release
  cmake --build "build$version" --parallel 4
  ctest --test-dir "build$version" --output-on-failure
  output="artifacts/AC$version-macOS-arm64"
  mkdir -p "$output"
  ditto "build$version/Release/Urbai.bundle" "$output/Urbai.bundle"
  codesign --force --sign - "$output/Urbai.bundle"
  codesign --verify --strict "$output/Urbai.bundle"
  file "$output/Urbai.bundle/Contents/MacOS/Urbai"
  ditto -c -k --keepParent "$output/Urbai.bundle" "$output-registered.zip"
done
(cd artifacts && shasum -a 256 *-registered.zip > SHA256SUMS)
