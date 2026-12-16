# Building and releasing

## One-time environment

Install Node.js 20+, JDK 17 and the Android SDK. Turbo Task Flow was built with:

- compile SDK 37 / build-tools 37.0.0 (from the local Android SDK)
- minSdk from the Expo React Native template
- arm64-v8a release APK (`reactNativeArchitectures` in `release.config.json`)

Set `JAVA_HOME` and `ANDROID_HOME` (or `ANDROID_SDK_ROOT`) for Gradle. Build tools must contain `aapt2` and `apksigner`.

Copy [.env.release.example](../.env.release.example) to `.env.release.local`, which is gitignored. Never commit it.

### Mobile build-time values

- `EXPO_PUBLIC_TASK_FLOWS_DATA_FOLDER_ID`
- `EXPO_PUBLIC_TASK_FLOWS_RELEASE_FOLDER_ID`
- Private build: `EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_CLIENT_SECRET`, `EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_REFRESH_TOKEN` (extractable from the APK; keep the APK private)
- Public-mode fallback instead of the triple: `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` + `EXPO_PUBLIC_GOOGLE_DRIVE_API_KEY`

### Local-only publishing values

- `TASK_FLOWS_DATA_FOLDER_ID`, `TASK_FLOWS_RELEASE_FOLDER_ID` (script destinations; must be separate)
- `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`, or `GOOGLE_SERVICE_ACCOUNT_FILE` / `GOOGLE_SERVICE_ACCOUNT_JSON`, or a short-lived `GOOGLE_DRIVE_ACCESS_TOKEN`
- `RELEASE_STORE_FILE`, `RELEASE_STORE_PASSWORD`, `RELEASE_KEY_ALIAS`, `RELEASE_KEY_PASSWORD`
- `RELEASE_NOTES`

These are used only by local scripts. This private personal build intentionally includes the `EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_*` values in the mobile build at the owner's request. Never commit them, and never distribute an APK built with them.

## Development commands

```bash
npm install
npm run quality           # typecheck + lint + tests
npm run prebuild:android
npx expo run:android
```

The prebuild applies [plugins/withReleaseSigning.js](../plugins/withReleaseSigning.js), which makes the Gradle `release` build type use `signingConfigs.release` while debug builds keep the generated debug keystore. Release signing is read from `RELEASE_*` environment variables, never from committed files.

Debug APK after `npx expo prebuild --platform android --no-install`:

```bash
cd android
./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a
# android/app/build/outputs/apk/debug/app-debug.apk
```

For a JS-bundled installable build use the signed release dry run below instead of a debug APK.

## One release command

The proven Peter Teleprompter convention is preserved: one command bumps versions, prebuilds, builds, signs, verifies and publishes APK then metadata last.

```bash
npm run release:android -- --bump patch --notes "What changed"
```

Or without a version bump (after editing `app.json` yourself):

```bash
npm run release:android -- --notes "What changed"
```

`--bump` accepts `patch`, `minor` or `major`. It increments `expo.version` semver and always increments `expo.android.versionCode` by one, updating both `app.json` and `package.json` before building. Without `--bump`, versions stay as-is.

Exact publishing sequence:

1. Optional version bump.
2. Require release signing; require both folder IDs, a complete authorization mode (embedded triple for this private build, or the public Web/API-key pair), and local Drive publisher credentials; resolve the release folder from `TASK_FLOWS_RELEASE_FOLDER_ID` or `release.config.json`; reject placeholders, Peter's known folders and identical data/release folders.
3. `npx expo prebuild --platform android --no-install` unless `--skip-prebuild` is passed.
4. `:app:assembleRelease` for arm64-v8a with `NODE_ENV=production`.
5. Copy `android/app/build/outputs/apk/release/app-release.apk` to `dist/app-release.apk`.
6. Read package ID, `versionCode` and `versionName` from the built APK with `aapt2`.
7. Verify the APK signer certificate SHA-256 with `apksigner` against `release.config.json`.
8. Compute SHA-256 and MD5.
9. Authenticate with Drive using local credentials.
10. Refuse if the remote `latest.json` has the same or a higher `versionCode`.
11. Upload/replace `app-release.apk`, verify remote size/MD5.
12. Write and upload `latest.json` last, verify size/MD5 and read back the exact content.
13. Confirm exactly one active APK and one active `latest.json` exist in the release folder.

