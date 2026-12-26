import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Fallback, sha256Hex } from '@/lib/map/sha256';

const expected = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const sample = (length: number) => Uint8Array.from({ length }, (_, i) => (i * 31 + (i >> 8)) & 255);

describe('sha256', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([0, 3, 55, 56, 63, 64, 65, 119, 120, 128, 3_000_001])('the fallback matches Node for %i bytes', (length) => {
    const bytes = sample(length);
    expect(sha256Fallback(bytes)).toBe(expected(bytes));
  });

  it('hashes only the bytes of an offset view', () => {
    const view = sample(500).subarray(13, 313);
    expect(sha256Fallback(view)).toBe(expected(view));
  });

  it('works with and without crypto.subtle (plain http on a LAN address)', async () => {
    const bytes = sample(1000);
    expect(await sha256Hex(bytes)).toBe(expected(bytes));
    vi.stubGlobal('crypto', {});
    expect(await sha256Hex(bytes)).toBe(expected(bytes));
    expect(await sha256Hex(bytes.slice().buffer)).toBe(expected(bytes));
  });
});
