import fs from 'fs-extra';
import path from 'path';
import { execa } from 'execa';
import { logger } from '../utils/logger.js';

// ─── Constants ────────────────────────────────────────────────────────────────

const SITES_AVAILABLE = '/etc/nginx/sites-available';
const SITES_ENABLED = '/etc/nginx/sites-enabled';
const BACKUP_DIR = '/var/lib/ndm/backups/nginx';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface NginxConfigOptions {
  domain: string;
  port: number;
  includeWww: boolean;
  ssl: boolean;
}

// ─── Config generation ────────────────────────────────────────────────────────

function generateHttpConfig(options: NginxConfigOptions): string {
  // `ssl` is intentionally unused here — certbot rewrites the config file in-place
  // after `certbot --nginx` runs. The initial config is always HTTP-only.
  const { domain, port, includeWww } = options;
  const serverNames = includeWww ? `${domain} www.${domain}` : domain;

  return `server {
    listen 80;
    server_name ${serverNames};

    location / {
        proxy_pass http://localhost:${port};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}
`;
}

// ─── Backup helpers ───────────────────────────────────────────────────────────

/**
 * Backs up an existing nginx config to /var/lib/ndm/backups/nginx/<domain>.<ts>.bak
 * Returns the backup path, or null if no source file existed.
 */
async function backupConfig(domain: string): Promise<string | null> {
  const src = path.join(SITES_AVAILABLE, domain);

  if (!(await fs.pathExists(src))) return null;

  await fs.ensureDir(BACKUP_DIR);
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(BACKUP_DIR, `${domain}.${ts}.bak`);
  await fs.copy(src, dest);
  logger.debug(`Config backed up to: ${dest}`);
  return dest;
}

/**
 * Restores a backup to sites-available, overwriting the current config.
 * No-op when backupPath is null.
 * Private alias kept for internal use; public surface is restoreNginxConfig.
 */
