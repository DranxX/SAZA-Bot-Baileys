// By DranxX Creative
/**
 * FFmpeg-backed media conversion for the sticker toolkit.
 *
 * Every function takes/returns Buffers and owns its temp directory; nothing is
 * written inside the project tree. ffmpeg/ffprobe are resolved from PATH (or
 * FFMPEG_PATH / FFPROBE_PATH) and a missing binary surfaces as a normal error
 * so the command can reply instead of crashing the process.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { attachSoundMetadata } from './webpExif.js';
import path from 'node:path';

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';

// WhatsApp's animated sticker ceiling. Larger encodes are retried leaner.
const MAX_STICKER_BYTES = 1024 * 1024;

const SCALE_FILTER =
  'scale=512:512:flags=lanczos:force_original_aspect_ratio=decrease,' +
  'pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=yuva420p,setsar=1';

function run(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    child.on('error', (e) =>
      reject(new Error(e.code === 'ENOENT' ? `${bin} not found in PATH` : e.message)),
    );
    child.on('close', (code) => {
      if (code === 0) return resolve(Buffer.concat(out));
      const detail = Buffer.concat(err).toString().trim().split('\n').slice(-2).join(' ');
      reject(new Error(`${path.basename(bin)} exited ${code}${detail ? ': ' + detail : ''}`));
    });
  });
}

async function withTemp(fn) {
  const dir = await mkdtemp(path.join(tmpdir(), 'saza-media-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** RIFF/WEBP magic check. */
export function isWebp(buf) {
  return (
    Buffer.isBuffer(buf) &&
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  );
}

/** Animated WebP check (VP8X chunk with the animation flag set). */
export function isAnimatedWebp(buf) {
  return (
    isWebp(buf) &&
    buf.length >= 21 &&
    buf.toString('ascii', 12, 16) === 'VP8X' &&
    (buf[20] & 0x02) !== 0
  );
}

/** True when the media carries at least one audio stream. */
export async function hasAudioTrack(buf) {
  return withTemp(async (dir) => {
    const input = path.join(dir, 'in.bin');
    await writeFile(input, buf);
    try {
      const out = await run(FFPROBE, [
        '-v', 'error', '-select_streams', 'a:0',
        '-show_entries', 'stream=codec_type',
        '-of', 'default=noprint_wrappers=1:nokey=1', input,
      ]);
      return out.toString().trim() === 'audio';
    } catch {
      return false;
    }
  });
}

/** Container duration in seconds, or 0 when unreadable. */
export async function videoDuration(buf) {
  return withTemp(async (dir) => {
    const input = path.join(dir, 'in.bin');
    await writeFile(input, buf);
    try {
      const out = await run(FFPROBE, [
        '-v', 'error', '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1', input,
      ]);
      const value = Number.parseFloat(out.toString().trim());
      return Number.isFinite(value) && value > 0 ? value : 0;
    } catch {
      return 0;
    }
  });
}

/**
 * Fallback scale filter for inputs whose colour tags ffmpeg refuses to
 * negotiate. setparams overrides the broken metadata before the scale, and RGBA
 * avoids a second YUV conversion inside the libwebp encoder.
 */
const STICKER_SAFE_SCALE_FILTER =
  'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709,' +
  'scale=512:512:flags=lanczos:force_original_aspect_ratio=decrease,' +
  'pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba,setsar=1';

/**
 * Reads the codec name plus the three VUI colour tags. H.264 and H.265 accept
 * the literal value 3 ("reserved") there, but libavfilter only accepts real
 * enumerants and aborts the graph with "Invalid color space" before any filter
 * runs — which used to surface as "animated sticker encoding failed".
 */
async function probeColour(input) {
  const probe = { codec: '', bad: false };
  try {
    const out = (
      await run(FFPROBE, [
        '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=codec_name,color_primaries,color_transfer,colorspace',
        '-of', 'default=nw=1', input,
      ])
    ).toString();
    for (const line of out.split('\n')) {
      const [key, value] = line.trim().split('=');
      if (!key || value === undefined) continue;
      if (key === 'codec_name') probe.codec = value;
      else if (
        (key === 'color_primaries' || key === 'color_transfer' || key === 'colorspace') &&
        (value === 'reserved' || value === 'unknown')
      ) {
        probe.bad = true;
      }
    }
  } catch {
    // ffprobe missing or the file is unreadable: no repair, normal path runs.
  }
  return probe;
}

