import { Command } from 'commander';
import chalk from 'chalk';
import { logger } from '../utils/logger.js';
import { readStore } from '../services/storage.js';

export const listCommand = new Command('list')
  .description('List all managed domains')
  .action(async () => {
    const store = await readStore();
    const domains = Object.keys(store);

    if (domains.length === 0) {
      logger.info('No domains configured. Run "ndm create" to add one.');
      return;
    }

    logger.blank();
    logger.heading(`Managed Domains (${domains.length})`);
    logger.blank();

    const C1 = 32;
    const C2 = 8;
    const C3 = 8;

    console.log(chalk.bold('DOMAIN'.padEnd(C1) + 'PORT'.padEnd(C2) + 'SSL'.padEnd(C3) + 'CREATED'));
    console.log(chalk.gray('─'.repeat(C1 + C2 + C3 + 12)));

    for (const [domain, config] of Object.entries(store)) {
      const sslLabel = config.ssl ? chalk.green('Yes'.padEnd(C3)) : chalk.yellow('No'.padEnd(C3));

      const domainLabel = domain.length > C1 - 2 ? domain.substring(0, C1 - 5) + '...' : domain;

      console.log(
        domainLabel.padEnd(C1) +
          String(config.port).padEnd(C2) +
          sslLabel +
          (config.createdAt ?? 'Unknown')
      );
    }

    logger.blank();
  });
