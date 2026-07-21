import { execa } from 'execa';
import { logger } from '../utils/logger.js';

// ─── Public types ─────────────────────────────────────────────────────────────

export interface CertbotOptions {
  domain: string;
  email: string;
  includeWww: boolean;
}

/** Structured info for a single certificate managed by certbot. */
export interface CertificateInfo {
  /** Primary certificate name (usually the apex domain). */
  name: string;
  /** All domains/SANs covered by this certificate. */
  domains: string[];
  /** Raw expiry date string as reported by certbot. */
  expiryDate: string;
  /** Days remaining until expiry. Negative means already expired. */
  daysRemaining: number;
  /** True if the certificate has not yet expired. */
  isValid: boolean;
  /** True if the certificate expires within 30 days. */
  isExpiringSoon: boolean;
}

/** Summary returned after a renewal run. */
export interface RenewalSummary {
  dryRun: boolean;
  renewed: number;
  skipped: number;
  failed: number;
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

/**
 * Parse one certificate block from `certbot certificates` output.
 * Example block content (everything after "Certificate Name: <name>\n"):
 *   Domains: example.com www.example.com
 *   Expiry Date: 2025-09-01 12:00:00+00:00 (VALID: 89 days)
 */
function parseCertBlock(block: string, name: string): CertificateInfo | null {
  const domainsMatch = block.match(/Domains:\s+(.+)/);
  // Capture date up to the opening parenthesis
  const expiryMatch = block.match(/Expiry Date:\s+(.+?)\s+\(/);
  // Capture day count — works for both VALID and INVALID prefixes
  const daysMatch = block.match(/\((?:VALID|INVALID):\s*(-?\d+)\s*days?\)/i);

  if (!domainsMatch || !expiryMatch) return null;

  const domains = domainsMatch[1].trim().split(/\s+/).filter(Boolean);
  const expiryDate = expiryMatch[1].trim();
  const daysRemaining = daysMatch ? parseInt(daysMatch[1], 10) : 0;

  return {
    name: name.trim(),
    domains,
    expiryDate,
    daysRemaining,
    isValid: daysRemaining > 0,
    isExpiringSoon: daysRemaining > 0 && daysRemaining <= 30,
  };
}

/**
 * Parse the combined stdout+stderr from `certbot renew` into a RenewalSummary.
 * Certbot signals outcomes via well-known summary lines.
 */
function parseRenewalOutput(output: string, dryRun: boolean): RenewalSummary {
  // Count certs explicitly listed as renewed
  const renewedMatches = output.match(/\(success\)/gi);
  const renewed = renewedMatches ? renewedMatches.length : 0;

  // Count certs explicitly listed as not due
  const skippedMatches = output.match(/not yet due for renewal/gi);
  const skipped = skippedMatches ? skippedMatches.length : 0;

  // Count explicit failures
  const failedMatches = output.match(/\(failure\)/gi);
  const failed = failedMatches ? failedMatches.length : 0;

  return { dryRun, renewed, skipped, failed };
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Return structured certificate information for a single domain.
 * Matches against the parsed `Domains:` list of every certificate lineage,
 * instead of assuming `--cert-name` equals the domain (certbot appends
 * -0001, -0002, etc. when a lineage name collides, and names can also
 * differ in case) — this makes lookup resilient to both.
 * Returns `null` if no certificate is found or certbot is not available.
 */
export async function getCertificateInfo(domain: string): Promise<CertificateInfo | null> {
  const normalizedDomain = domain.trim().toLowerCase();
  if (!normalizedDomain) return null;

  try {
    const result = await execa('certbot', ['certificates'], { all: true });
    const output = result.all ?? result.stdout ?? '';

    if (!output || output.includes('No certificates found')) return null;

    const blocks = output.split(/Certificate Name:\s+/).slice(1);

    for (const block of blocks) {
      const newlineIdx = block.indexOf('\n');
      if (newlineIdx === -1) continue;

      const name = block.slice(0, newlineIdx).trim();
      const body = block.slice(newlineIdx + 1);
      const info = parseCertBlock(body, name);

      if (info && info.domains.some((d) => d.trim().toLowerCase() === normalizedDomain)) {
        return info;
      }
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Install a Let's Encrypt certificate via `certbot --nginx`.
 * Verifies the certificate exists after installation.
 */
export async function installCertificate(options: CertbotOptions): Promise<void> {
  // Trim at the boundary — untrimmed input was the original source of the bug
  const domain = options.domain.trim().toLowerCase();
  const email = options.email.trim();
  const { includeWww } = options;

  if (!domain) {
    throw new Error('Domain must not be empty.');
  }

  const domainArgs = includeWww ? ['-d', domain, '-d', `www.${domain}`] : ['-d', domain];

  logger.step(`Requesting SSL certificate for ${domain}${includeWww ? ` + www.${domain}` : ''}...`);

  await execa(
    'certbot',
    ['--nginx', '--non-interactive', '--agree-tos', '--email', email, ...domainArgs],
    { stdio: 'inherit' }
  );

  // Post-install verification — certbot exit 0 doesn't guarantee a usable cert
  const info = await getCertificateInfo(domain);
  if (!info) {
    throw new Error(
      `Certificate installation reported success but certbot cannot find the certificate for "${domain}". ` +
        'Check /var/log/letsencrypt/letsencrypt.log for details.'
    );
  }
  if (!info.isValid) {
    throw new Error(
      `Certificate for "${domain}" was installed but is already marked as invalid (expiry: ${info.expiryDate}).`
    );
  }

  logger.success(
    `SSL certificate installed for ${domain} (expires in ${info.daysRemaining} days).`
  );
}

/**
 * Return structured info for every certificate managed by certbot.
 * Returns an empty array if certbot is not installed or no certs exist.
 */
export async function listCertificates(): Promise<CertificateInfo[]> {
  try {
    const result = await execa('certbot', ['certificates'], { all: true });
    const stdout = result.all ?? result.stdout ?? '';

    if (stdout.includes('No certificates found')) return [];

    // Split output into per-certificate blocks
    const blocks = stdout.split(/Certificate Name:\s+/);
    const certs: CertificateInfo[] = [];

    for (const block of blocks.slice(1)) {
      // First line of each block is the certificate name
      const newlineIdx = block.indexOf('\n');
      if (newlineIdx === -1) continue;
      const name = block.slice(0, newlineIdx).trim();
      const body = block.slice(newlineIdx + 1);
      const info = parseCertBlock(body, name);
      if (info) certs.push(info);
    }

    return certs;
  } catch {
    return [];
  }
}

/**
 * Convenience wrapper — returns the raw expiry date string for a domain.
 * Returns `'No certificate found'` if the domain has no certificate.
 */
export async function getCertificateExpiry(domain: string): Promise<string> {
  const info = await getCertificateInfo(domain);
  return info ? info.expiryDate : 'No certificate found';
}

/**
 * Returns true if the domain has a valid, non-expired certificate.
 */
export async function isCertificateValid(domain: string): Promise<boolean> {
  const info = await getCertificateInfo(domain);
  return info?.isValid ?? false;
}

/**
 * Renew all certificates managed by certbot.
 * Pass `dryRun = true` to run `certbot renew --dry-run` without making changes.
 */
export async function renewCertificates(dryRun = false): Promise<RenewalSummary> {
  const args = ['renew', ...(dryRun ? ['--dry-run'] : [])];

  logger.step(dryRun ? 'Running certbot renew --dry-run...' : 'Renewing SSL certificates...');

  // Capture all output for summary parsing — certbot writes to both stdout and stderr
  const result = await execa('certbot', args, { all: true, reject: false });

  const combinedOutput = result.all ?? '';

  if (result.exitCode !== 0 && !dryRun) {
    // Print what certbot said so the operator can diagnose
    if (combinedOutput) process.stderr.write(combinedOutput + '\n');
    throw new Error(`certbot renew exited with code ${result.exitCode}.`);
  }

  // In dry-run mode certbot may exit 1 even on success in older versions — treat as non-fatal
  if (result.exitCode !== 0 && dryRun) {
    logger.warn(`certbot --dry-run exited with code ${result.exitCode} — check output above.`);
  }

  if (combinedOutput) process.stdout.write(combinedOutput + '\n');

  return parseRenewalOutput(combinedOutput, dryRun);
}

/**
 * Delete a certificate from certbot's store (used during rollback / `ndm remove`).
 */
export async function revokeCertificate(domain: string): Promise<void> {
  logger.step(`Removing certificate for ${domain}...`);
  await execa('certbot', ['delete', '--cert-name', domain, '--non-interactive'], {
    stdio: 'inherit',
  });
  logger.success(`Certificate removed for ${domain}.`);
}
