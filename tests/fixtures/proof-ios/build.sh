#!/bin/sh
# Builds the sample app for the simulator with nothing but Xcode's own compiler.
set -e
APP=build/Proof.app
rm -rf "$APP"; mkdir -p "$APP"
xcrun -sdk iphonesimulator swiftc -parse-as-library -target "$(uname -m)-apple-ios17.0-simulator" Proof/*.swift -o "$APP/Proof"
cat > "$APP/Info.plist" <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Proof</string>
<key>CFBundleIdentifier</key><string>com.example.proof</string>
<key>CFBundleName</key><string>Proof</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>MinimumOSVersion</key><string>17.0</string>
<key>UILaunchScreen</key><dict/>
<key>UIDeviceFamily</key><array><integer>1</integer></array>
</dict></plist>
P
codesign -s - -f "$APP" 2>/dev/null
