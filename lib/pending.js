// By DranxX Creative
/**
 * Shared per-sender pending action.
 *
 * A few commands need a second message to finish their job: `.rstc --set` arms
 * a capture and the next sticker the owner sends becomes part of the set. One
 * slot per sender keeps the state unambiguous — the newest intent wins.
 */
const slots = new Map();

/** Arms an action for `sender`, replacing any previous one. */
export function armPending(sender, action, data, ttlMs) {
  if (!sender || !action) return;
  slots.set(sender, { action, data, until: Date.now() + ttlMs });
}

/** Consumes the slot when it matches `action` and has not expired. */
export function takePending(sender, action) {
  if (!sender) return null;
  const slot = slots.get(sender);
  if (!slot) return null;
  if (Date.now() > slot.until) {
    slots.delete(sender);
    return null;
  }
  if (slot.action !== action) return null;
  slots.delete(sender);
  return slot;
}

/** Test/ops helper: drops every armed slot. */
export function clearPending() {
  slots.clear();
}
