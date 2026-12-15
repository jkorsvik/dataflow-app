#!/usr/bin/env bash
# Check the distributed files and launch the copy installed from the mounted DMG.
set -euo pipefail
trap 'echo "::error title=macOS packages::Check failed at line $LINENO"' ERR

version=$(jq -r .version src-tauri/tauri.conf.json)
identifier=$(jq -r .identifier src-tauri/tauri.conf.json)
case "$(uname -m)" in
  arm64) arch=aarch64 ;;
  x86_64) arch=x64 ;;
  *) exit 2 ;;
esac
prefix="${INSTALLERS:-installers}/DataFlow_${version}_$arch"
work=$(mktemp -d "${TMPDIR:-/tmp}/dataflow.XXXXXX")
mounted=false
pid=
cleanup() {
  if [[ -n "$pid" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  if $mounted; then hdiutil detach "$work/volume"; fi
}
trap cleanup EXIT

hdiutil verify "$prefix.dmg"
hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$work/volume" "$prefix.dmg"
mounted=true
mkdir "$work/Applications" "$work/archive"
app="$work/Applications/DataFlow.app"
ditto "$work/volume/DataFlow.app" "$app"
hdiutil detach "$work/volume"
mounted=false
tar -xzf "$prefix.app.tar.gz" -C "$work/archive"
diff -qr "$work/archive/DataFlow.app" "$app"

info="$app/Contents/Info.plist"
plist() { /usr/libexec/PlistBuddy -c "Print :$1" "$info"; }
test "$(plist CFBundleIdentifier)" = "$identifier"
test "$(plist CFBundleShortVersionString)" = "$version"
binary="$app/Contents/MacOS/$(plist CFBundleExecutable)"
test -x "$binary"
test "$(lipo -archs "$binary")" = "$(uname -m)"
for copy in "$app" "$work/archive/DataFlow.app"; do
  codesign --verify --deep --strict --verbose=2 "$copy"
done
if [[ "${REQUIRE_SIGNING:-false}" == true ]]; then
  identity="${APPLE_SIGNING_IDENTITY:?Set the expected Developer ID Application identity}"
  [[ "$identity" == "Developer ID Application: "* ]]
  codesign -dv --verbose=4 "$app" 2>&1 | grep -Fx "Authority=$identity"
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose "$app"
  signature='Developer ID with notarization'
else
  codesign -dv --verbose=4 "$app" 2>&1 | grep -F 'Signature=adhoc'
  signature='ad hoc'
fi
echo "::notice title=macOS packages::Verified $version on $(uname -m), matching DMG and app archive, $signature signature."
"$binary" &
pid=$!
swift scripts/check_window.swift "$pid"
