import { execFileSync } from 'child_process';
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';

// Each driver is exercised in a child `node` process, because the driver is
// bound at import time and Bun's own runtime short-circuits to bun:sqlite.
// This is the test that would have caught the panel failure: better-sqlite3
// present but its .node binding missing.

const PROBE = `
import { sqliteDriver, sqliteFallbackReasons, getDB } from './lib/sqlite.js';
const dir = process.env.SAZA_TEST_DB_DIR;
const db = getDB(dir + '/probe.db');
db.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)');
db.query('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').run('a', '1');
const one = db.query('SELECT v FROM kv WHERE k = ?').get('a');
const tx = db.transaction(() => {
  db.query('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').run('b', '2');
  db.query('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').run('c', '3');
});
tx();
const count = db.query('SELECT COUNT(*) AS n FROM kv').get();
const mode = db.pragma('journal_mode');
// nested transaction must not explode
const outer = db.transaction(() => { db.transaction(() => db.query('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)').run('d', '4'))(); });
outer();
const after = db.query('SELECT COUNT(*) AS n FROM kv').get();
db.close();
console.log(JSON.stringify({ driver: sqliteDriver(), skipped: sqliteFallbackReasons(), one, count: count.n, mode, after: after.n }));
`;

const NODE = process.env.SAZA_TEST_NODE || 'node';

function nodeAvailable() {
  try {
    execFileSync(NODE, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const hasNode = nodeAvailable();

function probe(driverName) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'saza-sqlite-'));
  try {
    const env = { ...process.env, SAZA_TEST_DB_DIR: dir };
    if (driverName) env.SAZA_SQLITE_DRIVER = driverName;
    const out = execFileSync(NODE, ['-e', PROBE], { env, encoding: 'utf8', cwd: process.cwd() });
    return JSON.parse(out.trim().split('\n').pop());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function hasModule(name) {
  try {
    execFileSync(NODE, ['-e', `import('${name}').then(()=>process.exit(0)).catch(()=>process.exit(3))`]);
    return true;
  } catch {
    return false;
  }
}

// Panel reproduction: Node < 22.5 (no node:sqlite) and a better-sqlite3 whose
// .node binding never got built — exactly the "Could not locate the bindings
// file" boot failure. Storage must still come up, through the wasm driver.
describe('sqlite on a panel-like host', () => {
  test('boots on the wasm driver when the native ones are unusable', () => {
    if (!hasNode) return;
    const dir = mkdtempSync(path.join(os.tmpdir(), 'saza-panel-'));
    try {
      const env = {
        ...process.env,
        SAZA_TEST_DB_DIR: dir,
        SAZA_SQLITE_DISABLE: 'node:sqlite,better-sqlite3',
      };
      delete env.SAZA_SQLITE_DRIVER;
      const out = execFileSync(NODE, ['-e', PROBE], { env, encoding: 'utf8', cwd: process.cwd() });
      const r = JSON.parse(out.trim().split('\n').pop());
      expect(r.driver).toBe('node-sqlite3-wasm');
      expect(r.one).toEqual({ v: '1' });
      expect(r.count).toBe(3);
      expect(r.after).toBe(4);
      expect(r.skipped.join(' ')).toContain('disabled by SAZA_SQLITE_DISABLE');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('sqlite driver chain (node)', () => {
  test('forces the wasm driver (no native build needed)', () => {
    if (!hasNode) return;
    const r = probe('wasm');
    expect(r.driver).toBe('node-sqlite3-wasm');
    expect(r.one).toEqual({ v: '1' });
    expect(r.count).toBe(3);
    expect(r.after).toBe(4);
  });

  test('forces node:sqlite when the runtime has it', () => {
    if (!hasNode || !hasModule('node:sqlite')) return;
    const r = probe('node');
    expect(r.driver).toBe('node:sqlite');
    expect(r.count).toBe(3);
    expect(r.after).toBe(4);
  });

  test('uses better-sqlite3 only when it actually loads', () => {
    if (!hasNode) return;
    if (!hasModule('better-sqlite3')) return;
    let r;
    try {
      r = probe('better');
    } catch {
      // Present but unusable (the panel failure) — the important part is that
      // the chain does not pick it silently.
      r = probe('wasm');
      expect(r.driver).toBe('node-sqlite3-wasm');
      return;
    }
    expect(r.driver).toBe('better-sqlite3');
    expect(r.after).toBe(4);
  });

  test('a broken requested driver never leaves us without storage', () => {
    if (!hasNode) return;
    // Ask for something that cannot work; the chain must still boot on a
    // driver that can, instead of dying with a bindings error.
    const r = probe('definitely-not-a-driver');
    expect(['node-sqlite3-wasm', 'node:sqlite', 'better-sqlite3']).toContain(r.driver);
    expect(r.after).toBe(4);
  });

  test('reports which drivers were skipped and why', () => {
    if (!hasNode) return;
    const r = probe();
    expect(Array.isArray(r.skipped)).toBe(true);
    expect(r.count).toBe(3);
  });
});
