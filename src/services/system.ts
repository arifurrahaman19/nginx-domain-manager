import { execa } from 'execa';
import { logger } from '../utils/logger.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export type PackageManager = 'apt' | 'dnf' | 'yum';
export type OperatingSystem = 'ubuntu' | 'debian' | 'fedora' | 'centos' | 'unknown';

export interface SystemInfo {
  os: OperatingSystem;
  packageManager: PackageManager;
  isRoot: boolean;
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

/** Module-level cache so /etc/os-release is only read once per process. */
let _cachedInfo: SystemInfo | null = null;

async function readOsRelease(): Promise<string> {
  try {
    const { stdout } = await execa('cat', ['/etc/os-release']);
    return stdout.toLowerCase();
  } catch {
    return '';
  }
}

function resolveOsInfo(osRelease: string): Pick<SystemInfo, 'os' | 'packageManager'> {
  if (osRelease.includes('ubuntu')) return { os: 'ubuntu', packageManager: 'apt' };
  if (osRelease.includes('debian')) return { os: 'debian', packageManager: 'apt' };
  if (osRelease.includes('fedora')) return { os: 'fedora', packageManager: 'dnf' };
  if (osRelease.includes('centos') || osRelease.includes('rhel'))
    return { os: 'centos', packageManager: 'yum' };
  return { os: 'unknown', packageManager: 'apt' };
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Returns true when the current process is running as root (uid 0).
 * Safe to call on any platform — returns false if getuid is unavailable.
 */
export function isRoot(): boolean {
  return typeof process.getuid === 'function' && process.getuid() === 0;
}

/**
 * Detects OS and package manager by reading /etc/os-release.
 * Result is cached for the lifetime of the process.
 */
export async function detectSystem(): Promise<SystemInfo> {
  if (_cachedInfo) return _cachedInfo;

  const osRelease = await readOsRelease();
  const { os, packageManager } = resolveOsInfo(osRelease);

  if (os === 'unknown') {
    logger.warn('Unsupported OS detected. Defaulting to apt. Set NDM_DEBUG=1 for details.');
    logger.debug(`/etc/os-release content: ${osRelease || '(empty)'}`);
  }

  _cachedInfo = { os, packageManager, isRoot: isRoot() };
  return _cachedInfo;
}

/**
 * Returns only the detected OS name.
 */
export async function getOS(): Promise<OperatingSystem> {
  return (await detectSystem()).os;
}

/**
 * Returns only the detected package manager.
 */
export async function getPackageManager(): Promise<PackageManager> {
  return (await detectSystem()).packageManager;
}

/**
 * Returns true when `command` is available on PATH.
 */
export async function isCommandAvailable(command: string): Promise<boolean> {
  try {
    await execa('which', [command]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Installs a package via the detected (or supplied) package manager.
 * Throws on failure so callers can handle rollback.
 */
export async function installPackage(
  packageName: string,
  packageManager: PackageManager
): Promise<void> {
  logger.step(`Installing ${packageName}...`);

  const cmdMap: Record<PackageManager, [string, ...string[]]> = {
    apt: ['apt-get', 'install', '-y', packageName],
    dnf: ['dnf', 'install', '-y', packageName],
    yum: ['yum', 'install', '-y', packageName],
  };

  const [cmd, ...args] = cmdMap[packageManager];
  await execa(cmd, args, { stdio: 'inherit' });
  logger.success(`Installed: ${packageName}`);
}

/**
 * Updates the system package index for the given package manager.
 * Logs a warning but does not throw if the update fails.
 */
export async function updatePackageIndex(packageManager: PackageManager): Promise<void> {
  logger.step('Updating package index...');
  try {
    if (packageManager === 'apt') {
      await execa('apt-get', ['update', '-y'], { stdio: 'inherit' });
    } else if (packageManager === 'dnf') {
      await execa('dnf', ['makecache'], { stdio: 'inherit' });
    } else {
      await execa('yum', ['makecache'], { stdio: 'inherit' });
    }
    logger.success('Package index updated.');
  } catch {
    logger.warn('Could not update package index — continuing with cached metadata.');
  }
}

// ─── OS-aware dependency map ──────────────────────────────────────────────────

/**
 * A logical dependency with:
 * - `binary`   — command to probe with `which` to detect presence
 * - `packages` — per-package-manager install names
 */
export interface Dependency {
  label: string;
  binary: string;
  packages: Record<PackageManager, string[]>;
}

/**
 * Full dependency list for ndm bootstrap, keyed by logical name.
 * Package names differ across distros (e.g. ufw vs firewalld).
 */
export const DEPENDENCIES: Dependency[] = [
  {
    label: 'nginx',
    binary: 'nginx',
    packages: {
      apt: ['nginx'],
      dnf: ['nginx'],
      yum: ['nginx'],
    },
  },
  {
    label: 'certbot',
    binary: 'certbot',
    packages: {
      apt: ['certbot', 'python3-certbot-nginx'],
      dnf: ['certbot', 'python3-certbot-nginx'],
      yum: ['certbot', 'python3-certbot-nginx'],
    },
  },
  {
    label: 'firewall',
    binary: 'ufw',
    packages: {
      apt: ['ufw'],
      dnf: ['firewalld'],
      yum: ['firewalld'],
    },
  },
  {
    label: 'curl',
    binary: 'curl',
    packages: {
      apt: ['curl'],
      dnf: ['curl'],
      yum: ['curl'],
    },
  },
  {
    label: 'git',
    binary: 'git',
    packages: {
      apt: ['git'],
      dnf: ['git'],
      yum: ['git'],
    },
  },
];

/** Clears the detection cache — useful in tests. */
export function _resetSystemCache(): void {
  _cachedInfo = null;
}
