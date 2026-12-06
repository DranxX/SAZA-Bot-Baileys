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
 * At most 10 blocks are rendered — a 20-item album would be too large — but the
 * whole bundle is cached on disk, so `.runraw` still replays it all, even after
 * a restart.
 */
import { buildRawBundle } from '../lib/rawBundle.js';
import { lookupAnnotations } from '../lib/associatedCache.js';
import { rememberRawDump } from '../lib/rawDump.js';
import { payloadToJson } from '../lib/rawJson.js';
import { AIRich } from '../lib/messageBuilder.js';
import { logTag } from '../lib/logger.js';
import { generateMessageID } from '../lib/ids.js';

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
    const hidden = bundle.length - shown.length;

    // Rich message with one code block per payload — the same shape Drx-Bot and
    // SAZA-Bot-Go print. A plain text body wrapped the JSON in ``` fences that
    // WhatsApp renders as literal backticks on some clients, and the quoted
    // copy of a long text body is truncated, which is what made `.runraw` fail
    // when it fell back to parsing the reply.
    const rich = new AIRich(sock);
    for (const payload of shown) {
      rich.addCode('json', payloadToJson(payload.message));
    }
    if (hidden > 0) {
      rich.addText(
        `_${hidden} payload lagi (pasangan/album) ikut tersimpan — ${prefix}runraw mengirim semuanya._`,
      );
    }

    // We choose the stanza ID: the dump is cached under it, so a reply to this
    // message finds the bundle even after a restart. Waiting for the builder to
    // hand an ID back is what left the cache keyed to nothing.
    const dumpID = generateMessageID();
    const sent = await rich.send(message.chat, { quoted: message, messageId: dumpID });
    rememberRawDump(dumpID, bundle);
    logTag('RAWMSG', `dumped ${bundle.length} payload(s) root=${rootIDResolved} chat=${message.chat}`);
    return undefined;
  },
};
