import { execFileSync } from 'child_process';
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';

// Force the ffmpeg fallback so this file tests the path a Termux (or
// sharp-less) install actually takes, even on a machine that has sharp.
process.env.SAZA_IMAGE_BACKEND = 'ffmpeg';

const hasFFmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const { imageBackend, imageMetadata, resizeToPng, thumbnailJpeg, imagesSupported } = await import(
  '../lib/imageTools.js'
);

function makePng(width = 320, height = 240) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'saza-fixture-'));
  const file = path.join(dir, 'in.png');
  try {
    execFileSync('ffmpeg', [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-f', 'lavfi',
      '-i', `color=red:size=${width}x${height}`,
      '-frames:v', '1',
      file,
    ]);
    return { buffer: readFileSync(file), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

const isPng = (buf) => buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
const isJpeg = (buf) => buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8;

describe('image tools (ffmpeg backend)', () => {
  test('reports the forced backend', () => {
    expect(imageBackend()).toBe(hasFFmpeg ? 'ffmpeg' : 'none');
    expect(imagesSupported()).toBe(hasFFmpeg);
  });

  test('reads image metadata', async () => {
    if (!hasFFmpeg) return;
    const { buffer, cleanup } = makePng(320, 240);
    try {
      const meta = await imageMetadata(buffer);
      expect(meta).toEqual({ width: 320, height: 240 });
    } finally {
      cleanup();
    }
  });

  test('resizes to an exact PNG size with cover', async () => {
    if (!hasFFmpeg) return;
    const { buffer, cleanup } = makePng(320, 240);
    try {
      const out = await resizeToPng(buffer, 100, 100, 'cover');
      expect(isPng(out)).toBe(true);
      const meta = await imageMetadata(out);
      expect(meta).toEqual({ width: 100, height: 100 });
    } finally {
      cleanup();
    }
  });

  test('makes a square JPEG thumbnail', async () => {
    if (!hasFFmpeg) return;
    const { buffer, cleanup } = makePng(400, 200);
    try {
      const out = await thumbnailJpeg(buffer, 300, 80);
      expect(isJpeg(out)).toBe(true);
      const meta = await imageMetadata(out);
      expect(meta).toEqual({ width: 300, height: 300 });
    } finally {
      cleanup();
    }
  });

  test('returns null instead of throwing on garbage input', async () => {
    if (!hasFFmpeg) return;
    expect(await imageMetadata(Buffer.from('not an image'))).toBeNull();
    expect(await resizeToPng(Buffer.from('not an image'), 50, 50)).toBeNull();
    expect(await thumbnailJpeg(Buffer.from('not an image'))).toBeNull();
    expect(await imageMetadata(Buffer.alloc(0))).toBeNull();
  });

  test('leaves no temp directories behind', async () => {
    if (!hasFFmpeg) return;
    const before = readdirSync(os.tmpdir()).filter((f) => f.startsWith('saza-img-')).length;
    const { buffer, cleanup } = makePng(60, 60);
    try {
      await resizeToPng(buffer, 30, 30);
      await thumbnailJpeg(buffer);
      const after = readdirSync(os.tmpdir()).filter((f) => f.startsWith('saza-img-')).length;
      expect(after).toBe(before);
    } finally {
      cleanup();
    }
  });
});
