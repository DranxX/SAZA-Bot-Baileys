// By DranxX Creative
/**
 * JSON payload parsing shared by `.runraw` and `.rstc add`: one WhatsApp text
 * body may hold several JSON code blocks (that is exactly what `.rawmsg`
 * produces), so every top-level object is extracted and decoded separately.
 */
import { proto } from 'baileys';

/** Returns every top-level JSON object in `text`. */
export function extractJsonObjects(text) {
  const out = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  const source = String(text || '');

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
      continue;
    }
    if (ch === '}') {
      if (depth === 0) continue;
      depth--;
      if (depth === 0 && start >= 0) {
        out.push(source.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return out;
}

/** Decodes every JSON object in `text` as a WhatsApp Message payload. */
export function parsePayloads(text) {
  const out = [];
  for (const raw of extractJsonObjects(text)) {
    try {
      const parsed = JSON.parse(raw, (_key, value) => {
        // `.rawmsg` prints binary fields as `b64:<base64>` so the dump stays
        // copy-pasteable; turn them back into bytes before encoding.
        if (typeof value === 'string' && value.startsWith('b64:')) {
          return new Uint8Array(Buffer.from(value.slice(4), 'base64'));
        }
        return value;
      });
      const message = proto.Message.decode(proto.Message.encode(parsed).finish());
      const hasContent = Object.keys(message).some(
        (key) =>
          (key === 'conversation' || key.includes('Message')) &&
          key !== 'senderKeyDistributionMessage' &&
          key !== 'messageContextInfo',
      );
      if (!hasContent) continue;
      out.push({ id: '', message, index: -1 });
    } catch {
      continue;
    }
  }
  return out;
}

/** Renders a payload as indented JSON, encoding binary fields as base64. */
export function payloadToJson(message) {
  try {
    return JSON.stringify(
      message,
      (_key, value) => {
        if (value instanceof Uint8Array) return `b64:${Buffer.from(value).toString('base64')}`;
        if (typeof value === 'bigint') return value.toString();
        return value;
      },
      2,
    );
  } catch (err) {
    return JSON.stringify({ error: `marshal gagal: ${err.message}` });
  }
}
