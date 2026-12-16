#!/usr/bin/env node
/**
 * Turbo Task Flow production release publisher.
 *
 * Optionally bumps app.json/package.json, prebuilds Android, builds a signed
 * arm64-v8a release APK with Turbo Task Flow's own signing key, reads the real
 * version from the APK, verifies the signing certificate and SHA-256, uploads
 * the APK to the dedicated Turbo Task Flow release folder, verifies it, then
 * uploads latest.json last. Credentials are read from the local environment
 * (never from the APK, never committed).
 */
import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.join(ROOT, 'release.config.json');
const CONFIG = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const ARGS = process.argv.slice(2);
const DRY_RUN = ARGS.includes('--dry-run');
const SKIP_PREBUILD = ARGS.includes('--skip-prebuild');
const BUMP = readArg('--bump');
const RELEASE_NOTES =
  readArg('--notes') ?? process.env.RELEASE_NOTES?.trim() ?? 'Bug fixes and performance improvements.';

const FORBIDDEN_FOLDER_IDS = new Set([
  // Peter Teleprompter release and scripts folders — never use for Turbo Task Flow.
  '1APOaPyGqS5ip4RVyxZVBSn91YG46aSM9',
  '1iURhsWituJRnI1eMFKden2AMWAbc8PLT',
]);
const FOLDER_PATTERN = /^[A-Za-z0-9_-]{10,}$/;
const PLACEHOLDER_PATTERN = /PENDING|REPLACE|YOUR_/i;

const summary = {
  build: 'not started',
  bump: BUMP ?? 'none',
  versionName: '—',
  versionCode: '—',
  apkSize: '—',
  sha256: '—',
  apkUpload: 'not started',
  jsonUpload: 'not started',
  destination: 'not configured',
};

function readArg(name) {
  const withValue = ARGS.find((arg) => arg.startsWith(`${name}=`));
  if (withValue) return withValue.slice(name.length + 1).trim();
  const index = ARGS.indexOf(name);
  if (index >= 0) return ARGS[index + 1]?.trim();
  return undefined;
}

function fail(message) {
  throw new Error(message);
}

function info(message) {
  console.log(`[release] ${message}`);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 2)} ${units[unit]}`;
}

function checkFolderId(folderId, label) {
  if (!FOLDER_PATTERN.test(folderId) || PLACEHOLDER_PATTERN.test(folderId)) {
    fail(`${label} is a placeholder or invalid. Supply the real Turbo Task Flow Drive folder ID.`);
  }
  if (FORBIDDEN_FOLDER_IDS.has(folderId)) {
    fail(`${label} points at a Peter Teleprompter folder. Turbo Task Flow must use its own new folder.`);
  }
  return folderId;
}

function configuredReleaseFolderId() {
  const envFolder = process.env.TASK_FLOWS_RELEASE_FOLDER_ID?.trim();
  if (envFolder) return checkFolderId(envFolder, 'TASK_FLOWS_RELEASE_FOLDER_ID');
  return checkFolderId(CONFIG.folderId, 'release.config.json folderId');
}

function validateConfig() {
  if (!CONFIG.packageName) fail('release.config.json is missing packageName.');
  if (!CONFIG.apkFileName || !CONFIG.apkFileName.toLowerCase().endsWith('.apk')) {
    fail('release.config.json needs an APK file name ending in .apk.');
  }
  if (!CONFIG.manifestFileName || !CONFIG.manifestFileName.endsWith('.json')) {
    fail('release.config.json needs a JSON manifest file name.');
  }
  if (!/^[A-Fa-f0-9:]{95}$/.test(CONFIG.releaseCertificateSha256 ?? '')) {
    fail('release.config.json needs a valid releaseCertificateSha256 for signing verification.');
  }
  if (!DRY_RUN) configuredReleaseFolderId();
}

function bumpVersion(kind) {
  if (!kind) return;
  if (!['patch', 'minor', 'major'].includes(kind)) {
    fail('--bump must be one of: patch, minor, major.');
  }
  const appJsonPath = path.join(ROOT, 'app.json');
  const packageJsonPath = path.join(ROOT, 'package.json');
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
  const parts = String(appJson.expo.version).split('.').map((entry) => Number(entry));
  if (parts.length !== 3 || parts.some((entry) => !Number.isSafeInteger(entry) || entry < 0)) {
    fail(`app.json version is not a numeric x.y.z version: ${appJson.expo.version}`);
  }
  if (kind === 'major') {
    parts[0] += 1;
    parts[1] = 0;
    parts[2] = 0;
  } else if (kind === 'minor') {
    parts[1] += 1;
    parts[2] = 0;
  } else {
    parts[2] += 1;
  }
  const nextVersion = parts.join('.');
  const nextCode = Number(appJson.expo.android.versionCode) + 1;
  if (!Number.isSafeInteger(nextCode) || nextCode < 1) {
    fail('app.json android.versionCode is invalid.');
  }
  appJson.expo.version = nextVersion;
  appJson.expo.android.versionCode = nextCode;
  packageJson.version = nextVersion;
  fs.writeFileSync(appJsonPath, `${JSON.stringify(appJson, null, 2)}\n`);
  fs.writeFileSync(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`);
  summary.versionName = nextVersion;
  summary.versionCode = String(nextCode);
  info(`Bumped version to ${nextVersion} (versionCode ${nextCode}).`);
}

