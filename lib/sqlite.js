import fs from 'fs';
import path from 'path';

const isBun = typeof Bun !== 'undefined';

/**
 * Pick a SQLite driver that actually exists on this machine.
 *
 * Order matters and is deliberate — this repo has to run everywhere:
 *
 *   1. bun:sqlite      — Bun has it built in, zero install.
 *   2. node:sqlite     — Node 22.5+ ships SQLite in core (no compiler).
 *   3. better-sqlite3  — native module, needs a prebuilt binary or a C
 *                        toolchain + python; unavailable on Android/Termux
 *                        and on any platform without prebuilds.
 *
 * That means `npm install --omit=optional` still boots on a bare Node and on
 * Termux, and Bun users never touch a native module at all.
 */
async function loadDriver() {
  if (isBun) {
    const { Database } = await import('bun:sqlite');
    return { name: 'bun:sqlite', Database };
  }
  try {
    const { DatabaseSync } = await import('node:sqlite');
    if (DatabaseSync) return { name: 'node:sqlite', Database: DatabaseSync };
  } catch {
    // Older Node: node:sqlite does not exist yet.
  }
  try {
    const mod = await import('better-sqlite3');
    return { name: 'better-sqlite3', Database: mod.default ?? mod };
  } catch (err) {
    throw new Error(
      'No SQLite driver available. Use Bun, Node >= 22.5 (built-in node:sqlite), ' +
        'or install better-sqlite3. Underlying error: ' + err.message,
    );
  }
}

const driver = await loadDriver();

/** Which driver this process ended up using — used by scripts/doctor.js. */
export function sqliteDriver() {
  return driver.name;
}

export function getDB(dbPath) {
  if (!fs.existsSync(path.dirname(dbPath))) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const isBunDriver = driver.name === 'bun:sqlite';
  const db = isBunDriver ? new driver.Database(dbPath, { create: true }) : new driver.Database(dbPath);

  if (isBunDriver) {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA busy_timeout = 5000');
  } else {
    // node:sqlite has no .pragma() helper, better-sqlite3 does; exec() works
    // for both and keeps the two paths identical.
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA busy_timeout = 5000');
  }

  if (!isBunDriver) {
    // bun:sqlite exposes db.query(); the other two do not, so add it. Writes
    // go through .run() either way.
    const origPrepare = db.prepare.bind(db);
    db.query = (sql) => {
      const stmt = origPrepare(sql);
      return {
        all: (...a) => stmt.all(...a),
        get: (...a) => stmt.get(...a),
        run: (...a) => stmt.run(...a),
      };
    };
  }

  return db;
}
