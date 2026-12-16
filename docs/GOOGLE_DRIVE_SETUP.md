# Google Drive setup

Turbo Task Flow uses Google Drive for workflow data and private APK releases. This personal build uses the owner-supplied **private embedded Drive authorization** for both sync and app updates, so no Google sign-in prompt is shown and both Drive folders can remain private.

| Job | Auth used by this private build | Fallback supported in source |
| --- | --- | --- |
| Workflow data sync | Embedded OAuth client + refresh token (`EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_*`) | Native Google Sign-In with a public Web OAuth client ID |
| App update checks/downloads | Same embedded Drive authorization | Public read-only Drive API key + public release folder |
| Publishing a release | Local OAuth refresh token or service account | Same |

## Security warning for this private build

The current APK **embeds** an OAuth client secret and long-lived refresh token, exactly like the owner's private Peter Teleprompter builds. Anyone who obtains the APK can extract those values and act as the configured Drive account within the granted scope. That account can read and modify the private workflow data and can read or replace the private release files.

- Keep this APK and its Drive release folder **private**. Do not share the APK, publish it in a public folder, or post it in a public repository.
- Both current Drive folders are private. They originally had “anyone with link → reader” access, which was removed before publishing the private build or syncing data.
- Credentials are never committed. They exist only in the gitignored `.env.release.local` and are compiled into the APK at build time. The public GitHub source repository contains no credentials, keystore or build outputs.
- The optional native sign-in / public API-key mode remains in source for a distributable build without embedded secrets, but it is not active in this private APK.

## 1. Two separate folders

1. **turbo task flow - data** — private workflow data. Only the configured owner account should have access. Never make this folder public.
2. **turbo task flow - apk** — private APK release files (`app-release.apk` + `latest.json`). Only the configured owner account should have access.

Do not use any Peter Teleprompter or Chord Storage folder. The release script rejects Peter's known release/scripts folder IDs, rejects identical data/release folders, and never deletes unrelated files. Copy each folder ID from its Drive URL (`drive.google.com/drive/folders/<ID>`).

## 2. Google Cloud project

The private build already uses an existing OAuth client and refresh token with Drive scope. For reference:

- Enable **Google Drive API**.
- The OAuth client needs the scope `https://www.googleapis.com/auth/drive` for the owner account.
- The refresh token must be authorized for the account that can read/write the Data folder and read/replace the release files.

Only needed for fallback builds without embedded credentials:

- **Native Google Sign-In fallback:** create an Android OAuth client for package `com.pusok3.turbotaskflow` and the installed signing SHA-1 (`C6:C1:3D:C7:4B:C7:FD:89:B5:4E:61:C5:F4:9E:DB:D6:2D:7C:D4:F4` for the release key), plus a public Web OAuth client ID. No client secret or refresh token is needed for the native fallback.
- **Public API-key updater fallback:** create a Drive-API-restricted API key and make the release folder public-readable. This is not used by the current private build. Never use that API key design for private workflow data.

## 3. Local environment

Copy `.env.release.example` to `.env.release.local` (gitignored, mode 600). The private build's local file contains:

```ini
# Build-time mobile values (compiled into the APK; treat as extractable)
EXPO_PUBLIC_TASK_FLOWS_DATA_FOLDER_ID=<private Data folder ID>
EXPO_PUBLIC_TASK_FLOWS_RELEASE_FOLDER_ID=<private Releases folder ID>
EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_CLIENT_ID=<private-build OAuth client id>
EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_CLIENT_SECRET=<private-build OAuth client secret>
EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_REFRESH_TOKEN=<private-build refresh token>

# Optional public-mode fallback (unused while embedded auth is configured)
# EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=
# EXPO_PUBLIC_GOOGLE_DRIVE_API_KEY=

# Local-only script values, never compiled into the app
TASK_FLOWS_DATA_FOLDER_ID=<private Data folder ID>
TASK_FLOWS_RELEASE_FOLDER_ID=<private Releases folder ID>
GOOGLE_OAUTH_CLIENT_ID=<publisher OAuth client id>
GOOGLE_OAUTH_CLIENT_SECRET=<publisher OAuth client secret>
GOOGLE_OAUTH_REFRESH_TOKEN=<publisher refresh token>
# or: GOOGLE_SERVICE_ACCOUNT_FILE=/absolute/path/service-account.json
```

The `EXPO_PUBLIC_GOOGLE_DRIVE_API_KEY` present in the current personal local environment is kept only for the public-mode fallback; the private build's updater uses the embedded authorization. Settings exposes no credential or folder fields.

Also set the release folder in `release.config.json`. `TASK_FLOWS_RELEASE_FOLDER_ID` overrides the script destination, and the release publisher requires `EXPO_PUBLIC_TASK_FLOWS_RELEASE_FOLDER_ID` to match it.

