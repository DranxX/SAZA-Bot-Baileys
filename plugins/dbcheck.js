// By DranxX Creative
/**
 * `.dbcheck` — owner-only health report for the databases this bot keeps.
 *
 * Files are discovered from disk (every .db under db/), so the report stays
 * correct when a feature adds or drops a store, and every query is a fixed
 * PRAGMA/SELECT: a table name only ever reaches the SQL text quoted as an
 * identifier.
 *
 * The driver line matters on a panel: it tells you which of the four SQLite
 * backends actually answered, which is the first thing to know when a host
 * behaves differently from your laptop.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getDB, sqliteDriver, sqliteFallbackReasons, sqliteIsBun } from '../lib/sqlite.js';

const MAX_FILES = 12;

/** Wraps a table name in double quotes, doubling any quote inside it. */
function quoteIdentifier(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function humanBytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

function humanCount(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Every .db file under root, largest first. Missing root is not an error. */
export function listDatabases(root = 'db') {
  const out = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.toLowerCase().endsWith('.db')) {
        let size = 0;
        try {
          size = fs.statSync(full).size;
        } catch {
          size = 0;
        }
        out.push({ file: full, size });
      }
    }
  };
  walk(root);
  return out.sort((a, b) => (a.size !== b.size ? b.size - a.size : a.file.localeCompare(b.file)));
}

/** Opens one database and reads size, tables, rows, journal mode, integrity. */
export function inspectDatabase(file) {
  const report = { path: file.split(path.sep).join('/'), size: 0, tables: 0, rows: 0, journal: '', integrity: '', error: '' };
  try {
    report.size = fs.statSync(file).size;
  } catch {
    report.size = 0;
  }

  let db;
  try {
    db = getDB(file);
  } catch (err) {
    report.error = 'gagal dibuka';
    return report;
  }

  try {
    const journal = db.query('PRAGMA journal_mode').get();
    report.journal = String(Object.values(journal || {})[0] || '').toLowerCase();
  } catch {
    report.error = 'gagal dibuka (terkunci?)';
    return report;
  }

  try {
    const check = db.query('PRAGMA quick_check').get();
    report.integrity = String(Object.values(check || {})[0] || '').toLowerCase();
  } catch {
    report.integrity = 'tidak diketahui';
  }

  let tables = [];
  try {
    tables = db
      .query("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((row) => row.name)
      .filter((name) => name && !String(name).startsWith('sqlite_'));
  } catch {
    report.error = 'gagal baca tabel';
    return report;
  }

  report.tables = tables.length;
  for (const name of tables) {
    try {
      const row = db.query(`SELECT COUNT(*) AS n FROM ${quoteIdentifier(name)}`).get();
      report.rows += Number(row?.n ?? 0);
    } catch {
      // A table that cannot be counted is already reported by quick_check.
    }
  }
  return report;
}

/** Renders the report shown by the command. `now` is injectable for tests. */
export function buildDbCheckReport({ root = 'db', now = new Date() } = {}) {
  const files = listDatabases(root);
  const reports = files.map((entry) => inspectDatabase(entry.file));

  const broken = reports.filter((r) => !r.error && r.integrity !== 'ok').map((r) => r.path);
  const unreadable = reports.filter((r) => r.error).map((r) => r.path);
  const totalSize = reports.reduce((sum, r) => sum + r.size, 0);
  const totalRows = reports.reduce((sum, r) => sum + r.rows, 0);

  const lines = ['📦 *DBCheck*', ''];
  if (reports.length === 0) {
    lines.push('Belum ada file database di `db/` — normal untuk bot yang baru jalan.', '');
  } else {
    lines.push('🗄️ *Database*');
    for (const r of reports.slice(0, MAX_FILES)) {
      lines.push(
        r.error
          ? `• \`${r.path}\` — ${humanBytes(r.size)} · ${r.error}`
          : `• \`${r.path}\` — ${humanBytes(r.size)} · ${r.tables} tabel · ${humanCount(r.rows)} baris · ${r.journal}`,
      );
    }
    if (reports.length > MAX_FILES) lines.push(`…dan ${reports.length - MAX_FILES} file lain`);
    lines.push(
      '',
      `Total: ${reports.length} file · ${humanBytes(totalSize)} · ${humanCount(totalRows)} baris`,
      `Integritas: ${integrityLine(reports.length, broken, unreadable)}`,
      '',
    );
  }

  const fallbacks = sqliteFallbackReasons();
  const runtime = sqliteIsBun ? `bun ${typeof Bun !== 'undefined' ? Bun.version : ''}` : `node ${process.version}`;
  lines.push(
    '🖥️ *Runtime*',
    `• sqlite: ${sqliteDriver()} · ${runtime.trim()}`,
    `• uptime: ${formatUptime(process.uptime())} · rss: ${humanBytes(process.memoryUsage().rss)}`,
  );
  if (fallbacks.length > 0) {
    lines.push(`• driver dilewati: ${fallbacks.length} (jalankan \`npm run doctor\` untuk detail)`);
  }
  lines.push(`• waktu server: ${formatTime(now)} WIB`);
  return lines.join('\n');
}

function integrityLine(total, broken, unreadable) {
  if (broken.length === 0 && unreadable.length === 0) return `ok (${total} file)`;
  if (broken.length > 0) return `⚠️ ${broken.length} file rusak: ${broken.join(', ')}`;
  return `⚠️ ${unreadable.length} file tak terbaca: ${unreadable.join(', ')}`;
}

function formatUptime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (d > 0) return `${d}h ${h}j`;
  if (h > 0) return `${h}j ${m}m`;
  return `${m}m ${total % 60}s`;
}

function formatTime(now) {
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return `${wib.toISOString().slice(0, 19).replace('T', ' ')}`;
}

export default {
  command: ['dbcheck'],
  aliases: ['dbstatus', 'dbsize'],
  description: 'Owner: status database (ukuran, tabel, baris, integritas)',
  usage: '{p}dbcheck',
  category: 'owner',
  parallel: true,
  handler: async (message, { isOwner }) => {
    if (!isOwner) return message.reply('Command ini khusus owner.');
    return message.reply(buildDbCheckReport());
  },
};
