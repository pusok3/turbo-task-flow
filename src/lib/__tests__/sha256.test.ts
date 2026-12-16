/** @jest-environment node */
import nodeCrypto from 'node:crypto';

import { sha256Bytes, sha256Hex, utf8Bytes } from '@/lib/sha256';
import { stableStringify } from '@/lib/stableStringify';

function nodeSha(text: string): string {
  return nodeCrypto.createHash('sha256').update(text).digest('hex');
}

describe('SHA-256 and canonical JSON helpers', () => {
  it('matches Node for empty, ASCII and multi-byte UTF-8 input', () => {
    const samples = ['', 'abc', 'The quick brown fox jumps over the lazy dog', 'café — 日本語 😀', 'a'.repeat(200)];
    for (const sample of samples) {
      expect(sha256Hex(sample)).toBe(nodeSha(sample));
    }
  });

  it('hashes arbitrary bytes', () => {
    const bytes = Uint8Array.from([0, 1, 2, 250, 255]);
    expect(Buffer.from(sha256Bytes(bytes)).toString('hex')).toBe(
      nodeCrypto.createHash('sha256').update(bytes).digest('hex'),
    );
  });

  it('encodes UTF-8 including surrogate pairs', () => {
    const encoded = utf8Bytes('é😀');
    expect(Array.from(encoded)).toEqual([0xc3, 0xa9, 0xf0, 0x9f, 0x98, 0x80]);
  });

  it('canonicalizes object key order for stable hashes', () => {
    expect(stableStringify({ b: 1, a: { d: true, c: [1, { z: 1, y: 2 }] } })).toBe(
      '{"a":{"c":[1,{"y":2,"z":1}],"d":true},"b":1}',
    );
    const first = stableStringify({ z: 1, a: 2 });
    const second = stableStringify({ a: 2, z: 1 });
    expect(first).toBe(second);
  });
});
