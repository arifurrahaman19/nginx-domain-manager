import fs from 'fs-extra';
import path from 'path';

// ─── Constants ────────────────────────────────────────────────────────────────

export const STORAGE_DIR = '/var/lib/ndm';
export const STORAGE_FILE = path.join(STORAGE_DIR, 'domains.json');

/** Temp file used for atomic writes — never left behind on success. */
const STORAGE_FILE_TMP = STORAGE_FILE + '.tmp';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface DomainConfig {
  port: number;
  ssl: boolean;
  email?: string;
  includeWww: boolean;
  createdAt: string;
  updatedAt?: string;
}

export type DomainsStore = Record<string, DomainConfig>;

/** Typed error thrown by storage operations for programmatic handling. */
export class StorageError extends Error {
  constructor(
    message: string,
    public readonly code: 'DOMAIN_NOT_FOUND' | 'CORRUPT_STORE' | 'WRITE_FAILED'
  ) {
    super(message);
    this.name = 'StorageError';
  }
}

// ─── Core read / write ────────────────────────────────────────────────────────

/**
 * Read `/var/lib/ndm/domains.json` and return its contents.
 * - Missing file → returns `{}` (first run / clean slate).
 * - Corrupt JSON → throws `StorageError` with code `CORRUPT_STORE`.
 */
export async function readStore(): Promise<DomainsStore> {
  await fs.ensureDir(STORAGE_DIR);

  if (!(await fs.pathExists(STORAGE_FILE))) {
    return {};
  }

  let raw: string;
  try {
    raw = await fs.readFile(STORAGE_FILE, 'utf8');
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException;
    // ENOENT is a race — treat as empty, everything else is unexpected
    if (e.code === 'ENOENT') return {};
    throw new StorageError(`Cannot read store at ${STORAGE_FILE}: ${e.message}`, 'CORRUPT_STORE');
  }

  try {
    return JSON.parse(raw) as DomainsStore;
  } catch {
    throw new StorageError(
      `Store at ${STORAGE_FILE} contains invalid JSON. ` + 'Fix or delete the file and run again.',
      'CORRUPT_STORE'
    );
  }
}

/**
 * Write `store` to `/var/lib/ndm/domains.json` atomically:
 * 1. Write to `domains.json.tmp`
 * 2. `fs.move` over `domains.json` (atomic on most Linux filesystems)
 *
 * If either step fails the original file is not touched.
 */
export async function writeStore(store: DomainsStore): Promise<void> {
  await fs.ensureDir(STORAGE_DIR);

  try {
    await fs.writeJson(STORAGE_FILE_TMP, store, { spaces: 2 });
    await fs.move(STORAGE_FILE_TMP, STORAGE_FILE, { overwrite: true });
  } catch (err: unknown) {
    // Best-effort cleanup of the temp file
    try {
      await fs.remove(STORAGE_FILE_TMP);
    } catch {
      // ignore
    }
    throw new StorageError(`Failed to write store: ${(err as Error).message}`, 'WRITE_FAILED');
  }
}

// ─── Domain CRUD ──────────────────────────────────────────────────────────────

/** Return the config for a domain, or `null` if it is not tracked. */
export async function getDomain(domain: string): Promise<DomainConfig | null> {
  const store = await readStore();
  return store[domain] ?? null;
}

/** Return `true` when the domain is already tracked by ndm. */
export async function domainExists(domain: string): Promise<boolean> {
  const store = await readStore();
  return domain in store;
}

/**
 * Add a new domain record or fully replace an existing one.
 * Callers that need partial updates should use `updateDomain()`.
 */
export async function saveDomain(domain: string, config: DomainConfig): Promise<void> {
  const store = await readStore();
  store[domain] = config;
  await writeStore(store);
}

/**
 * Merge `partial` into the existing config for `domain` and set `updatedAt`.
 * Throws `StorageError { code: 'DOMAIN_NOT_FOUND' }` when the domain is not tracked.
 */
export async function updateDomain(
  domain: string,
  partial: Partial<Omit<DomainConfig, 'createdAt' | 'updatedAt'>>
): Promise<DomainConfig> {
  const store = await readStore();
  const existing = store[domain];

  if (!existing) {
    throw new StorageError(
      `Domain "${domain}" is not managed by ndm. Run "ndm create" first.`,
      'DOMAIN_NOT_FOUND'
    );
  }

  const updated: DomainConfig = {
    ...existing,
    ...partial,
    updatedAt: new Date().toISOString(),
  };

  store[domain] = updated;
  await writeStore(store);
  return updated;
}

/**
 * Update the proxy port for a tracked domain and set `updatedAt`.
 * Throws `StorageError { code: 'DOMAIN_NOT_FOUND' }` when the domain is not tracked.
 */
export async function updatePort(domain: string, port: number): Promise<DomainConfig> {
  return updateDomain(domain, { port });
}

/**
 * Remove a domain from the store.
 * Safe to call even when the domain does not exist (no-op).
 */
export async function removeDomain(domain: string): Promise<void> {
  const store = await readStore();
  delete store[domain];
  await writeStore(store);
}
