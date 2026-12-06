// By DranxX Creative
/**
 * Group chat theme (beta).
 *
 * A group admin can change a group's chat wallpaper (solid colour or custom
 * image) and its bubble colour scheme by sending a CHAT_THEME_SETTING protocol
 * message — the same payload official clients send.
 *
 * Custom wallpapers are encrypted with the WhatsApp media envelope
 * (HKDF-SHA256 with info "WhatsApp Chat Wallpaper Keys" → AES-256-CBC plus a
 * 10-byte HMAC-SHA256 tail; the envelope is fixed by WhatsApp's media spec, not
 * a design choice) and uploaded to the `mms/chat-wallpaper-image` endpoint
 * before being referenced in the payload.
 *
 * Only the official clients are proven renderers, so this stays beta.
 */
import { createCipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';

// Message.ProtocolMessage.Type.CHAT_THEME_SETTING
const CHAT_THEME_SETTING = 34;
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';

/** Indonesian colour names → hex values. */
export const THEME_PRESETS = {
  pink: 'ff69b4',
  biru: '1e90ff',
  biru_muda: '87ceeb',
  ungu: '9b59b6',
  hitam: '121212',
  hijau: '2ecc71',
  merah: 'e74c3c',
  kuning: 'f1c40f',
  oren: 'e67e22',
  putih: 'f5f6fa',
  abu: '808080',
  coklat: '8b5a2b',
  tosca: '40e0d0',
};

/** Bubble colour scheme IDs accepted by the official clients. */
export const THEME_SCHEMES = {
  default: 'Default',
  'whatsapp-green': 'WhatsApp-Green',
  'pearl-indigo': 'Pearl-Indigo',
  'tyrian-purple': 'Tyrian-Purple',
  'sunset-orange': 'Sunset-Orange',
  'merino-teal': 'Merino-Teal',
  'royal-blue': 'Royal-Blue',
  'dark-cerulean': 'Dark-Cerulean',
  'charcoal-green': 'Charcoal-Green',
  'persian-plum': 'Persian-Plum',
  'dune-mono': 'Dune-Mono',
  'default-blue': 'Default-Blue',
  'default-mono': 'Default-Mono',
  'sky-blue': 'Sky-Blue',
  brown: 'Brown',
  cream: 'Cream',
  emerald: 'Emerald',
  lemon: 'Lemon',
  lime: 'Lime',
  pink: 'Pink',
  red: 'Red',
  'sunrise-orange': 'Sunrise-Orange',
  'warm-yellow': 'Warm-Yellow',
  'whatsapp-green-tonal': 'WhatsApp-Green@Tonal',
  'pearl-indigo-tonal': 'Pearl-Indigo@Tonal',
  'pearl-indigo-minimal': 'Pearl-Indigo@Minimal',
  'tyrian-purple-tonal': 'Tyrian-Purple@Tonal',
  'sunset-orange-tonal': 'Sunset-Orange@Tonal',
  'merino-teal-tonal': 'Merino-Teal@Tonal',
  'royal-blue-tonal': 'Royal-Blue@Tonal',
  'dark-cerulean-tonal': 'Dark-Cerulean@Tonal',
  'charcoal-green-tonal': 'Charcoal-Green@Tonal',
  'persian-plum-tonal': 'Persian-Plum@Tonal',
  'dune-mono-tonal': 'Dune-Mono@Tonal',
  'default-blue-tonal': 'Default-Blue@Tonal',
  'default-blue-minimal': 'Default-Blue@Minimal',
  'default-mono-tonal': 'Default-Mono@Tonal',
  'default-mono-minimal': 'Default-Mono@Minimal',
  'sky-blue-tonal': 'Sky-Blue@Tonal',
  'sky-blue-minimal': 'Sky-Blue@Minimal',
  'brown-tonal': 'Brown@Tonal',
  'cream-tonal': 'Cream@Tonal',
  'emerald-tonal': 'Emerald@Tonal',
  'lemon-tonal': 'Lemon@Tonal',
  'lime-tonal': 'Lime@Tonal',
  'pink-tonal': 'Pink@Tonal',
  'red-tonal': 'Red@Tonal',
  'sunrise-orange-tonal': 'Sunrise-Orange@Tonal',
  'warm-yellow-tonal': 'Warm-Yellow@Tonal',
};

const URL_RE = /^https?:\/\/\S+$/;

/** Maps user input to the official scheme ID; '' when unknown. */
export function normalizeBubbleScheme(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.includes('@')) {
    const known = Object.values(THEME_SCHEMES).find((id) => id.toLowerCase() === raw.toLowerCase());
    return known || '';
  }
  return THEME_SCHEMES[raw.toLowerCase().replace(/ /g, '-')] || '';
}

