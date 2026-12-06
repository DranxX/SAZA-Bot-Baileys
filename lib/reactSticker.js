// By DranxX Creative
/**
 * The owner's react stickers: up to 20 serialized StickerMessage descriptors
 * that `.rstc` re-sends as sticker-annotation reactions. WhatsApp stacks
 * several annotations on one message, which is how the "many stickers on one
 * message" look is produced.
 *
 * Only the descriptor is stored (URL, direct path, media key, hashes, audio
 * pointer, Lottie mediaDomainInfo) — never the sticker bytes. Persisted as
 * base64 JSON so the set survives restarts and plugin hot-reloads.
 */
import fs from 'node:fs';
import path from 'node:path';
import { proto } from 'baileys';

const FILE = path.join(process.cwd(), 'db', 'sticker', 'react-stickers.json');

/** Cap on the stored set. Sends are explicit, so the cap only bounds storage. */
export const MAX_REACT_STICKERS = 20;

/** Pulls the StickerMessage out of a plain, Lottie or audio-sticker wrapper. */
export function stickerFrom(message) {
  if (!message) return null;
  if (message.stickerMessage) return message.stickerMessage;
  if (message.lottieStickerMessage?.message?.stickerMessage) {
    return message.lottieStickerMessage.message.stickerMessage;
  }
  if (message.audioStickerMessage?.message?.stickerMessage) {
    return message.audioStickerMessage.message.stickerMessage;
  }
  return null;
}

function readFile() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    // The first release stored a single `sticker` field; migrate on read.
    const stickers = Array.isArray(raw?.stickers) ? raw.stickers : raw?.sticker ? [raw.sticker] : [];
    return { savedAt: raw?.savedAt || 0, stickers };
  } catch {
    return { savedAt: 0, stickers: [] };
  }
}

function writeFile(set) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ savedAt: Date.now(), stickers: set.stickers }));
  } catch (err) {
    console.error('[rstc] save failed:', err.message);
  }
}

function encodeSticker(sticker) {
  try {
    const bytes = proto.Message.StickerMessage.encode(sticker).finish();
    return bytes?.length ? Buffer.from(bytes).toString('base64') : null;
  } catch {
    return null;
  }
}

/** Loads every saved StickerMessage, oldest first. */
export function loadStickers() {
  const out = [];
  for (const encoded of readFile().stickers) {
    try {
      out.push(proto.Message.StickerMessage.decode(Buffer.from(encoded, 'base64')));
    } catch {
      continue;
    }
  }
  return out;
}

/** Replaces the whole set with the sticker carried by one message. */
export function saveSticker(message) {
  const sticker = stickerFrom(message);
  const encoded = sticker ? encodeSticker(sticker) : null;
  if (!encoded) return { ok: false, count: loadStickers().length, isLottie: false };
  writeFile({ savedAt: Date.now(), stickers: [encoded] });
  return { ok: true, count: 1, isLottie: !!sticker?.isLottie };
}

/** Appends one sticker; when the set is full the oldest entry is dropped. */
export function addSticker(message) {
  const sticker = stickerFrom(message);
  const encoded = sticker ? encodeSticker(sticker) : null;
  if (!encoded) return { ok: false, count: loadStickers().length, isLottie: false };
  const set = readFile();
  set.stickers.push(encoded);
  while (set.stickers.length > MAX_REACT_STICKERS) set.stickers.shift();
  writeFile(set);
  return { ok: true, count: set.stickers.length, isLottie: !!sticker?.isLottie };
}

/** Number of stickers currently stored. */
export function stickerCount() {
  return readFile().stickers.length;
}

/** Removes the whole set. */
export function clearStickers() {
  writeFile({ savedAt: Date.now(), stickers: [] });
}
