// By DranxX Creative
/**
 * `.rstc --set` capture flow.
 *
 * The command arms a one-shot capture; the next sticker the owner sends in that
 * chat becomes the react sticker. The first sticker replaces the whole set and
 * the following ones append, so a multi-sticker reaction can be built by
 * sending several in a row. Lives in lib/ so the entrypoint and the plugin
 * share one module instance (plugin hot-reload re-imports the plugin file).
 */
import { armPending, takePending } from './pending.js';
import { addSticker, saveSticker, stickerCount } from './reactSticker.js';

export const PENDING_ACTION = 'rstc-set';
export const PENDING_TTL_MS = 5 * 60 * 1000;

/** Arms the capture for this sender; data "new" replaces the whole set. */
export function armStickerCapture(sender) {
  armPending(sender, PENDING_ACTION, 'new', PENDING_TTL_MS);
}

/**
 * Called for every owner sticker. It only saves when a capture is armed — a
 * casual sticker must never replace the set. Returns whether it saved.
 */
export function handleOwnerSticker(message, sender) {
  const pending = takePending(sender, PENDING_ACTION);
  if (!pending) return { saved: false, count: stickerCount() };

  const result = pending.data === 'append' ? addSticker(message) : saveSticker(message);
  if (!result.ok) {
    // Keep the flow armed: the owner probably sent the wrong kind of media.
    armPending(sender, PENDING_ACTION, pending.data, PENDING_TTL_MS);
    return { saved: false, count: stickerCount() };
  }
  armPending(sender, PENDING_ACTION, 'append', PENDING_TTL_MS);
  return { saved: true, count: result.count };
}