function ensurePublishEnvironment() {
  const requiredFolders = [
    'EXPO_PUBLIC_TASK_FLOWS_DATA_FOLDER_ID',
    'EXPO_PUBLIC_TASK_FLOWS_RELEASE_FOLDER_ID',
  ];
  const missing = requiredFolders.filter((name) => !process.env[name]?.trim());
  if (missing.length > 0) {
    fail(
      `Publishing needs the build folder configuration: ${missing.join(', ')}. Fill those EXPO_PUBLIC_* values in .env.release.local. See docs/GOOGLE_DRIVE_SETUP.md.`,
    );
  }
  const releaseFolder = configuredReleaseFolderId();
  const dataFolder = checkFolderId(
    process.env.EXPO_PUBLIC_TASK_FLOWS_DATA_FOLDER_ID.trim(),
    'EXPO_PUBLIC_TASK_FLOWS_DATA_FOLDER_ID',
  );
  if (dataFolder === releaseFolder) {
    fail('The Turbo Task Flow data folder and APK release folder must be different folders.');
  }
  if (process.env.EXPO_PUBLIC_TASK_FLOWS_RELEASE_FOLDER_ID.trim() !== releaseFolder) {
    fail(
      'EXPO_PUBLIC_TASK_FLOWS_RELEASE_FOLDER_ID must exactly match TASK_FLOWS_RELEASE_FOLDER_ID/release.config.json, otherwise the built APK would check a different folder.',
    );
  }
  const embeddedNames = [
    'EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_CLIENT_ID',
    'EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_CLIENT_SECRET',
    'EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_REFRESH_TOKEN',
  ];
  const embeddedPresent = embeddedNames.map((name) => Boolean(process.env[name]?.trim()));
  const embeddedConfigured = embeddedPresent.every(Boolean);
  if (embeddedPresent.some(Boolean) && !embeddedConfigured) {
    fail(
      'Private-build Drive authorization is incomplete. Set all three EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_CLIENT_ID, EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_CLIENT_SECRET and EXPO_PUBLIC_GOOGLE_DRIVE_SYNC_REFRESH_TOKEN.',
    );
  }
  if (!embeddedConfigured) {
    if (!process.env.EXPO_PUBLIC_GOOGLE_DRIVE_API_KEY?.trim()) {
      fail(
        'This public build needs EXPO_PUBLIC_GOOGLE_DRIVE_API_KEY for app update checks. For a private build, configure the embedded Drive authorization instead.',
      );
    }
    if (
      !/^[^\s]+\.apps\.googleusercontent\.com$/i.test(
        process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ?? '',
      )
    ) {
      fail('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID is not a valid Web OAuth client ID.');
    }
  }
  ensureSigningEnvironment();
  getCredentialSource();
}

