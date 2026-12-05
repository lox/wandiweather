#!/usr/bin/env bash
# Archive WandiWeather with a release (GM) Xcode and upload it to App Store Connect / TestFlight
# without creating a development certificate.
#
# Usage: ios/scripts/testflight.sh <build-number> [--export-only]
#
# Needs a non-beta Xcode and an App Store Connect API key in ASC_KEY_ID, ASC_ISSUER_ID,
# ASC_KEY_PATH, and APPLE_TEAM_ID. See ios/RELEASING.md for details.
set -euo pipefail

BUILD_NUMBER="${1:?usage: $0 <build-number> [--export-only]}"
DESTINATION=upload
[[ "${2:-}" == "--export-only" ]] && DESTINATION=export

: "${ASC_KEY_ID:?}" "${ASC_ISSUER_ID:?}" "${ASC_KEY_PATH:?}" "${APPLE_TEAM_ID:?}"

plist_val() { # <plist> <key>
  /usr/libexec/PlistBuddy -c "Print :$2" "$1" 2>/dev/null || true
}

xcode_app_for_dev_dir() { # <developer-dir>
  local dev_dir="${1%/}"
  local app_dir="${dev_dir%/Contents/Developer}"
  [[ "$app_dir" != "$dev_dir" && -d "$app_dir/Contents" ]] || return 1
  local real_app
  real_app="$(cd "$app_dir" 2>/dev/null && pwd -P)" || return 1
  [[ "$(plist_val "$real_app/Contents/Info.plist" CFBundleIdentifier)" == "com.apple.dt.Xcode" ]] || return 1
  [[ -x "$real_app/Contents/Developer/usr/bin/xcodebuild" ]] || return 1
  printf '%s\n' "$real_app"
}

is_beta_xcode() { # <real-xcode-app>
  local app="$1"
  local base icon pbv sdk_pbv
  base="$(basename "$app" | tr '[:upper:]' '[:lower:]')"
  icon="$(printf '%s%s' \
    "$(plist_val "$app/Contents/Info.plist" CFBundleIconName)" \
    "$(plist_val "$app/Contents/Info.plist" CFBundleIconFile)" | tr '[:upper:]' '[:lower:]')"
  pbv="$(plist_val "$app/Contents/version.plist" ProductBuildVersion)"
  sdk_pbv="$(plist_val "$app/Contents/Developer/Platforms/iPhoneOS.platform/version.plist" ProductBuildVersion)"
  [[ "$base" == *beta* || "$icon" == *beta* ]] && return 0
  [[ "$pbv" =~ ^[0-9]+[A-Z]5[0-9]{3}[a-z]$ || "$sdk_pbv" =~ ^[0-9]+[A-Z]5[0-9]{3}[a-z]$ ]] && return 0
  return 1
}

is_rc_xcode() { # <real-xcode-app>
  local base
  base="$(basename "$1" | tr '[:upper:]' '[:lower:]')"
  [[ "$base" =~ (^|[-_ .])rc([0-9]*)\.app$ ]]
}

xcode_summary() { # <real-xcode-app>
  local app="$1"
  local ver pbv
  ver="$(plist_val "$app/Contents/Info.plist" CFBundleShortVersionString)"
  pbv="$(plist_val "$app/Contents/version.plist" ProductBuildVersion)"
  printf 'Xcode %s (%s) at %s' "${ver:-unknown}" "${pbv:-unknown}" "$app"
}

xcode_sort_line() { # <real-xcode-app>
  local app="$1" gm_rank=1 ver bver v1 v2 v3 b1 b2 b3 _
  if is_rc_xcode "$app"; then gm_rank=0; fi
  ver="$(plist_val "$app/Contents/Info.plist" CFBundleShortVersionString)"
  bver="$(plist_val "$app/Contents/Info.plist" CFBundleVersion)"
  IFS=. read -r v1 v2 v3 _ <<< "${ver:-0}"
  IFS=. read -r b1 b2 b3 _ <<< "${bver:-0}"
  v1="${v1//[^0-9]/}"; v2="${v2//[^0-9]/}"; v3="${v3//[^0-9]/}"
  b1="${b1//[^0-9]/}"; b2="${b2//[^0-9]/}"; b3="${b3//[^0-9]/}"
  printf '%d %06d %06d %06d %08d %08d %08d\t%s\n' \
    "$gm_rank" \
    "$((10#${v1:-0}))" "$((10#${v2:-0}))" "$((10#${v3:-0}))" \
    "$((10#${b1:-0}))" "$((10#${b2:-0}))" "$((10#${b3:-0}))" \
    "$app"
}

