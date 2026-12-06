// By DranxX Creative
import chalk from 'chalk';

// Enabled with `bun run index.js --debug` (or any arg --debug).
export const DEBUG_ENABLED = process.argv.some(a => a === '--debug');

const TAG_COLORS = {
  cmd: chalk.green.bold,
  msg: chalk.white,
  img: chalk.blueBright,
  vid: chalk.blueBright,
  doc: chalk.blueBright,
  sticker: chalk.magentaBright,
  audio: chalk.yellow,
  react: chalk.yellowBright,
  self: chalk.cyanBright,
  SYSTEM: chalk.red.bold,
  SESSION: chalk.cyan.bold,
  SPAM: chalk.red.bold,
  BAN: chalk.red,
  DEBUG: chalk.gray,
};

// logTag prints a colored "[tag]" followed by the message parts.
export function logTag(tag, ...parts) {
  const c = TAG_COLORS[tag] || chalk.reset;
  console.log(c(`[${tag}]`), ...parts);
}

// debugf prints a gray debug line only when --debug is enabled.
export function debugf(...parts) {
  if (!DEBUG_ENABLED) return;
  console.log(chalk.gray('[DEBUG]'), ...parts);
}