/**
 * Clears reserved colour tags by rewriting them to BT.709 in a stream-copy
 * remux. This must be a separate pass: the tags live in the codec extradata
 * (avcC/hvcC), and a bitstream filter only rewrites that while muxing.
 */
async function repairColourTags(input, dir) {
  const probe = await probeColour(input);
  if (!probe.bad) return input;
  const bsf =
    probe.codec === 'h264'
      ? 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1'
      : probe.codec === 'hevc'
        ? 'hevc_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1'
        : '';
  if (!bsf) return input;
  const out = path.join(dir, 'colour-fixed.mkv');
  try {
    await run(FFMPEG, [
      '-y', '-hide_banner', '-loglevel', 'error', '-i', input,
      '-map', '0:v:0', '-an', '-c', 'copy', '-bsf:v', bsf, out,
    ]);
  } catch {
    return input;
  }
  const after = await probeColour(out);
  if (after.bad) return input;
  console.log('[sticker] repaired', probe.codec, 'colour tags (reserved -> bt709)');
  return out;
}

/** Encodes an animated WebP, retrying at lower quality until it fits. */
async function encodeAnimated(input, duration) {
  const profiles = [
    { quality: 60, fps: 12 },
    { quality: 45, fps: 10 },
    { quality: 35, fps: 8 },
  ];
  return withTemp(async (dir) => {
    const source = input;
    input = await repairColourTags(input, dir);
    let lastError = null;
    for (const [index, profile] of profiles.entries()) {
      for (const filter of [SCALE_FILTER, STICKER_SAFE_SCALE_FILTER]) {
        const out = path.join(dir, `out_${index}_${filter === SCALE_FILTER ? 'a' : 'b'}.webp`);
        try {
          await run(FFMPEG, [
            '-y', '-hide_banner', '-loglevel', 'error',
            '-i', input, '-map', '0:v:0', '-an',
            '-vf', `fps=${profile.fps},${filter}`,
            '-loop', '0', '-c:v', 'libwebp', '-lossless', '0',
            '-q:v', String(profile.quality), '-f', 'webp',
            '-t', String(duration), out,
          ]);
          const sticker = await readFile(out);
          if (sticker.length <= MAX_STICKER_BYTES || index === profiles.length - 1) {
            return sticker;
          }
          lastError = new Error(`sticker is ${sticker.length} bytes`);
        } catch (err) {
          lastError = err;
        }
      }
    }
    throw new Error(await diagnose(source, lastError));
  });
}

/** Adds stream metadata to a sticker failure so the cause is visible in chat. */
async function diagnose(source, err) {
  const parts = [err?.message || 'animated sticker encoding failed'];
  try {
    const info = (
      await run(FFPROBE, [
        '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=codec_name,pix_fmt,colorspace,width,height',
        '-of', 'default=nw=1', source,
      ])
    ).toString();
    if (info.trim()) parts.push(`ffprobe: ${info.trim().replace(/\n/g, ';')}`);
  } catch {
    // No ffprobe: the encoder error alone has to do.
  }
  return parts.join(' | ');
}

/**
 * Converts image/video/GIF bytes to a WebP sticker.
 * `animated` forces the animated path; otherwise a single frame is encoded.
 */
export async function toSticker(buf, { animated = false, duration = 6 } = {}) {
  return withTemp(async (dir) => {
    const input = path.join(dir, 'input');
    await writeFile(input, buf);
    if (animated) return encodeAnimated(input, duration);
    const out = path.join(dir, 'output.webp');
    await run(FFMPEG, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', input, '-vf', SCALE_FILTER, '-frames:v', '1',
      '-c:v', 'libwebp', '-lossless', '0', '-q:v', '80', out,
    ]);
    return readFile(out);
  });
}

/**
 * Builds both halves of a sound sticker from a video: an animated WebP and a
 * mono 48 kHz opus track. Stereo audio makes WhatsApp refuse playback.
 */
