# Testing

Last updated for version 1.1.0 (versionCode 2).

## Result summary

| Check | Command | Result |
| --- | --- | --- |
| TypeScript | `npx tsc --noEmit` | Passed |
| ESLint | `npx expo lint` | Passed (no errors/warnings) |
| Expo Doctor | `npx expo-doctor` | **20/20 checks passed** |
| Automated tests | `npx jest --runInBand` | **9 suites / 75 tests passed** |
| Android prebuild | `npx expo prebuild --platform android --no-install` | Passed |
| Debug APK | `./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a --no-daemon` | BUILD SUCCESSFUL; `dist/app-debug.apk` (83 MB) |
| Signed private release | `npm run release:android -- --bump minor --notes "Nested dynamic subtasks…"` | Passed; built 1.1.0 (2), signed, uploaded `app-release.apk` + `latest.json`, remote size/MD5 verified, manifest read back |
| Release signer | `apksigner verify --print-certs` | Passed: `55:9F:…:C0:19`, matches `release.config.json` |
| APK metadata | `aapt2 dump badging dist/app-release.apk` | `com.pusok3.turbotaskflow`, versionCode 2, versionName 1.1.0, minSdk 24 |
| Release SHA-256 | local `shasum -a 256` | `fd80130f83ce7d1917f5213be65b99b212260f0d272fff052b96b2cf7b0b2192` |
| Release size | local stat / Drive | 48.77 MB (51,141,616 bytes) |
| Emulator smoke test | Pixel 6 AVD, Android 16 / API 36, arm64-v8a, signed release APK | Passed for offline flows and theme/scaling checks |
| Live private sync | Final embedded-auth APK, fresh emulator data | Automatic push uploaded 26 starter records + manifest; status became **Synced** |
| Live manual pull check | Settings → Check for Data Updates | Authenticated to private Data folder and displayed “Up to date — no newer Drive data was found.” |
| Live update check | Settings → Check for Updates | Authenticated to private Release folder, read `latest.json`, displayed “You're using the latest version.” |
| Live revision checks | 1.1.0 install over 1.0.0 | Update preserved templates/app data; in-app check on 1.1.0 reports current |
| Folder diagnostic | `npm run check:folders` | Passed; Data folder 66 record files (includes deletion tombstones) + manifest, Release folder latest.json + APK, published 1.1.0 (2) |
| Folder privacy | API-key-only Drive listing without OAuth | Both folders return no files; folder metadata is not publicly readable |

Live sync push, manual pull check and update metadata check have now been run on the private build. Live two-device conflict/pull-apply, a live newer-version APK download/install, and physical-device tests remain pending (see the end of this document).

## Automated tests

```
PASS src/lib/__tests__/dataSync.test.ts
PASS src/db/__tests__/workflows.test.ts
PASS src/domain/__tests__/remoteRecords.test.ts
PASS src/domain/__tests__/checklistTree.test.ts
PASS src/domain/__tests__/updateManifest.test.ts
PASS src/domain/__tests__/dataSyncPlan.test.ts
PASS src/db/__tests__/persistence.test.ts
PASS src/db/__tests__/schema.test.ts
PASS src/lib/__tests__/sha256.test.ts

Test Suites: 9 passed, 9 total
Tests:       75 passed, 75 total
```

- DB tests use Node's built-in SQLite through a small driver (`src/db/__tests__/nodeDriver.ts`) that runs the same migrations, SQL, transactions and outbox logic as the app. Native `expo-sqlite` itself is exercised only by the Android build/emulator (the app starts and persists successfully there).
- Google Drive sync tests use an in-memory fake Drive client; imported attachment file writes are mocked. They do not hit Google servers.
- No test reaches the network or uses live credentials.

### What the tests cover

**Templates and categories** (`workflows.test.ts`)

- Starter categories and both starter templates seed once with the exact required steps/covers, and are not reinserted after deletion.
- Create a template with title, category, description, instructions, built-in artwork, custom attachment reference, and validation failures.
- Edit title/category/cover/description, reorder steps, add a step, remove a step (tombstone queued), and verify step order.
- Duplicate with independent step IDs; delete a template without touching another.
- Category add/rename/delete, duplicate-name rejection, and refusal to delete a category used by templates.
- Outbox coalescing for rapid edits preserves one final queued operation.

**Tasks, snapshots and history** (`workflows.test.ts`)

