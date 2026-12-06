// By DranxX Creative
/**
 * `.rstc` — react to a message with the owner's saved sticker(s), applied as
 * sticker annotations.
 *
 * Setting the sticker is explicit: `.rstc --set` arms a one-shot capture, the
 * bot asks for a sticker reply, and the next sticker the owner sends in that
 * chat joins the set. Without `--set` nothing is overwritten, so a casual
 * sticker in a group can never silently replace the reaction.
 *
 * Lottie (animated vector) stickers work: their media descriptor lives in
 * `StickerMessage.contextInfo.mediaDomainInfo`, which is preserved when the
 * annotation is built (see lib/stickerProto.js).
 */
import crypto from 'node:crypto';
import { logTag } from '../lib/logger.js';
import { armStickerCapture } from '../lib/rstcFlow.js';
import {
  MAX_REACT_STICKERS,
  addSticker,
  clearStickers,
  loadStickers,
  stickerFrom,
} from '../lib/reactSticker.js';
import { buildStickerAnnotation } from '../lib/stickerProto.js';
import { lookup as lookupMedia } from '../lib/mediaCache.js';
import { lookupRawDump } from '../lib/rawDump.js';
import { parsePayloads } from '../lib/rawJson.js';

/** Finds the sticker the owner replied to, best source first. */
function stickerSource(message) {
  const quotedID = message.quoted?.key?.id;
  if (quotedID) {
    for (const payload of lookupRawDump(quotedID)) {
      if (stickerFrom(payload.message)) return payload.message;
    }
    const cached = lookupMedia(quotedID);
    if (cached && stickerFrom(cached)) return cached;
  }
  if (stickerFrom(message.quoted?.message)) return message.quoted.message;
  for (const payload of parsePayloads(message.quoted?.text || '')) {
    if (stickerFrom(payload.message)) return payload.message;
  }
  return null;
}

/** Resolves a selector into sticker indices, or an error message. */
export function pickStickers(total, selector) {
  if (total <= 0) return { indices: [], error: 'Belum ada sticker react.' };
  const value = String(selector || '').trim().toLowerCase();
  if (value === '' || value === 'random') return { indices: [crypto.randomInt(total)] };
  if (value === 'all') return { indices: Array.from({ length: total }, (_v, i) => i) };
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < 1) {
    return {
      indices: [],
      error: `Pilih nomor 1-${total}, ketik all untuk semua, atau kosongkan untuk acak.`,
    };
  }
  if (n > total) {
    return { indices: [], error: `Sticker ${n} tidak ada — tersimpan ${total} sticker (1-${total}).` };
  }
  return { indices: [n - 1] };
}