export async function soundSticker(buf, duration) {
  const seconds = Math.max(1, Math.min(6, Math.round(duration || 1)));
  return withTemp(async (dir) => {
    const input = path.join(dir, 'input.mp4');
    await writeFile(input, buf);
    const sticker = await encodeAnimated(input, seconds);
    const audioPath = path.join(dir, 'audio.ogg');
    await run(FFMPEG, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', input, '-map', '0:a:0', '-vn', '-t', String(seconds),
      '-map_metadata', '-1', '-c:a', 'libopus', '-b:a', '64k',
      '-ar', '48000', '-ac', '1', '-f', 'ogg', audioPath,
    ]);
    const audio = await readFile(audioPath);
    // Link the audio to the sticker the way the client expects: a 0x5741 EXIF
    // entry carrying sound-sha256. Without it the phone refuses the sound.
    const withSound = attachSoundMetadata(sticker, audio);
    return { sticker: withSound, audio, seconds };
  });
}

/** Decodes the first frame of a (possibly animated) WebP to PNG. */
export async function toPng(buf) {
  return withTemp(async (dir) => {
    const input = path.join(dir, 'input.webp');
    const out = path.join(dir, 'output.png');
    await writeFile(input, buf);
    await run(FFMPEG, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', input, '-frames:v', '1', out,
    ]);
    return readFile(out);
  });
}

/** Muxes a WebP (animated or not) into an MP4, optionally with audio. */
export async function toMp4(webp, audio = null) {
  return withTemp(async (dir) => {
    const input = path.join(dir, 'input.webp');
    const out = path.join(dir, 'output.mp4');
    await writeFile(input, webp);
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', input];
    if (audio?.length) {
      const audioPath = path.join(dir, 'audio.ogg');
      await writeFile(audioPath, audio);
      args.push('-i', audioPath, '-map', '0:v:0', '-map', '1:a:0', '-shortest', '-c:a', 'aac');
    } else {
      args.push('-an');
    }
    args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out);
    await run(FFMPEG, args);
    return readFile(out);
  });
}

/** Re-encodes a video to a 6s-max MP4, keeping audio when asked. */
export async function videoToMp4(video, { keepAudio = false } = {}) {
  return withTemp(async (dir) => {
    const input = path.join(dir, 'input');
    const out = path.join(dir, 'output.mp4');
    await writeFile(input, video);
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', input, '-map', '0:v:0'];
    if (keepAudio) args.push('-map', '0:a:0?');
    else args.push('-an');
    args.push('-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out);
    await run(FFMPEG, args);
    return readFile(out);
  });
}

/** JPEG preview frame; null when ffmpeg is missing or extraction fails. */
export async function thumbnail(buf) {
  try {
    return await withTemp(async (dir) => {
      const input = path.join(dir, 'in.bin');
      const out = path.join(dir, 'thumb.jpg');
      await writeFile(input, buf);
      const base = ['-y', '-hide_banner', '-loglevel', 'error', '-frames:v', '1', '-vf', 'scale=320:-2'];
      try {
        await run(FFMPEG, ['-ss', '1', '-i', input, ...base, out]);
      } catch {
        await run(FFMPEG, ['-i', input, ...base, out]);
      }
      const jpeg = await readFile(out);
      return jpeg.length >= 100 ? jpeg : null;
    });
  } catch {
    return null;
  }
}

/**
 * 64-bucket amplitude waveform (mean |sample| per bucket, scaled to a byte),
 * the shape WhatsApp players expect on voice notes and sound stickers.
 */
export async function audioWaveform(buf) {
  return withTemp(async (dir) => {
    const input = path.join(dir, 'in.ogg');
    await writeFile(input, buf);
    const pcm = await run(FFMPEG, [
      '-hide_banner', '-loglevel', 'error', '-i', input,
      '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1',
    ]);
    if (pcm.length < 2) return null;
    const samples = Math.floor(pcm.length / 2);
    const buckets = 64;
    const block = Math.max(1, Math.floor(samples / buckets));
    const wave = new Uint8Array(buckets);
    for (let i = 0; i < buckets; i++) {
      const start = i * block;
      const end = i === buckets - 1 ? samples : Math.min(start + block, samples);
      if (start >= end) break;
      let sum = 0;
      for (let s = start; s < end; s++) sum += Math.abs(pcm.readInt16LE(s * 2));
      wave[i] = Math.min(255, Math.floor(sum / (end - start) / 256));
    }
    return wave;
  });
}
