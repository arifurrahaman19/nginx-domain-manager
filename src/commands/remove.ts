import { Command } from 'commander';
import { confirm } from '@inquirer/prompts';
import { requireRoot } from '../utils/permissions.js';
import { isValidDomain } from '../utils/validator.js';
import { logger } from '../utils/logger.js';
import {
  removeNginxConfig,
  testNginx,
  reloadNginx,
  restoreNginxConfig,
  enableSite,
} from '../services/nginx.js';
import { revokeCertificate } from '../services/certbot.js';
import { removeDomain, getDomain, domainExists } from '../services/storage.js';

export const removeCommand = new Command('remove')
  .description('Remove a domain configuration')
  .argument('<domain>', 'Domain name to remove')
  .action(async (domain: string) => {
    requireRoot();

    if (!isValidDomain(domain)) {
      logger.error(`Invalid domain name: "${domain}".`);
      process.exit(1);
    }

    if (!(await domainExists(domain))) {
      logger.error(`Domain "${domain}" is not managed by ndm.`);
      process.exit(1);
    }

    const config = await getDomain(domain);

    const confirmed = await confirm({
      message: `Are you sure you want to remove "${domain}"? This cannot be undone.`,
      default: false,
    });

    if (!confirmed) {
      logger.info('Operation cancelled.');
      return;
    }

    let revokeSsl = false;
    if (config?.ssl) {
      revokeSsl = await confirm({
        message: 'Also revoke and delete the SSL certificate?',
        default: false,
      });
    }

    let backupPath: string | null = null;

    try {
      // Step 1: remove nginx config + symlink (backup created internally)
      backupPath = await removeNginxConfig(domain);

      // Step 2: validate remaining nginx config is still healthy
      await testNginx();

      // Step 3: reload nginx without this domain
      await reloadNginx(true);

      // Step 4: revoke SSL (after nginx is confirmed healthy without it)
      if (revokeSsl) {
        await revokeCertificate(domain);
      }

      // Step 5: remove from storage — only after nginx confirmed healthy
      await removeDomain(domain);
      logger.success(`Domain "${domain}" removed successfully.`);
    } catch (err: unknown) {
      const error = err as Error;
      logger.error(`Failed to remove "${domain}": ${error.message}`);

      // Rollback: restore config and re-enable symlink so nginx stays consistent
      logger.warn('Rolling back nginx config...');
      try {
        await restoreNginxConfig(domain, backupPath);
        await enableSite(domain);
        logger.success('Nginx config restored — domain is still active.');
      } catch (rbErr: unknown) {
        logger.warn(
          `Could not restore nginx config automatically. ` +
            `Backup location: ${backupPath ?? '/var/lib/ndm/backups/nginx/'}`
        );
        logger.debug((rbErr as Error).message);
      }

      process.exit(1);
    }
  });
