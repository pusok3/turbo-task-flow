# Turbo Task Flow

Turbo Task Flow is a personal, offline-first library of repeatable processes. Define a workflow once as a template, then launch as many independent checklists as you need. It is built for Android with React Native, Expo SDK 58, Expo Router and a transactional SQLite database.

- **Package ID:** `com.pusok3.turbotaskflow`
- **Version:** 1.2.0 (Android versionCode 3)
- **Release signing SHA-256:** `55:9F:DF:CD:FC:C9:ED:DA:E5:43:34:A6:32:F2:A4:18:3A:0E:A8:DB:4E:7E:F7:B0:A9:01:05:7D:6E:9D:C0:19`
- **Release signing SHA-1:** `C6:C1:3D:C7:4B:C7:FD:89:B5:4E:61:C5:F4:9E:DB:D6:2D:7C:D4:F4`
- **Source repository:** <https://github.com/pusok3/turbo-task-flow>
- **Private build:** this personal APK embeds the owner-supplied Google Drive authorization so no sign-in prompt is shown. The APK and its Drive release folder must stay private.

## Current verification status

Implemented and locally verified:

- Full offline app: templates, steps, categories, task instances, checklists, history, theme, image attachments, persistence across process death.
- 80 automated tests across 9 suites covering SQLite workflows, migrations, nested template/checklist trees, persistence, remote-record validation, pull plans, outbox push, conflicts, manual pull, attachments, backups and update-manifest rules.
- TypeScript, ESLint and Expo Doctor (20/20) pass.
- Android debug and signed release APKs compile. Final private release APK: `dist/app-release.apk` (48.10 MB, SHA-256 `b614dcfb2a59179cab46a2f167e620225cfe91006a5074bf6d26b2492ab0fec0`).
- **Live Private Drive verification on Android 16 emulator:** embedded connection acquired a short-lived token without any sign-in prompt; the 26 starter records and manifest were automatically pushed to the private data folder; **Check for Data Updates** returned “Up to date”; **Check for Updates** read the private `latest.json` and returned “You’re using the latest version.”
- **Live revision checks for 1.2.0:** saved a test template with a nested subtask, started a task from it, confirmed the template-step parent, snapshot parent, and instance-step parent reached Drive, collapsed the parent to hide its subtask, verified the Settings header and hardware back both return to Tasks, exercised the live drag preview, confirmed the generated launcher/adaptive/splash assets use the supplied brand kit, and verified the in-app update check reports 1.2.0 is current. The test task and template were soft-deleted after verification. Earlier 1.1.0 checks are recorded in [docs/TESTING.md](docs/TESTING.md).
- Both new Drive folders are private (the public “anyone with link” access they initially had was removed). The final `app-release.apk` and `latest.json` were published privately to the release folder.

Not yet live-verified:

- Live two-device conflict resolution and manual-pull apply against Drive (automated tests cover these with a fake Drive).
- Live APK download/cancel/checksum-failure/installer/update-over-old-version flow. Only the live update metadata check has been exercised.
- Physical-device photo-picker/installer behavior was not tested on a physical phone. See [docs/TESTING.md](docs/TESTING.md) for the exact device checks and what remains pending.

## What is implemented

### Tasks, Templates, History

- Three bottom tabs: **Tasks**, **Templates**, **History**. Settings is opened from the gear button.
- **Tasks** shows active and paused instances with cover, project title, source template, category, segmented progress, search and category filters. A prominent **Start a Task** action goes to Templates. Several tasks can run at once.
- **Templates** has a two-column card library, search, category filters and a create button. Category management supports adding, renaming and deleting unused categories.
- **Template detail** shows illustration, category, description, ordered step preview (tap to preview image/instructions), **Use This Template**, and an overflow menu with edit, duplicate and delete. Nested template subtasks are shown indented with child counts. Starter templates are visibly labelled as editable examples.
- **Template editor** supports cover, title, category, description, ordered steps, nested subtasks, optional images, notes, drag handle reordering with an immediate visual drag preview, and an accessible alternate reorder menu. Step editing has built-in illustrations, a generic icon, and compressed photo import. Unsaved edits are guarded.
- **Start a task** opens a small sheet for a custom project title with a sensible default. Starting the task clones the template, step order, nested subtasks, notes and images into a fresh unchecked instance and saves immediately.
- **Active checklist** has a compact sticky title/progress bar, an in-place highlighted **NEXT** card, checkboxes, expandable instructions/photo, out-of-sequence checking with a gentle reminder, image previews, rename/note editing, pause/resume, archive, and delete with confirmation. Collapsing a parent step hides its subtasks and the checklist progress still counts every step. Progress is optimistic and persisted atomically.
- **Dynamic subtasks:** templates and task instances both use a recursive parent relationship. Task checklists can add nested checklist items at runtime (including under template-copied steps); the UI supports five subtask layers beneath a root step and blocks deeper layers. Subtasks can be checked independently, count in progress, show image/notes, and are removed with their parent. Template definitions and other tasks are never changed by task-only subtasks.
- **Editable task image:** every task has its own image chooser (built-in artwork, compressed photo, or default). If no image is supplied it falls back to the built-in default folder illustration. Changing a task's image never changes its template or sibling tasks.
- At 100%, an illustrated CRT **All Done!** state offers **Mark as Complete** and **Do This Task Again**. Repeating an all-checked active task finalizes the old one first; history is never reset.
- **History** lists completed and archived instances with cover, title, template, date and progress. Snapshots remain reviewable after a template is deleted, and any task can be repeated from the current template or the saved snapshot.
- **Tasks own their steps.** Instance check state, instance titles/notes, instance step edits and ad-hoc steps never mutate templates. Editing or deleting a template never changes existing instances.
- **Settings** covers System/Light/Dark theme, Google Drive sync status and manual pull, conflict review, pre-pull backup restore, App Update, and task-data cleanup. **Clear History** removes completed/archived tasks; **Delete All Progress** removes every active, paused, completed and archived task while keeping templates, categories and images. Both require typing `CONFIRM` twice in separate steps. Leaving Settings always returns to the **Tasks** tab. It has no fields for secrets or folder IDs.

