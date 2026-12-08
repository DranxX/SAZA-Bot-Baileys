// By DranxX Creative
import config, { normalizeStatus, saveConfig } from '../lib/config.js';
import { isSelfGroup, setSelfGroup } from '../lib/selfGroup.js';

const INFO = { public: 'group & chat pribadi', ponly: 'hanya chat pribadi', gonly: 'hanya grup', self: 'hanya owner' };

const STATUS_MODES = ['public', 'ponly', 'pconly', 'gonly', 'gconly', 'self', 'selfonly'];

// parseSetArgs tokenises `.set ...`. Flags accept any number of leading dashes:
// `--gc`, `-gc`, and bare `gc` mean the same thing, because the double-dash form
// is what people type for abbreviations.
export function parseSetArgs(raw) {
  const out = { mode: '', group: false, on: null };
  for (const token of String(raw || '').trim().toLowerCase().split(/\s+/)) {
    const t = token.replace(/^-+/, '');
    if (!t) continue;
    if (t === 'gc' || t === 'grup' || t === 'group') out.group = true;
    else if (['on', 'enable', 'enabled', '1'].includes(t)) out.on = true;
    else if (['off', 'disable', 'disabled', '0'].includes(t)) out.on = false;
    else if (out.mode) return null;
    else out.mode = t;
  }
  return out;
}

function usage(prefix) {
  return [
    '⚙️ *Mode bot*',
    '',
    'Status global:',
    `▸ ${prefix}set public — grup & chat pribadi`,
    `▸ ${prefix}set ponly — chat pribadi saja`,
    `▸ ${prefix}set gonly — grup saja`,
    `▸ ${prefix}set self — owner & bot saja`,
    '',
    'Per-grup (jalankan di dalam grup):',
    `▸ ${prefix}set self --gc — toggle self khusus grup ini`,
    `▸ ${prefix}set self --gc on|off — eksplisit`,
    `▸ ${prefix}set public --gc — lepas lagi, grup ini kembali public`,
    '',
    'Flag boleh pakai satu atau dua strip: --gc, -gc, gc.',
  ].join('\n');
}

export default {
  command: ['set'],
  description: 'Ganti mode bot: public, ponly, gonly, self',
  category: 'owner',
  handler: async (message, { q, isOwner, prefix }) => {
    if (!isOwner) return;
    const req = parseSetArgs(q);
    if (!req) return message.reply(`Format tidak dikenal.\n${usage(prefix)}`);

    // Per-group self mode: only the owner may use commands in THIS group. Keyed
    // on the full group JID, so other groups are unaffected.
    if (req.group) {
      if (!message.isGroup) return message.reply('Mode self per-grup hanya bisa diset dari dalam grup.');
      if (req.mode && !['self', 'public'].includes(req.mode)) {
        return message.reply(`Per-grup hanya untuk self atau public.\n${usage(prefix)}`);
      }
      let on;
      if (req.mode === 'public') on = false;
      else if (req.on !== null) on = req.on;
      else on = !isSelfGroup(message.chat);
      setSelfGroup(message.chat, on);
      const state = on
        ? 'Self mode grup ini: ON — hanya owner (dan bot) yang bisa pakai command di grup ini'
        : 'Self mode grup ini: OFF — semua anggota grup bisa pakai bot';
      return message.reply(req.mode === 'public' ? `${state}\n(bot tetap \`${config.status}\`)` : state);
    }

    if (!req.mode) return message.reply(usage(prefix));
    if (!STATUS_MODES.includes(req.mode)) {
      return message.reply(`Status tidak dikenal.\n${usage(prefix)}`);
    }
    const ns = normalizeStatus(req.mode);
    if (ns === config.status) return message.reply(`Status sudah "${ns}" (${INFO[ns]}).`);
    config.status = ns;
    saveConfig(config);
    await message.reply(`Status diubah ke "${ns}" (${INFO[ns]}).`);
  }
};