function ensureSigningEnvironment() {
  const required = ['RELEASE_STORE_FILE', 'RELEASE_STORE_PASSWORD', 'RELEASE_KEY_ALIAS', 'RELEASE_KEY_PASSWORD'];
  for (const name of required) {
    if (!process.env[name]?.trim()) {
      fail(
        `${name} is missing. The release APK must be signed with Turbo Task Flow's own keystore. Set the RELEASE_* values in .env.release.local. See docs/RELEASING.md.`,
      );
    }
  }
  if (!fs.existsSync(process.env.RELEASE_STORE_FILE.trim())) {
    fail(`The release keystore was not found at ${process.env.RELEASE_STORE_FILE.trim()}.`);
  }
}

function findBuildTool(name) {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdk) fail(`ANDROID_HOME or ANDROID_SDK_ROOT must be set to locate ${name}.`);
  const buildTools = path.join(sdk, 'build-tools');
  if (!fs.existsSync(buildTools)) fail(`Android build-tools not found at ${buildTools}.`);
  const versions = fs
    .readdirSync(buildTools)
    .filter((entry) => fs.existsSync(path.join(buildTools, entry, name)))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  if (!versions.length) fail(`${name} was not found in Android build-tools.`);
  return path.join(buildTools, versions[0], name);
}

function normalizeFingerprint(value) {
  return value.replace(/[^a-f0-9]/gi, '').toLowerCase();
}

function verifyApkSignature(apkPath) {
  const apkSigner = findBuildTool('apksigner');
  const env = { ...process.env };
  if (process.env.JAVA_HOME) {
    env.PATH = `${path.join(process.env.JAVA_HOME, 'bin')}${path.delimiter}${env.PATH ?? ''}`;
  }
  const result = spawnSync(apkSigner, ['verify', '--print-certs', apkPath], {
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
    env,
  });
  if (result.error) fail(`apksigner failed: ${result.error.message}`);
  if (result.status !== 0) fail(`APK signature verification failed: ${result.stderr || result.stdout}`);
  const match = result.stdout.match(/certificate SHA-256 digest:\s*([0-9a-fA-F:]+)/);
  if (!match) fail('Could not read the APK signing certificate digest.');
  const actual = normalizeFingerprint(match[1]);
  const expected = normalizeFingerprint(CONFIG.releaseCertificateSha256);
  if (actual !== expected) {
    fail(
      `APK signing certificate does not match release.config.json. Expected ${expected}, got ${actual}.`,
    );
  }
  info(`APK signature verified: ${actual.match(/.{1,2}/g).join(':').toUpperCase()}`);
}

function prebuildAndroid() {
  if (SKIP_PREBUILD) {
    info('Skipping Expo prebuild (--skip-prebuild).');
    return;
  }
  info('Running Expo prebuild for Android…');
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const result = spawnSync(npx, ['expo', 'prebuild', '--platform', 'android', '--no-install'], {
    cwd: ROOT,
    env: { ...process.env, CI: '1' },
    stdio: 'inherit',
  });
  if (result.error) fail(`Expo prebuild could not start: ${result.error.message}`);
  if (result.status !== 0) fail(`Expo prebuild failed with exit code ${result.status}.`);
}

function buildApk() {
  prebuildAndroid();
  const gradlew = path.join(ROOT, 'android', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  if (!fs.existsSync(gradlew)) fail('android/gradlew is missing. Run expo prebuild first.');
  info(`Building production release APK (${CONFIG.reactNativeArchitectures})…`);
  const result = spawnSync(
    gradlew,
    [
      '-p',
      path.join(ROOT, 'android'),
      ':app:assembleRelease',
      `-PreactNativeArchitectures=${CONFIG.reactNativeArchitectures}`,
      '--no-daemon',
    ],
    {
      cwd: ROOT,
      env: { ...process.env, NODE_ENV: 'production' },
      stdio: 'inherit',
    },
  );
  if (result.error) fail(`Gradle could not start: ${result.error.message}`);
  if (result.status !== 0) fail(`Production APK build failed with exit code ${result.status}.`);
  summary.build = 'passed';
}

function readApkInfo(apkPath) {
  const aapt2 = findBuildTool('aapt2');
  const result = spawnSync(aapt2, ['dump', 'badging', apkPath], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) fail(`aapt2 failed: ${result.error.message}`);
  if (result.status !== 0) fail(`aapt2 could not read the APK: ${result.stderr || result.stdout}`);
  const packageLine = result.stdout.split('\n').find((line) => line.startsWith('package:'));
  if (!packageLine) fail('The APK does not contain a readable package manifest.');
  const match = packageLine.match(
    /package:\s+name='([^']+)'\s+versionCode='([^']+)'\s+versionName='([^']+)'/,
  );
  if (!match) fail(`Could not parse version information from: ${packageLine}`);
  const [, packageName, versionCodeText, versionName] = match;
  if (packageName !== CONFIG.packageName) {
    fail(`APK package ${packageName} does not match ${CONFIG.packageName}.`);
  }
  const versionCode = Number(versionCodeText);
  if (!Number.isSafeInteger(versionCode) || versionCode < 1) {
    fail(`Invalid versionCode in APK: ${versionCodeText}`);
  }
  return { packageName, versionCode, versionName };
}

