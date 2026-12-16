#!/usr/bin/env node
/**
 * Read-only Google Drive diagnostic for the two Turbo Task Flow folders.
 * It never creates, edits, uploads or deletes anything. It uses the local
 * developer publishing credentials from .env.release.local. Do not put those
 * credentials in the APK.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, 'release.config.json'), 'utf8'));
const FOLDER_PATTERN = /^[A-Za-z0-9_-]{10,}$/;
const PLACEHOLDER_PATTERN = /PENDING|REPLACE|YOUR_/i;
const FORBIDDEN = new Set([
  '1APOaPyGqS5ip4RVyxZVBSn91YG46aSM9',
  '1iURhsWituJRnI1eMFKden2AMWAbc8PLT',
]);

function fail(message) {
  throw new Error(message);
}

function folderId(value, label) {
  const id = value?.trim() ?? '';
  if (!FOLDER_PATTERN.test(id) || PLACEHOLDER_PATTERN.test(id)) {
    fail(`${label} is missing, a placeholder, or invalid.`);
  }
  if (FORBIDDEN.has(id)) fail(`${label} points at a Peter Teleprompter folder.`);
  return id;
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

async function safeJson(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

async function accessToken() {
  if (process.env.GOOGLE_DRIVE_ACCESS_TOKEN?.trim()) return process.env.GOOGLE_DRIVE_ACCESS_TOKEN.trim();
  if (
    process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() &&
    process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() &&
    process.env.GOOGLE_OAUTH_REFRESH_TOKEN?.trim()
  ) {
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
      fail(`OAuth token request failed: ${data.error_description ?? data.error ?? response.status}.`);
    }
    return data.access_token;
  }
  const serviceText = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
    ? process.env.GOOGLE_SERVICE_ACCOUNT_JSON
    : process.env.GOOGLE_SERVICE_ACCOUNT_FILE?.trim()
      ? fs.readFileSync(process.env.GOOGLE_SERVICE_ACCOUNT_FILE.trim(), 'utf8')
      : null;
  if (!serviceText) {
    fail(
      'No read-only credential source found. Set GOOGLE_OAUTH_* or GOOGLE_SERVICE_ACCOUNT_* in .env.release.local.',
    );
  }
  const account = JSON.parse(serviceText);
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/drive.metadata.readonly',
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
    fail(`Service-account token request failed: ${data.error_description ?? data.error ?? response.status}.`);
  }
  return data.access_token;
}

async function drive(token, url) {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body?.error?.message ? ` — ${body.error.message}` : '';
    } catch {
      // Status alone.
    }
    fail(`Drive request failed (HTTP ${response.status})${detail}.`);
  }
  return response;
}

async function listFolder(token, id) {
  const params = new URLSearchParams({
    q: `'${id}' in parents and trashed = false`,
    fields: 'files(id,name,size,mimeType,modifiedTime)',
    pageSize: '1000',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  const response = await drive(token, `https://www.googleapis.com/drive/v3/files?${params.toString()}`);
  const payload = await response.json().catch(() => ({}));
  return Array.isArray(payload.files) ? payload.files : [];
}

async function readText(token, id) {
  const response = await drive(
    token,
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`,
  );
  return response.text();
}

async function main() {
  const dataFolderId = folderId(process.env.TASK_FLOWS_DATA_FOLDER_ID, 'TASK_FLOWS_DATA_FOLDER_ID');
  const releaseFolderId = folderId(
    process.env.TASK_FLOWS_RELEASE_FOLDER_ID || CONFIG.folderId,
    'TASK_FLOWS_RELEASE_FOLDER_ID / release.config.json folderId',
  );
  if (dataFolderId === releaseFolderId) {
    fail('The data and release folder IDs must be different.');
  }
  const token = await accessToken();
  console.log('[check] Authenticated for read-only inspection.');

  const dataFiles = await listFolder(token, dataFolderId);
  const recordFiles = dataFiles.filter((file) => /^tf1\.(cat|tpl|stp|tsk|ist|att)\./.test(file.name ?? ''));
  const manifest = dataFiles.find((file) => file.name === 'task-flows-manifest.json');
  const unexpected = dataFiles.filter(
    (file) =>
      !/^tf1\.(cat|tpl|stp|tsk|ist|att)\..+\.json$/.test(file.name ?? '') &&
      file.name !== 'task-flows-manifest.json',
  );
  console.log(`[check] Data folder: ${recordFiles.length} record file(s), manifest ${manifest ? 'present' : 'missing'}.`);
  if (unexpected.length) {
    console.log(`[check] Data folder also contains ${unexpected.length} unrelated file(s); they are never modified by Turbo Task Flow.`);
  }
  if (manifest) {
    try {
      const parsed = JSON.parse(await readText(token, manifest.id));
      console.log(`[check] Data manifest schema ${parsed.schemaVersion ?? '?'} generated ${parsed.generatedAt ?? '?'}.`);
    } catch {
      console.log('[check] Data manifest exists but could not be parsed. Record files are authoritative.');
    }
  }

  const releaseFiles = await listFolder(token, releaseFolderId);
  const latest = releaseFiles.find((file) => file.name === 'latest.json');
  const apk = releaseFiles.find((file) => file.name === 'app-release.apk');
  console.log(`[check] Release folder: latest.json ${latest ? 'present' : 'missing'}, APK ${apk ? 'present' : 'missing'}.`);
  if (latest) {
    try {
      const parsed = JSON.parse(await readText(token, latest.id));
      console.log(`[check] Published release: ${parsed.versionName} (versionCode ${parsed.versionCode}).`);
    } catch {
      console.log('[check] latest.json exists but could not be parsed.');
    }
  }
}

main().catch((error) => {
  console.error(`\n[check] FAILED: ${error.message}`);
  process.exitCode = 1;
});
