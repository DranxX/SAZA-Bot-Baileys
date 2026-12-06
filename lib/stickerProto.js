// By DranxX Creative
/**
 * Proto-level helpers for the sticker features Baileys does not model:
 *
 * 1. Sound stickers. WhatsApp carries the audio in `StickerMessage.audioMessage`
 *    (field 26), which the bundled WAProto predates. Rather than fork the
 *    generated code, `StickerMessage.encode` is wrapped once to append that
 *    field when `audioMessage` is present. Every other encode path is
 *    untouched, and the wrapper is a no-op for stickers without audio.
 *
 * 2. Sticker annotations (a sticker used as a reaction). The association lives
 *    in the outer `messageContextInfo.messageAssociation` and the sticker
 *    itself in `associatedChildMessage` (field 91). Real annotations also carry
 *    a per-message 32-byte `messageSecret`; without it the server acks the send
 *    but WhatsApp clients do not stack the annotation.
 *
 * 3. Lottie stickers. A Lottie (animated-vector) sticker keeps its media
 *    descriptor in `StickerMessage.contextInfo.mediaDomainInfo`; the reply
 *    fields around it must be stripped, not the whole contextInfo, or the
 *    sticker arrives as an unrenderable blob.
 */
import { randomBytes } from 'node:crypto';
import { proto } from 'baileys';

const STICKER_AUDIO_FIELD = 26;
// (field << 3) | wire type 2 — precomputed so the hot path allocates nothing.
const STICKER_AUDIO_TAG = (STICKER_AUDIO_FIELD << 3) | 2;
const STICKER_ANNOTATION = 11; // MessageAssociation.AssociationType.STICKER_ANNOTATION

let patched = false;

/** Installs the field-26 encoder shim once per process. */
export function ensureStickerAudioField() {
  if (patched) return;
  const stickerType = proto.Message?.StickerMessage;
  const audioType = proto.Message?.AudioMessage;
  if (!stickerType?.encode || !audioType?.encode) return;
  const original = stickerType.encode;
  stickerType.encode = function encodeWithAudio(message, writer) {
    writer = original.call(this, message, writer);
    if (message?.audioMessage) {
      const child = writer.uint32(STICKER_AUDIO_TAG).fork();
      audioType.encode(message.audioMessage, child);
      child.ldelim();
    }
    return writer;
  };
  patched = true;
}

/**
 * Drops the reply context of a stored sticker while keeping the fields Lottie
 * and E2EE stickers need (`mediaDomainInfo`).
 */
export function sanitizeStickerContext(sticker) {
  const contextInfo = sticker?.contextInfo;
  if (!contextInfo) return sticker;
  if (!contextInfo.mediaDomainInfo) return { ...sticker, contextInfo: null };
  return {
    ...sticker,
    contextInfo: {
      ...contextInfo,
      stanzaId: null,
      participant: null,
      quotedMessage: null,
      mentionedJid: null,
    },
  };
}

/**
 * Wraps a sticker message into a sticker-annotation reaction aimed at
 * `quoted` ({ id, fromMe, participant }).
 */
export function buildStickerAnnotation(stickerMessage, chat, quoted) {
  const parentMessageKey = {
    remoteJid: chat,
    fromMe: !!quoted?.fromMe,
    id: quoted?.id,
  };
  if (quoted?.participant) parentMessageKey.participant = quoted.participant;
  return {
    messageContextInfo: {
      messageSecret: new Uint8Array(randomBytes(32)),
      messageAssociation: {
        associationType: STICKER_ANNOTATION,
        parentMessageKey,
      },
    },
    associatedChildMessage: { message: { stickerMessage: sanitizeStickerContext(stickerMessage) } },
  };
}