function copyAndMeasureApk() {
  const builtPath = path.join(
    ROOT,
    'android',
    'app',
    'build',
    'outputs',
    'apk',
    'release',
    'app-release.apk',
  );
  if (!fs.existsSync(builtPath)) fail('Production APK was not found after the build.');
  const stat = fs.statSync(builtPath);
  if (stat.size < 1024 * 1024) fail('The built APK is unexpectedly small.');
  fs.mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
  const destination = path.join(ROOT, 'dist', CONFIG.apkFileName);
  fs.copyFileSync(builtPath, destination);
  const bytes = fs.readFileSync(destination);
  const version = readApkInfo(destination);
  verifyApkSignature(destination);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const md5 = crypto.createHash('md5').update(bytes).digest('hex');
  summary.versionName = version.versionName;
  summary.versionCode = String(version.versionCode);
  summary.apkSize = `${formatBytes(bytes.length)} (${bytes.length} bytes)`;
  summary.sha256 = sha256;
  return { destination, bytes, sha256, md5, ...version };
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

function credentialSource() {
  if (process.env.GOOGLE_DRIVE_ACCESS_TOKEN?.trim()) return 'access-token';
  if (
    process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() &&
    process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() &&
    process.env.GOOGLE_OAUTH_REFRESH_TOKEN?.trim()
  ) {
    return 'refresh-token';
  }
  if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim() || process.env.GOOGLE_SERVICE_ACCOUNT_FILE?.trim()) {
    return 'service-account';
  }
  return null;
}

function getCredentialSource() {
  const source = credentialSource();
  if (!source) {
    fail(
      'No Google Drive publishing credentials found. Configure GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET and GOOGLE_OAUTH_REFRESH_TOKEN (or a service account) for the account that can edit the Turbo Task Flow release folder. See docs/GOOGLE_DRIVE_SETUP.md.',
    );
  }
  return source;
}

async function getAccessToken() {
  const direct = process.env.GOOGLE_DRIVE_ACCESS_TOKEN?.trim();
  if (direct) return direct;
  const source = getCredentialSource();
  if (source === 'refresh-token') {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_OAUTH_CLIENT_ID,
        client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
        refresh_token: process.env.GOOGLE_OAUTH_REFRESH_TOKEN,
        grant_type: 'refresh_token',
      }),
    });
    const data = await safeJson(response);
    if (!response.ok || !data.access_token) {
      fail(`Google OAuth token request failed: ${data.error_description ?? data.error ?? response.status}.`);
    }
    return data.access_token;
  }
  const serviceAccountText = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
    ? process.env.GOOGLE_SERVICE_ACCOUNT_JSON
    : fs.readFileSync(process.env.GOOGLE_SERVICE_ACCOUNT_FILE, 'utf8');
  const account = JSON.parse(serviceAccountText);
  if (!account.client_email || !account.private_key) {
    fail('The service account JSON is missing client_email or private_key.');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/drive',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  );
  const unsigned = `${header}.${claim}`;
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(unsigned)
    .sign(account.private_key)
    .toString('base64url');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
  });
  const data = await safeJson(response);
  if (!response.ok || !data.access_token) {
    fail(`Google service-account token request failed: ${data.error_description ?? data.error ?? response.status}.`);
  }
  return data.access_token;
}

async function safeJson(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

async function driveRequest(url, token, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.headers ?? {}),
    },
  });
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body?.error?.message ? ` — ${body.error.message}` : '';
    } catch {
      // The status code is enough when Drive returns a non-JSON error.
    }
    fail(`Google Drive request failed (HTTP ${response.status})${detail}.`);
  }
  return response;
}

