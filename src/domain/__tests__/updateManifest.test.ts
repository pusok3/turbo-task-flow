/** @jest-environment node */
import {
  apkChecksumMatches,
  compareVersions,
  evaluateUpdateMetadata,
  isUpdateServiceConfigured,
  parseUpdateManifest,
  type UpdateManifest,
} from '@/domain/updates/updateManifest';
import { syncRetryDelayMs } from '@/domain/syncRetry';

const valid = {
  versionCode: 3,
  versionName: '1.2.0',
  apkFileName: 'app-release.apk',
  sha256: 'a'.repeat(64),
  releaseNotes: 'Faster sync',
};

function manifest(overrides: Partial<UpdateManifest> = {}): UpdateManifest {
  return { ...valid, ...overrides };
}

describe('update manifest validation', () => {
  it('accepts the supported field names and trims values', () => {
    expect(
      parseUpdateManifest({
        ...valid,
        versionCode: '4',
        versionName: ' 1.3.0 ',
        sha256: ` ${'B'.repeat(64)} `,
      }),
    ).toEqual({
      versionCode: 4,
      versionName: '1.3.0',
      apkFileName: 'app-release.apk',
      sha256: 'b'.repeat(64),
      releaseNotes: 'Faster sync',
    });
  });

  it('rejects unknown fields and malformed metadata', () => {
    expect(() => parseUpdateManifest(null)).toThrow();
    expect(() => parseUpdateManifest([])).toThrow();
    expect(() => parseUpdateManifest({ ...valid, unexpected: true })).toThrow(/unexpected field/);
    expect(() => parseUpdateManifest({ ...valid, versionCode: 0 })).toThrow(/version code/);
    expect(() => parseUpdateManifest({ ...valid, versionCode: 1.2 })).toThrow(/version code/);
    expect(() => parseUpdateManifest({ ...valid, versionName: '' })).toThrow(/version name/);
    expect(() => parseUpdateManifest({ ...valid, apkFileName: '../evil.apk' })).toThrow(/APK file name/);
    expect(() => parseUpdateManifest({ ...valid, apkFileName: 'release.zip' })).toThrow(
      /APK file name/,
    );
    expect(() => parseUpdateManifest({ ...valid, sha256: 'xyz' })).toThrow(/SHA-256/);
    expect(() => parseUpdateManifest({ ...valid, releaseNotes: null })).toThrow(/release notes/);
  });
});

describe('update version comparison', () => {
  const installed = { versionCode: 2, versionName: '1.0.1' };
  it('detects newer, same and older builds', () => {
    expect(compareVersions(installed, manifest({ versionCode: 3 }))).toBe('newer');
    expect(compareVersions(installed, manifest({ versionCode: 2 }))).toBe('same');
    expect(compareVersions(installed, manifest({ versionCode: 1 }))).toBe('older');
  });

  it('reports whether the update service is configured for this build', () => {
    expect(isUpdateServiceConfigured()).toBe(true);
  });

  it('evaluates raw latest.json text for newer, same, older and invalid metadata', () => {
    const newer = evaluateUpdateMetadata(JSON.stringify(manifest({ versionCode: 3 })), installed);
    expect(newer.comparison).toBe('newer');
    expect(newer.manifest.versionCode).toBe(3);
    expect(evaluateUpdateMetadata(JSON.stringify(manifest({ versionCode: 2 })), installed).comparison).toBe('same');
    expect(evaluateUpdateMetadata(JSON.stringify(manifest({ versionCode: 1 })), installed).comparison).toBe('older');
    expect(() => evaluateUpdateMetadata('{broken', installed)).toThrow(/not valid JSON/);
    expect(() => evaluateUpdateMetadata(JSON.stringify({ ...valid, sha256: 'nope' }), installed)).toThrow(
      /SHA-256/,
    );
    expect(() => evaluateUpdateMetadata(JSON.stringify({ ...valid, apkUrl: 'https://evil' }), installed)).toThrow(
      /unexpected field/,
    );
  });

  it('verifies downloaded APK checksums and rejects malformed or mismatched digests', () => {
    const expected = 'A'.repeat(64);
    expect(apkChecksumMatches(expected, 'a'.repeat(64))).toBe(true);
    expect(apkChecksumMatches(expected, 'b'.repeat(64))).toBe(false);
    expect(apkChecksumMatches('not-a-hash', 'not-a-hash')).toBe(false);
  });
});

describe('sync retry backoff', () => {
  it('grows exponentially and caps at five minutes', () => {
    expect(syncRetryDelayMs(1)).toBe(5_000);
    expect(syncRetryDelayMs(2)).toBe(10_000);
    expect(syncRetryDelayMs(3)).toBe(20_000);
    expect(syncRetryDelayMs(20)).toBe(5 * 60_000);
    expect(syncRetryDelayMs(0)).toBe(5_000);
  });
});
