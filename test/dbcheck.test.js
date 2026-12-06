// By DranxX Creative
/**
 * `.dbcheck` tests: a temp tree with real SQLite files, one unreadable, so the
 * summary lines are exercised instead of assumed.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDbCheckReport, inspectDatabase, listDatabases } from '../plugins/dbcheck.js';
import { getDB } from '../lib/sqlite.js';

const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saza-dbcheck-'));
  made.push(dir);
  return dir;
}

function makeDB(root, rel, rows) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = getDB(file);
  db.exec('CREATE TABLE IF NOT EXISTS sample (id INTEGER PRIMARY KEY, name TEXT)');
  for (let i = 0; i < rows; i++) db.query('INSERT INTO sample (name) VALUES (?)').run('x');
  return file;
}

describe('.dbcheck report', () => {
  test('lists every database with tables, rows and integrity', () => {
    const root = tempRoot();
    makeDB(root, 'session/session.db', 3);
    makeDB(root, 'media/descriptors.db', 5);

    const report = buildDbCheckReport({ root, now: new Date('2026-12-06T10:00:00Z') });

    expect(report).toContain('DBCheck');
    expect(report).toContain('session/session.db');
    expect(report).toContain('media/descriptors.db');
    expect(report).toContain('2 file');
    expect(report).toContain('Integritas: ok (2 file)');
    expect(report).toContain('8 baris'); // 3 + 5
    expect(report).toContain('tabel');
    expect(report).toContain('Runtime');
    expect(report).toContain('sqlite:');
    expect(report).toMatch(/waktu server: 2026-12-06 17:00:00 WIB/);
  });

  test('biggest file comes first', () => {
    const root = tempRoot();
    makeDB(root, 'small/small.db', 1);
    makeDB(root, 'big/big.db', 50);
    const files = listDatabases(root);
    expect(files[0].file).toContain('big.db');
  });

  test('an empty tree is explained, runtime still shown', () => {
    const root = path.join(tempRoot(), 'missing');
    const report = buildDbCheckReport({ root });
    expect(report).toContain('Belum ada file database');
    expect(report).toContain('Runtime');
  });

  test('a corrupt file is flagged instead of crashing', () => {
    const root = tempRoot();
    makeDB(root, 'ok/ok.db', 1);
    const broken = path.join(root, 'broken/broken.db');
    fs.mkdirSync(path.dirname(broken), { recursive: true });
    fs.writeFileSync(broken, 'SQLite format 3\u0000garbage');

    const report = buildDbCheckReport({ root });
    expect(report).toContain('broken/broken.db');
    expect(report).toContain('⚠️');
  });

  test('inspectDatabase reports a table count and row count', () => {
    const root = tempRoot();
    const file = makeDB(root, 'one/one.db', 4);
    const report = inspectDatabase(file);
    expect(report.tables).toBe(1);
    expect(report.rows).toBe(4);
    expect(report.error).toBe('');
    expect(report.journal.length).toBeGreaterThan(0);
  });
});