async function restoreBackup(domain: string, backupPath: string | null): Promise<void> {
  if (!backupPath) return;
  const dest = path.join(SITES_AVAILABLE, domain);
  await fs.copy(backupPath, dest, { overwrite: true });
  logger.warn(`Restored nginx config for ${domain} from backup.`);
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Returns the path to the sites-available config for a domain.
 */
export function configPath(domain: string): string {
  return path.join(SITES_AVAILABLE, domain);
}

/**
 * Returns the path to the sites-enabled symlink for a domain.
 */
export function symlinkPath(domain: string): string {
  return path.join(SITES_ENABLED, domain);
}

/**
 * Returns true if a config file exists in sites-available for the domain.
 */
export async function configExists(domain: string): Promise<boolean> {
  return fs.pathExists(configPath(domain));
}

/**
 * Returns true if the sites-enabled symlink exists for the domain.
 */
export async function symlinkExists(domain: string): Promise<boolean> {
  return fs.pathExists(symlinkPath(domain));
}

/**
 * Creates a new nginx config in sites-available.
 *
 * - Throws a `DuplicateDomainError` if a config already exists for the domain.
 * - Never silently overwrites; call `backupAndReplaceConfig` for updates.
 */
export async function createNginxConfig(options: NginxConfigOptions): Promise<void> {
  const { domain } = options;
  const conf = configPath(domain);

  if (await fs.pathExists(conf)) {
    throw Object.assign(
      new Error(`Nginx config already exists for "${domain}". Use "ndm update-port" to modify.`),
      { code: 'DUPLICATE_DOMAIN' }
    );
  }

  await fs.ensureDir(SITES_AVAILABLE);
  await fs.outputFile(conf, generateHttpConfig(options));
  logger.success(`Nginx config created: ${conf}`);
}

/**
 * Backs up the existing config for `domain`, then writes a new one.
 * Used by update-port to replace port in the config safely.
 * Restores the backup automatically if writing the new content fails.
 */
export async function backupAndReplaceConfig(
  domain: string,
  newContent: string
): Promise<string | null> {
  const conf = configPath(domain);

  if (!(await fs.pathExists(conf))) {
    throw new Error(`Nginx config not found for: ${domain}`);
  }

  const backup = await backupConfig(domain);

  try {
    await fs.writeFile(conf, newContent, 'utf-8');
    logger.debug(`Config written: ${conf}`);
    return backup;
  } catch (err) {
    await restoreBackup(domain, backup);
    throw err;
  }
}

/**
 * Creates a symlink in sites-enabled pointing to sites-available/<domain>.
 * If the symlink already exists (or is a broken link), it is replaced.
 */
export async function enableSite(domain: string): Promise<void> {
  const src = configPath(domain);
  const dest = symlinkPath(domain);

  if (!(await fs.pathExists(src))) {
    throw new Error(`Cannot enable site — config not found: ${src}`);
  }

  await fs.ensureDir(SITES_ENABLED);

  // Remove stale/existing symlink or file
  if (await fs.pathExists(dest)) {
    await fs.remove(dest);
  } else {
    // Check for broken symlink (lstat doesn't throw on broken links)
    try {
      await fs.lstat(dest);
      await fs.remove(dest);
    } catch {
      // doesn't exist at all — fine
    }
  }

  await fs.symlink(src, dest);
  logger.success(`Site enabled: ${domain}`);
}

/**
 * Removes the sites-enabled symlink for a domain.
 * No-op if the symlink does not exist.
 */
export async function disableSite(domain: string): Promise<void> {
  const dest = symlinkPath(domain);

  // Handle both valid and broken symlinks
  let exists = await fs.pathExists(dest);
  if (!exists) {
    try {
      await fs.lstat(dest);
      exists = true; // broken symlink
    } catch {
      exists = false;
    }
  }

  if (exists) {
    await fs.remove(dest);
    logger.success(`Site disabled: ${domain}`);
  }
}

/**
 * Removes the sites-enabled symlink AND the sites-available config for a domain.
 * Backs up the config before deleting it.
 * Returns the backup path so callers can restore on failure, or null if no config existed.
 */
export async function removeNginxConfig(domain: string): Promise<string | null> {
  await disableSite(domain);

  const conf = configPath(domain);
  if (await fs.pathExists(conf)) {
    const backupPath = await backupConfig(domain);
    await fs.remove(conf);
    logger.success(`Nginx config removed: ${domain}`);
    return backupPath;
  }

  return null;
}

/**
 * Updates the proxy_pass port in the sites-available config.
 * Backs up the config first and restores it if the write fails.
 * Returns the backup path so callers can restore on nginx test/reload failure.
 */
export async function updateProxyPort(domain: string, newPort: number): Promise<string | null> {
  const conf = configPath(domain);

  if (!(await fs.pathExists(conf))) {
    throw new Error(`Nginx config not found for: ${domain}`);
  }

  const current = await fs.readFile(conf, 'utf-8');

  if (!current.includes('proxy_pass http://localhost:')) {
    throw new Error(
      `Config for "${domain}" does not contain a proxy_pass directive. Manual review required.`
    );
  }

  const updated = current.replace(
    /proxy_pass http:\/\/localhost:\d+;/,
    `proxy_pass http://localhost:${newPort};`
  );

  const backupPath = await backupAndReplaceConfig(domain, updated);
  logger.success(`Proxy port updated to ${newPort} for ${domain}`);
  return backupPath;
}

/**
 * Runs `nginx -t` to validate the current configuration.
 * Throws with the nginx stderr output on failure.
 */
export async function testNginx(): Promise<void> {
  try {
    await execa('nginx', ['-t'], { all: true });
    logger.success('Nginx configuration test passed.');
  } catch (err: unknown) {
    const error = err as { all?: string; stderr?: string; message?: string };
    const detail = error.all ?? error.stderr ?? error.message ?? 'unknown error';
    throw new Error(`Nginx configuration test failed:\n${detail}`);
  }
}

/**
 * Validates the nginx config, then reloads the nginx service.
 * Always validates before reloading — never reloads a broken config.
 *
 * @param skipTest  Set to true only in contexts where testNginx() was just called.
 */
export async function reloadNginx(skipTest = false): Promise<void> {
  if (!skipTest) {
    await testNginx();
  }
  try {
    await execa('systemctl', ['reload', 'nginx']);
    logger.success('Nginx reloaded.');
  } catch (err: unknown) {
    const error = err as Error;
    throw new Error(`Failed to reload nginx: ${error.message}`);
  }
}

/**
 * Returns true when the nginx service reports "active" via systemctl.
 */
export async function isNginxRunning(): Promise<boolean> {
  try {
    const { stdout } = await execa('systemctl', ['is-active', 'nginx']);
    return stdout.trim() === 'active';
  } catch {
    return false;
  }
}

/**
 * Enables the nginx service on boot and starts it immediately.
 * Used by bootstrap and doctor --fix.
 */
export async function enableNginxService(): Promise<void> {
  await execa('systemctl', ['enable', '--now', 'nginx'], { stdio: 'inherit' });
  logger.success('Nginx service enabled and started.');
}

/**
 * Restores a nginx config backup to sites-available.
 * Public surface for command-layer rollback after a failed nginx test/reload.
 * No-op when backupPath is null (nothing was backed up).
 */
export async function restoreNginxConfig(domain: string, backupPath: string | null): Promise<void> {
  await restoreBackup(domain, backupPath);
}