- Start two instances from the same template; checking one step affects neither the second task nor the template.
- Edit reorder/title/steps, then delete the source template; existing instance checklist and snapshot remain intact.
- Repeat a completed template-backed task as a fresh unchecked copy without resetting old history.
- Repeat from the saved snapshot after the template is gone.
- Finalize an all-checked active task before repeating it.
- Pause, resume, archive, and soft-delete a task; tombstones are queued.
- Task-level note edits, instance-step edits, and ad-hoc steps never mutate templates or sibling tasks.
- Add nested subtasks at every depth through five subtask layers, reject a sixth level, cascade-delete a parent's descendants as tombstones, and leave the template/sibling tasks unchanged.
- Edit a task's image (built-in or default), verify the template and sibling task keep their images, and clear the task image back to the default.
- Clear only completed/archived history while keeping active/paused tasks, categories and templates; clear every task status with Delete All Progress while keeping templates and categories; both are idempotent.
- Completed/archived instances reject step mutations.
- Attachment dedupe by content hash and revival of a deleted attachment record.

**Persistence and schema** (`persistence.test.ts`, `schema.test.ts`)

- Templates and partially checked progress survive closing and reopening a file-backed database, and the persistent queue is retained.
- Fresh v0 → current migration creates all tables and sets `PRAGMA user_version`.
- Upgrade from the version-1 schema adds `instance_steps.parent_instance_step_id`.
- Migration is idempotent; a database from a newer schema is refused.
- SHA/stability helpers match Node's SHA-256 for ASCII/UTF-8/bytes, and canonical JSON is key-order independent.

**Remote records and pull plans** (`remoteRecords.test.ts`, `dataSyncPlan.test.ts`)

- Drive file name round-trips for all six entity types; manifests/unrelated names are ignored.
- Records validate schema, entity type, revision, timestamps, title/text limits, step order, snapshot, task status, MIME type, base64 format, attachment size limit and attachment SHA-256; invalid data is rejected.
- Missing `parentInstanceStepId` on older instance-step records is treated as null; matching parent IDs survive round trip and self-parent records are rejected.
- `appProperties` contain app/type/ID/revision/hash/deleted/label with bounded UTF-8 labels.
- Pull plan: new, updated, removed, remote-removal-of-deleted-local, never-synced local, duplicate remote files and conflict cases.
- Dirty local plus newer remote is always a conflict, never a silent update.

**Drive sync** (`dataSync.test.ts`, mocked Drive)

- Upload order: attachments first, then records, manifest last; unrelated Drive files are untouched.
- Second push is idempotent (no duplicate files/uploads).
- Failed network listing leaves the outbox intact and a later push flushes it.
- Final local state is uploaded after rapid offline edits (coalesced queue).
- Remote edit vs. local edit creates a conflict and leaves both versions untouched.
- Keep Local re-uploads after explicit resolution; Use Drive Copy replaces local data after explicit resolution.
- Invalid remote JSON at a known record is surfaced as a conflict, and only explicit Keep Local overwrites it.
- Manual pull check does not mutate local data; apply updates/new/removals with counts and creates a pre-pull backup.
- Restoring the backup returns old local data and re-queues it.
- Local dirty edits survive a manual pull as conflicts; applying does not overwrite them.
- Invalid remote data aborts the entire apply with no partial writes or backup.
- Attachment upload/pull works on a simulated second device; attachment records are applied before referencing records.
- Up-to-date check returns no items.
- Tombstones for records deleted offline before ever uploading are still uploaded so deletion propagates.
- Starter sync merge: a fresh install with pristine deterministic starters adopts remote starter edits/deletions instead of duplicating or conflicting.

**Checklist tree** (`checklistTree.test.ts`)

- Parent/child rendering order, depth assignment, direct child counts and post-order completion sequence.
- Missing parents and cyclic parent records remain visible as roots instead of disappearing or looping.

**Updater domain** (`updateManifest.test.ts`)

- Accepts Peter-compatible `latest.json` fields with trimming and number coercion.
- Rejects unknown fields, invalid/zero/fractional versionCode, empty version name, path-like or non-APK apkFileName, malformed SHA-256, and missing notes.
- Newer/same/older versionCode comparisons.
- Raw JSON evaluation handles newer/same/older, invalid JSON, invalid fields and extra fields.
- Checksum comparison accepts matching SHA-256 case-insensitively and rejects mismatches/malformed digests.
- Retry backoff grows 5 s → 10 s → 20 s … and caps at 5 min.

## Android build verification

Environment used:

- JDK 17 from the existing local build toolchain
- Android SDK platform 37, build-tools 37.0.0, NDK 27.1.12297006
- Node v26.15.0
- AVD: `turbo-task-flow-test` (Pixel 6 profile, Android 16 / API 36, google_apis, arm64-v8a)

Commands:

