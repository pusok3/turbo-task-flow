# App updates

## Summary

Turbo Task Flow has a manual in-app updater separate from workflow data sync. It reads `latest.json` from the **Turbo Task Flow — Releases** Google Drive folder only when the user taps **Settings → Check for Updates**. It never checks at launch and never downloads or installs without explicit user action.

- **Installed version:** read from native APK metadata (`versionName` and `versionCode`), falling back to Expo config only when native values are unavailable.
- **Check:** fetches `latest.json` using the private build's embedded Drive authorization (or the public API-key fallback in non-embedded builds) and compares Android `versionCode`.
- **Newer:** shows version name, build code, release notes and a Download Update button.
- **Same:** shows up to date.
- **Older:** says the installed build is newer than the published release; no downgrade is offered.
- **Invalid metadata:** rejected with a clear message; extra fields, invalid checksum, path-like APK names, non-positive versions and missing release notes are errors.
- **Download:** explicit action only, with progress and Cancel. Downloads go to the app cache and are cleaned up on later attempts.
- **Integrity:** the downloaded APK's SHA-256 is computed with the native File digest and must match `latest.json` before Android's installer is opened. A mismatch deletes the APK and stops installation.
- **Installer:** Android's package installer is opened through a FileProvider content URI with the package-archive MIME type. Android always shows its own confirmation. The app never silently installs. A system-settings shortcut opens this app's “Install unknown apps” page.
- **Errors:** network failures, cancelled downloads, missing/invalid manifests, insufficient free storage, checksum mismatch and installer launch failure are surfaced in Settings. A failed APK download never changes `latest.json` or existing app data.
- **Data preservation:** templates, tasks, history, settings and queue are app data and survive an update. The package ID and signing key must remain the same across releases.

## latest.json format

The field naming intentionally matches Peter Teleprompter's compatible updater metadata:

```json
{
  "versionCode": 2,
  "versionName": "1.0.1",
  "apkFileName": "app-release.apk",
  "sha256": "<64 hexadecimal characters>",
  "releaseNotes": "What changed in this version."
}
```

Only these five fields are accepted. There is no embedded APK URL. The updater finds exactly one `latest.json` and one `app-release.apk` in the configured release folder.

## Build-time configuration

Build-time values in `.env.release.local` for the current private build:

```ini
EXPO_PUBLIC_TASK_FLOWS_RELEASE_FOLDER_ID=<Turbo Task Flow Releases folder ID>
EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_CLIENT_ID=<private-build OAuth client id>
EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_CLIENT_SECRET=<private-build OAuth client secret>
EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_REFRESH_TOKEN=<private-build refresh token>
```

The public-mode fallback instead uses `EXPO_PUBLIC_GOOGLE_DRIVE_API_KEY` plus a public-readable release folder. The updater prefers the embedded authorization when the triple above is present.

No Settings field exposes the folder or credentials. Without an authorization mode, the update section shows that checks are not configured and disables the button; the rest of the app works offline.

For this private build the release folder is **private** and both metadata and APK downloads use the embedded OAuth bearer token. In public API-key mode the release folder would instead have to be public-readable. Keep the **Data** folder private in all modes.

## Security notes

- The current private APK intentionally embeds the owner-supplied OAuth client secret and refresh token, at the owner's explicit request, for personal use. It must not be shared or placed in a public folder. See [GOOGLE_DRIVE_SETUP.md](GOOGLE_DRIVE_SETUP.md).
- The fallback public API key is not a secret, but in that mode it grants read access to public release content; restrict it to the Drive API and a quota.
- The updater verifies the APK's SHA-256 against `latest.json` but relies on Google Drive/HTTPS for manifest authenticity. The release folder must stay under the owner's control. A compromised release folder/key could serve a malicious APK that matches its own checksum; Android's signing certificate check still prevents an attacker without the release key from installing an update over the existing app.
- A future release must keep the same signing key and package ID. Changing either makes Android reject the update or install a separate app.

## Current status

Release **1.2.0 (versionCode 3)** is published (`app-release.apk` + `latest.json`). On an Android 16 emulator the live **Check for Updates** authenticated to the private folder, read `latest.json`, compared versionCode 3 with the installed versionCode 3, and displayed “You're using the latest version.” The 1.2.0 signed APK was also installed over the previous signed build with `adb install -r`; templates and app data were retained, and the installed version reports 1.2.0 / 3.

Still pending live: an in-app download of a newer published version, on-device SHA-256 check, cancel, installer permission handoff, and install completion through Android's package installer. Those flows are implemented and compiled, and metadata/checksum parsing is unit-tested.
