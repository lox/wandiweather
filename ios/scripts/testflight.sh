#!/usr/bin/env bash
# Archive WandiWeather and upload it to TestFlight without creating a development certificate.
#
# Usage: ios/scripts/testflight.sh <build-number> [--export-only]
#
# Needs Xcode and an App Store Connect API key in ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH,
# and APPLE_TEAM_ID. See ios/RELEASING.md for why the archive is built unsigned.
set -euo pipefail

BUILD_NUMBER="${1:?usage: $0 <build-number> [--export-only]}"
DESTINATION=upload
[[ "${2:-}" == "--export-only" ]] && DESTINATION=export

: "${ASC_KEY_ID:?}" "${ASC_ISSUER_ID:?}" "${ASC_KEY_PATH:?}" "${APPLE_TEAM_ID:?}"

IOS_DIR="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
ARCHIVE="$WORK/WandiWeather.xcarchive"
APP="$ARCHIVE/Products/Applications/WandiWeather.app"
AUTH=(-allowProvisioningUpdates
  -authenticationKeyPath "$ASC_KEY_PATH"
  -authenticationKeyID "$ASC_KEY_ID"
  -authenticationKeyIssuerID "$ASC_ISSUER_ID")

entitlements() { # <bundle-id> [extra plist lines]
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>application-identifier</key><string>$APPLE_TEAM_ID.$1</string>
<key>com.apple.developer.team-identifier</key><string>$APPLE_TEAM_ID</string>
${2:-}
</dict></plist>
EOF
}

echo "==> Archiving build $BUILD_NUMBER unsigned"
xcodebuild archive -project "$IOS_DIR/WandiWeather.xcodeproj" -scheme WandiWeather \
  -configuration Release -destination "generic/platform=iOS" -archivePath "$ARCHIVE" \
  CURRENT_PROJECT_VERSION="$BUILD_NUMBER" CODE_SIGNING_ALLOWED=NO -quiet

# Export re-signs with each bundle's existing entitlements, and an unsigned bundle has none.
# Placeholder-sign with the release entitlements so push (Live Activities) survives export.
echo "==> Applying release entitlements"
entitlements com.wandiweather.app.widgets > "$WORK/widgets.entitlements"
entitlements com.wandiweather.app "<key>aps-environment</key><string>production</string>" > "$WORK/app.entitlements"
codesign -f -s - --entitlements "$WORK/widgets.entitlements" "$APP/PlugIns/WandiWeatherWidgets.appex"
codesign -f -s - --entitlements "$WORK/app.entitlements" "$APP"

cat > "$WORK/ExportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>$DESTINATION</string>
<key>signingStyle</key><string>automatic</string>
<key>teamID</key><string>$APPLE_TEAM_ID</string>
</dict></plist>
EOF

echo "==> Exporting with cloud-managed Apple Distribution signing ($DESTINATION)"
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist "$WORK/ExportOptions.plist" \
  -exportPath "$WORK/export" "${AUTH[@]}"

if [[ "$DESTINATION" == export ]]; then
  cd "$WORK/export" && unzip -q WandiWeather.ipa
  for bundle in Payload/WandiWeather.app Payload/WandiWeather.app/PlugIns/WandiWeatherWidgets.appex; do
    echo "--- $bundle"
    codesign -dvv "$bundle" 2>&1 | grep "Authority=Apple Distribution"
    codesign -d --entitlements - --xml "$bundle" | plutil -p -
  done
  echo "IPA: $WORK/export/WandiWeather.ipa"
fi