### Offline-first data

- SQLite database `turbo-task-flow.db` with a versioned migration (`PRAGMA user_version`) and transactional writes.
- Entities: categories, templates, template steps, task instances, instance steps, attachments, persistent outbox, sync conflicts, pull backups and app settings.
- Stable UUIDs everywhere. Every workflow row has revision/base-revision/base-hash, remote file metadata, dirty state and sync timestamps.
- Deletions are soft tombstones that remain queued for sync. They are not purged.
- Imported photos are compressed on import, stored under app-private documents by content hash, deduplicated by SHA-256, referenced by stable attachment ID in records and snapshots, and included in sync. Built-in art is stored only as keys.
- Settings and Google auth data are separate from workflow data.
- Starter templates are seeded once with deterministic IDs/timestamps and an outbox entry. Deleting them prevents re-seeding on that install.

### Google Drive data sync

All local writes commit to SQLite and enqueue a coalesced persistent outbox row in the same transaction. Automatic push starts after a 1.2-second debounce, on a persisted retry timer with exponential backoff (5 s to 5 min), on app foreground, on connectivity return, and through an Android WorkManager-style periodic task where the OS permits. Android may defer background work.

Drive layout in the dedicated data folder:

- `tf1.cat.<id>.json`, `tf1.tpl.<id>.json`, `tf1.stp.<id>.json`, `tf1.tsk.<id>.json`, `tf1.ist.<id>.json`, `tf1.att.<id>.json` — one versioned JSON record per entity.
- `task-flows-manifest.json` — informational summary written after record uploads. Record files are authoritative.
- Attachments are uploaded before referencing records. A record stores only the attachment ID, content hash, MIME type, size and compressed base64. Imported photos never use device-local paths in remote records.

Pull is **manual only**. **Settings → Check for Data Updates** lists Drive records and compares IDs/checksums/content hashes against local sync metadata. It applies nothing until the user taps **Download & Apply** or **Review Conflicts**. New/updated/removed/conflict counts are shown, with an item preview.

Safety properties implemented:

- Read-before-write merge on every upload; never a blind stale whole-folder overwrite.
- Record-level base hash and remote checksum comparisons preserve conflicting local and remote versions; incompatible same-record edits are surfaced in **Sync conflicts**.
- Explicit resolution: **Keep Local** (re-upload local) or **Use Drive Copy** / **Use Drive Removal**.
- Remote records are schema-validated and attachments hash-validated before any import; all downloaded records are staged first, then applied in one SQLite transaction.
- A pre-pull local backup is retained (last three) and can be restored from Settings. Restored records are re-queued for upload.
- A remote record is never overwritten because of a stale listing normal case; optimistic read-before-write conflict detection handles changes known before upload.
- Concrete limitation: Google Drive API v3 does not document an atomic compare-and-swap/`If-Match` precondition for `files.update`. Two devices writing the same record inside the same read-then-upload race window are not blocked by a server-side lock. This is documented, not hidden; see [docs/GOOGLE_DRIVE_SETUP.md](docs/GOOGLE_DRIVE_SETUP.md).

Starter sync merge: unedited starter defaults are recognised by deterministic IDs/timestamps. On a fresh install, a pristine starter adopts an existing Drive version (including a remote deletion) instead of creating duplicates or false conflicts. Editing a starter anywhere makes it normal user data with normal conflict rules.

### Release automation and in-app updates

Reused the proven Peter Teleprompter convention with a new package, keystore, folder and version history:

- `app.json` version/versionCode are the source of truth. `npm run release:android -- --bump patch|minor|major` bumps both semver and versionCode, prebuilds, builds an arm64-v8a signed release APK, verifies the package/version with `aapt2`, verifies the signer with `apksigner`, computes SHA-256/MD5, uploads `app-release.apk`, verifies it, then uploads `latest.json` last and reads it back.
- `latest.json` keeps Peter's compatible fields: `versionCode`, `versionName`, `apkFileName`, `sha256`, `releaseNotes`.
- The release script refuses a placeholder/forbidden folder, a non-increasing versionCode, missing signing/build config, and mismatched release-folder IDs. It never deletes unrelated Drive files.
- **Settings → App Update** shows the installed version and only checks when tapped. It compares `versionCode`, shows release notes, downloads only on explicit action, reports progress, supports cancel, verifies SHA-256 before opening Android's package installer, links to the system “Install unknown apps” permission, and preserves app data across updates.
- For this private build, update checks and APK downloads use the same embedded Drive authorization, so the release folder stays private. The optional public-mode fallback (native sign-in plus public release folder and read-only API key) remains in the source but is not active here. No workflow data is made public.