```bash
export JAVA_HOME=<jdk17>
export ANDROID_HOME=<android-sdk>
export ANDROID_SDK_ROOT="$ANDROID_HOME"

npx expo prebuild --platform android --no-install
(cd android && ./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a --no-daemon)
npm run release:android:dry
npm run release:android -- --bump minor --notes "Nested dynamic subtasks…"
```

Build results:

- Debug: BUILD SUCCESSFUL, 403 tasks, final incremental 1m31s; 83 MB debug APK (verbose debug symbols and native debug builds; not comparable in size with release).
- Private release: BUILD SUCCESSFUL, 662 tasks, Arm64-only, signed with the dedicated Turbo Task Flow keystore, version 1.1.0 (2), 48.77 MB / 51,141,616 bytes.
- Release signer certificate SHA-256 matches `release.config.json`:
  `55:9F:DF:CD:FC:C9:ED:DA:E5:43:34:A6:32:F2:A4:18:3A:0E:A8:DB:4E:7E:F7:B0:A9:01:05:7D:6E:9D:C0:19`.
- `aapt2 dump badging`: `com.pusok3.turbotaskflow`, versionCode 2, versionName 1.1.0, compileSdk 37, minSdk 24.
- Final APK SHA-256 matches `dist/latest.json`.
- The final private APK intentionally contains the embedded private-build Drive authorization and both private folder IDs. It is not suitable for public distribution; both remote folders are private. No credential values appear in this repository or in `.env.release.example`.
- `npm run release:android` uploaded the APK first, verified its remote size and MD5, then uploaded `latest.json`, verified it, and read it back. `npm run check:folders` now reports the published release.

## Emulator smoke test

Installed and launched the signed final release APK (was installed over the earlier signed release with `adb install -r`; data was preserved). Also cleared app data with `pm clear` and relaunched to verify a fresh initial install. The emulator's first cold boot showed a System UI "isn't responding" dialog before the app was usable; dismissing it with Wait did not affect the app.

Verified on the emulator:

- Cold start loads the three tabs; empty Tasks shows the illustrated CTA and **Start a Task**; seed categories appear in order Editing, Sewing, Filming, Other.
- Templates tab shows both starter cards in a two-column grid, search, category filters, FAB and management/settings icons.
- Template detail shows cover, "Example template" tag, description, "Use This Template", category, step count, ordered steps; tapping a step opened the image/instruction preview.
- Start sheet used a default project title, allowed editing, and starting created an independent task; second task from the same template was also created (seen on the Tasks tab).
- Checklist shows sticky segmented progress, counts, in-place **NEXT** highlight, compact artwork, checkboxes and struck-through completed rows. Checking out of sequence showed the gentle "Heads up — an earlier step is still open" toast and moved NEXT to the first open step.
- Task rename + task note saved; pause moved the card to a paused state and menu changed to Resume.
- All Done state appeared at 1/1 with CRT artwork, "ALL DONE!", Mark as Complete and Do This Task Again. Mark as Complete sent the task to History.
- History tab listed the completed task with date, cover, title and progress. Opening it showed read-only details; Do This Task Again created a fresh unchecked instance while the old one stayed in History.
- New template creation via the editor: title, category selection, step title/instructions, built-in scissors artwork, and save all worked. The editor was also edited to set a cover: the system Google Photo Picker opened, an image was selected, the crop screen accepted, and the compressed copy displayed as the cover and persisted after save/relaunch. The app-private attachment file was found under `files/attachments/` with the correct hash filename.
- Unsaved changes guard prompted "Discard changes?" on system back and correctly returned to Templates when Discard was chosen.
- Light and Dark themes switch immediately and survive app restart; System theme followed `cmd uimode night yes/no` on/off and System mode remained selected.
- Font scale 1.3× and 1.5× on the Tasks screen, and 1.5× on the editor, rendered without clipped primary controls in the checked views. A 360dp-wide small-screen override (720×1280 at 320 dpi) still displayed all primary controls and scrolled correctly.
- `adb install -r` over the existing signed release preserved tasks, history, template and imported image; final fresh `pm clear` seeded again and showed no leftover attachments.
- `TaskManager` registered `turbo-task-flow-push`; `dumpsys jobscheduler` showed the WorkManager job for `com.pusok3.turbotaskflow`.
- Logcat showed no React Native JS errors/warnings during the smoke session.

### Initial private release (1.0.0): live Drive checks

Installed the final private release APK on the same emulator, cleared app data, and launched it:

