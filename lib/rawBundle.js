// By DranxX Creative
/**
 * Bundle assembly for `.rawmsg` / `.runraw`.
 *
 * A logical WhatsApp message can span several wire messages (see
 * lib/associatedCache.js). `buildRawBundle` walks up to the root of such a
 * group and collects every associated child breadth-first, so an album item
 * that itself carries an HD child is bundled too.
 */
import { lookup } from './mediaCache.js';
import { associationOf, lookupAssociated } from './associatedCache.js';

const MAX_DEPTH = 4;
const MAX_PAYLOADS = 32;

/**
 * Resolves the logical message behind a quoted ID.
 * Returns the root ID plus every payload, root first.
 */
export function buildRawBundle(id) {
  let rootID = id;
  let root = lookup(id);
  if (!root) return { rootID: id, payloads: [] };

  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    const assoc = associationOf(root);
    const parentID = assoc?.parentMessageKey?.id;
    if (!parentID || parentID === rootID) break;
    const parent = lookup(parentID);
    if (!parent) break;
    rootID = parentID;
    root = parent;
  }

  const payloads = [{ id: rootID, message: root, index: -1 }];
  const seen = new Set([rootID]);
  const queue = [rootID];

  while (queue.length > 0 && payloads.length < MAX_PAYLOADS) {
    const parentID = queue.shift();
    for (const child of lookupAssociated(parentID)) {
      if (!child.id || seen.has(child.id)) continue;
      seen.add(child.id);
      payloads.push(child);
      queue.push(child.id);
      if (payloads.length >= MAX_PAYLOADS) break;
    }
  }
  return { rootID, payloads };
}

/**
 * Completes a stored dump with every child the cache still knows about.
 * Dumps captured before association indexing existed hold only the root; this
 * is what makes those old dumps replay as a live photo instead of a photo.
 */
export function enrichBundle(payloads) {
  if (payloads.length === 0) return payloads;
  const seen = new Set(payloads.map((payload) => payload.id).filter(Boolean));
  const out = [...payloads];
  const queue = payloads.map((payload) => payload.id).filter(Boolean);

  while (queue.length > 0 && out.length < MAX_PAYLOADS) {
    const parentID = queue.shift();
    for (const child of lookupAssociated(parentID)) {
      if (!child.id || seen.has(child.id)) continue;
      seen.add(child.id);
      out.push(child);
      queue.push(child.id);
      if (out.length >= MAX_PAYLOADS) break;
    }
  }
  return out;
}

/** Caps a bundle before replay so one dump cannot blast hundreds of messages. */
export function capBundle(payloads) {
  return payloads.length > MAX_PAYLOADS ? payloads.slice(0, MAX_PAYLOADS) : payloads;
}
