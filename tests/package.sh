#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
dest="${1:?Provide a new absolute staging directory}"
app="$dest/HS File.app"
test ! -e "$app"
(cd src-tauri && cargo build --locked --release)
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp src-tauri/target/release/hs-file "$app/Contents/MacOS/"
cp "$(ls -t src-tauri/target/release/build/hs-file-*/out/hs-alpha | head -1)" "$app/Contents/MacOS/"
cp -R src-tauri/show-fonts "$app/Contents/Resources/"
cp src-tauri/icons/icon.icns "$app/Contents/Resources/"
cat > "$app/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>NSCameraUsageDescription</key><string>HS File dùng camera hoặc card Capture để xem trước và phát hình lên Program.</string>
<key>CFBundleIdentifier</key><string>studio.hs.hsfile</string>
<key>CFBundleName</key><string>HS File</string>
<key>CFBundleDisplayName</key><string>HS File</string>
<key>CFBundleVersion</key><string>21</string>
<key>CFBundleShortVersionString</key><string>0.5.16</string>
<key>CFBundleExecutable</key><string>hs-file</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIconFile</key><string>icon.icns</string>
<key>NSHighResolutionCapable</key><true/>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>NSAppleEventsUsageDescription</key><string>HS File dùng PowerPoint xuất bản sao tạm để giữ bố cục và phông chữ khi chiếu.</string>
<key>NSPrincipalClass</key><string>NSApplication</string>
</dict></plist>
EOF
bash src-tauri/player/build.sh "$app/Contents/MacOS/hs-player"
set -e
child="$app/Contents/Helpers/HS File Player.app/Contents"
mkdir -p "$child/MacOS" "$child/Resources"
mv "$app/Contents/MacOS/hs-player" "$child/MacOS/hs-player"
cp "$app/Contents/Resources/icon.icns" "$child/Resources/icon.icns"
cat >"$child/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>NSCameraUsageDescription</key><string>HS File dùng camera hoặc card Capture để xem trước và phát hình lên Program.</string>
<key>CFBundleIdentifier</key><string>studio.hs.hsfile.player</string>
<key>CFBundleName</key><string>hs-player</string>
<key>CFBundleExecutable</key><string>hs-player</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIconFile</key><string>icon.icns</string>
<key>LSUIElement</key><true/>
<key>CFBundleVersion</key><string>1</string>
</dict></plist>
PLIST
codesign --force --sign - "$child/.."

codesign --force --sign - "$app/Contents/MacOS/hs-alpha"
codesign --force --sign - "$app"
codesign --verify --deep --strict --verbose=2 "$app"
