// By DranxX Creative
/**
 * Shared implementation for the sticker commands. The plugin loader registers
 * exactly one plugin per file, so each command lives in its own thin plugin and
 * delegates here.
 *
 * Sound-sticker audio rides in `StickerMessage.audioMessage` (field 26), which
 * WhatsApp strips from quoted copies. `.tovid` therefore recovers the original
 * descriptor from the media cache by quoted message ID.
 */
import { downloadMediaMessage, downloadContentFromMessage, prepareWAMessageMedia, getContentType, normalizeMessageContent } from 'baileys';
import * as media from './mediaTools.js';
import { lookup } from './mediaCache.js';
import { ensureStickerAudioField } from './stickerProto.js';

/** Converts a downloadContentFromMessage stream to a Buffer. */
export async function streamToBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** Strips the trailing "Message" from a content-type key. */
export function mediaKind(mtype) {
  return String(mtype || '').replace(/Message$/, '');
}

/** Content-type key of a proto message, ignoring bookkeeping fields. */
export function contentTypeOf(msg) {
  if (!msg) return '';
  // getContentType skips messageContextInfo/senderKeyDistributionMessage, which
  // a naive first-key scan would happily return instead of the media field.
  return getContentType(msg) || '';
}

/**
 * Opens ephemeral / view-once / document-with-caption wrappers.
 *
 * The wrapper sits between the reply and the media, so without this every
 * detection below reads `viewOnceMessageV2` instead of `stickerMessage` and the
 * command claims there is nothing to convert. Downloads were never affected —
 * Baileys unwraps internally — only the detection was. Go does the same work in
 * unwrapStickerInput.
 */
export function unwrapMessage(msg) {
  return normalizeMessageContent(msg) || null;
}

/** Pulls a StickerMessage out of a plain or audio-sticker wrapper. */
export function extractSticker(msg) {
  msg = unwrapMessage(msg);
  if (!msg) return null;
  if (msg.stickerMessage) return msg.stickerMessage;
  // Lottie (animated vector) stickers arrive wrapped; without this unwrap they
  // look like "bukan sticker" to every conversion command.
  if (msg.lottieStickerMessage?.message?.stickerMessage) {
    return msg.lottieStickerMessage.message.stickerMessage;
  }
  if (msg.audioStickerMessage?.message?.stickerMessage) {
    return msg.audioStickerMessage.message.stickerMessage;
  }
  return null;
}

/** Downloads the bytes of the media carried by `msg`. */
export async function downloadMedia(msg, key, downloader = downloadMediaMessage) {
  const kind = mediaKind(contentTypeOf(msg));
  // The second argument is the RETURN FORMAT, not the media kind: Baileys v7
  // hands back a stream for anything except 'buffer' (v6 accepted the media
  // type here). Passing `kind` gave us a stream, `stream.length` is undefined,
  // and every sticker command answered "Download media kosong".
  const raw = await downloader({ key, message: msg }, 'buffer');
  const data = Buffer.isBuffer(raw) ? raw : raw ? await streamToBuffer(raw) : Buffer.alloc(0);
  const descriptor = msg?.[`${kind}Message`] || {};
  return { data, mimetype: descriptor.mimetype || '', kind };
}

/** Resolves the acted-on message: the reply target when present, else this one. */
export function target(message) {
  if (message.quoted?.message) {
    return { msg: unwrapMessage(message.quoted.message), key: message.quoted.key || {} };
  }
  return { msg: unwrapMessage(message.message), key: message.key };
}

/** Uploads both halves and relays a sound sticker (unquoted, by design). */
export async function sendSoundSticker(sock, chat, sticker, audio, seconds) {
  ensureStickerAudioField();
  const [stickerMedia, audioMedia, waveform] = await Promise.all([
    prepareWAMessageMedia({ sticker }, { upload: sock.waUploadToServer }),
    prepareWAMessageMedia(
      // Working senders use a plain audio attachment (ptt false); a voice-note
      // shaped one is what receivers refuse to play.
      { audio, mimetype: 'audio/ogg; codecs=opus', ptt: false },
      { upload: sock.waUploadToServer },
    ),
    media.audioWaveform(audio).catch(() => null),
  ]);

  const stickerMessage = stickerMedia.stickerMessage;
  stickerMessage.width = 512;
  stickerMessage.height = 512;
  stickerMessage.isAnimated = true;
  // Official sound stickers announce the sound with this emoji.
  stickerMessage.emojis = '🔊';
  stickerMessage.premium = 0;
  stickerMessage.audioMessage = {
    ...audioMedia.audioMessage,
    ptt: false,
    seconds,
    ...(waveform ? { waveform } : {}),
  };

  // No quote context on purpose: WhatsApp strips the audio attachment from a
  // quoted sound sticker, so the recipient would receive a silent sticker.
  //
  // Shape: phones wrap a sound sticker in `audioStickerMessage` (Message field
  // 134). A bare `stickerMessage` arrives silent even with a perfect audio
  // descriptor inside it.
  await sock.relayMessage(
    chat,
    { audioStickerMessage: { message: { stickerMessage } } },
    {},
  );
}