async function listFiles(token, name, folderId) {
  const escaped = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const params = new URLSearchParams({
    q: `name = '${escaped}' and '${folderId}' in parents and trashed = false`,
    fields: 'files(id,name,size,mimeType,modifiedTime)',
    pageSize: '20',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  const response = await driveRequest(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    token,
  );
  const data = await response.json();
  return Array.isArray(data.files) ? data.files : [];
}

async function findOneFile(token, name, folderId) {
  const files = await listFiles(token, name, folderId);
  if (files.length > 1) {
    fail(`Google Drive contains ${files.length} files named ${name}. Keep exactly one before releasing.`);
  }
  return files[0] ?? null;
}

async function readDriveText(token, fileId) {
  const response = await driveRequest(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    token,
  );
  return response.text();
}

async function uploadResumable(token, { name, mimeType, bytes, existingId, fields, folderId }) {
  const metadata = existingId ? { name, mimeType } : { name, mimeType, parents: [folderId] };
  const endpoint = existingId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingId)}`
    : 'https://www.googleapis.com/upload/drive/v3/files';
  const initResponse = await driveRequest(
    `${endpoint}?uploadType=resumable&supportsAllDrives=true&fields=${encodeURIComponent(fields)}`,
    token,
    {
      method: existingId ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(bytes.length),
      },
      body: JSON.stringify(metadata),
    },
  );
  const session = initResponse.headers.get('location');
  if (!session) fail(`Google Drive did not return an upload session for ${name}.`);
  const uploadResponse = await fetch(session, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': mimeType,
      'Content-Length': String(bytes.length),
    },
    body: bytes,
  });
  if (!uploadResponse.ok) {
    let detail = '';
    try {
      const body = await uploadResponse.json();
      detail = body?.error?.message ? ` — ${body.error.message}` : '';
    } catch {
      // Status is sufficient.
    }
    fail(`Upload of ${name} failed (HTTP ${uploadResponse.status})${detail}.`);
  }
  return uploadResponse.json();
}

async function verifyRemoteFile(token, fileId, expectedSize, expectedMd5, label) {
  const response = await driveRequest(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,size,md5Checksum&supportsAllDrives=true`,
    token,
  );
  const data = await response.json();
  if (Number(data.size) !== expectedSize) {
    fail(`${label} upload size mismatch: expected ${expectedSize}, got ${data.size}.`);
  }
  if (data.md5Checksum && data.md5Checksum !== expectedMd5) {
    fail(`${label} upload checksum mismatch.`);
  }
}

async function publish(apk) {
  const folderId = configuredReleaseFolderId();
  summary.destination = `https://drive.google.com/drive/folders/${folderId}`;
  const token = await getAccessToken();
  info('Authenticated with Google Drive.');

  const remoteManifestFile = await findOneFile(token, CONFIG.manifestFileName, folderId);
  if (remoteManifestFile) {
    let remote;
    try {
      remote = JSON.parse(await readDriveText(token, remoteManifestFile.id));
    } catch {
      fail('The currently published latest.json is invalid. Refusing to overwrite it.');
    }
    if (Number(remote.versionCode) >= apk.versionCode) {
      fail(
        `APK versionCode ${apk.versionCode} is not higher than the published versionCode ${remote.versionCode}. Bump the Android versionCode before releasing.`,
      );
    }
  }

  const existingApk = await findOneFile(token, CONFIG.apkFileName, folderId);
  info(`Uploading ${CONFIG.apkFileName}…`);
  const apkUpload = await uploadResumable(token, {
    name: CONFIG.apkFileName,
    mimeType: 'application/vnd.android.package-archive',
    bytes: apk.bytes,
    existingId: existingApk?.id,
    fields: 'id,name,size,md5Checksum',
    folderId,
  });
  if (!apkUpload?.id) fail('Google Drive did not return an APK file ID.');
  await verifyRemoteFile(token, apkUpload.id, apk.bytes.length, apk.md5, 'APK');
  summary.apkUpload = 'passed';
  info(`APK upload verified (${formatBytes(apk.bytes.length)}).`);

  const manifest = {
    versionCode: apk.versionCode,
    versionName: apk.versionName,
    apkFileName: CONFIG.apkFileName,
    sha256: apk.sha256,
    releaseNotes: RELEASE_NOTES,
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const manifestBytes = Buffer.from(manifestText, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'dist', CONFIG.manifestFileName), manifestText);

  const existingManifest = await findOneFile(token, CONFIG.manifestFileName, folderId);
  info(`Uploading ${CONFIG.manifestFileName} last…`);
  const jsonUpload = await uploadResumable(token, {
    name: CONFIG.manifestFileName,
    mimeType: 'application/json',
    bytes: manifestBytes,
    existingId: existingManifest?.id,
    fields: 'id,name,size,md5Checksum',
    folderId,
  });
  if (!jsonUpload?.id) fail('Google Drive did not return a manifest file ID.');
  await verifyRemoteFile(
    token,
    jsonUpload.id,
    manifestBytes.length,
    crypto.createHash('md5').update(manifestBytes).digest('hex'),
    'latest.json',
  );
  const downloaded = await readDriveText(token, jsonUpload.id);
  if (downloaded !== manifestText) fail('latest.json read-back does not match the uploaded content.');
  summary.jsonUpload = 'passed';
  info('latest.json upload verified.');

  for (const name of [CONFIG.apkFileName, CONFIG.manifestFileName]) {
    const files = await listFiles(token, name, folderId);
    if (files.length !== 1) {
      fail(`Expected exactly one active ${name} in Google Drive; found ${files.length}.`);
    }
  }
}

