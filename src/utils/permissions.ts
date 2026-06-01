import { logger } from './logger.js';
import { isRoot } from '../services/system.js';

export { isRoot };

export function requireRoot(): void {
  if (!isRoot()) {
    logger.error('This command requires root privileges.');
    console.log('Please run this command with sudo.');
    process.exit(1);
  }
}