Credentials and tokens are never printed. Interrupted APK uploads stop before `latest.json` changes.

## Local signed release without uploading

```bash
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=/path/to/android-sdk
npm run release:android:dry -- --skip-prebuild
# or let it prebuild:
npm run release:android:dry
```

This writes `dist/app-release.apk` and `dist/latest.json` with the real APK version and SHA-256, verifies the signer, and uploads nothing. Signing credentials are still required. If folder/auth values are absent in `.env.release.local`, the dry-run APK is usable offline but its Drive sync and update checks are disabled with clear in-app messages.

## Version metadata and release retention

`app.json` (`expo.version`, `expo.android.versionCode`) is the version source of truth. The release script checks the APK with `aapt2`; `latest.json` is generated from the actual APK.

Peter Teleprompter's convention is one active `app-release.apk` and one `latest.json` that are replaced on each release; earlier APK files are not kept as differently named files in that folder. Turbo Task Flow follows that convention and keeps monotonically increasing `versionCode`s. Do not delete unrelated files in the Drive release folder. If you want an archive of older APKs, store copies elsewhere (never in the app's data folder, and not under the updater's two active file names).

## Signing key

Turbo Task Flow has its own local release identity:

- Keystore: `release-credentials/turbo-task-flow-release.keystore` (gitignored)
- Alias: `turbotaskflow`
- Release certificate SHA-1: `C6:C1:3D:C7:4B:C7:FD:89:B5:4E:61:C5:F4:9E:DB:D6:2D:7C:D4:F4`
- Release certificate SHA-256: `55:9F:DF:CD:FC:C9:ED:DA:E5:43:34:A6:32:F2:A4:18:3A:0E:A8:DB:4E:7E:F7:B0:A9:01:05:7D:6E:9D:C0:19`

Passwords live only in the gitignored `.env.release.local`. Back up the keystore and password securely. A future APK signed with a different key cannot install over an existing Turbo Task Flow installation.

The keystore is independent of Peter Teleprompter's keystore. Never reuse Peter's key or publish into Peter's release folder.

## Signing Android debug builds

Debug builds use the Android debug keystore generated under `android/app/debug.keystore`. The installed debug certificate's SHA-1 can be obtained with:

```bash
cd android
./gradlew signingReport
```

Register that SHA-1 in a separate Android OAuth client if testing native Google Sign-In on a debug build.

## Release environment guards

The publisher fails when:

- signing variables are missing
- the release folder is still a placeholder or matches a known Peter folder
- release data and data folders are the same
- required folder IDs or a complete authorization mode are missing for a real publish
- `TASK_FLOWS_RELEASE_FOLDER_ID` and `EXPO_PUBLIC_TASK_FLOWS_RELEASE_FOLDER_ID` disagree
- the remote manifest versionCode is equal to or higher than the new APK

## Live private release performed in this workspace

The latest private release has been published with `--bump minor`: `app-release.apk` and `latest.json` are in the private release folder as version **1.2.0 (versionCode 3)**. It produced `dist/app-release.apk` at 48.10 MB / 50,434,017 bytes with SHA-256 `b614dcfb2a59179cab46a2f167e620225cfe91006a5074bf6d26b2492ab0fec0`. The signature was verified, the remote APK size/MD5 matched, `latest.json` was uploaded last and read back successfully, and the folder was verified to contain one active APK and one active manifest. The previous release was 1.1.0 (2), 48.77 MB, SHA-256 `fd80130f83ce7d1917f5213be65b99b212260f0d272fff052b96b2cf7b0b2192`; the first was 1.0.0 (1), 48.75 MB, SHA-256 `d406f2b61d5e7d9759c176548c1f9f8cb60d2cd9e5f9bfa15ea00eda8f15dec7`.

The release folder and data folder were converted from initial “anyone with link” access to private before publishing. Do not re-share the release folder publicly: the APK embeds credentials. The updater in this private build reads the folder with the same embedded authorization.

An Android 16 emulator live-tested **Check for Updates** against the published 1.2.0 manifest and reported “You're using the latest version.” The 1.2.0 APK was installed over the previous signed build with `adb install -r` and retained local templates and settings. An in-app newer-version download/install has not yet been exercised.
