import { Command } from 'commander';
import chalk from 'chalk';
import { logger } from '../utils/logger.js';
import { getDomain, domainExists } from '../services/storage.js';
import { isNginxRunning } from '../services/nginx.js';
import { getCertificateExpiry } from '../services/certbot.js';

export const statusCommand = new Command('status')
  .description('Show the status of a managed domain')
  .argument('<domain>', 'Domain name')
  .action(async (domain: string) => {
    if (!(await domainExists(domain))) {
      logger.error(`Domain "${domain}" is not managed by ndm.`);
      process.exit(1);
    }

    const [config, nginxRunning] = await Promise.all([getDomain(domain), isNginxRunning()]);

    logger.blank();
    logger.heading(`Status: ${domain}`);
    logger.blank();

    const row = (label: string, value: string): void => {
      console.log(`  ${chalk.bold(label.padEnd(16))} ${value}`);
    };

    row('Domain:', domain);
    row('Port:', String(config?.port));
    row('SSL:', config?.ssl ? chalk.green('Enabled') : chalk.yellow('Disabled'));
    row('WWW:', config?.includeWww ? chalk.green('Included') : chalk.gray('Excluded'));
    row('Nginx:', nginxRunning ? chalk.green('Running') : chalk.red('Stopped'));
    row('Created:', config?.createdAt ?? 'Unknown');

    if (config?.updatedAt) {
      row('Updated:', config.updatedAt);
    }

    if (config?.ssl) {
      const expiry = await getCertificateExpiry(domain);
      row('SSL Expiry:', expiry);
    }

    if (config?.email) {
      row('Email:', config.email);
    }

    logger.blank();
  });
