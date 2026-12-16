# Build Turbo Task Flow — Android reusable workflow app

Build a complete, functional Android app named **Turbo Task Flow** (working name). It is a personal repeatable-process library, not a generic to-do list. I want to stop having to remember the order of repeatable tasks like editing a YouTube video or sewing a jacket lining. I define each process once, then launch a fresh checklist whenever I need to repeat it.

## 1. Before implementation: reuse my existing architecture

I already have an Android React Native project called **Peter Teleprompter** (also based on the Chord Storage V2 release/update workflow). Inspect that project's actual source, dependencies, local environment configuration, Drive helper, release/build scripts, version metadata, update-check UI, and offline data-sync implementation. Reuse the proven compatible patterns instead of reinventing them. Do not assume a file path, JSON schema, token, folder ID or library version. If the Peter project isn't in the current workspace, ask me for its local path or inspect the available workspace; never alter Peter's source or release data. Create Turbo Task Flow as a separate project with its own Android application ID, name, version numbers and local database.

Use React Native and the Android build setup from Peter where appropriate. Preserve the original app's behavior and do not implement its unrelated teleprompter functionality. Audit the existing Google Drive auth design before reusing it: never embed a client secret, long-lived refresh token, or unrestricted credentials in the APK or commit them. Reuse authorized build-time credentials from existing local environment files where safe; for mobile access use an appropriate authenticated client or secure existing service. If Peter has a security flaw, explain it and implement an equivalent safe mechanism rather than copying the flaw.

## 2. Design and included assets

Use `reference/approved-light-dark-mockup.png` as the visual reference. The supplied assets are in `assets/stickers/` (transparent PNGs), `assets/tiles/` (original gray-background fallback PNGs) and `assets/manifest.json` (asset names and paths). These files are provided in the accompanying kit; copy them into the new app's source assets directory. Do not use the entire mockup as a background or fabricate a screen from screenshots. Build actual native, accessible, responsive UI components. Use the provided assets offline; don't regenerate artwork or download stock imagery.

Visual direction: masculine industrial scrapbook / workwear / retro editorial aesthetic. Restrained grunge, halftone equipment illustrations, tape details, bold compact headings, neutral colors, warm yellow accent. No pastel purple, pink, gradients, excessive decorations, or text-heavy dashboards. Keep texture subtle so the app is fast and legible; native icons for small controls, illustrations for key content. Use consistent spacing, touch targets at least 48 dp, high contrast, and readable body text. Use the same layout for both themes, not separate screens.

Suggested theme tokens (match reference visually; these are starting values):

| Token | Light | Dark |
|---|---|---|
| Background | #F5F2EB | #151515 |
| Surface/card | #EBE8E0 | #222222 |
| Primary text | #171717 | #F5F2EB |
| Secondary text | #60605C | #B8B8B8 |
| Border | #D2CEC4 | #414141 |
| Accent | #F5C63D | #F5C63D |
| Text on accent | #171717 | #171717 |

Settings: System / Light / Dark, persisted locally, following Android system theme by default. Support Android back navigation, keyboard-safe forms, edge-to-edge/safe areas, small phones and larger font scales. Prefer system sans or an available bundled licensed condensed bold font for headings, a normal readable sans for content. No dependence on network fonts. Use small code-driven tape/grid accents sparingly. Make completion illustration the retro CRT checkmark; keep the actual controls semantic and accessible. Provide a suitable Android launcher icon based on the CRT/check motif, using Android adaptive-icon resources and a simple yellow/charcoal background.

Artwork mapping:
- Template covers: `video-editing`, `work-jacket`, `camera`, `pattern-making`, `sewing-machine`, `denim-tools`, `clapperboard`.
- Step icons: `microphone`, `folder`, `scissors`, `color-grading`, `captions`, `audio-waveform`, `sewing-machine`, `needle-thread`, `iron`, `camera`, `denim-tools`, `pattern-making`, `clapperboard`, `video-editing`.
- Completion: `completion-crt`.
- Let the user choose any built-in illustration, use a native generic icon, or import an optional photo from the phone. Do not require users to supply images for every step. Custom images must persist locally and sync along with the data; use references with stable IDs and compressed copies, not device-specific file URIs in remote records. Provide a preview when tapping a step image.

