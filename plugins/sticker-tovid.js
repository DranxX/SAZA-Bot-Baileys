// By DranxX Creative
import { runToVid } from '../lib/stickerOps.js';

export default {
  command: ['tovid'],
  description: 'Ubah sticker (termasuk sound sticker) atau video jadi MP4',
  category: 'sticker',
  parallel: true,
  handler: runToVid,
};
