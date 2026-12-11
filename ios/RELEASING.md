# Releasing the iOS app to TestFlight and the App Store

Build and upload with [`scripts/testflight.sh`](scripts/testflight.sh) from a Mac with Xcode:

```bash
export ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=/path/to/AuthKey.p8 APPLE_TEAM_ID=A49UDW9T42
ios/scripts/testflight.sh 11                # archive, sign, and upload build 11
ios/scripts/testflight.sh 11 --export-only  # same, but write an IPA and print build SDK, signature, and entitlements
```

Use a build number higher than every earlier upload (App Store Connect shows the latest). Apple allows about 20 uploads per app per day, so check changes on the Simulator first.

Once App Review approves a version, App Store Connect closes it to new builds and rejects uploads with *"The train version '1.0' is closed for new build submissions"*. Raise `MARKETING_VERSION` in `project.yml` and `WandiWeather.xcodeproj/project.pbxproj` before the next upload.

After the upload, wait for the build to finish processing (5–30 minutes), then in App Store Connect set What to Test and add the build to the **Internal Testers** group.

## Why a release (GM) Xcode is required

App Store Connect accepts builds compiled with beta versions of Xcode for TestFlight, but rejects them when submitting to App Review. Fresh `macos-27` Amp Mac satellites can default `/Applications/Xcode.app` to a beta (such as `Xcode_27.3-Beta2.app`) while release (GM) versions (such as `Xcode_27.2.app`) are installed alongside it.

`scripts/testflight.sh` enforces a non-beta Xcode automatically:

1. If `DEVELOPER_DIR` is set (either to `.../Xcode*.app` or `.../Xcode*.app/Contents/Developer`), the script verifies it points to a non-beta Xcode and fails if it points to a beta.
2. Otherwise, if the active `xcode-select` Xcode is a release (GM) build, it uses it.
3. If the active Xcode is a beta or RC, it scans `/Applications/Xcode*.app` for the newest non-beta Xcode (preferring GM over RC for the same version and ignoring all betas) and switches `DEVELOPER_DIR` to it.
4. If only beta versions of Xcode are installed, the script exits with an error instead of uploading an unsubmittable build.

To pin a specific release Xcode explicitly:

```bash
DEVELOPER_DIR=/Applications/Xcode_27.2.app/Contents/Developer ios/scripts/testflight.sh 11
```

## Why the archive is unsigned

Don't run a plain signed `xcodebuild archive -allowProvisioningUpdates` on a fresh machine, such as an Amp Mac satellite or a new CI runner. The project uses automatic **Apple Development** signing. A machine with no development key in its keychain asks Apple for a new development certificate on every archive. Those certificates can't be reused once the machine is gone, and the team hits Apple's certificate limit within a few builds. Archiving then fails with *"Your account has reached the maximum number of certificates"*.

The script avoids that:

1. It archives with `CODE_SIGNING_ALLOWED=NO`, so no development certificate is needed.
2. It placeholder-signs (`codesign -s -`) the app and widget extension with their release entitlements. Export re-signs each bundle with the entitlements already on it, and without this step it would drop `aps-environment`, which breaks push-driven Live Activities.
3. It exports with `method app-store-connect`. Xcode signs with the team's cloud-managed **Apple Distribution** certificate and App Store profiles, so nothing is created on the account.

If you add a capability to `WandiWeather.entitlements` or the widget extension, add its release value to the `entitlements` calls in the script too. Run with `--export-only` and check that the printed entitlements include it before uploading.

## Cleaning up development certificates

If the limit is hit anyway, revoke the stale **Apple Development: Created via API** certificates in [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/certificates/list). Each one came from a machine that no longer has its private key. Keep personal development certificates and the Developer ID certificates.
