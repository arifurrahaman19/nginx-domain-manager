import { Command } from 'commander';
import { requireRoot } from '../utils/permissions.js';
import { isValidPort, isValidDomain } from '../utils/validator.js';
import { logger } from '../utils/logger.js';
import { updateProxyPort, testNginx, reloadNginx, restoreNginxConfig } from '../services/nginx.js';
import { getDomain, updatePort, domainExists } from '../services/storage.js';

export const updatePortCommand = new Command('update-port')
  .description('Update the application port for a domain')
  .argument('<domain>', 'Domain name')
  .argument('<port>', 'New application port number')
  .action(async (domain: string, portStr: string) => {
    requireRoot();

    if (!isValidDomain(domain)) {
      logger.error(`Invalid domain name: "${domain}".`);
      process.exit(1);
    }

    const port = parseInt(portStr, 10);

    if (!isValidPort(port)) {
      logger.error(`Invalid port: "${portStr}". Must be an integer between 1 and 65535.`);
      process.exit(1);
    }

    if (!(await domainExists(domain))) {
      logger.error(`Domain "${domain}" is not managed by ndm.`);
      process.exit(1);
    }

    const existing = await getDomain(domain);

    if (existing?.port === port) {
      logger.warn(`Domain "${domain}" is already using port ${port}.`);
      return;
    }

    let backupPath: string | null = null;

    try {
      // Step 1: write new port to nginx config (backup created internally)
      backupPath = await updateProxyPort(domain, port);

      // Step 2: validate
      await testNginx();

      // Step 3: reload
      await reloadNginx(true);

      // Step 4: persist to storage — only after nginx is confirmed healthy
      await updatePort(domain, port);

      logger.success(`Port for "${domain}" updated to ${port}.`);
    } catch (err: unknown) {
      const error = err as Error;
      logger.error(`Failed to update port: ${error.message}`);

      // Rollback: restore nginx config to previous state
      logger.warn('Rolling back nginx config...');
      try {
        await restoreNginxConfig(domain, backupPath);
        logger.success('Nginx config restored.');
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