function isHex6(value) {
  return /^[0-9a-f]{6}$/i.test(value);
}

/** Turns the raw command argument into a payload; null when unrecognised. */
export function parseThemeInput(text) {
  const q = String(text || '').trim();
  if (!q) return null;
  const lower = q.toLowerCase();
  if (['reset', 'hapus', 'clear', 'default', 'bawaan'].includes(lower)) {
    return { clearTheme: true, hex: '', bubble: '', image: false };
  }
  if (lower.startsWith('bubble ')) {
    const scheme = normalizeBubbleScheme(lower.slice('bubble '.length));
    return scheme ? { clearTheme: false, hex: '', bubble: scheme, image: false } : null;
  }

  const [bgRaw, bubbleRaw] = q.split('|');
  const bg = (bgRaw || '').trim();
  const hasBubble = bubbleRaw !== undefined;
  const bubblePart = (bubbleRaw || '').trim();

  const payload = { clearTheme: false, hex: '', bubble: '', image: false };
  const isURL = URL_RE.test(bg);
  let hex = '';
  if (!isURL && bg) {
    const name = bg.toLowerCase();
    if (THEME_PRESETS[name]) hex = THEME_PRESETS[name];
    else if (isHex6(name.replace(/^#/, ''))) hex = name.replace(/^#/, '');
  }
  if (hex) payload.hex = hex;
  else if (!isURL && bg && lower !== 'bubble' && !hasBubble) {
    payload.bubble = normalizeBubbleScheme(bg);
  }
  if (hasBubble && bubblePart) payload.bubble = normalizeBubbleScheme(bubblePart);
  if (isURL) payload.image = true;

  if (!payload.hex && !payload.bubble && !payload.image) return null;
  return payload;
}

/** Builds the CHAT_THEME_SETTING payload from a parsed intent. */
export function buildThemeSetting(payload, wallpaper) {
  const setting = { settingTimestampMs: Date.now() };
  if (payload.clearTheme) {
    setting.clearTheme = true;
    return setting;
  }
  if (wallpaper) {
    setting.wallpaper = 'customImage';
    setting.customImage = {
      directPath: wallpaper.directPath,
      mediaKey: wallpaper.mediaKey,
      fileSha256: wallpaper.fileSha256,
      fileEncSha256: wallpaper.fileEncSha256,
    };
  } else if (payload.hex || payload.bubble) {
    if (payload.bubble) setting.colorSchemeId = payload.bubble;
    if (payload.hex) {
      const argb = (0xff000000 | Number.parseInt(payload.hex, 16)) >>> 0;
      setting.wallpaper = 'solidColor';
      setting.solidColor = {
        backgroundLightArgb: argb,
        backgroundDarkArgb: argb,
        isDoodleEnabled: true,
      };
    }
  }
  return setting;
}

/** Wraps the setting into the protocol message that applies it. */
export function buildThemeMessage(setting) {
  return { protocolMessage: { type: CHAT_THEME_SETTING, chatThemeSetting: setting } };
}

/** HKDF-SHA256 (RFC 5869) — the media envelope's key derivation. */
function hkdf(secret, salt, info, length) {
  const prk = createHmac('sha256', salt).update(secret).digest();
  const out = [];
  let previous = Buffer.alloc(0);
  let filled = 0;
  for (let i = 1; filled < length; i++) {
    const block = createHmac('sha256', prk)
      .update(Buffer.concat([previous, info, Buffer.from([i])]))
      .digest();
    out.push(block);
    previous = block;
    filled += block.length;
  }
  return Buffer.concat(out).subarray(0, length);
}

/** Encrypts a wallpaper image with the WhatsApp media envelope. */
export function encryptWallpaper(data) {
  const mediaKey = randomBytes(32);
  const expanded = hkdf(mediaKey, Buffer.alloc(32), Buffer.from('WhatsApp Chat Wallpaper Keys'), 112);
  const iv = expanded.subarray(0, 16);
  const cipherKey = expanded.subarray(16, 48);
  const macKey = expanded.subarray(48, 80);

  const cipher = createCipheriv('aes-256-cbc', cipherKey, iv);
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
  const mac = createHmac('sha256', macKey).update(iv).update(encrypted).digest().subarray(0, 10);

  const body = Buffer.concat([encrypted, mac]);
  return {
    body,
    mediaKey,
    fileSha256: createHash('sha256').update(data).digest(),
    fileEncSha256: createHash('sha256').update(body).digest(),
  };
}

/**
 * Centre-crops the image to the wallpaper aspect ratio (1080×2340) and
 * re-encodes it as JPEG, mirroring what the official client uploads. Falls back
 * to the original bytes when ffmpeg is unavailable.
 */
export async function prepareWallpaper(data) {
  const args = [
    '-hide_banner', '-loglevel', 'error',
    '-i', 'pipe:0',
    '-vf', 'scale=1080:2340:force_original_aspect_ratio=increase,crop=1080:2340',
    '-frames:v', '1', '-q:v', '2', '-f', 'mjpeg', 'pipe:1',
  ];
  const out = await runFfmpeg(args, data, 20000);
  return out && out.length > 0 ? out : data;
}

function runFfmpeg(args, input, timeoutMs) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(FFMPEG, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch {
      resolve(null);
      return;
    }
    const chunks = [];
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolve(null);
    }, timeoutMs);
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        resolve(null);
        return;
      }
      resolve(Buffer.concat(chunks));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/** Queries the media connection (auth token + upload hosts) from WhatsApp. */
async function fetchMediaConn(sock) {
  const node = await sock.query({
    tag: 'iq',
    attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'w:m' },
    content: [{ tag: 'media_conn', attrs: {} }],
  });
  const content = Array.isArray(node?.content) ? node.content : [];
  const conn = content.find((child) => child?.tag === 'media_conn');
  if (!conn) throw new Error('media_conn tidak ada di respons');
  const auth = conn.attrs?.auth;
  if (!auth) throw new Error('media_conn tanpa auth');
  const hosts = (Array.isArray(conn.content) ? conn.content : [])
    .filter((child) => child?.tag === 'host' && child?.attrs?.hostname)
    .filter((child) => child.attrs.type !== 'fallback')
    .map((child) => child.attrs.hostname);
  if (hosts.length === 0) throw new Error('media_conn tanpa host');
  return { auth, hosts };
}

/** Encrypts, uploads, and returns the reference used by the message. */
export async function uploadWallpaper(sock, image) {
  const prepared = await prepareWallpaper(image);
  const encrypted = encryptWallpaper(prepared);
  const token = encrypted.fileEncSha256.toString('base64url');
  const { auth, hosts } = await fetchMediaConn(sock);

  let lastError = null;
  for (const host of hosts) {
    const url = `https://${host}/mms/chat-wallpaper-image/${token}?auth=${encodeURIComponent(auth)}&token=${encodeURIComponent(token)}`;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', Origin: 'https://web.whatsapp.com' },
        body: encrypted.body,
      });
      if (!response.ok) {
        lastError = new Error(`HTTP ${response.status} saat upload wallpaper`);
        continue;
      }
      const parsed = await response.json().catch(() => null);
      const directPath = parsed?.direct_path;
      if (!directPath) {
        lastError = new Error('respons upload tanpa direct_path');
        continue;
      }
      return {
        directPath,
        mediaKey: encrypted.mediaKey,
        fileSha256: encrypted.fileSha256,
        fileEncSha256: encrypted.fileEncSha256,
      };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('gagal upload wallpaper ke server WhatsApp');
}
