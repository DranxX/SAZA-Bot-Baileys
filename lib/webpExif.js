// By DranxX Creative
/**
 * WhatsApp sound stickers carry the audio hash inside the sticker itself.
 *
 * A sound sticker is two encrypted attachments linked by protobuf field 134
 * (`audioStickerMessage`), and the only thing telling the receiver which audio
 * belongs to the sticker is a `0x5741` ("WA") EXIF entry in the WebP holding
 * `{"sound-sha256": "<base64 sha256 of the ogg>"}`. Without that entry the phone
 * shows the sticker and refuses the sound ("tidak dapat memutar audio").
 *
 * This module builds the entry (big-endian TIFF/EXIF) and does the RIFF surgery
 * to attach it, including the VP8X EXIF flag.
 */
import crypto from 'node:crypto';

/** WhatsApp's private TIFF tag: "WA" as big-endian 0x5741. */
export const WA_EXIF_TAG = 0x5741;

/** base64 SHA-256 of the plaintext audio, which is what the client compares. */
export function soundHash(audio) {
  return crypto.createHash('sha256').update(audio).digest('base64');
}

/**
 * TIFF/EXIF payload carrying the sound hash:
 *   "MM" 0x2a, offset 8 -> IFD0 (1 entry) -> tag 0x5741, type UNDEFINED,
 *   value offset 26, next IFD 0, then the JSON bytes.
 */
export function buildWASoundExif(audio) {
  const json = Buffer.from(JSON.stringify({ 'sound-sha256': soundHash(audio) }), 'utf8');
  const valueOffset = 26;
  const out = Buffer.alloc(valueOffset + json.length);
  out.write('MM', 0, 'ascii');
  out.writeUInt16BE(0x002a, 2);
  out.writeUInt32BE(8, 4);
  out.writeUInt16BE(1, 8);
  out.writeUInt16BE(WA_EXIF_TAG, 10);
  out.writeUInt16BE(7, 12); // UNDEFINED
  out.writeUInt32BE(json.length, 14);
  out.writeUInt32BE(valueOffset, 18);
  out.writeUInt32BE(0, 22);
  json.copy(out, valueOffset);
  return out;
}

/** Reads the sound metadata back out of an EXIF payload (tests, inspector). */
export function parseWASoundExif(exif) {
  if (!exif || exif.length < 8 || exif.toString('ascii', 0, 2) !== 'MM') return null;
  const first = exif.readUInt32BE(4);
  if (first + 2 > exif.length) return null;
  const count = exif.readUInt16BE(first);
  for (let i = 0; i < count; i++) {
    const start = first + 2 + i * 12;
    if (start + 12 > exif.length) return null;
    if (exif.readUInt16BE(start) !== WA_EXIF_TAG) continue;
    const size = exif.readUInt32BE(start + 4);
    const offset = exif.readUInt32BE(start + 8);
    if (offset + size > exif.length) return null;
    try {
      return JSON.parse(exif.toString('utf8', offset, offset + size));
    } catch {
      return null;
    }
  }
  return null;
}

/** Splits RIFF body into chunks, dropping any fourcc we are replacing. */
function rewriteBody(body, keep) {
  const out = [];
  for (let offset = 0; offset + 8 <= body.length; ) {
    const id = body.toString('ascii', offset, offset + 4);
    const size = body.readUInt32LE(offset + 4);
    const end = offset + 8 + size;
    if (size < 0 || end > body.length) break;
    const padded = size % 2 === 1 && end < body.length ? end + 1 : end;
    if (keep(id)) out.push(body.subarray(offset, padded));
    offset = padded;
  }
  return Buffer.concat(out);
}

/**
 * Attaches (or replaces) the WA EXIF chunk so the client knows which audio
 * belongs to this sticker.
 */
export function attachSoundMetadata(webp, audio) {
  if (!Buffer.isBuffer(webp) || webp.length < 12) throw new Error('not a WebP file');
  if (webp.toString('ascii', 0, 4) !== 'RIFF' || webp.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('not a WebP file');
  }
  if (!audio || audio.length === 0) throw new Error('no audio to describe');

  const exif = buildWASoundExif(audio);
  const chunk = Buffer.alloc(8 + exif.length + (exif.length % 2));
  chunk.write('EXIF', 0, 'ascii');
  chunk.writeUInt32LE(exif.length, 4);
  exif.copy(chunk, 8);

  let body = rewriteBody(webp.subarray(12), (id) => id !== 'EXIF');
  // VP8X flags live at byte 8 of that chunk (byte 20 of the file); bit 3 = EXIF.
  if (body.length >= 18 && body.toString('ascii', 0, 4) === 'VP8X') {
    body = Buffer.from(body);
    body[8] |= 0x08;
  }

  const out = Buffer.alloc(12 + body.length + chunk.length);
  out.write('RIFF', 0, 'ascii');
  out.writeUInt32LE(out.length - 8, 4);
  out.write('WEBP', 8, 'ascii');
  body.copy(out, 12);
  chunk.copy(out, 12 + body.length);
  return out;
}

/** True when the WebP already carries a WA sound entry (diagnostics). */
export function hasSoundMetadata(webp) {
  try {
    const body = webp.subarray(12);
    for (let offset = 0; offset + 8 <= body.length; ) {
      const id = body.toString('ascii', offset, offset + 4);
      const size = body.readUInt32LE(offset + 4);
      if (id === 'EXIF') {
        const meta = parseWASoundExif(body.subarray(offset + 8, offset + 8 + size));
        return !!meta?.['sound-sha256'];
      }
      offset += 8 + size + (size % 2);
    }
  } catch {
    return false;
  }
  return false;
}