- The app acquired a Drive token using the embedded authorization with no account picker or sign-in prompt.
- The sync badge showed **Syncing** and then **Synced**. `npm run check:folders` confirmed the Data folder after the push: **26 record files and the manifest present** (4 categories, 2 templates, 20 steps). No React Native JS errors appeared in logcat.
- Settings showed **Private build Google Drive**, with no Connect/Disconnect Google button, and **Check for Data Updates** enabled. Tapping it authenticated and returned “Up to date — no newer Drive data was found.”
- The App Update section was enabled. Tapping **Check for Updates** authenticated to the private release folder, read the published `latest.json`, compared versionCode 1 with the installed versionCode 1, and displayed “You're using the latest version.”
- Unauthenticated Drive API-key listings of both folders return zero files and folder metadata is not publicly readable, confirming the public link access was removed.

Not exercised on the emulator: live two-device conflict review and manual-pull apply, a live newer-version in-app APK download/install, live native Google Sign-In fallback (not used by this build), category-management UI, template duplicate/delete via UI, template step drag (repository reorder is tested; the accessible menu exists), the full photo picker on Android ≤12. Repository-level and mocked-drive automated tests cover those operations where no live account is needed.

### Version 1.1.0 revision checks

Installed the signed 1.1.0 APK over the signed 1.0.0 build with `adb install -r`; local templates and app settings were preserved. The running package reports versionName 1.1.0 / versionCode 2.

- Opened a fresh task checklist and expanded a step. The new **Add Subtask** action opened the subtask editor; the created subtask appeared indented beneath the parent, the parent showed "1 subtask", and the **NEXT** highlight moved to the subtask (post-order completion guidance).
- Changed the task image to **Default image**; the task showed the supplied folder fallback and the text "Default image — tap to change." The image change reached the task record while the template and other tasks were unchanged.
- Confirmed the subtask's `parentInstanceStepId` was present in the Drive record (matched the local parent ID), and the task tombstone synced while the two pre-existing remote workflow tasks remained untouched.
- Ran **Clear History** and **Delete All Progress** through both CONFIRM stages. Clear History reported no completed/archived tasks; Delete All Progress removed the test task and its nested subtask from the local list and queued their tombstones.
- Verified `usePreventRemove` still works with the new custom dialog: changed a new template title, pressed Back, got the custom **Discard changes?** sheet, and discarded back to the Template Library.
- Opened the final app and ran **Check for Updates** against the published 1.1.0 manifest; it displayed "You're using the latest version."
- No React Native JS errors or warnings appeared in logcat during these checks.

## Pending live checks

The private folders and embedded authorization are now configured and live-tested for:

- Automatic starter-data upload against the real Data folder.
- Manual pull check and update metadata check against the real private folders.
- Release publication (`app-release.apk` + `latest.json`) and folder privacy.
- Nested subtask sync (parent relation reached Drive), task image edits/default fallback, custom dialog guards, double-CONFIRM sheets, and installing 1.1.0 over 1.0.0 with local data retained.

Still pending:

- Live two-device conflict and manual-pull apply against Drive, including token expiry.
- The in-app **Check for Updates** download flow (actual APK download, SHA-256 failure path, cancel, insufficient storage, Android installer). The manual signed update-over-old-version install preserved data.
- Background WorkManager push with the refreshed automatic token on a truly backgrounded app.
- Physical phone testing, camera/photo edge cases on older Android versions, and large real photos near the attachment size limit.

The earlier credential-free dry-run APK correctly showed “Google Drive data sync is not configured in this build” because it had no build-time values. That is not the state of the final private APK.

## Known limitations

- The final private APK embeds a Google OAuth client secret and long-lived refresh token at the owner's explicit request. Treat the APK as a credential: keep it private and never publish it in a public folder. This mode is not suitable for public distribution.
- Google Drive API v3 does not document an atomic conditional write/compare-and-swap for `files.update`; conflict detection is optimistic read-before-write plus explicit user resolution. Same-record writes racing inside the read/upload window are not blocked by a server-side lock. See [GOOGLE_DRIVE_SETUP.md](GOOGLE_DRIVE_SETUP.md).
- The updater verifies SHA-256 and relies on Android to enforce APK signing/package compatibility during installation. It does not parse the APK signing certificate itself.
- Native Google Sign-In requires a Google Cloud Web client + Android OAuth client for this package/SHA-1; this is build configuration and is intentionally absent from source control.

## Screenshots from the signed release build

- [Tasks, light theme](screenshots/tasks-light.png)
- [Templates, light theme](screenshots/templates-light.png)
- [Active checklist, dark theme](screenshots/checklist-dark.png)
- [Fresh empty state, light theme](screenshots/empty-tasks-light.png)
- [Settings: private Drive connection synced](screenshots/settings-private-synced.png)
- [Dynamic nested subtasks](screenshots/nested-subtasks.png)
- [Task default image](screenshots/task-default-image.png)
- [Double-CONFIRM sheet](screenshots/double-confirm.png)
