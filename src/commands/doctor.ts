import { Command } from 'commander';
import chalk from 'chalk';
import { logger } from '../utils/logger.js';
import { isRoot } from '../utils/permissions.js';
import { isCommandAvailable, installPackage, detectSystem } from '../services/system.js';
import { isNginxRunning, enableNginxService } from '../services/nginx.js';
import { isPortOpen } from '../services/firewall.js';

type CheckStatus = 'ok' | 'warn' | 'error';

interface Check {
  name: string;
  status: CheckStatus;
  message: string;
  fix?: () => Promise<void>;
}

async function buildChecks(): Promise<Check[]> {
  const checks: Check[] = [];

  // Root access
  const root = isRoot();
  checks.push({
    name: 'Root Access',
    status: root ? 'ok' : 'warn',
    message: root ? 'Running as root' : 'Not running as root — some fixes will be skipped',
  });

  // Nginx installed
  const hasNginx = await isCommandAvailable('nginx');
  checks.push({
    name: 'Nginx Installed',
    status: hasNginx ? 'ok' : 'error',
    message: hasNginx ? 'nginx is installed' : 'nginx is NOT installed',
    fix: async () => {
      const sys = await detectSystem();
      await installPackage('nginx', sys.packageManager);
    },
  });

  // Nginx service running
  const nginxRunning = await isNginxRunning();
  checks.push({
    name: 'Nginx Service',
    status: nginxRunning ? 'ok' : 'error',
    message: nginxRunning ? 'nginx service is active' : 'nginx service is NOT running',
    fix: async () => {
      await enableNginxService();
    },
  });

  // Certbot
  const hasCertbot = await isCommandAvailable('certbot');
  checks.push({
    name: 'Certbot',
    status: hasCertbot ? 'ok' : 'warn',
    message: hasCertbot ? 'certbot is installed' : 'certbot is NOT installed (SSL unavailable)',
    fix: async () => {
      const sys = await detectSystem();
      await installPackage('certbot', sys.packageManager);
      await installPackage('python3-certbot-nginx', sys.packageManager);
    },
  });

  // Firewall
  const hasUfw = await isCommandAvailable('ufw');
  const hasFirewalld = await isCommandAvailable('firewall-cmd');
  checks.push({
    name: 'Firewall',
    status: hasUfw || hasFirewalld ? 'ok' : 'warn',
    message: hasUfw
      ? 'ufw is available'
      : hasFirewalld
        ? 'firewalld is available'
        : 'No firewall detected',
  });

  // Port 80
  const port80 = await isPortOpen(80);
  checks.push({
    name: 'Port 80 (HTTP)',
    status: port80 ? 'ok' : 'warn',
    message: port80 ? 'Port 80 is listening' : 'Port 80 does not appear to be open',
  });

  // Port 443
  const port443 = await isPortOpen(443);
  checks.push({
    name: 'Port 443 (HTTPS)',
    status: port443 ? 'ok' : 'warn',
    message: port443 ? 'Port 443 is listening' : 'Port 443 does not appear to be open',
  });

  return checks;
}

function statusIcon(s: CheckStatus): string {
  if (s === 'ok') return chalk.green('✔');
  if (s === 'warn') return chalk.yellow('⚠');
  return chalk.red('✖');
}

export const doctorCommand = new Command('doctor')
  .description('Check system health for ndm requirements')
  .option('--fix', 'Automatically attempt to fix detected issues')
  .action(async (options: { fix?: boolean }) => {
    logger.blank();
    logger.heading('NDM Doctor — System Health Check');
    logger.blank();

    const checks = await buildChecks();

    for (const check of checks) {
      console.log(
        `  ${statusIcon(check.status)} ${chalk.bold(check.name.padEnd(22))} ${check.message}`
      );

      if (options.fix && check.status !== 'ok' && check.fix) {
        logger.step(`    Fixing: ${check.name}...`);
        try {
          await check.fix();
          logger.success(`    Fixed: ${check.name}`);
        } catch (err: unknown) {
          const error = err as Error;
          logger.error(`    Fix failed for ${check.name}: ${error.message}`);
        }
      }
    }

    logger.blank();

    const errors = checks.filter((c) => c.status === 'error').length;
    const warnings = checks.filter((c) => c.status === 'warn').length;

    if (errors === 0 && warnings === 0) {
      logger.success('All checks passed. System is ready.');
    } else {
      if (errors > 0) logger.error(`${errors} error(s) found. Run ndm doctor --fix to repair.`);
      if (warnings > 0) logger.warn(`${warnings} warning(s) found.`);
    }

    logger.blank();
  });
