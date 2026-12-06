// By DranxX Creative
/**
 * `.runraw` — reply to a `.rawmsg` dump (or any message holding JSON payloads)
 * and re-send the captured payload(s). Owner-only: this executes arbitrary
 * WhatsApp message protos.
 *
 * One logical message can span several wire messages (live photo = image +
 * associated video, HD upload = SD parent + HD child, album = container +
 * items). With no argument `.runraw` replays the whole bundle in order and
 * rewrites every `parentMessageKey` to the ID the parent was just sent with.
 *
 * Replaying media reuses the original `URL`/`directPath`/`mediaKey`; those are
 * pre-signed with an expiry (`oe=`), so a very old capture can fail to render
 * even though the payload is valid.
 */
import { generateMessageID } from '../lib/ids.js';
import { capBundle, enrichBundle } from '../lib/rawBundle.js';
import { lookupRawDump } from '../lib/rawDump.js';
import { parsePayloads } from '../lib/rawJson.js';
import { logTag } from '../lib/logger.js';

/** Refuses protocol messages: replaying one can revoke or edit a real message. */
function validateRunnable(payload) {
  if (payload?.protocolMessage) {
    return 'Payload protocolMessage ditolak — bisa revoke/edit pesan.';
  }
  return null;
}

/** Returns the wrapper level that carries the message association, or null. */
function associationHolder(payload) {
  let cur = payload;
  for (let depth = 0; depth < 6 && cur; depth++) {
    if (cur.messageContextInfo?.messageAssociation) return cur;
    cur =
      cur.ephemeralMessage?.message ||
      cur.viewOnceMessage?.message ||
      cur.viewOnceMessageV2?.message ||
      cur.viewOnceMessageV2Extension?.message ||
      cur.documentWithCaptionMessage?.message ||
      // Children of a live photo, HD upload or album can arrive inside this
      // wrapper; without it their association stayed on the original parent ID.
      cur.associatedChildMessage?.message;
  }
  return null;
}

/**
 * Points a child payload at the replayed copy of its parent and at the chat it
 * is being sent to. Payloads without an association, or whose parent is not
 * part of the bundle, are left untouched.
 */
function rewriteAssociation(payload, newIDs, chat) {
  const holder = associationHolder(payload);
  const assoc = holder?.messageContextInfo?.messageAssociation;
  const key = assoc?.parentMessageKey;
  if (!key?.id) return;
  const newID = newIDs.get(key.id);
  if (!newID) return;
  key.id = newID;
  key.remoteJid = chat;
  key.fromMe = true;
}

export default {
  command: ['runraw'],
  aliases: ['rerun'],
  description: 'Owner: reply output .rawmsg → jalankan ulang payload (termasuk pasangan album/live photo)',
  usage:
    '{p}runraw [nomor]\n\nReply output {p}rawmsg, lalu ketik {p}runraw untuk mengirim semua payload. ' +
    'Tambah nomor (mis. {p}runraw 2) untuk mengirim satu payload saja.',
  category: 'owner',
  parallel: true,
  handler: async (message, { sock, isOwner, q, prefix = "." }) => {
    if (!isOwner) return message.reply('Command ini khusus owner.');
    const quotedID = message.quoted?.key?.id;
    if (!quotedID) {
      return message.reply('Reply output .rawmsg (atau pesan berisi JSON payload), lalu ketik .runraw [nomor].');
    }

    let payloads = lookupRawDump(quotedID);
    if (payloads.length === 0) payloads = parsePayloads(message.quoted?.text || '');
    if (payloads.length === 0) {
      // Reaching here means the dump is not cached and the quoted copy holds no
      // complete JSON. Quoted copies are truncated by WhatsApp, so a huge payload
      // pasted from another chat cannot be trusted -- say which part failed.
      return message.reply(
        'Payload JSON nggak ketemu di pesan yang di-reply. Kalau pesannya dump lama (di luar cache) atau kutipannya terpotong, jalankan '
        + `${prefix}rawmsg` + ' lagi di pesan aslinya lalu reply hasil barunya.',
      );
    }

    // An explicit number keeps the simple behavior: send exactly that payload.
    const selector = String(q || '').trim();
    if (selector) {
      const index = Number.parseInt(selector, 10);
      if (!Number.isFinite(index) || index < 1 || index > payloads.length) {
        return message.reply(`Pilih payload 1-${payloads.length}.`);
      }
      const chosen = payloads[index - 1];
      const invalid = validateRunnable(chosen.message);
      if (invalid) return message.reply(invalid);
      try {
        // Raw payloads must be relayed: sendMessage() would rebuild the content
        // through the typed builder and reject a raw proto.
        await sock.relayMessage(message.chat, chosen.message, {});
      } catch (err) {
        return message.reply('Gagal jalankan payload: ' + err.message);
      }
      logTag('RUNRAW', `replayed ${index}/${payloads.length} chat=${message.chat}`);
      return undefined;
    }

    const bundle = capBundle(enrichBundle(payloads));
    // Validate everything first: a refused payload must not leave a half-sent
    // bundle in the chat.
    for (const [i, payload] of bundle.entries()) {
      const invalid = validateRunnable(payload.message);
      if (invalid) return message.reply(`Payload ${i + 1}/${bundle.length} ditolak: ${invalid}`);
    }

    const newIDs = new Map();
    for (const payload of bundle) {
      if (payload.id) newIDs.set(payload.id, generateMessageID());
    }

    for (const [i, payload] of bundle.entries()) {
      rewriteAssociation(payload.message, newIDs, message.chat);
      const options = payload.id ? { messageId: newIDs.get(payload.id) } : {};
      try {
        await sock.relayMessage(message.chat, payload.message, options);
      } catch (err) {
        return message.reply(`Payload ${i + 1}/${bundle.length} gagal: ${err.message}`);
      }
    }
    logTag('RUNRAW', `replayed bundle of ${bundle.length} payload(s) chat=${message.chat}`);
    return undefined;
  },
};
