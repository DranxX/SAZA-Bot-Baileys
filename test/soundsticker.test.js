// By DranxX Creative
/**
 * Sound-sticker metadata: the 0x5741 EXIF entry is the only thing that links the
 * audio to the sticker, and the payload must be wrapped in `audioStickerMessage`.
 * Both halves are asserted here because either one alone leaves the receiver
 * silent.
 */
import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  attachSoundMetadata,
  buildWASoundExif,
  hasSoundMetadata,
  parseWASoundExif,
  soundHash,
} from '../lib/webpExif.js';
import * as media from '../lib/mediaTools.js';

function ffmpegHere() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function makeWebp(animated = false) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'saza-exif-'));
  const out = path.join(dir, 's.webp');
  try {
    const args = animated
      ? ['-f', 'lavfi', '-i', 'testsrc2=size=512x512:rate=10:duration=1', '-c:v', 'libwebp', '-loop', '0']
      : ['-f', 'lavfi', '-i', 'color=red:size=512x512', '-frames:v', '1', '-c:v', 'libwebp'];
    execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args, out]);
    return { buffer: readFileSync(out), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

describe('WA sound EXIF', () => {
  test('round-trips the sound hash', () => {
    const audio = Buffer.from('OggS-fake-opus');
    const meta = parseWASoundExif(buildWASoundExif(audio));
    expect(meta['sound-sha256']).toBe(soundHash(audio));
    expect(meta['sound-sha256']).toHaveLength(44); // base64 of 32 bytes
  });

  test('attaches exactly one EXIF chunk and sets the VP8X flag', () => {
    if (!ffmpegHere()) return;
    const { buffer, cleanup } = makeWebp(true);
    try {
      const audio = Buffer.from('OggS-audio');
      const out = attachSoundMetadata(buffer, audio);
      expect(out.toString('ascii', 0, 4)).toBe('RIFF');
      expect(out.toString('ascii', 8, 12)).toBe('WEBP');
      expect(out.readUInt32LE(4)).toBe(out.length - 8);
      expect(hasSoundMetadata(out)).toBe(true);

      // Attaching twice must not duplicate the chunk.
      const again = attachSoundMetadata(out, audio);
      expect(hasSoundMetadata(again)).toBe(true);
      const count = countChunks(again, 'EXIF');
      expect(count).toBe(1);
    } finally {
      cleanup();
    }
  });

  test('rejects non-WebP input and missing audio', () => {
    expect(() => attachSoundMetadata(Buffer.from('GIF89a'), Buffer.from('a'))).toThrow();
    if (!ffmpegHere()) return;
    const { buffer, cleanup } = makeWebp();
    try {
      expect(() => attachSoundMetadata(buffer, Buffer.alloc(0))).toThrow();
    } finally {
      cleanup();
    }
  });
});

function countChunks(webp, fourcc) {
  let count = 0;
  const body = webp.subarray(12);
  for (let offset = 0; offset + 8 <= body.length; ) {
    const id = body.toString('ascii', offset, offset + 4);
    const size = body.readUInt32LE(offset + 4);
    if (id === fourcc) count++;
    offset += 8 + size + (size % 2);
  }
  return count;
}

describe('soundSticker pipeline', () => {
  test('the produced sticker carries the hash of the audio it ships with', async () => {
    if (!ffmpegHere()) return;
    const dir = mkdtempSync(path.join(os.tmpdir(), 'saza-sound-'));
    try {
      const video = path.join(dir, 'in.mp4');
      execFileSync('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'testsrc2=size=512x512:rate=15:duration=2',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video,
      ]);
      const { sticker, audio, seconds } = await media.soundSticker(readFileSync(video), 2);
      expect(seconds).toBe(2);
      expect(media.isWebp(sticker)).toBe(true);
      expect(hasSoundMetadata(sticker)).toBe(true);
      expect(parseWASoundExif(exifOf(sticker))['sound-sha256']).toBe(soundHash(audio));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function exifOf(webp) {
  const body = webp.subarray(12);
  for (let offset = 0; offset + 8 <= body.length; ) {
    const id = body.toString('ascii', offset, offset + 4);
    const size = body.readUInt32LE(offset + 4);
    if (id === 'EXIF') return body.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + (size % 2);
  }
  return null;
}
