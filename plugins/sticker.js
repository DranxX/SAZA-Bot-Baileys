// By DranxX Creative
import { runSticker } from '../lib/stickerOps.js';

export default {
  command: ['s'],
  aliases: ['sticker', 'stiker'],
  description: 'Ubah gambar/video/GIF jadi sticker (video bersuara jadi sound sticker)',
  category: 'sticker',
  parallel: true,
  handler: runSticker,
};
