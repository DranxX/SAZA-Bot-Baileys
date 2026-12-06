// By DranxX Creative
import config, { normalizeStatus, saveConfig } from '../lib/config.js';
import { isSelfGroup, setSelfGroup } from '../lib/selfGroup.js';

const INFO = { public: 'group & chat pribadi', ponly: 'hanya chat pribadi', gonly: 'hanya grup', self: 'hanya owner' };

export default {
  command: ['set'],
  description: 'Ganti mode bot: public, ponly, gonly, self',
  category: 'owner',
  handler: async (message, { q, isOwner, prefix }) => {
    if (!isOwner) return;
    const s = (q || '').trim().toLowerCase();

    // .set self -gc [on|off] — per-group self mode: only the owner may use
    // commands in THIS group. Keyed on the full group JID, so other groups are
    // unaffected. Bare form toggles.
    if (s === 'self -gc' || s === 'self -gc on' || s === 'self -gc off') {
      if (!message.isGroup) return message.reply('Per-group self mode hanya bisa diset dari dalam grup.');
      let on = true;
      if (s === 'self -gc') on = !isSelfGroup(message.chat);
      else if (s === 'self -gc off') on = false;
      setSelfGroup(message.chat, on);
      return message.reply(
        on
          ? 'Self mode grup ini: ON — hanya owner (dan bot) yang bisa pakai command di grup ini'
          : 'Self mode grup ini: OFF — semua anggota grup bisa pakai bot',
      );
    }

    if (!s) return message.reply(`Masukkan status.\nContoh: ${prefix}set public\n\nPilihan: public, ponly, gonly, self`);
    const ns = normalizeStatus(s);
    if (ns === 'public' && s !== 'public') return message.reply('Status tidak valid. Pilih: public, ponly, gonly, self.');
    if (ns === config.status) return message.reply(`Status sudah "${ns}" (${INFO[ns]}).`);
    config.status = ns;
    saveConfig(config);
    await message.reply(`Status diubah ke "${ns}" (${INFO[ns]}).`);
  }
};