## 3. Core user experience

Use three bottom navigation tabs: **Tasks**, **Templates**, **History**. Settings via top-right gear. Use the reference's two-column visual template cards. The Tasks tab is the active-instance dashboard; Templates is the reusable library. Do not conflate a template with an instance.

### Tasks (home)
- Show active and paused/in-progress task instances with cover, short project title, template name if helpful, and segmented progress (e.g. 3/12).
- Show a prominent Start Task action to browse templates. On an empty state, provide a compact illustrated call to action. Allow several independent tasks to run concurrently.
- Resume a task exactly where it was left. No reset when the app is closed.
- Search active tasks and filter by category when useful. Avoid unnecessary stats or paragraphs.

### Templates (library)
- Search and filter by editable categories (initially Editing, Sewing, Filming, Other). Grid cards have cover art, title, step count, minimal labels.
- Template detail: illustration, title, category, optional short description, step preview in order, **Use This Template**, and an overflow menu for edit, duplicate, delete.
- Create/edit template: title, category, cover, optional description; add/edit/delete/reorder steps via drag handle and accessible alternative controls. Each step has a short required title, optional instruction/notes, optional image/icon. Long instructions are collapsed by default and open on tap.
- Save template separately. Users may define any number of custom templates and steps. No hardcoded limitation to editing or sewing.

### Start a task
When I tap Use This Template, open a small dialog/sheet asking for a custom project title, e.g. `Y2K Video — Carhartt Jacket`. Use a sensible default based on the template, allow editing, then Start Task. Automatically clone the template's steps, order, notes and imagery into a new independent checklist with every step unchecked. Save it immediately. A later template edit must not change existing instances, their notes or their progress. The same template can be used multiple times, even simultaneously.

### Active checklist
- Header with project title, back, overflow menu, sticky segmented progress and completed count. Long lists scroll below it. For very long checklists, group segments visually or use a proportional bar.
- Put the next unfinished step in an obvious highlighted card with a clear `NEXT` label and checkbox. Show the full checklist below/in sequence. Each row has a checkbox, compact artwork, short title and optional expand affordance. Completed steps are visually subdued and struck through. Avoid duplicate next-step rows unless useful.
- Steps are ordered, but permit checking out of sequence if the user needs to. Offer a gentle non-blocking cue if an earlier step remains incomplete, not a mandatory dependency system. Allow unchecking. Update progress immediately and persist atomically. Save changes without requiring a Save button. Expand optional instruction and photo only when requested.
- Allow rename, pause/resume, archive/delete task, and undo accidental destructive actions or request confirmation where appropriate. Instance-specific note changes must not mutate templates. Optionally allow adding an ad-hoc step to the current instance only; don't confuse it with editing the template.
- At 100% show the illustrated All Done state, with **Mark as Complete** and **Do This Task Again**. Repeat creates a fresh unchecked instance from the current template (or the historical snapshot if the template is unavailable), never resets old history. If repeating from the completion screen, finalize the old instance first with a clear action. Completion is persisted and appears in History. Do not lose state if the app closes before final confirmation.

### History
- List completed/archived tasks, with cover, name, date, template and progress. Open historical checklist to review; duplicate/repeat as a new instance. Search/filter. Historical snapshots remain readable even if a template is deleted.

### Initial example templates
Provide the following editable starter templates as examples, seed them only once; don't reinsert them if the user deletes them. These are example sequences, not universal instructions.

**Edit YouTube Video** (video-editing):
1. Record and finalize voiceover (microphone)
2. Import and organize footage (folder)
3. Rough cut the video (scissors)
4. Align voiceover and refine pacing (audio-waveform)
5. Plan visual storytelling and B-roll (video-editing)
6. Add motion graphics and memes (video-editing)
7. Add sound effects (audio-waveform)
8. Add background music (audio-waveform)
9. Color grade (color-grading)
10. Add and review captions (captions)
11. Review full edit (clapperboard)
12. Export final video (video-editing)

