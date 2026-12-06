// By DranxX Creative
/**
 * Per-group self mode. A group listed here only accepts commands from the
 * owner (or the bot itself); every other group is unaffected.
 *
 * Persisted as a tiny JSON map in `db/self/self-groups.json`. The file is read
 * once at import and rewritten synchronously on change — the write is rare
 * (an owner toggle) and keeping it sync removes any read-after-write race.
 */
import fs from 'node:fs';
import path from 'node:path';

const FILE = path.join(process.cwd(), 'db', 'self', 'self-groups.json');

/** @type {Record<string, number>} */
let groups = load();

function load() {
  try {
    const raw = fs.readFileSync(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function persist() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(groups, null, 2));
  } catch (err) {
    console.error('[selfGroup] persist failed:', err.message);
  }
}

/** Records or clears self mode for one group chat (full JID). */
export function setSelfGroup(chat, on) {
  if (!chat) return;
  if (on) groups[chat] = Date.now();
  else delete groups[chat];
  persist();
}

/** Reports whether the given chat (full JID) is in self mode. */
export function isSelfGroup(chat) {
  return !!chat && Object.prototype.hasOwnProperty.call(groups, chat);
}

/** Every group currently in self mode. */
export function listSelfGroups() {
  return Object.keys(groups);
}