## Security and the private-build Drive authorization

Peter Teleprompter's private builds embed a Google OAuth client secret and a long-lived refresh token via `EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_*`. Anyone who obtains such an APK can extract those values and act as the Drive account within the granted scope. That is why the initial implementation used native Google Sign-In with only a public client ID.

The owner of this project explicitly requested using the existing private refresh-token authorization for this personal, non-public build. Turbo Task Flow therefore now supports the same embedded private-build mode. The current APK **does** embed the owner-supplied OAuth client credentials and refresh token. Consequences:

- **Do not share or publicly distribute this APK.** With the token, another person could read/modify the private workflow data and read/replace the private release files. The APK must stay in a private location; the Drive release folder is private.
- Token values are never committed. They exist only in the gitignored `.env.release.local` and are injected at build time. The public GitHub source repository contains no credentials, keystores or build output.
- Both Drive folders were initially shared via “anyone with link” during setup. Public link permissions were removed from both; only the owner account remains.
- The embedded connection is used for data sync and update checks. Settings shows no sign-in button, credential field or folder field for it. The native Google Sign-In fallback and public API-key updater remain available in source for builds without the embedded triple, but that is not the mode used by this private APK.
- A new dedicated Turbo Task Flow release keystore was generated locally and is gitignored; Peter's keystore was not reused.
- Turbo Task Flow has no code dependency on Peter Teleprompter's app, database, Drive folders or release data. Peter's project was read only and not modified.

## Project layout

```
app.json, package.json, release.config.json
assets/art/{stickers,tiles}      supplied artwork (unmodified copies)
assets/branding/                 supplied logo/icon source kit
assets/images/                   brand logo/icon/adaptive/splash assets copied for Expo
src/app/                         Expo Router screens and tabs
src/components/                  UI primitives, artwork, cards, sheets, status badge
src/db/                          schema, migrations, repository, outbox, sync store
src/domain/                      models, starters, remote-record validation, pull plan
src/lib/                         Drive client, sync engine, auth, attachments, updater
src/state/                       providers for app/sync/updates and UI actions
src/theme/                       light/dark tokens and ThemeProvider
scripts/                         release publisher, folder diagnostic, brand-asset sync
plugins/withReleaseSigning.js    release signing Gradle plugin
docs/                            setup, updates, releasing, testing and UI-pattern guides
```

## Development

Prerequisites: Node.js 20+, JDK 17 and Android SDK build-tools; set `JAVA_HOME`, `ANDROID_HOME`/`ANDROID_SDK_ROOT`.

```bash
npm install
npm run quality                 # typecheck + lint + tests
npm run prebuild:android
npx expo run:android
```

Configuration is build-time only. Copy [.env.release.example](.env.release.example) to `.env.release.local` (gitignored) and fill only what applies. This private build uses the embedded private-build Drive values (`EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_*`) and private folder IDs; never commit that file. See [docs/GOOGLE_DRIVE_SETUP.md](docs/GOOGLE_DRIVE_SETUP.md) and [docs/RELEASING.md](docs/RELEASING.md).

## Testing

```bash
npm test                        # 80 Jest tests, 9 suites
npm run typecheck
npm run lint
npx expo-doctor                 # 20/20
```

The full matrix, including mocked Drive tests, emulator checks and everything still pending, is in [docs/TESTING.md](docs/TESTING.md).

## Design

The approved light/dark mockup and supplied stickers/tiles were used as visual references. Both themes share the same layout and native components. The palette, condensed system-font headings, tape strips, segmented progress, CRT completion illustration and yellow/charcoal 48dp+ controls follow the supplied direction. Built-in artwork is bundled offline; no network fonts, stock photos or generated artwork are used at runtime. The newest owner-supplied brand kit is kept in `assets/branding`; its logo component is used in the app and its PNG icon/adaptive/splash assets are copied into `assets/images` by `scripts/sync-brand-assets.py`.

**Popup/modal motion rule:** all popups use a fade-in/out backdrop while the main panel slides up/down. This is implemented for `BottomSheet`, the global `DialogProvider` (replacing native `Alert` dialogs), `DoubleConfirmSheet`, and `ImagePreviewModal`. The rule is recorded for future popup UIs in [docs/UI_PATTERNS.md](docs/UI_PATTERNS.md) and in the global agent notes.

Screenshots from the signed release builds are in [docs/screenshots](docs/screenshots): tasks light, templates light, checklist dark, empty state, nested subtasks, the default task image, a double-CONFIRM sheet, and the private synced connection. Some captures predate the 1.2.0 logo and task-header refresh; feature flows remain representative.
