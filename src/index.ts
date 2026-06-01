#!/usr/bin/env node
import { Command, CommanderError } from 'commander';
import chalk from 'chalk';
import { createCommand } from './commands/create.js';
import { removeCommand } from './commands/remove.js';
import { updatePortCommand } from './commands/update-port.js';
import { statusCommand } from './commands/status.js';
import { listCommand } from './commands/list.js';
import { doctorCommand } from './commands/doctor.js';
import { bootstrapCommand } from './commands/bootstrap.js';
import { sslRenewCommand } from './commands/ssl-renew.js';

const program = new Command();

program
  .name('ndm')
  .description('Nginx Domain Manager — reverse proxies, SSL, and ports in one command')
  .version('1.0.0', '-v, --version', 'Show version number')
  // Exit override turns Commander errors into catchable exceptions
  .exitOverride()
  .configureOutput({
    writeOut: (str) => process.stdout.write(str),
    writeErr: (str) => process.stderr.write(chalk.red(str)),
    outputError: (str, write) => write(chalk.red(str)),
  });

program.addCommand(createCommand);
program.addCommand(removeCommand);
program.addCommand(updatePortCommand);
program.addCommand(statusCommand);
program.addCommand(listCommand);
program.addCommand(doctorCommand);
program.addCommand(bootstrapCommand);
program.addCommand(sslRenewCommand);

// Show help when no arguments are provided
if (process.argv.length === 2) {
  program.outputHelp();
  process.exit(0);
}

try {
  await program.parseAsync(process.argv);
} catch (err: unknown) {
  if (err instanceof CommanderError) {
    // Commander already wrote the error message; just set exit code
    if (err.code !== 'commander.helpDisplayed' && err.code !== 'commander.version') {
      process.exit(err.exitCode ?? 1);
    }
  } else {
    const error = err as Error;
    const isDebug = !!process.env['NDM_DEBUG'];
    console.error(chalk.red('✖'), chalk.red(`Unexpected error: ${error.message}`));
    if (isDebug) {
      console.error(chalk.gray(error.stack ?? ''));
    }
    process.exit(1);
  }
}
