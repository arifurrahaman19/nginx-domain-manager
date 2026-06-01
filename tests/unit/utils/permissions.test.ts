import { describe, it, expect, vi, afterEach } from 'vitest';
import { isRoot } from '../../../src/utils/permissions.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('isRoot', () => {
  it('returns true when getuid returns 0', () => {
    vi.spyOn(process, 'getuid').mockReturnValue(0);
    expect(isRoot()).toBe(true);
  });

  it('returns false when getuid returns non-zero', () => {
    vi.spyOn(process, 'getuid').mockReturnValue(1000);
    expect(isRoot()).toBe(false);
  });
});