select_release_xcode() {
  local selected_app="" active_dev="" active_app="" candidate="" real_app="" candidates=""

  if [[ -n "${DEVELOPER_DIR:-}" ]]; then
    if ! selected_app="$(xcode_app_for_dev_dir "$DEVELOPER_DIR")"; then
      echo "error: DEVELOPER_DIR ($DEVELOPER_DIR) is not a valid Xcode Developer directory (expected .../Xcode*.app/Contents/Developer)." >&2
      exit 1
    fi
    if is_beta_xcode "$selected_app"; then
      echo "error: DEVELOPER_DIR points to a beta Xcode ($(xcode_summary "$selected_app"))." >&2
      echo "App Store Connect rejects builds created with beta versions of Xcode. Point DEVELOPER_DIR to a release (GM) Xcode." >&2
      exit 1
    fi
    export DEVELOPER_DIR="$selected_app/Contents/Developer"
    echo "==> Using $(xcode_summary "$selected_app")"
    return
  fi

  active_dev="$(xcode-select -p 2>/dev/null || true)"
  if [[ -n "$active_dev" ]]; then
    active_app="$(xcode_app_for_dev_dir "$active_dev" 2>/dev/null || true)"
  fi

  if [[ -n "$active_app" ]] && ! is_beta_xcode "$active_app" && ! is_rc_xcode "$active_app"; then
    export DEVELOPER_DIR="$active_app/Contents/Developer"
    echo "==> Using $(xcode_summary "$active_app")"
    return
  fi

  if [[ -n "$active_app" ]] && ! is_beta_xcode "$active_app"; then
    candidates+="$(xcode_sort_line "$active_app")"$'\n'
  fi

  for candidate in /Applications/Xcode*.app; do
    [[ -d "$candidate" ]] || continue
    real_app="$(xcode_app_for_dev_dir "$candidate/Contents/Developer" 2>/dev/null || true)"
    [[ -n "$real_app" ]] || continue
    is_beta_xcode "$real_app" && continue
    candidates+="$(xcode_sort_line "$real_app")"$'\n'
  done

  if [[ -n "$candidates" ]]; then
    selected_app="$(printf '%s' "$candidates" | LC_ALL=C sort -r | awk -F'\t' 'NR == 1 { print $2 }')"
  fi

  if [[ -z "$selected_app" ]]; then
    if [[ -n "$active_app" ]]; then
      echo "error: no release (GM) Xcode found; active Xcode is a beta ($(xcode_summary "$active_app"))." >&2
    else
      echo "error: no release (GM) Xcode found in /Applications." >&2
    fi
    echo "App Store Connect rejects builds created with beta versions of Xcode. Install a release (GM) Xcode or set DEVELOPER_DIR." >&2
    exit 1
  fi

  export DEVELOPER_DIR="$selected_app/Contents/Developer"
  if [[ -n "$active_app" ]] && is_beta_xcode "$active_app"; then
    echo "==> Active $(xcode_summary "$active_app") is a beta; switching to $(xcode_summary "$selected_app")"
  else
    echo "==> Using $(xcode_summary "$selected_app")"
  fi
}

select_release_xcode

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
  echo "--- Build metadata"
  echo "DTXcode=$(plist_val Payload/WandiWeather.app/Info.plist DTXcode) DTXcodeBuild=$(plist_val Payload/WandiWeather.app/Info.plist DTXcodeBuild) DTSDKName=$(plist_val Payload/WandiWeather.app/Info.plist DTSDKName) DTSDKBuild=$(plist_val Payload/WandiWeather.app/Info.plist DTSDKBuild)"
  for bundle in Payload/WandiWeather.app Payload/WandiWeather.app/PlugIns/WandiWeatherWidgets.appex; do
    echo "--- $bundle"
    codesign -dvv "$bundle" 2>&1 | grep "Authority=Apple Distribution"
    codesign -d --entitlements - --xml "$bundle" | plutil -p -
  done
  echo "IPA: $WORK/export/WandiWeather.ipa"
fi
