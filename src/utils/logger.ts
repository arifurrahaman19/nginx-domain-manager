import chalk from 'chalk';

const isDebug = !!process.env['NDM_DEBUG'];

export const logger = {
  info: (msg: string): void => console.log(chalk.blue('ℹ'), msg),
  success: (msg: string): void => console.log(chalk.green('✔'), msg),
  warn: (msg: string): void => console.log(chalk.yellow('⚠'), msg),
  error: (msg: string): void => console.error(chalk.red('✖'), msg),
  step: (msg: string): void => console.log(chalk.cyan('→'), msg),
  heading: (msg: string): void => console.log(chalk.bold.white(msg)),
  blank: (): void => console.log(),
  debug: (msg: string): void => {
    if (isDebug) {
      console.log(chalk.gray('[debug]'), msg);
    }
  },
};