async function main() {
  console.log(
    `\nTurbo Task Flow production release${DRY_RUN ? ' (DRY RUN)' : ''}${SKIP_PREBUILD ? ' (no prebuild)' : ''}`,
  );
  validateConfig();
  bumpVersion(BUMP);
  ensureSigningEnvironment();
  if (DRY_RUN) {
    info('Dry run: no files will be uploaded and no Google Drive credentials are required.');
    if (!process.env.EXPO_PUBLIC_GOOGLE_DRIVE_API_KEY?.trim()) {
      info('Warning: EXPO_PUBLIC_GOOGLE_DRIVE_API_KEY is not set; this APK will not check for updates.');
    }
  } else {
    ensurePublishEnvironment();
  }
  buildApk();
  const apk = copyAndMeasureApk();
  info(`APK: ${apk.versionName} (${apk.versionCode}), ${formatBytes(apk.bytes.length)}.`);
  info(`SHA-256: ${apk.sha256}`);

  if (DRY_RUN) {
    const manifest = {
      versionCode: apk.versionCode,
      versionName: apk.versionName,
      apkFileName: CONFIG.apkFileName,
      sha256: apk.sha256,
      releaseNotes: RELEASE_NOTES,
    };
    fs.writeFileSync(
      path.join(ROOT, 'dist', CONFIG.manifestFileName),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
    summary.apkUpload = 'skipped (dry run)';
    summary.jsonUpload = 'skipped (dry run)';
    summary.destination = 'skipped (dry run)';
  } else {
    await publish(apk);
  }

  console.log('\nRelease summary');
  console.log(`  Build:        ${summary.build}`);
  console.log(`  Bump:         ${summary.bump}`);
  console.log(`  Version:      ${summary.versionName} (${summary.versionCode})`);
  console.log(`  APK size:     ${summary.apkSize}`);
  console.log(`  SHA-256:      ${summary.sha256}`);
  console.log(`  APK upload:   ${summary.apkUpload}`);
  console.log(`  JSON upload:  ${summary.jsonUpload}`);
  console.log(`  Destination:  ${summary.destination}`);
  console.log('');
}

main().catch((error) => {
  console.error(`\n[release] FAILED: ${error.message}`);
  console.log('\nRelease summary');
  console.log(`  Build:        ${summary.build}`);
  console.log(`  Version:      ${summary.versionName} (${summary.versionCode})`);
  console.log(`  APK size:     ${summary.apkSize}`);
  console.log(`  SHA-256:      ${summary.sha256}`);
  console.log(`  APK upload:   ${summary.apkUpload}`);
  console.log(`  JSON upload:  ${summary.jsonUpload}`);
  console.log(`  Destination:  ${summary.destination}`);
  console.log('');
  process.exitCode = 1;
});
