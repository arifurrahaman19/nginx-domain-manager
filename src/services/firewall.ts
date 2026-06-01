import { execa } from 'execa';
import { logger } from '../utils/logger.js';
import { isCommandAvailable } from './system.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export type FirewallType = 'ufw' | 'firewalld' | 'none';

/** Live status snapshot returned by getFirewallStatus(). */
export interface FirewallStatus {
  type: FirewallType;
  /** Whether the firewall is currently active/running. */
  active: boolean;
  /** Listening TCP ports detected via ss. */
  openPorts: number[];
  /** Named services/app-profiles currently allowed (ufw apps or firewalld services). */
  openServices: string[];
}

// ── Required ports / services ─────────────────────────────────────────────────

/** Named ufw application profiles that cover ports 22, 80, and 443. */
const UFW_REQUIRED: ReadonlyArray<string> = ['OpenSSH', 'Nginx HTTP', 'Nginx Full'];

/** firewalld service names that cover SSH (22), HTTP (80), and HTTPS (443). */
const FIREWALLD_REQUIRED: ReadonlyArray<string> = ['ssh', 'http', 'https'];

// ─── Detection ────────────────────────────────────────────────────────────────

/**
 * Detect which firewall manager is installed.
 * ufw takes priority because it is the Ubuntu/Debian default.
 */
export async function detectFirewall(): Promise<FirewallType> {
  if (await isCommandAvailable('ufw')) return 'ufw';
  if (await isCommandAvailable('firewall-cmd')) return 'firewalld';
  return 'none';
}

// ─── ufw internals ────────────────────────────────────────────────────────────

/** Return raw `ufw status verbose` output, or empty string on failure. */
async function getUfwStatusOutput(): Promise<string> {
  try {
    const { stdout } = await execa('ufw', ['status', 'verbose']);
    return stdout;
  } catch {
    return '';
  }
}

/**
 * Check whether a ufw rule (named profile or port string) is already listed
 * in the current status output.  Matching is case-insensitive.
 */
function isUfwRulePresent(statusOutput: string, rule: string): boolean {
  return statusOutput.toLowerCase().includes(rule.toLowerCase());
}

/** Return true when ufw reports "Status: active". */
function isUfwActive(statusOutput: string): boolean {
  return /Status:\s+active/i.test(statusOutput);
}

async function configureUfw(): Promise<void> {
  const statusOutput = await getUfwStatusOutput();
  let anyAdded = false;

  for (const rule of UFW_REQUIRED) {
    if (isUfwRulePresent(statusOutput, rule)) {
      logger.debug(`ufw: rule already present — ${rule}`);
      continue;
    }
    await execa('ufw', ['allow', rule]);
    logger.success(`ufw: rule added — ${rule}`);
    anyAdded = true;
  }

  if (!anyAdded) {
    logger.debug('ufw: all required rules are already present.');
  }

  // Enable if not already active
  if (!isUfwActive(statusOutput)) {
    await execa('ufw', ['--force', 'enable']);
    logger.success('ufw enabled.');
  }
}

// ─── firewalld internals ──────────────────────────────────────────────────────

/**
 * Return the list of currently active permanent services.
 * Uses `--list-services` on the permanent zone so a single reload suffices.
 */
async function getFirewalldServices(): Promise<string[]> {
  try {
    const { stdout } = await execa('firewall-cmd', ['--permanent', '--list-services']);
    return stdout.trim().split(/\s+/).filter(Boolean);
  } catch {
    return [];
  }
}

/** Return true if firewalld is currently running. */
async function isFirewalldActive(): Promise<boolean> {
  try {
    const { stdout } = await execa('firewall-cmd', ['--state']);
    return stdout.trim().toLowerCase() === 'running';
  } catch {
    return false;
  }
}

async function configureFirewalld(): Promise<void> {
  const existing = await getFirewalldServices();
  let anyAdded = false;

  for (const service of FIREWALLD_REQUIRED) {
    if (existing.includes(service)) {
      logger.debug(`firewalld: service already active — ${service}`);
      continue;
    }
    await execa('firewall-cmd', ['--permanent', `--add-service=${service}`]);
    logger.success(`firewalld: service added — ${service}`);
    anyAdded = true;
  }

  if (anyAdded) {
    // Only reload when something actually changed
    await execa('firewall-cmd', ['--reload']);
    logger.success('firewalld reloaded.');
  } else {
    logger.debug('firewalld: all required services already present, skipping reload.');
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Open ports 22 (SSH), 80 (HTTP), and 443 (HTTPS) on whichever firewall is
 * present.  Already-existing rules are skipped — safe to call repeatedly.
 * Does nothing and logs a warning when no supported firewall is found.
 */
export async function configureFirewall(): Promise<void> {
  const firewall = await detectFirewall();

  if (firewall === 'none') {
    logger.warn('No supported firewall (ufw / firewalld) found — skipping firewall setup.');
    return;
  }

  logger.step(`Configuring firewall (${firewall})...`);

  if (firewall === 'ufw') {
    await configureUfw();
  } else {
    await configureFirewalld();
  }

  logger.success('Firewall configured.');
}

/**
 * Return a snapshot of the current firewall state including which ports are
 * actively listening (via ss) and which named services/rules are open.
 */
export async function getFirewallStatus(): Promise<FirewallStatus> {
  const type = await detectFirewall();

  let active = false;
  let openServices: string[] = [];

  if (type === 'ufw') {
    const out = await getUfwStatusOutput();
    active = isUfwActive(out);
    openServices = UFW_REQUIRED.filter((r) => isUfwRulePresent(out, r));
  } else if (type === 'firewalld') {
    active = await isFirewalldActive();
    const all = await getFirewalldServices();
    openServices = FIREWALLD_REQUIRED.filter((s) => all.includes(s));
  }

  const openPorts = await listeningPorts();

  return { type, active, openPorts, openServices };
}

/**
 * Return true when a process is actively listening on the given TCP port.
 * Uses `ss -tlnp` parsed in JavaScript — no shell expansion or injection risk.
 */
export async function isPortOpen(port: number): Promise<boolean> {
  try {
    const { stdout } = await execa('ss', ['-tlnp']);
    // ss formats addresses as *:<port>, 0.0.0.0:<port>, or [:::<port>
    return stdout.split('\n').some((line) => {
      return new RegExp(`[:\\s]${port}\\s`).test(line);
    });
  } catch {
    return false;
  }
}

/**
 * Return the list of all TCP ports currently in LISTEN state.
 * Returns an empty array when `ss` is unavailable.
 */
export async function listeningPorts(): Promise<number[]> {
  try {
    const { stdout } = await execa('ss', ['-tlnp']);
    const ports = new Set<number>();
    for (const line of stdout.split('\n').slice(1)) {
      // ss -tlnp columns: Netid State Recv-Q Send-Q Local-Address:Port Peer-Address:Port
      // Local Address:Port is at index 4
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5) continue;
      const addrPort = parts[4];
      const colonIdx = addrPort.lastIndexOf(':');
      if (colonIdx === -1) continue;
      const p = parseInt(addrPort.slice(colonIdx + 1), 10);
      if (!isNaN(p)) ports.add(p);
    }
    return [...ports].sort((a, b) => a - b);
  } catch {
    return [];
  }
}
