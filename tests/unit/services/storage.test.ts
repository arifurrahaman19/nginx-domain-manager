import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DomainsStore } from '../../../src/services/storage.js';

// ── Mock fs-extra ─────────────────────────────────────────────────────────────
// We simulate a minimal in-memory filesystem so we can test all code paths
// (missing file, corrupt JSON, atomic write, etc.) without touching disk.

let _store: DomainsStore = {};
let _fileExists = false;
let _rawContent: string | null = null; // null → use _store; string → serve as raw bytes

const fsMock = {
  ensureDir: vi.fn().mockResolvedValue(undefined),
  pathExists: vi.fn().mockImplementation(() => Promise.resolve(_fileExists)),
  readFile: vi.fn().mockImplementation(() => {
    if (!_fileExists) {
      const err = Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return Promise.reject(err);
    }
    if (_rawContent !== null) return Promise.resolve(_rawContent);
    return Promise.resolve(JSON.stringify(_store, null, 2));
  }),
  writeJson: vi.fn().mockImplementation((_p: string, data: DomainsStore) => {
    _store = structuredClone(data);
    return Promise.resolve();
  }),
  move: vi.fn().mockImplementation(() => {
    _fileExists = true;
    _rawContent = null;
    return Promise.resolve();
  }),
  remove: vi.fn().mockResolvedValue(undefined),
};

vi.mock('fs-extra', () => ({ default: fsMock }));

// ── Import under test ─────────────────────────────────────────────────────────
const {
  readStore,
  writeStore,
  getDomain,
  saveDomain,
  updateDomain,
  updatePort,
  removeDomain,
  domainExists,
  StorageError,
} = await import('../../../src/services/storage.js');

// ── Helpers ───────────────────────────────────────────────────────────────────

function reset(initial: DomainsStore = {}) {
  _store = structuredClone(initial);
  _fileExists = Object.keys(initial).length > 0;
  _rawContent = null;
}

const EXAMPLE: Parameters<typeof saveDomain>[1] = {
  port: 3000,
  ssl: true,
  email: 'admin@example.com',
  includeWww: true,
  createdAt: '2026-05-31',
};

// ─────────────────────────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
  reset();
});

// ── readStore ─────────────────────────────────────────────────────────────────

describe('readStore', () => {
  it('returns {} when the file does not exist', async () => {
    reset();
    expect(await readStore()).toEqual({});
  });

  it('returns parsed contents when file exists', async () => {
    reset({ 'example.com': EXAMPLE });
    const store = await readStore();
    expect(store['example.com']?.port).toBe(3000);
  });

  it('throws StorageError(CORRUPT_STORE) for invalid JSON', async () => {
    _fileExists = true;
    _rawContent = '{ this is not valid json }';
    await expect(readStore()).rejects.toMatchObject({
      code: 'CORRUPT_STORE',
      name: 'StorageError',
    });
  });
});

// ── writeStore ────────────────────────────────────────────────────────────────

describe('writeStore', () => {
  it('writes to a temp file then moves it (atomic)', async () => {
    await writeStore({ 'example.com': EXAMPLE });
    // writeJson should be called with the .tmp path
    expect(fsMock.writeJson.mock.calls[0][0]).toMatch(/\.tmp$/);
    // move should be called exactly once
    expect(fsMock.move).toHaveBeenCalledTimes(1);
  });

  it('throws StorageError(WRITE_FAILED) and cleans up tmp on write error', async () => {
    fsMock.writeJson.mockRejectedValueOnce(new Error('disk full'));
    await expect(writeStore({ 'x.com': EXAMPLE })).rejects.toMatchObject({
      code: 'WRITE_FAILED',
    });
    expect(fsMock.remove).toHaveBeenCalled();
    expect(fsMock.move).not.toHaveBeenCalled();
  });
});

// ── saveDomain / getDomain / domainExists ─────────────────────────────────────

describe('saveDomain / getDomain / domainExists', () => {
  it('saves and retrieves a domain config', async () => {
    await saveDomain('example.com', EXAMPLE);
    const result = await getDomain('example.com');
    expect(result).not.toBeNull();
    expect(result?.port).toBe(3000);
    expect(result?.ssl).toBe(true);
    expect(result?.email).toBe('admin@example.com');
  });

  it('getDomain returns null for an untracked domain', async () => {
    expect(await getDomain('unknown.com')).toBeNull();
  });

  it('domainExists returns true after saving', async () => {
    await saveDomain('test.com', { ...EXAMPLE, port: 8080 });
    expect(await domainExists('test.com')).toBe(true);
  });

  it('domainExists returns false for an untracked domain', async () => {
    expect(await domainExists('nobody.com')).toBe(false);
  });

  it('overwrites an existing record when called again', async () => {
    await saveDomain('example.com', EXAMPLE);
    await saveDomain('example.com', { ...EXAMPLE, port: 9000 });
    const result = await getDomain('example.com');
    expect(result?.port).toBe(9000);
  });
});

// ── updateDomain ──────────────────────────────────────────────────────────────

describe('updateDomain', () => {
  it('merges partial fields and sets updatedAt', async () => {
    await saveDomain('example.com', EXAMPLE);
    const updated = await updateDomain('example.com', { port: 4000, ssl: false });
    expect(updated.port).toBe(4000);
    expect(updated.ssl).toBe(false);
    // preserves unchanged fields
    expect(updated.email).toBe('admin@example.com');
    expect(updated.includeWww).toBe(true);
    expect(updated.createdAt).toBe('2026-05-31');
    // sets updatedAt
    expect(updated.updatedAt).toBeDefined();
    expect(new Date(updated.updatedAt!).getFullYear()).toBeGreaterThanOrEqual(2026);
  });

  it('persists the update to the store', async () => {
    await saveDomain('example.com', EXAMPLE);
    await updateDomain('example.com', { port: 5000 });
    const fromStore = await getDomain('example.com');
    expect(fromStore?.port).toBe(5000);
  });

  it('throws StorageError(DOMAIN_NOT_FOUND) for untracked domain', async () => {
    await expect(updateDomain('ghost.com', { port: 8080 })).rejects.toMatchObject({
      code: 'DOMAIN_NOT_FOUND',
      name: 'StorageError',
    });
  });
});

// ── updatePort ────────────────────────────────────────────────────────────────

describe('updatePort', () => {
  it('updates only the port field', async () => {
    await saveDomain('example.com', EXAMPLE);
    const result = await updatePort('example.com', 7777);
    expect(result.port).toBe(7777);
    // other fields unchanged
    expect(result.ssl).toBe(true);
    expect(result.includeWww).toBe(true);
  });

  it('throws StorageError(DOMAIN_NOT_FOUND) for untracked domain', async () => {
    await expect(updatePort('nobody.com', 3000)).rejects.toMatchObject({
      code: 'DOMAIN_NOT_FOUND',
    });
  });
});

// ── removeDomain ──────────────────────────────────────────────────────────────

describe('removeDomain', () => {
  it('removes an existing domain', async () => {
    await saveDomain('remove.me', EXAMPLE);
    await removeDomain('remove.me');
    expect(await domainExists('remove.me')).toBe(false);
  });

  it('is a no-op when the domain does not exist', async () => {
    await expect(removeDomain('ghost.com')).resolves.toBeUndefined();
  });

  it('does not affect other domains in the store', async () => {
    await saveDomain('keep.com', EXAMPLE);
    await saveDomain('remove.me', { ...EXAMPLE, port: 5000 });
    await removeDomain('remove.me');
    expect(await domainExists('keep.com')).toBe(true);
  });
});