**Sew Jacket Lining** (work-jacket):
1. Review the jacket's construction plan (pattern-making)
2. Cut lining and facing pieces (scissors)
3. Assemble lining body (sewing-machine)
4. Assemble and attach lining sleeves (sewing-machine)
5. Join lining to jacket/facing as appropriate (needle-thread)
6. Finish cuffs and hem, leaving a turning opening if bagging (sewing-machine)
7. Turn, check alignment and close opening (needle-thread)
8. Press and inspect (iron)

The sewing sequence is a customizable starting point; construction varies with the jacket design and zipper/facing method. Make both starter workflows editable and show they are examples, not fixed rules.

## 4. Data model and offline-first behavior

Use the durable local persistence mechanism used in Peter if it suits structured data, or a transactional local database. No connectivity requirement for creating templates, starting tasks, editing notes, checking steps, changing settings or viewing history. Don't store all mutable data solely in UI state. Suggested entities:
- Category: stable UUID, label, updatedAt, deletedAt/tombstone, revision.
- Template: stable UUID, title, categoryId, coverAsset/customImageId, description, ordered step IDs, timestamps, revision, deletedAt.
- TemplateStep: stable UUID, templateId, order, title, notes, assetKey/customImageId.
- TaskInstance: stable UUID, sourceTemplateId nullable, immutable snapshot of template details and steps at creation, editable instance title/notes, status, createdAt, updatedAt, completedAt, revision, deletedAt.
- InstanceStep: stable UUID, sourceStepId nullable, order, title, notes, image, checked state and checkedAt; update independently so simultaneous device edits to different steps can merge.
- Attachment: stable ID, content hash, MIME type, local path and remote ID, updatedAt, deletion metadata.
- Persistent sync outbox with operation IDs, attempts, base revisions and retry state.

Adapt this model if Peter's implementation has a better proven approach. Use versioned data schemas and migration tests. Keep settings and private auth data separate from workflow data. Store built-in image keys rather than redundant binaries in Drive. Store imported images durably and deduplicate by hash. Retain deletion tombstones long enough to prevent deleted data from resurrecting across devices.

## 5. Google Drive data sync — match Peter Teleprompter

I want the same user-facing behavior as Peter's script synchronization, but for all Turbo Task Flow data: categories, templates, steps, active checklists/progress, project titles, history, deletions and custom attachments.

- All local writes commit first and enqueue a persistent sync operation. Automatically push adds, edits, deletes, reorders, check/uncheck, completion and history changes to the new Turbo Task Flow data folder. Debounce rapid changes, but never drop the final write.
- No manual Push or Sync button needed. If offline, retain the queue through process death and reboot, then retry automatically when connectivity returns. Retry on foreground/app start and with an Android-compatible background worker where permitted; Android may defer work, so don't promise instant syncing while the app is killed. Use backoff and surface failures succinctly.
- **Pull is manual only**: Settings has a `Check for data updates` / `Pull data from Drive` action. Check remote revision/manifest; if newer data is available, offer an explicit download/apply option, otherwise show `Up to date`. Applying changes must preserve unsynced local edits and handle conflicts, not silently overwrite the device. Pull/download only after the user chooses it; initial setup may offer restoring existing Drive data.
- Auto-push may read remote revision and required remote records to merge safely before upload; this is not an automatic user-visible restore. Avoid last-writer-wins of a stale whole JSON blob. Merge changes by stable record/step IDs and base revisions where possible. Preserve both versions or surface a conflict if the same record was edited incompatibly. Prevent stale writes with supported conditional update or equivalent serialized/conflict-aware mechanism; verify behavior against the actual Drive API and Peter implementation. Never silently erase remote-only templates or checklist progress. Do not claim conflict-safe sync if it isn't implemented.
- Use Drive file IDs, hashes or revisions instead of filenames alone; deterministic manifest, versioned snapshot or operation log as appropriate; upload attachments before publishing references; validate remote data, stage imports, apply transactionally, retain a recoverable local backup. Never delete unrelated Drive content. Limit access to the designated folder.
- Display unobtrusive statuses: Saved locally / Syncing / Synced / Offline — changes queued / Sync needs attention. Avoid permanent technical logs on the main screen.
- Hide Google Drive folder IDs, credentials and setup fields from normal Settings just as in Peter. Provision through developer/build environment or the existing secure account setup mechanism. Settings should expose the manual data update action, status and app update action, not editable technical secrets.

