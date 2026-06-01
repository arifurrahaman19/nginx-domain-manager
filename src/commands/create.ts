import { Command } from 'commander';
import { input, confirm } from '@inquirer/prompts';
import chalk from 'chalk';
import { requireRoot } from '../utils/permissions.js';
import { isValidDomain, isValidPort, isValidEmail } from '../utils/validator.js';
import { logger } from '../utils/logger.js';
import {
  createNginxConfig,
  enableSite,
  testNginx,
  reloadNginx,
  removeNginxConfig,
  configExists,
} from '../services/nginx.js';
import { installCertificate, revokeCertificate } from '../services/certbot.js';
import { configureFirewall } from '../services/firewall.js';
import { saveDomain, domainExists } from '../services/storage.js';

// ─── Step printer ─────────────────────────────────────────────────────────────

function step(n: number, total: number, msg: string): void {
  console.log(chalk.cyan(`[${n}/${total}]`), msg);
}

// ─── Rollback tracker ─────────────────────────────────────────────────────────

interface RollbackState {
  configCreated: boolean;
  sslInstalled: boolean;
  domain: string;
}

async function rollback(state: RollbackState): Promise<void> {
  logger.blank();
  logger.warn('Rolling back changes...');

  if (state.sslInstalled) {
    try {
      await revokeCertificate(state.domain);
    } catch {
      logger.warn(
        `Could not revoke certificate for ${state.domain} — remove manually with: certbot delete --cert-name ${state.domain}`
      );
    }
  }

  if (state.configCreated) {
    try {
      await removeNginxConfig(state.domain);
      logger.success('Nginx config removed.');
    } catch {
      logger.warn(
        `Could not remove nginx config — remove manually: /etc/nginx/sites-available/${state.domain}`
      );
    }
  }
}

// ─── Prompt helpers ───────────────────────────────────────────────────────────

async function promptDomain(): Promise<string> {
  return input({
    message: 'Domain name (e.g. example.com):',
    validate: (val) => {
      const trimmed = val.trim();
      if (!trimmed) return 'Domain name is required.';
      return isValidDomain(trimmed) || 'Please enter a valid domain (e.g. example.com).';
    },
    transformer: (val) => val.trim().toLowerCase(),
  });
}

async function promptPort(): Promise<number> {
  const raw = await input({
    message: 'Application port your app listens on (e.g. 3000):',
    validate: (val) => {
      const p = parseInt(val.trim(), 10);
      return isValidPort(p) || 'Please enter a valid port number (1–65535).';
    },
    transformer: (val) => val.trim(),
  });
  return parseInt(raw, 10);
}

async function promptEmail(): Promise<string> {
  return input({
    message: "Email address for SSL certificate (Let's Encrypt):",
    validate: (val) => {
      const trimmed = val.trim();
      if (!trimmed) return 'Email is required for SSL.';
      return isValidEmail(trimmed) || 'Please enter a valid email address.';
    },
    transformer: (val) => val.trim().toLowerCase(),
  });
}

// ─── Command ──────────────────────────────────────────────────────────────────

