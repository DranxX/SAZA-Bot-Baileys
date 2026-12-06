import chalk from 'chalk';
import path from 'path';
import { getDB, sqliteDriver } from './sqlite.js';

/**
 * Storage preflight.
 *
 * Why this exists: with the old code a missing SQLite binding surfaced as
 *
 *   [boot] koneksi error: Could not locate the bindings file. Tried:
 *   /home/container/node_modules/better-sqlite3/build/Release/better_sqlite3.node
 *
 * and then the bot reconnected forever, because the reconnect loop treats every
 * startup error as a network problem. Storage problems are permanent, so they
 * are detected once, explained in full, and the process stops.
 */


/** Proves the session database can be opened, written and read. */
export async function preflightStorage({ quiet = false } = {}) {
  let db;
  try {
    const driver = sqliteDriver();
    db = getDB(path.join(process.cwd(), 'db', 'session', 'session.db'));
    db.exec('CREATE TABLE IF NOT EXISTS _preflight (id INTEGER PRIMARY KEY, at TEXT NOT NULL)');
    db.query('INSERT OR REPLACE INTO _preflight (id, at) VALUES (1, ?)').run(new Date().toISOString());
    const row = db.query('SELECT at FROM _preflight WHERE id = 1').get();
    if (!row || !row.at) throw new Error('write/read round-trip returned no row');
    if (!quiet) console.log(chalk.gray(`  storage: ${driver} ok`));
    return { ok: true, driver };
  } catch (err) {
    printStorageHelp(err);
    throw err;
  } finally {
    try { db?.close?.(); } catch { /* already closed */ }
  }
}

/** True when the error is about storage rather than the WhatsApp connection. */
export function isStorageError(err) {
  const msg = String(err?.message || '');
  return (
    msg.includes('No usable SQLite driver') ||
    msg.includes('bindings file') ||
    msg.includes('better_sqlite3.node') ||
    msg.includes('node-sqlite3-wasm') ||
    msg.startsWith('storage:') ||
    (msg.includes('SQLITE_') && !msg.includes('network'))
  );
}

function printStorageHelp(err) {
  const red = chalk.red;
  const gray = chalk.gray;
  console.error('');
  console.error(red('  ✖ storage tidak bisa dibuka — bot tidak dijalankan.'));
  console.error(gray('    penyebab: ') + String(err?.message || err).split('\n')[0]);
  console.error('');
  console.error('  Driver yang dicoba berurutan: bun:sqlite → node:sqlite → node-sqlite3-wasm → better-sqlite3');
  console.error('');
  console.error('  Perbaikan paling cepat:');
  console.error(gray('    npm install node-sqlite3-wasm') + '   ← pure JS/WASM, jalan di Node berapa pun, tanpa compiler');
  console.error(gray('    bun install && bun index.js') + '      ← kalau tersedia Bun');
  console.error(gray('    node -v') + '                          ← Node >= 22.5 sudah punya node:sqlite bawaan');
  console.error('');
  console.error('  Panel/Pterodactyl: pakai image Node terbaru, lalu `npm install --omit=optional`');
  console.error('  (lewati better-sqlite3 & sharp; driver WASM yang dipakai).');
  console.error(gray('  Diagnosa lengkap: npm run doctor'));
  console.error('');
}
