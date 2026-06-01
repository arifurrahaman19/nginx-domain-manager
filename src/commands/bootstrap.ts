import { Command } from 'commander';
import { execa } from 'execa';
import chalk from 'chalk';
import { requireRoot } from '../utils/permissions.js';
import { logger } from '../utils/logger.js';
import {
  detectSystem,
  installPackage,
  isCommandAvailable,
  updatePackageIndex,
  DEPENDENCIES,
  type Dependency,
  type PackageManager,
} from '../services/system.js';
import { configureFirewall } from '../services/firewall.js';

// ─── Types ────────────────────────────────────────────────────────────────────

type StepStatus = 'skipped' | 'installed' | 'failed';

interface BootstrapResult {
  label: string;
  status: StepStatus;
  packages: string[];
  error?: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Firewall fallback: on dnf/yum the binary is `firewall-cmd`, not `ufw`. */
function resolveFirewallBinary(pm: PackageManager): string {
  return pm === 'apt' ? 'ufw' : 'firewall-cmd';
}

async function processDependency(dep: Dependency, pm: PackageManager): Promise<BootstrapResult> {
  const binary = dep.label === 'firewall' ? resolveFirewallBinary(pm) : dep.binary;
  const packages = dep.packages[pm];

  // Check primary binary — skip if already present
  if (await isCommandAvailable(binary)) {
    logger.info(`${chalk.bold(dep.label)}: already installed`);
    return { label: dep.label, status: 'skipped', packages };
  }

  logger.step(`Installing ${chalk.bold(dep.label)} (${packages.join(', ')})...`);

  const installed: string[] = [];
  try {
    for (const pkg of packages) {
      await installPackage(pkg, pm);
      installed.push(pkg);
    }
    return { label: dep.label, status: 'installed', packages: installed };
  } catch (err: unknown) {
    const error = err as Error;
    // Partial rollback: any package installed this run stays (apt/dnf have no
    // clean uninstall without knowing prior state). Log clearly and continue.
    logger.error(`Failed to install ${dep.label}: ${error.message}`);
    return { label: dep.label, status: 'failed', packages: installed, error: error.message };
  }
}

async function enableAndStartNginx(): Promise<void> {
  logger.step('Enabling nginx service on boot...');
  await execa('systemctl', ['enable', 'nginx'], { stdio: 'inherit' });
  await execa('systemctl', ['start', 'nginx'], { stdio: 'inherit' });
  logger.success('Nginx is active.');
}

function printSummary(results: BootstrapResult[]): void {
  logger.blank();
  logger.heading('Bootstrap Summary');
  logger.blank();

  for (const r of results) {
    const icon =
      r.status === 'skipped'
        ? chalk.gray('–')
        : r.status === 'installed'
          ? chalk.green('✔')
          : chalk.red('✖');

    const label = chalk.bold(r.label.padEnd(14));
    const detail =
      r.status === 'failed'
        ? chalk.red(`FAILED — ${r.error ?? 'unknown error'}`)
        : r.status === 'skipped'
          ? chalk.gray('already present')
          : chalk.green(`installed: ${r.packages.join(', ')}`);

    console.log(`  ${icon} ${label} ${detail}`);
  }

  logger.blank();
}

// ─── Command ──────────────────────────────────────────────────────────────────

export const bootstrapCommand = new Command('bootstrap')
  .description('Prepare a fresh VPS — install nginx, certbot, firewall, curl, and git')
  .action(async () => {
    requireRoot();

    logger.blank();
    logger.heading('NDM Bootstrap — Preparing Your VPS');
    logger.blank();

    // ── 1. Detect system ───────────────────────────────────────────────────
    const system = await detectSystem();

    if (system.os === 'unknown') {
      logger.error('Unsupported operating system. Supported: Ubuntu, Debian, Fedora, CentOS/RHEL.');
      logger.info('If you believe this is an error, set NDM_DEBUG=1 and re-run.');
      process.exit(1);
    }

    logger.success(`Detected OS: ${chalk.bold(system.os)} (${system.packageManager})`);
    logger.blank();

    // ── 2. Update package index ────────────────────────────────────────────
    await updatePackageIndex(system.packageManager);
    logger.blank();

    // ── 3. Install dependencies ────────────────────────────────────────────
    const results: BootstrapResult[] = [];

    for (const dep of DEPENDENCIES) {
      const result = await processDependency(dep, system.packageManager);
      results.push(result);
    }

    logger.blank();

    // ── 4. Enable nginx service ────────────────────────────────────────────
    const nginxResult = results.find((r) => r.label === 'nginx');
    if (nginxResult?.status !== 'failed') {
      try {
        await enableAndStartNginx();
      } catch (err: unknown) {
        const error = err as Error;
        logger.warn(`Could not enable nginx via systemctl: ${error.message}`);
        logger.warn('You may need to start nginx manually: systemctl start nginx');
      }
    } else {
      logger.warn('Skipping nginx service setup — nginx install failed.');
    }

    // ── 5. Configure firewall ──────────────────────────────────────────────
    const firewallResult = results.find((r) => r.label === 'firewall');
    if (firewallResult?.status !== 'failed') {
      try {
        logger.blank();
        await configureFirewall();
      } catch (err: unknown) {
        const error = err as Error;
        logger.warn(`Firewall configuration failed: ${error.message}`);
      }
    } else {
      logger.warn('Skipping firewall setup — firewall install failed.');
    }

    // ── 6. Summary ─────────────────────────────────────────────────────────
    printSummary(results);

    const failures = results.filter((r) => r.status === 'failed');

    if (failures.length === 0) {
      logger.success('Bootstrap complete! Your VPS is ready.');
      logger.info('Next step: run "sudo ndm create" to configure your first domain.');
    } else {
      logger.error(
        `Bootstrap finished with ${failures.length} failure(s): ${failures.map((f) => f.label).join(', ')}`
      );
      logger.info('Fix the errors above and re-run "sudo ndm bootstrap".');
      process.exit(1);
    }

    logger.blank();
  });
