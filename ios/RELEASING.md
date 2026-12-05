# Releasing the iOS app to TestFlight

Build and upload with [`scripts/testflight.sh`](scripts/testflight.sh) from a Mac with Xcode:

```bash
export ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=/path/to/AuthKey.p8 APPLE_TEAM_ID=A49UDW9T42
ios/scripts/testflight.sh 9                # archive, sign, and upload build 9
ios/scripts/testflight.sh 9 --export-only  # same, but write an IPA and print its signature and entitlements
```

Use a build number higher than every earlier upload (App Store Connect shows the latest). Apple allows about 20 uploads per app per day, so check changes on the Simulator first.

After the upload, wait for the build to finish processing (5–30 minutes), then in App Store Connect set What to Test and add the build to the **Internal Testers** group.

## Why the archive is unsigned

Don't run a plain signed `xcodebuild archive -allowProvisioningUpdates` on a fresh machine, such as an Amp Mac satellite or a new CI runner. The project uses automatic **Apple Development** signing. A machine with no development key in its keychain asks Apple for a new development certificate on every archive. Those certificates can't be reused once the machine is gone, and the team hits Apple's certificate limit within a few builds. Archiving then fails with *"Your account has reached the maximum number of certificates"*.

The script avoids that:

1. It archives with `CODE_SIGNING_ALLOWED=NO`, so no development certificate is needed.
2. It placeholder-signs (`codesign -s -`) the app and widget extension with their release entitlements. Export re-signs each bundle with the entitlements already on it, and without this step it would drop `aps-environment`, which breaks push-driven Live Activities.
3. It exports with `method app-store-connect`. Xcode signs with the team's cloud-managed **Apple Distribution** certificate and App Store profiles, so nothing is created on the account.

If you add a capability to `WandiWeather.entitlements` or the widget extension, add its release value to the `entitlements` calls in the script too. Run with `--export-only` and check that the printed entitlements include it before uploading.

## Cleaning up development certificates

If the limit is hit anyway, revoke the stale **Apple Development: Created via API** certificates in [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/certificates/list). Each one came from a machine that no longer has its private key. Keep personal development certificates and the Developer ID certificates.
