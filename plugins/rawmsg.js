// By DranxX Creative
/**
 * `.rawmsg` — owner-only payload inspector.
 *
 * Reply to any message and it dumps that message's logical payload: the root
 * message plus every associated child captured on arrival (live-photo video, HD
 * copy, album items), one JSON block each. Sticker annotations stacked on the
 * message are listed too.
 *
 * The quoted copy WhatsApp hands back is normalized (text collapses to
 * `conversation`, media descriptors lose their URL, sound-sticker audio is
 * stripped), so the arrival snapshot from the media cache is preferred and the
 * quoted copy is only a fallback.
 *
 * At most 10 blocks are rendered — a 20-item album would be rejected by
 * WhatsApp — but the whole bundle is cached, so `.runraw` still replays it all.
 */
import { buildRawBundle } from '../lib/rawBundle.js';
import { lookupAnnotations } from '../lib/associatedCache.js';
import { rememberRawDump } from '../lib/rawDump.js';
import { payloadToJson } from '../lib/rawJson.js';
import { logTag } from '../lib/logger.js';

// WhatsApp caps text bodies around 64 KiB; leave headroom for the note.
const MAX_CHARS = 50000;
const MAX_BLOCKS = 10;

export default {
  command: ['rawmsg'],
  aliases: ['debugmsg', 'dbgmsg', 'rawsmg'],
  description: 'Owner: dump payload JSON mentah pesan yang di-reply + pasangannya (album/live photo)',
  usage:
    '{p}rawmsg\n\nReply pesan inceran lalu ketik {p}rawmsg. Output-nya bisa di-reply dengan {p}runraw untuk mengirim ulang.',
  category: 'owner',
  parallel: true,
  handler: async (message, { sock, isOwner, prefix }) => {
    if (!isOwner) return message.reply('Command ini khusus owner.');
    const quotedID = message.quoted?.key?.id;
    if (!quotedID) return message.reply('Tidak ada pesan yang di-reply — reply pesan inceran dulu.');

    const { payloads, rootID } = buildRawBundle(quotedID);
    const bundle =
      payloads.length > 0
        ? [...payloads]
        : message.quoted?.message
          ? [{ id: quotedID, message: message.quoted.message, index: -1 }]
          : [];
    if (bundle.length === 0) return message.reply('Pesan itu tidak punya payload yang bisa di-dump.');

    const rootIDResolved = rootID || quotedID;
    for (const annotation of lookupAnnotations(rootIDResolved)) {
      bundle.push({ id: '', message: annotation, index: -1 });
    }

    const shown = bundle.slice(0, MAX_BLOCKS);
    const blocks = shown.map((payload) => '```json\n' + payloadToJson(payload.message) + '\n```');
    const hidden = bundle.length - shown.length;
    if (hidden > 0) {
      blocks.push(
        `_${hidden} payload lagi (pasangan/album) ikut tersimpan — ${prefix}runraw mengirim semuanya._`,
      );
    }
    let text = blocks.join('\n');
    if (text.length > MAX_CHARS) {
      text = `${text.slice(0, MAX_CHARS)}\n... (dipotong, total ${text.length} karakter)`;
    }

    const sent = await sock.sendMessage(message.chat, { text }, { quoted: message });
    if (sent?.key?.id) {
      // Keep the exact protos and their IDs so .runraw replays the bundle
      // instead of parsing WhatsApp's normalized quoted copy.
      rememberRawDump(sent.key.id, bundle);
    }
    logTag('RAWMSG', `dumped ${bundle.length} payload(s) root=${rootIDResolved} chat=${message.chat}`);
    return undefined;
  },
};
