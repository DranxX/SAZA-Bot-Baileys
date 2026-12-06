// By DranxX Creative
import { runToImg } from '../lib/stickerOps.js';

export default {
  command: ['toimg', 'toimage'],
  description: 'Ubah sticker atau video jadi gambar PNG',
  category: 'sticker',
  parallel: true,
  handler: runToImg,
};
