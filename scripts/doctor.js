#!/usr/bin/env node
/**
 * Environment doctor: tells you what this machine can and cannot do before the
 * bot tries to connect. Run it after `npm install`:
 *
 *   npm run doctor        (Node)
 *   bun scripts/doctor.js (Bun)
 *
 * It never logs in to WhatsApp and never prints secrets.
 */
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';

const run = promisify(execFile);

const pad = (s, n) => String(s).padEnd(n);
const ok = (s) => `\u001b[32m${s}\u001b[0m`;
const warn = (s) => `\u001b[33m${s}\u001b[0m`;
const bad = (s) => `\u001b[31m${s}\u001b[0m`;

const isBun = typeof Bun !== 'undefined';
const rows = [];

async function probe(cmd, args = ['-version']) {
  try {
    const { stdout } = await run(cmd, args, { timeout: 10000 });
    return String(stdout).split('\n')[0].trim();
  } catch {
    return null;
  }
}

rows.push(['runtime', isBun ? `bun ${Bun.version}` : `node ${process.version}`]);

// SQLite: ask the real driver chain, so the doctor reports exactly what the
// bot will use — and why the earlier drivers were skipped.
let sqlite = null;
let sqliteWhy = [];
try {
  const { sqliteDriver, sqliteFallbackReasons, getDB } = await import('../lib/sqlite.js');
  sqlite = sqliteDriver();
  sqliteWhy = sqliteFallbackReasons();
  // Prove it can really open a file, not just that the module imported.
  const probePath = path.join(process.cwd(), 'db', 'session', '.doctor-probe.db');
  const db = getDB(probePath);
  db.exec('CREATE TABLE IF NOT EXISTS probe (a TEXT)');
  db.close();
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(probePath + suffix, { force: true }); } catch { /* ignore */ }
  }
} catch (err) {
  sqlite = null;
  sqliteWhy = [String(err.message).split('\n')[0]];
}
rows.push(['sqlite', sqlite || bad('none — run: npm install node-sqlite3-wasm')]);
if (sqliteWhy.length) rows.push(['skipped', sqliteWhy.join(' | ')]);

// Image backend: sharp when available, ffmpeg otherwise.
let image = null;
try {
  await import('sharp');
  image = 'sharp (optional module)';
} catch {
  const ff = await probe(process.env.FFMPEG_PATH || 'ffmpeg');
  image = ff ? 'ffmpeg' : null;
}
rows.push(['images', image || warn('none — thumbnails skipped, stickers still work if ffmpeg exists')]);

for (const [label, cmd, args] of [
  ['ffmpeg', process.env.FFMPEG_PATH || 'ffmpeg', ['-version']],
  ['ffprobe', process.env.FFPROBE_PATH || 'ffprobe', ['-version']],
  ['git', 'git', ['--version']],
]) {
  const out = await probe(cmd, args);
  rows.push([label, out || bad(`not found — install ${label}`)]);
}

rows.push(['platform', `${process.platform}/${process.arch}`]);

// `npm run doctor -- --fix` converts databases left in WAL mode by an older
// release, which the pure-WASM driver cannot open.
if (process.argv.includes('--fix')) {
  const { fixWALDatabases } = await import('../lib/lockfile.js');
  const fixed = await fixWALDatabases();
  rows.push(['wal-fix', fixed.length ? fixed.join(', ') : 'nothing to convert']);
}

console.log('\nSaza-Bot environment\n');
for (const [k, v] of rows) console.log(`  ${pad(k, 10)} ${v}`);

const missing = rows.filter(([, v]) => String(v).includes('\u001b[31m'));
console.log('');
if (missing.length) {
  console.log(bad('Problems found: ') + missing.map(([k]) => k).join(', '));
  console.log('Fix ffmpeg first: the sticker commands and audio conversion depend on it.');
  console.log('  Termux : pkg install ffmpeg git');
  console.log('  Debian : sudo apt install ffmpeg git');
  console.log('  macOS  : brew install ffmpeg git');
  process.exitCode = 1;
} else {
  console.log(ok('All good — copy config_example.json to config.json and start the bot.'));
}
