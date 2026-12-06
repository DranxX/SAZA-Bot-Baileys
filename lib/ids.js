// By DranxX Creative
/**
 * Stanza IDs for messages we send ourselves.
 *
 * WhatsApp keeps a client-supplied ID, which is what makes a dump cacheable
 * under a predictable key: `.rawmsg` picks the ID before sending, so a reply to
 * that message resolves to the cached bundle instead of to a normalized quoted
 * copy.
 */
import { randomBytes } from 'node:crypto';

/** Generates a WhatsApp-shaped stanza ID (3EB0 + 16 hex characters). */
export function generateMessageID() {
  return '3EB0' + randomBytes(8).toString('hex').toUpperCase();
}
