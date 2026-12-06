import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { downloadMedia, mediaKind, contentTypeOf, extractSticker, target, unwrapMessage } from '../lib/stickerOps.js';
import * as media from '../lib/mediaTools.js';

function ffmpegHere() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function makePng(size = 320) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'saza-sticker-'));
  const file = path.join(dir, 'in.png');
  try {
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `color=red:size=${size}x${size}`,
      '-frames:v', '1', file,
    ]);
    return { buffer: readFileSync(file), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

// Regression: Baileys v7's downloadMediaMessage(m, type) treats the second
// argument as the RETURN FORMAT. We used to pass the media kind ('image',
// 'video', ...), so it returned a stream; `stream.length` is undefined and every
// sticker command replied "Download media kosong — coba kirim ulang.".
describe('sticker media download', () => {
  test('asks baileys for a buffer, not for the media kind', async () => {
    const calls = [];
    const fake = async (target, format) => {
      calls.push({ target, format });
      return Buffer.from([0x52, 0x49, 0x46, 0x46]);
    };
    const msg = { imageMessage: { mimetype: 'image/png' } };
    const res = await downloadMedia(msg, { id: 'ABC' }, fake);

    expect(calls).toHaveLength(1);
    expect(calls[0].format).toBe('buffer');
    expect(calls[0].target.key).toEqual({ id: 'ABC' });
    expect(Buffer.isBuffer(res.data)).toBe(true);
    expect(res.data.length).toBe(4);
    expect(res.kind).toBe('image');
    expect(res.mimetype).toBe('image/png');
  });

  test('detects the media kind for every sticker input', async () => {
    const fake = async () => Buffer.from('x');
    for (const [key, kind] of [
      ['imageMessage', 'image'],
      ['videoMessage', 'video'],
      ['stickerMessage', 'sticker'],
      ['audioMessage', 'audio'],
    ]) {
      const res = await downloadMedia({ [key]: { mimetype: 'm/' + kind } }, {}, fake);
      expect(res.kind).toBe(kind);
      expect(res.mimetype).toBe('m/' + kind);
    }
  });

  test('still works if baileys hands back a stream', async () => {
    const fake = async () => Readable.from([Buffer.from('ab'), Buffer.from('cd')]);
    const res = await downloadMedia({ videoMessage: {} }, {}, fake);
    expect(Buffer.isBuffer(res.data)).toBe(true);
    expect(res.data.toString()).toBe('abcd');
  });

  test('returns an empty buffer (not undefined) when the media is missing', async () => {
    const fake = async () => undefined;
    const res = await downloadMedia({ imageMessage: {} }, {}, fake);
    expect(Buffer.isBuffer(res.data)).toBe(true);
    expect(res.data.length).toBe(0);
  });

  test('parents still see a real kind for wrapped audio stickers', () => {
    // contentTypeOf must skip messageContextInfo, which is why mediaKind exists.
    expect(contentTypeOf({ imageMessage: {}, messageContextInfo: {} })).toBe('imageMessage');
    expect(mediaKind('stickerMessage')).toBe('sticker');
  });

  // The other half of `.s`: the bytes the download returns must convert to a
  // WebP sticker. Both halves are covered so a broken side is never silent.
  test('downloaded PNG converts into a webp sticker', async () => {
    if (!ffmpegHere()) return;
    const { buffer, cleanup } = makePng(320);
    try {
      const fake = async () => buffer;
      const { data } = await downloadMedia({ imageMessage: { mimetype: 'image/png' } }, {}, fake);
      expect(data.length).toBe(buffer.length);

      const sticker = await media.toSticker(data, { animated: false });
      expect(media.isWebp(sticker)).toBe(true);
      expect(sticker.length).toBeGreaterThan(0);
    } finally {
      cleanup();
    }
  });

  // WhatsApp delivers view-once stickers (and ephemeral chat contents) inside a
  // wrapper proto. Detection used to stop there and answer "bukan sticker".
  describe('wrapped messages', () => {
    const sticker = { stickerMessage: { mimetype: 'image/webp', url: 'https://mmg.whatsapp.net/x' } };

    test('opens a view-once wrapper before looking for the sticker', () => {
      const wrapped = { viewOnceMessageV2: { message: sticker } };
      expect(unwrapMessage(wrapped)).toEqual(sticker);
      expect(extractSticker(wrapped)).toBe(sticker.stickerMessage);
    });

    test('opens ephemeral and document-with-caption wrappers, even nested', () => {
      expect(extractSticker({ ephemeralMessage: { message: sticker } })).toBe(sticker.stickerMessage);
      expect(extractSticker({ documentWithCaptionMessage: { message: sticker } })).toBe(sticker.stickerMessage);
      expect(extractSticker({ ephemeralMessage: { message: { viewOnceMessageV2: { message: sticker } } } })).toBe(
        sticker.stickerMessage,
      );
    });

    test('target() unwraps the quoted message, so .toimg reads the sticker', () => {
      const message = {
        id: 'own',
        message: { conversation: '.toimg' },
        quoted: { message: { viewOnceMessageV2: { message: sticker } }, key: { id: 'quoted-id' } },
      };
      const { msg, key } = target(message);
      expect(key).toEqual({ id: 'quoted-id' });
      expect(msg).toEqual(sticker);
      expect(extractSticker(msg)).toBe(sticker.stickerMessage);
    });

    test('plain messages still resolve unchanged', () => {
      const message = {
        key: { id: 'id1', remoteJid: '628@s.whatsapp.net' },
        message: { imageMessage: { mimetype: 'image/png' } },
      };
      const { msg, key } = target(message);
      expect(key).toEqual(message.key);
      expect(mediaKind(contentTypeOf(msg))).toBe('image');
    });
  });
});
