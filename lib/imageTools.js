/**
 * Image helpers for the rich-message builder.
 *
 * `sharp` is the fast path, but it is a native module: no prebuilt binary
 * exists for Android/Termux, and installs fail on machines without a C
 * toolchain. Every image operation here has an ffmpeg fallback instead, and
 * ffmpeg is already a hard requirement for the sticker commands — so the bot
 * loses nothing but some CPU when sharp is missing.
 *
 * Resolution order: sharp → ffmpeg/ffprobe → unsupported (null).
 *
 * Set SAZA_IMAGE_BACKEND=ffmpeg to force the fallback (tests, debugging).
 */
import { execFile } from 'child_process';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const run = promisify(execFile);

let sharpMod = null;
try {
  sharpMod = (await import('sharp')).default;
} catch {
  sharpMod = null; // optional dependency, not installed on this platform
}

const forcedBackend = String(process.env.SAZA_IMAGE_BACKEND || '').toLowerCase();
const useSharp = sharpMod !== null && forcedBackend !== 'ffmpeg';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';

async function canRun(cmd) {
  try {
    await run(cmd, ['-version'], { timeout: 10000 });
    return true;
  } catch {
    return false;
  }
}

const hasFFmpeg = await canRun(FFMPEG);
const hasFFprobe = await canRun(FFPROBE);

/** What the builder can actually do on this machine — used by scripts/doctor.js. */
export function imageBackend() {
  if (useSharp) return 'sharp';
  if (hasFFmpeg) return 'ffmpeg';
  return 'none';
}

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'saza-img-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Runs ffmpeg and resolves to true/false instead of throwing on bad input. */
async function ffmpeg(args) {
  try {
    await run(FFMPEG, args, { timeout: 60000, maxBuffer: 32 * 1024 * 1024 });
    return true;
  } catch {
    return false;
  }
}

/** Reads "WIDTHxHEIGHT" out of ffmpeg -i stderr when ffprobe is unavailable. */
function parseSizeFromStderr(text) {
  const match = /(\d{2,5})x(\d{2,5})/.exec(String(text || ''));
  if (!match) return null;
  return { width: parseInt(match[1], 10), height: parseInt(match[2], 10) };
}

/** {width, height} of an image buffer, or null when it cannot be read. */
export async function imageMetadata(buffer) {
  if (!buffer?.length) return null;
  if (useSharp) {
    try {
      const meta = await sharpMod(buffer).metadata();
      return { width: meta.width, height: meta.height };
    } catch {
      return null;
    }
  }
  if (!hasFFmpeg) return null;
  return withTempDir(async (dir) => {
    const input = path.join(dir, 'in');
    await writeFile(input, buffer);
    if (hasFFprobe) {
      try {
        const { stdout } = await run(FFPROBE, [
          '-hide_banner',
          '-loglevel', 'error',
          '-select_streams', 'v:0',
          '-show_entries', 'stream=width,height',
          '-of', 'csv=p=0',
          input,
        ]);
        const [w, h] = String(stdout).trim().split(',').map((n) => parseInt(n, 10));
        if (w && h) return { width: w, height: h };
      } catch {
        // fall through to the ffmpeg stderr parse
      }
    }
    try {
      // ffmpeg prints the stream size to stderr and exits non-zero here.
      await run(FFMPEG, ['-hide_banner', '-i', input], { timeout: 30000 });
      return null;
    } catch (err) {
      return parseSizeFromStderr(err.stderr);
    }
  });
}

/**
 * Resize to exactly x×y and return a PNG buffer (rich messages need PNG for
 * transparency). `fit` follows sharp's semantics: cover crops, contain pads.
 */
export async function resizeToPng(buffer, x, y, fit = 'cover') {
  if (!buffer?.length) return null;
  if (useSharp) {
    return sharpMod(buffer)
      .resize(x, y, {
        fit,
        position: 'center',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png()
      .toBuffer();
  }
  if (!hasFFmpeg) return null;
  return withTempDir(async (dir) => {
    const input = path.join(dir, 'in');
    const output = path.join(dir, 'out.png');
    await writeFile(input, buffer);
    const scale =
      fit === 'contain'
        ? `scale=${x}:${y}:force_original_aspect_ratio=decrease,pad=${x}:${y}:(ow-iw)/2:(oh-ih)/2:color=black@0`
        : `scale=${x}:${y}:force_original_aspect_ratio=increase,crop=${x}:${y}`;
    const ok = await ffmpeg(['-y', '-hide_banner', '-loglevel', 'error', '-i', input, '-vf', scale, '-frames:v', '1', output]);
    if (!ok) return null;
    try {
      return await readFile(output);
    } catch {
      return null;
    }
  });
}

/** Square JPEG thumbnail (WhatsApp caps these at a few KB). */
export async function thumbnailJpeg(buffer, size = 300, quality = 80) {
  if (!buffer?.length) return null;
  if (useSharp) {
    return sharpMod(buffer)
      .resize(size, size, {
        fit: 'contain',
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .jpeg({ quality })
      .toBuffer();
  }
  if (!hasFFmpeg) return null;
  return withTempDir(async (dir) => {
    const input = path.join(dir, 'in');
    const output = path.join(dir, 'out.jpg');
    await writeFile(input, buffer);
    const scale = `scale=${size}:${size}:force_original_aspect_ratio=decrease,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=white`;
    const q = Math.max(2, Math.round(31 - quality / 3.4));
    const ok = await ffmpeg([
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-i', input,
      '-vf', scale,
      '-frames:v', '1',
      '-q:v', String(q),
      output,
    ]);
    if (!ok) return null;
    try {
      return await readFile(output);
    } catch {
      return null;
    }
  });
}

/** True when at least one backend is usable, so callers can skip thumbnails. */
export function imagesSupported() {
  return imageBackend() !== 'none';
}
