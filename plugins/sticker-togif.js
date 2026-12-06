// By DranxX Creative
import { runToGif } from '../lib/stickerOps.js';

export default {
  command: ['togif'],
  description: 'Ubah sticker animasi atau video jadi GIF',
  category: 'sticker',
  parallel: true,
  handler: runToGif,
};
