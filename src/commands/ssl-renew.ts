import { Command } from 'commander';
import chalk from 'chalk';
import { requireRoot } from '../utils/permissions.js';
import { logger } from '../utils/logger.js';
import { listCertificates, renewCertificates } from '../services/certbot.js';
import type { CertificateInfo } from '../services/certbot.js';

// ─── Cert status table ────────────────────────────────────────────────────────

function printCertTable(certs: CertificateInfo[]): void {
  if (certs.length === 0) {
    logger.warn('No certificates managed by certbot were found.');
    return;
  }

  const COL = { name: 30, domains: 38, expiry: 24, days: 8 };

  const header =
    chalk.bold('CERTIFICATE'.padEnd(COL.name)) +
    chalk.bold('DOMAINS'.padEnd(COL.domains)) +
    chalk.bold('EXPIRY'.padEnd(COL.expiry)) +
    chalk.bold('DAYS'.padEnd(COL.days));

  const divider = '─'.repeat(COL.name + COL.domains + COL.expiry + COL.days);

  console.log(divider);
  console.log(header);
  console.log(divider);

  for (const cert of certs) {
    const domainStr = cert.domains.join(', ');
    const name = cert.name.slice(0, COL.name - 1).padEnd(COL.name);
    const domains = domainStr.slice(0, COL.domains - 1).padEnd(COL.domains);
    const expiry = cert.expiryDate.slice(0, COL.expiry - 1).padEnd(COL.expiry);

    let daysStr: string;
    if (!cert.isValid) {
      daysStr = chalk.red(`EXPIRED`.padEnd(COL.days));
    } else if (cert.isExpiringSoon) {
      daysStr = chalk.yellow(`${cert.daysRemaining}d`.padEnd(COL.days));
    } else {
      daysStr = chalk.green(`${cert.daysRemaining}d`.padEnd(COL.days));
    }

    console.log(name + domains + expiry + daysStr);
  }

  console.log(divider);
}

// ─── Command ──────────────────────────────────────────────────────────────────

export const sslRenewCommand = new Command('ssl-renew')
  .description('Renew all SSL certificates managed by certbot')
  .option('--dry-run', 'Test renewal without making any changes')
  .action(async (options: { dryRun?: boolean }) => {
    requireRoot();

    const dryRun = options.dryRun ?? false;

    logger.blank();
    logger.heading('SSL Certificate Renewal');
    logger.blank();

    if (dryRun) {
      logger.info('Dry-run mode — no certificates will be modified.');
      logger.blank();
    }

    // Show current state before running renewal
    logger.step('Fetching certificate status...');
    const certs = await listCertificates();
    logger.blank();
    printCertTable(certs);
    logger.blank();

    const expiringSoon = certs.filter((c) => c.isExpiringSoon);
    const expired = certs.filter((c) => !c.isValid);

    if (expired.length > 0) {
      logger.warn(`${expired.length} certificate(s) have already expired.`);
    }
    if (expiringSoon.length > 0) {
      logger.warn(`${expiringSoon.length} certificate(s) expire within 30 days.`);
    }
    if (certs.length > 0 && expired.length === 0 && expiringSoon.length === 0) {
      logger.info('All certificates are healthy.');
    }

    logger.blank();

    // Run renewal
    try {
      const summary = await renewCertificates(dryRun);

      logger.blank();

      if (dryRun) {
        logger.success('Dry-run complete — renewals would succeed.');
      } else {
        logger.success('Certificate renewal finished.');
      }

      logger.blank();
      console.log(
        `  ${chalk.green('Renewed:'.padEnd(10))} ${summary.renewed}` +
          (dryRun ? chalk.dim(' (simulated)') : '')
      );
      console.log(
        `  ${chalk.dim('Skipped:'.padEnd(10))} ${summary.skipped}  ${chalk.dim('(not yet due)')}`
      );
      if (summary.failed > 0) {
        console.log(`  ${chalk.red('Failed:'.padEnd(10))} ${summary.failed}`);
      }
      logger.blank();

      if (summary.failed > 0) {
        logger.warn(
          'Some certificates failed to renew. Check /var/log/letsencrypt/letsencrypt.log for details.'
        );
        process.exit(1);
      }
    } catch (err: unknown) {
      const error = err as Error;
      logger.error(`Certificate renewal failed: ${error.message}`);
      logger.info('Check /var/log/letsencrypt/letsencrypt.log for details.');
      process.exit(1);
    }
  });