/** `.s` — image/GIF/video to sticker, or to sound sticker when it has audio. */
export async function runSticker(message, { sock, args }) {
  const { msg, key } = target(message);
  const kind = mediaKind(contentTypeOf(msg));
  if (!msg || (kind !== 'image' && kind !== 'video')) {
    return message.reply('Reply gambar/video/GIF, atau kirim media dengan caption .s');
  }

  const { data, mimetype } = await downloadMedia(msg, key);
  if (!data?.length) return message.reply('Download media kosong — coba kirim ulang.');

  const noAudio = (args || []).includes('--no-audio');
  try {
    const hasAudio = kind === 'video' && !noAudio && (await media.hasAudioTrack(data));
    if (hasAudio) {
      const duration = (await media.videoDuration(data)) || 6;
      const { sticker, audio, seconds } = await media.soundSticker(data, duration);
      await sendSoundSticker(sock, message.chat, sticker, audio, seconds);
      return;
    }
    const animated = kind === 'video' || mimetype === 'image/gif';
    const sticker = await media.toSticker(data, { animated });
    await sock.sendMessage(message.chat, { sticker }, { quoted: message });
  } catch (err) {
    return message.reply(`Gagal bikin sticker: ${err.message}`);
  }
}

/** `.toimg` — sticker (or video) to PNG. */
export async function runToImg(message, { sock }) {
  const { msg, key } = target(message);
  const sticker = extractSticker(msg);
  try {
    if (sticker) {
      const data = await streamToBuffer(await downloadContentFromMessage(sticker, 'sticker'));
      if (!media.isWebp(data)) return message.reply('Data sticker bukan WebP yang valid.');
      const png = await media.toPng(data);
      await sock.sendMessage(message.chat, { image: png, mimetype: 'image/png' }, { quoted: message });
      return;
    }
    const kind = mediaKind(contentTypeOf(msg));
    if (kind !== 'video') return message.reply('Reply sticker atau video dulu.');
    const { data } = await downloadMedia(msg, key);
    const png = await media.toPng(await media.videoToMp4(data, { keepAudio: false }));
    await sock.sendMessage(message.chat, { image: png, mimetype: 'image/png' }, { quoted: message });
  } catch (err) {
    return message.reply(`Gagal konversi: ${err.message}`);
  }
}

/** `.togif` — animated sticker or video to a looping MP4 GIF. */
export async function runToGif(message, { sock }) {
  const { msg, key } = target(message);
  const sticker = extractSticker(msg);
  try {
    let mp4;
    if (sticker) {
      const data = await streamToBuffer(await downloadContentFromMessage(sticker, 'sticker'));
      if (!media.isAnimatedWebp(data)) {
        return message.reply('Sticker statis tidak punya gerakan — pakai .toimg.');
      }
      mp4 = await media.toMp4(data);
    } else {
      const kind = mediaKind(contentTypeOf(msg));
      if (kind !== 'video') return message.reply('Media ini tidak punya gerakan — pakai .toimg.');
      const { data } = await downloadMedia(msg, key);
      mp4 = await media.videoToMp4(data, { keepAudio: false });
    }
    await sock.sendMessage(
      message.chat,
      { video: mp4, gifPlayback: true, mimetype: 'video/mp4' },
      { quoted: message },
    );
  } catch (err) {
    return message.reply(`Gagal konversi: ${err.message}`);
  }
}

/** `.tovid` — sticker (sound sticker keeps its audio) or video to MP4. */
export async function runToVid(message, { sock }) {
  const quotedId = message.quoted?.key?.id;
  // Prefer the arrival snapshot: the quoted copy has the audio stripped.
  const sticker = extractSticker(lookup(quotedId)) || extractSticker(target(message).msg);
  try {
    if (!sticker) {
      const { msg, key } = target(message);
      const kind = mediaKind(contentTypeOf(msg));
      if (kind !== 'video') return message.reply('Media ini tidak punya gerakan — pakai .toimg.');
      const { data } = await downloadMedia(msg, key);
      const mp4 = await media.videoToMp4(data, { keepAudio: true });
      await sock.sendMessage(message.chat, { video: mp4, mimetype: 'video/mp4' }, { quoted: message });
      return;
    }
    const stickerBytes = await streamToBuffer(await downloadContentFromMessage(sticker, 'sticker'));
    if (!media.isAnimatedWebp(stickerBytes)) {
      return message.reply('Sticker statis tidak punya gerakan — pakai .toimg.');
    }
    let audio = null;
    if (sticker.audioMessage) {
      audio = await streamToBuffer(await downloadContentFromMessage(sticker.audioMessage, 'audio'));
    }
    const mp4 = await media.toMp4(stickerBytes, audio);
    await sock.sendMessage(
      message.chat,
      { video: mp4, mimetype: 'video/mp4', jpegThumbnail: await media.thumbnail(mp4) },
      { quoted: message },
    );
  } catch (err) {
    return message.reply(`Gagal konversi: ${err.message}`);
  }
}