## 4. Data stored in the Data folder

```
tf1.cat.<categoryId>.json
tf1.tpl.<templateId>.json
tf1.stp.<templateStepId>.json
tf1.tsk.<taskInstanceId>.json
tf1.ist.<instanceStepId>.json
tf1.att.<attachmentId>.json
task-flows-manifest.json
```

- Each record has its own revision, timestamps, tombstone state and content. Uploads use `multipart/related`; updates use the Drive file ID, not filenames alone.
- `appProperties` carries `app=turbo-task-flow`, entity type/ID, revision, content hash, deletion flag and a compact label.
- Templates hold ordered step IDs as separate step records. Task instances hold an immutable template snapshot and separately syncable checklist steps, so edits to different steps can merge.
- Deletions remain as tombstone records. The app never hard-deletes Drive records, never deletes unrelated files, and never moves anything to Trash automatically.
- Imported photos are compressed, stored locally by content hash under `attachments/`, deduplicated, and uploaded before referencing records. A remote attachment record contains image data plus its SHA-256, never a device path.
- `task-flows-manifest.json` is informational and written last. Change detection uses the live record listing, file IDs, checksums and content hashes.
- The first live sync of this build created **26 starter records** (4 categories, 2 templates, 20 steps) and the manifest in the Data folder.

## 5. Sync and conflicts

- Local writes commit first and enqueue one coalesced outbox row. Automatic push is debounced, persists through process death/reboot, retries with exponential backoff, runs on connectivity return/foreground/app start, and registers a periodic background task. Android may defer background work.
- Before uploading, the app compares the remote file with its last known checksum/version. A changed remote record is fetched and validated. If it differs from the local base while local edits exist, a **conflict** is recorded and the outbox row is parked; neither side is overwritten.
- **Pull is manual only.** Settings lists remote changes and nothing downloads until the user confirms. Downloads are staged and validated, an existing local backup is saved, then records are applied in one transaction.
- Conflict resolution choices are **Keep Local**, **Use Drive Copy** and **Use Drive Removal**.
- **Concrete limitation:** Drive API v3 does not document an atomic conditional write (`If-Match`/compare-and-swap) for `files.update`. The app serializes operations and uses optimistic read-before-write conflict detection. Two devices writing the same record in the read/upload race window can still overwrite one another. This is not claimed as a server-enforced lock; see [README.md](../README.md).
- Pristine bundled starter records are deterministic and adopt an existing Drive copy, so a fresh install does not create duplicates or false conflicts.

## 6. Release folder and updater

- Publish `latest.json` and `app-release.apk` only into the private release folder. The publisher requires exactly one active copy of each after a release.
- **Settings → Check for Updates** reads `latest.json`, compares `versionCode`, and downloads only after the user taps **Download Update**. The current private build authorizes both the metadata read and the APK download through the embedded Drive connection, so the release folder remains private.
- Public-mode fallback: an unauthenticated build can use a Drive API key and a public-readable release folder. That mode is not used by this personal build.
- See [UPDATES.md](UPDATES.md) and [RELEASING.md](RELEASING.md).

## 7. Read-only diagnostic (verified live)

```bash
npm run check:folders
```

This only lists both folders and prints counts/versions. Live result for the configured personal folders (record count includes tombstones):

```
[check] Data folder: 66 record file(s), manifest present.
[check] Data manifest schema 1 generated ...
[check] Release folder: latest.json present, APK present.
[check] Published release: 1.1.0 (versionCode 2).
```

An unauthenticated API-key listing of either private folder now returns no files, confirming public link access is gone. Do not commit `.env.release.local`, the keystore or `release-credentials/`; they are gitignored.

## 8. Troubleshooting

- **“Google Drive data sync is not configured in this build”** — the build lacks the folder ID and/or both authorization modes; add the private folder IDs and embedded triple (or fallback Web client ID) and rebuild.
- **“The private build Drive authorization has expired or was revoked”** — update the `EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_*` triple in `.env.release.local` and rebuild.
- **403 permission** — the configured account cannot access the folder, or Drive API is disabled.
- **App Update button disabled** — no embedded authorization and no fallback API key/release folder; see docs/UPDATES.md.
- **`check:folders` fails** — the local folder IDs, publishing credentials, or `.env.release.local` are missing or invalid.

## 9. Current state

- Data folder: private; contains the 26 starter records, the manifest, existing synced workflow records, and tombstones from the revision test cleanup. Existing remote workflow records were not deleted by the cleanup.
- Release folder: private; contains the credential-bearing private APK and `latest.json`.
- Live verification: automatic push, manual pull check, update metadata check, nested subtask sync, task image edits, custom-dialog guards, double-CONFIRM sheets and update-over-old-version data retention succeeded on an Android 16 emulator. Live in-app APK download/install and two-device conflict tests remain pending.