export default {
  command: ['rstc'],
  aliases: ['reactsticker'],
  description: 'React pesan dengan sticker tersimpan (acak · nomor · all) · --set (owner)',
  usage:
    '{p}rstc — reply pesan → react dengan satu sticker acak\n' +
    '{p}rstc 3 — react pakai sticker nomor 3\n' +
    '{p}rstc all — react pakai semua sticker tersimpan (maks 20)\n' +
    '{p}rstc --plain — kirim sebagai sticker reply biasa, bukan annotation\n' +
    '{p}rstc add — owner: reply sticker/output rawmsg → tambahkan ke set\n' +
    '{p}rstc --set — owner: reply sticker untuk menyusun set (maks 20)\n' +
    '{p}rstc --reset — owner: hapus semua sticker tersimpan',
  category: 'utility',
  parallel: true,
  handler: async (message, { sock, isOwner, args }) => {
    const flags = args.map((a) => a.toLowerCase());

    if (flags.length === 1) {
      if (flags[0] === '--set') {
        if (!isOwner) {
          return message.reply(
            'Ganti sticker react khusus owner. Kamu tetap bisa memakai .rstc dengan reply ke pesan yang mau di-react.',
          );
        }
        armStickerCapture(
          message.senderPhone || String(message.sender || '').split(':')[0].split('@')[0],
        );
        return message.reply(
          `Reply ke pesan ini pakai sticker yang mau dipakai — boleh sticker Lottie atau audio. ` +
            `Kirim beberapa sticker sekaligus (maks ${MAX_REACT_STICKERS}) untuk react bertumpuk. Berlaku 5 menit.`,
        );
      }
      if (flags[0] === '--reset') {
        if (!isOwner) return message.reply('Hapus sticker react khusus owner.');
        clearStickers();
        return message.reply(`Sticker react dihapus. Susun ulang dengan .rstc --set (maks ${MAX_REACT_STICKERS}).`);
      }
      if (flags[0] === 'add') {
        if (!isOwner) return message.reply('Tambah sticker react khusus owner.');
        if (!message.quoted?.key?.id) {
          return message.reply('Reply sticker (atau output .rawmsg berisi sticker) lalu ketik .rstc add.');
        }
        const source = stickerSource(message);
        if (!source) {
          return message.reply('Pesan yang di-reply bukan sticker, atau payload sticker-nya nggak ketemu.');
        }
        const sticker = stickerFrom(source);
        const result = addSticker(source);
        if (!result.ok) return message.reply('Sticker itu tidak bisa dibaca.');
        const kind = sticker?.isLottie ? 'Sticker Lottie' : sticker?.audioMessage ? 'Sticker audio' : 'Sticker';
        logTag('RSTC', `add ${kind} count=${result.count}`);
        return message.reply(`✅ ${kind} ditambahkan ke set react (${result.count}/${MAX_REACT_STICKERS}).`);
      }
    }

    if (!message.quoted?.key?.id) {
      return message.reply('Reply pesan yang mau di-react dulu, lalu ketik .rstc. Untuk ganti sticker: .rstc --set');
    }

    const stickers = loadStickers();
    if (stickers.length === 0) {
      return message.reply(
        isOwner
          ? 'Belum ada sticker react. Ketik .rstc --set lalu reply pakai sticker.'
          : 'Owner belum memasang sticker react.',
      );
    }

    let plain = false;
    let selector = '';
    for (const arg of args) {
      if (arg.toLowerCase() === '--plain') {
        plain = true;
        continue;
      }
      selector = arg;
    }

    const { indices, error } = pickStickers(stickers.length, selector);
    if (error) return message.reply(error);

    const parent = {
      id: message.quoted.key.id,
      fromMe: message.quoted.key.fromMe,
      participant: message.quoted.participant,
    };

    let sent = 0;
    for (const [n, idx] of indices.entries()) {
      const sticker = stickers[idx];
      const payload = plain
        ? {
            stickerMessage: {
              ...sticker,
              contextInfo: { stanzaId: parent.id, participant: parent.participant || undefined },
            },
          }
        : buildStickerAnnotation(sticker, message.chat, parent);
      try {
        // A sticker annotation is a raw IMessage (messageContextInfo +
        // associatedChildMessage); sendMessage() would run it through the typed
        // content builder and reject it with "Invalid media type", so it is
        // relayed as-is.
        await sock.relayMessage(message.chat, payload, {});
        sent++;
      } catch (err) {
        logTag('RSTC', `send ${n + 1}/${indices.length} failed:`, err.message);
        if (sent === 0) return message.reply(`Gagal kirim react sticker: ${err.message}`);
        break;
      }
      // Spacing keeps the annotations from arriving out of order, which makes
      // WhatsApp render them in a different stack than the one stored.
      if (n < indices.length - 1) await new Promise((r) => setTimeout(r, 400));
    }

    if (sent === 0) {
      return message.reply('Sticker tersimpan rusak — ketik .rstc --set lalu kirim ulang sticker.');
    }
    logTag('RSTC', `done ${sent}/${indices.length} chat=${message.chat} parent=${parent.id} plain=${plain}`);
    return undefined;
  },
};