**Important:** Turbo Task Flow must have a new data folder and a new APK releases folder. Never point to Peter's or Chord Storage's folders. I will supply the two new Drive folder links/IDs. Use placeholders until then; keep the app fully functional offline. Do not create or publish anything into unrelated folders or claim live sync is verified until I provide the folders and credentials are available.

- `TASK_FLOWS_DATA_FOLDER_ID=<new Turbo Task Flow data folder>`
- `TASK_FLOWS_RELEASE_FOLDER_ID=<new Turbo Task Flow APK release folder>`

Treat these as proposed configuration names; adapt to the actual existing release tooling.

## 6. APK versioning and in-app updates — match Peter Teleprompter

Inspect and reuse Peter's APK versioning, release metadata JSON, Drive upload scripts, and in-app updater pattern. Keep the actual existing metadata field naming and compatible checks where sensible. Maintain Turbo Task Flow' independent package ID and version history. Start with a reasonable initial version (e.g. 1.0.0 / versionCode 1) if no Turbo Task Flow history exists. Use monotonically increasing versionCode, signed release APK and stable app signing identity across future releases.

- Use the Turbo Task Flow release Drive folder only. Copy/adapt existing release scripts to build signed APK, calculate size/checksum if supported, upload the APK, verify upload, then publish updated version JSON referencing the new artifact. Publish metadata last so clients do not see an APK that isn't available. Retain previous releases according to Peter's convention; do not destroy unrelated files.
- Configure the existing local environment and release signing safely; do not commit credentials, keys or passwords. Use an appropriate authorized Drive download mechanism for the new folder; do not make private workflow data public.
- Settings -> App Update shows installed version and **Check for Updates**. Fetch release JSON only when the user checks, compare versionCode, show update availability and an explicit Download/Install action. If no update, show up-to-date. Show version, notes if present, and download progress. Verify APK integrity and package/signing compatibility to the extent supported before invoking Android's installer; explain required install-from-this-source permission and user confirmation. Preserve data on update. Handle network failures, invalid metadata, cancellation, insufficient storage, and installer rejection. Don't silently install or pretend Android allows it.
- Separate data sync from APK updates. Neither should corrupt or block the other.
- Provide one simple release command, adapted from Peter's proven workflow, that handles the version bump and upload/metadata steps according to its actual convention. Document the command and expected files. Do not publish a live release or bump Peter's version during development.

## 7. Quality, implementation order and delivery

Implement in stages within this task; do not stop at a visual mockup. First inspect Peter and asset kit, summarize the relevant architecture and any differences. Then build local data model + template/checklist flow, implement the approved UI and both themes, add Drive sync and release/update integration, and test. Keep dependencies lean; avoid overengineering, unnecessary services, paid APIs, AI calls or online image generation. The app must work without any cloud credentials for its core functionality.

Test at minimum:
- Create/edit/reorder/duplicate/delete a template, including optional instructions/images.
- Start two tasks from the same template; checking one never affects the other or template. Edit/delete template after launching; old instance remains intact.
- Close and reopen while partway through; progress survives. Complete, view history, repeat and verify fresh unchecked copy.
- Toggle light/dark/system, relaunch, test small screens and larger font scaling.
- Offline add/edit/delete/check, kill/relaunch, reconnect and flush outbox; repeated requests must be idempotent. Test remote conflict, manual pull, invalid remote data, attachment recovery and account/network failure. Use mocked Drive tests if actual folder credentials aren't supplied, and explicitly label live checks pending.
- APK check with newer/same/older/invalid metadata, download and checksum failure, cancel and installer handling. Test release build and update retention of data where possible.

Deliver a working project, implementation summary, test results with actual commands and failures, release/build instructions, and a short README explaining how to configure the two new Drive folders securely. Report honestly anything not tested or blocked. Build a local debug APK and verify compilation; build a signed release only if the existing safe signing configuration is available. Do not silently modify Peter Teleprompter or Chord Storage.