export const createCommand = new Command('create')
  .description('Create a new Nginx reverse proxy domain interactively')
  .action(async () => {
    requireRoot();

    logger.blank();
    logger.heading('NDM — Create Domain');
    logger.blank();

    // ── Gather inputs ──────────────────────────────────────────────────────

    const domain = await promptDomain();

    // Validate duplicate early — before asking remaining questions
    if (await domainExists(domain)) {
      logger.error(`Domain "${domain}" is already managed by ndm.`);
      logger.info('To change its port, run: ndm update-port ' + domain + ' <port>');
      logger.info('To remove it, run:       ndm remove ' + domain);
      process.exit(1);
    }

    // Also warn if a raw nginx config file already exists outside ndm control
    if (await configExists(domain)) {
      logger.warn(`An nginx config already exists for "${domain}" but is not tracked by ndm.`);
      const proceed = await confirm({
        message: 'Continue anyway? (the existing config will be backed up)',
        default: false,
      });
      if (!proceed) {
        logger.info('Aborted.');
        process.exit(0);
      }
    }

    const includeWww = await confirm({
      message: 'Include www subdomain?',
      default: true,
    });

    const port = await promptPort();

    const ssl = await confirm({
      message: "Enable SSL via Let's Encrypt? (domain must already point to this server)",
      default: true,
    });

    let email: string | undefined;
    if (ssl) {
      email = await promptEmail();
    }

    // ── Summary confirmation ───────────────────────────────────────────────

    logger.blank();
    logger.heading('Summary');
    console.log(
      `  ${chalk.bold('Domain:'.padEnd(12))} ${domain}${includeWww ? ` + www.${domain}` : ''}`
    );
    console.log(`  ${chalk.bold('Port:'.padEnd(12))} ${port}`);
    console.log(
      `  ${chalk.bold('SSL:'.padEnd(12))} ${ssl ? chalk.green('Yes') + (email ? ` (${email})` : '') : chalk.yellow('No')}`
    );
    logger.blank();

    const confirmed = await confirm({ message: 'Proceed with setup?', default: true });
    if (!confirmed) {
      logger.info('Aborted.');
      process.exit(0);
    }

    logger.blank();

    // ── Setup ──────────────────────────────────────────────────────────────

    const TOTAL_STEPS = ssl ? 7 : 5;
    const rb: RollbackState = { configCreated: false, sslInstalled: false, domain };

    try {
      // Step 1 — Create nginx config
      step(1, TOTAL_STEPS, 'Creating nginx configuration...');
      await createNginxConfig({ domain, port, includeWww, ssl });
      rb.configCreated = true;

      // Step 2 — Enable site symlink
      step(2, TOTAL_STEPS, 'Enabling site...');
      await enableSite(domain);

      // Step 3 — Test nginx
      step(3, TOTAL_STEPS, 'Validating nginx configuration...');
      await testNginx();

      // Step 4 — Reload nginx
      step(4, TOTAL_STEPS, 'Reloading nginx...');
      await reloadNginx(true);

      // Step 5 — Firewall (non-fatal)
      step(5, TOTAL_STEPS, 'Configuring firewall...');
      try {
        await configureFirewall();
      } catch (err: unknown) {
        const error = err as Error;
        logger.warn(`Firewall setup skipped: ${error.message}`);
      }

      // Steps 6–7 — SSL (only when requested)
      if (ssl && email) {
        step(6, TOTAL_STEPS, `Requesting SSL certificate for ${domain}...`);
        await installCertificate({ domain, email, includeWww });
        rb.sslInstalled = true;

        step(7, TOTAL_STEPS, 'Reloading nginx with SSL config...');
        await testNginx();
        await reloadNginx(true);
      }

      // Save metadata last — only after all operations succeed
      await saveDomain(domain, {
        port,
        ssl: ssl && !!email,
        email,
        includeWww,
        createdAt: new Date().toISOString().split('T')[0]!,
      });

      // ── Success ──────────────────────────────────────────────────────────

      logger.blank();
      logger.success(`Domain "${domain}" is live!`);
      logger.blank();

      const url = ssl && email ? `https://${domain}` : `http://${domain}`;
      console.log(`  ${chalk.bold('URL:')}      ${chalk.underline(url)}`);
      if (includeWww && ssl && email) {
        console.log(`             ${chalk.underline(`https://www.${domain}`)}`);
      }
      console.log(`  ${chalk.bold('Port:')}     ${port}`);
      console.log(`  ${chalk.bold('Config:')}   /etc/nginx/sites-available/${domain}`);
      console.log(`  ${chalk.bold('Symlink:')}  /etc/nginx/sites-enabled/${domain}`);
      logger.blank();
      logger.info('Run "ndm status ' + domain + '" to check the domain at any time.');
      logger.blank();
    } catch (err: unknown) {
      const error = err as Error;
      logger.blank();
      logger.error(`Setup failed: ${error.message}`);
      logger.debug(error.stack ?? '');

      await rollback(rb);
      process.exit(1);
    }
  });
