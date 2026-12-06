import fs from 'fs';
import path from 'path';

const isBun = typeof Bun !== 'undefined';

/**
 * SQLite driver chain.
 *
 * This template runs on cheap panels, Termux and bare VPS, so the rule is: the
 * bot must boot with **no compiler and no native build**. Drivers are tried in
 * this order, and each one is verified by an actual query before it is accepted:
 *
 *   1. bun:sqlite       — built into Bun.
 *   2. node:sqlite      — built into Node 22.5+.
 *   3. node-sqlite3-wasm — pure JS + WebAssembly (ships as a regular dependency).
 *                          Works on any Node/CPU, no build step, no prebuilt
 *                          binary fetched from GitHub. This is the safety net
 *                          that makes panels work: the old failure mode was
 *                          better-sqlite3 being present but its .node binding
 *                          missing ("Could not locate the bindings file").
 *   4. better-sqlite3   — native module, only used when it actually loads.
 *
 * Force one with SAZA_SQLITE_DRIVER=wasm|node|bun|better (handy on a panel, or
 * when a broken native module is lying around).
 */

const DRIVER_ENV = String(process.env.SAZA_SQLITE_DRIVER || '').trim().toLowerCase();
// Comma-separated drivers to pretend are unavailable — used by the tests to
// reproduce a panel where node:sqlite does not exist yet and better-sqlite3 is
// installed without its .node binding, and by anyone debugging a bad install.
const DISABLED = String(process.env.SAZA_SQLITE_DISABLE || '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

function isDisabled(name) {
  return DISABLED.some((d) => name === d || name.split(':')[0] === d || (d === 'wasm' && name === 'node-sqlite3-wasm'));
}

async function candidates() {
  // CommonJS packages (node-sqlite3-wasm, better-sqlite3) expose their classes
  // through the default export when imported from ESM, so unwrap both shapes.
  const unwrap = (mod, key) => mod?.[key] ?? mod?.default?.[key] ?? mod?.default;
  const list = [];
  if (isBun) list.push({ name: 'bun:sqlite', load: async () => unwrap(await import('bun:sqlite'), 'Database') });
  list.push({ name: 'node:sqlite', load: async () => unwrap(await import('node:sqlite'), 'DatabaseSync') });
  list.push({ name: 'node-sqlite3-wasm', load: async () => unwrap(await import('node-sqlite3-wasm'), 'Database') });
  list.push({ name: 'better-sqlite3', load: async () => unwrap(await import('better-sqlite3'), 'Database') });
  if (!DRIVER_ENV) return list;
  const alias = { wasm: 'node-sqlite3-wasm', sqlite3: 'better-sqlite3', better: 'better-sqlite3' };
  const want = alias[DRIVER_ENV] || DRIVER_ENV;
  const picked = list.filter((d) => d.name === want || d.name.split(':')[0] === want);
  return picked.length ? picked : list;
}

/** Opens a throwaway in-memory DB so a broken install fails here, not later. */
function selfTest(Database, name) {
  const probe = name === 'bun:sqlite' ? new Database(':memory:', { create: true }) : new Database(':memory:');
  try {
    probe.exec('CREATE TABLE t (a TEXT)');
    if (typeof probe.query === 'function') {
      probe.query('INSERT INTO t (a) VALUES (?)').run('x');
      const row = probe.query('SELECT a FROM t').get();
      if (!row || row.a !== 'x') throw new Error('query() returned no row');
    } else {
      probe.prepare('INSERT INTO t (a) VALUES (?)').run('x');
      const row = probe.prepare('SELECT a FROM t').get();
      if (!row || row.a !== 'x') throw new Error('prepare() returned no row');
    }
  } finally {
    try { probe.close(); } catch { /* already closed */ }
  }
}

async function pick() {
  const problems = [];
  for (const cand of await candidates()) {
    if (isDisabled(cand.name)) {
      problems.push(`${cand.name}: disabled by SAZA_SQLITE_DISABLE`);
      continue;
    }
    let Database;
    try {
      Database = await cand.load();
    } catch (err) {
      problems.push(`${cand.name}: ${err.message.split('\n')[0]}`);
      continue;
    }
    if (typeof Database !== 'function') {
      problems.push(`${cand.name}: no Database export`);
      continue;
    }
    try {
      selfTest(Database, cand.name);
    } catch (err) {
      problems.push(`${cand.name}: ${err.message.split('\n')[0]}`);
      continue;
    }
    return { name: cand.name, Database, problems };
  }
  const detail = problems.map((p) => '  - ' + p).join('\n');
  throw new Error(
    'No usable SQLite driver.\n' + detail + '\n' +
      'Fix: `npm install node-sqlite3-wasm` (pure JS/WASM, works everywhere), or run under Bun, ' +
      'or use Node >= 22.5 for the built-in node:sqlite.',
  );
}

const driver = await pick();

/** Which driver this process ended up using — used by scripts/doctor.js. */
export function sqliteDriver() {
  return driver.name;
}

/** Why the earlier drivers were skipped (empty when the first one worked). */
export function sqliteFallbackReasons() {
  return driver.problems;
}

/**
 * Normalises the three API shapes into one:
 *   - db.query(sql) -> { all(), get(), run() }      (bun:sqlite has it)
 *   - db.transaction(fn) -> fn with BEGIN/COMMIT    (only better-sqlite3 has it)
 *   - db.pragma(str)                                (only better-sqlite3 has it)
 *
 * node:sqlite and node-sqlite3-wasm are missing all three, so they get small
 * shims. The wasm statement objects must be finalized manually, which is why
 * its query() shim goes through db.all/get/run (those finalize internally)
 * instead of holding prepared statements.
 */
function normalise(db, name) {
  const wasm = name === 'node-sqlite3-wasm';

  // Rollback journal, never WAL.
  //
  // The whole point of the driver chain is that a database written by one
  // runtime can be opened by another (laptop → panel → Termux). node-sqlite3-wasm
  // cannot open a WAL-mode database file it did not create, so a WAL session
  // written by node:sqlite/better-sqlite3 fails on the next host with
  // "unable to open database file". DELETE costs a little write speed on a
  // store that writes a handful of rows per message, and removes that trap.
  try {
    db.exec('PRAGMA journal_mode = DELETE');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA busy_timeout = 5000');
  } catch { /* :memory: or read-only */ }

  if (wasm) {
    try {
      db.exec('PRAGMA foreign_keys = ON');
    } catch { /* nothing to do */ }
  }

  if (typeof db.query !== 'function') {
    db.query = (sql) => {
      if (wasm) {
        // db.all/get/run prepare + finalize internally (the wasm statements
        // leak otherwise). Bind values: one arg is the value/array/record,
        // several args are positional parameters.
        const bind = (args) => (args.length === 0 ? undefined : args.length === 1 ? args[0] : args);
        return {
          all: (...a) => db.all(sql, bind(a)),
          get: (...a) => db.get(sql, bind(a)),
          run: (...a) => db.run(sql, bind(a)),
        };
      }
      const stmt = db.prepare(sql);
      return {
        all: (...a) => stmt.all(...a),
        get: (...a) => stmt.get(...a),
        run: (...a) => stmt.run(...a),
      };
    };
  }

  if (typeof db.transaction !== 'function') {
    let depth = 0;
    db.transaction = (fn) => {
      return (...args) => {
        const nested = depth > 0;
        const savepoint = `saza_sp_${depth}`;
        depth++;
        try {
          db.exec(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN');
          const out = fn(...args);
          db.exec(nested ? `RELEASE ${savepoint}` : 'COMMIT');
          return out;
        } catch (err) {
          try {
            db.exec(nested ? `ROLLBACK TO ${savepoint}` : 'ROLLBACK');
          } catch { /* transaction already gone */ }
          throw err;
        } finally {
          depth--;
        }
      };
    };
  }

  if (typeof db.pragma !== 'function') {
    db.pragma = (stmt) => {
      const sql = String(stmt).trim();
      const isRead = /^[A-Za-z_]+\s*($|\()/.test(sql) && !/=/i.test(sql);
      if (isRead) {
        const row = db.query(`PRAGMA ${sql}`).get();
        return row ? Object.values(row)[0] : undefined;
      }
      db.exec(`PRAGMA ${sql}`);
      return undefined;
    };
  }

  return db;
}

/** True when the file header says the database is in WAL mode (private copy: /n * lib/lockfile.js exports the same check for the doctor --fix path). */
function looksLikeWAL(file) {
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

export function getDB(dbPath) {
  if (!fs.existsSync(path.dirname(dbPath))) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  let db;
  try {
    db = driver.name === 'bun:sqlite'
      ? new driver.Database(dbPath, { create: true })
      : new driver.Database(dbPath);
  } catch (err) {
    // The common cross-machine failure: this file was written in WAL mode by
    // another runtime and this driver cannot open it. Say exactly that.
    if (looksLikeWAL(dbPath)) {
      throw new Error(
        `${dbPath} is a WAL-mode database and ${driver.name} cannot open it. ` +
          'Run `npm run doctor -- --fix` to convert it (needs any working driver), ' +
          'or delete the file and log in again.',
      );
    }
    throw err;
  }

  return normalise(db, driver.name);
}

export const sqliteIsBun = isBun;
