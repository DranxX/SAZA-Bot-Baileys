import fs from 'fs';
import path from 'path';

/**
 * Database maintenance for the driver chain.
 *
 * Releases before the WASM driver set `PRAGMA journal_mode = WAL`. The pure-WASM
 * driver cannot open a WAL-mode file it did not create, so a bot that ran on a
 * laptop (Node 22+/Bun) and is then moved to a panel (Node 20, WASM driver)
 * fails with "unable to open database file".
 *
 * `npm run doctor -- --fix` walks db/ and converts every WAL-mode database back
 * to the rollback journal using whichever driver can open it on this machine.
 */

function walk(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && entry.name.endsWith('.db')) out.push(full);
  }
  return out;
}

/** True when the SQLite header says the file is in WAL mode. */
export function isWALDatabase(file) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const head = Buffer.alloc(20);
      const n = fs.readSync(fd, head, 0, 20, 0);
      if (n < 20) return false;
      if (head.toString('ascii', 0, 15) !== 'SQLite format 3') return false;
      return head[18] === 2 || head[19] === 2;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

/** Converts every WAL database under db/ to the rollback journal. */
export async function fixWALDatabases(root = process.cwd()) {
  const files = walk(path.join(root, 'db')).filter(isWALDatabase);
  if (!files.length) return [];

  const { getDB, sqliteDriver } = await import('./sqlite.js');
  const done = [];
  for (const file of files) {
    try {
      const db = getDB(file);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      db.exec('PRAGMA journal_mode = DELETE');
      try { db.exec('VACUUM'); } catch { /* not fatal */ }
      db.close();
      // Stale WAL sidecars confuse the next open; remove them after a clean close.
      for (const suffix of ['-wal', '-shm']) {
        try { fs.rmSync(file + suffix, { force: true }); } catch { /* ignore */ }
      }
      done.push(`${path.relative(root, file)} (${sqliteDriver()})`);
    } catch (err) {
      done.push(`${path.relative(root, file)}: FAILED — ${String(err.message).split('\n')[0]}`);
    }
  }
  return done;
}
