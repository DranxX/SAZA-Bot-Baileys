// By DranxX Creative
/**
 * `.rawmsg` / `.runraw` plumbing that broke in the field:
 *
 *   - The dump cache was in memory, so after any restart `.runraw` answered
 *     "Payload JSON nggak ketemu di pesan yang di-reply." for a dump that was
 *     still in the chat. It now lives in SQLite.
 *   - `.rawmsg` printed plain text with ``` fences instead of the rich code
 *     block the Go bots produce.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import rawmsg from '../plugins/rawmsg.js';
import runraw from '../plugins/runraw.js';
import { clearRawDumps, dumpCount, lookupRawDump, rememberRawDump } from '../lib/rawDump.js';
import { getDB } from '../lib/sqlite.js';
import { remember } from '../lib/mediaCache.js';

const CHAT = '120363000000000000@g.us';

function spySock() {
  const calls = { relay: [], send: [] };
  const sock = {
    relayMessage: async (jid, message, options) => {
      calls.relay.push({ jid, message, options });
      return { key: { id: 'DUMP-SENT-1' } };
    },
    sendMessage: async (jid, content, options) => {
      calls.send.push({ jid, content, options });
      return { key: { id: 'DUMP-SENT-TEXT' } };
    },
    query: async () => ({ tag: 'iq', attrs: {}, content: [] }),
  };
  return { sock, calls };
}

function fakeMessage(overrides = {}) {
  return {
    key: { remoteJid: CHAT, fromMe: true, id: 'CMD-1' },
    id: 'CMD-1',
    chat: CHAT,
    text: '.rawmsg',
    mtype: 'conversation',
    message: { conversation: '.rawmsg' },
    quoted: null,
    reply: async (text) => ({ text }),
    ...overrides,
  };
}

const ctx = (sock, overrides = {}) => ({ sock, prefix: '.', args: [], q: '', isOwner: true, ...overrides });

const image = () => ({
  imageMessage: {
    url: 'https://mmg.whatsapp.net/x',
    mimetype: 'image/jpeg',
    directPath: '/v/t62/x',
    mediaKey: 'a2V5',
  },
});

afterEach(() => {
  clearRawDumps();
});

describe('raw dump cache survives a restart', () => {
  test('a stored dump is readable from SQLite, not just from memory', () => {
    rememberRawDump('DUMP-PERSIST', [{ id: 'PHOTO-1', message: image(), index: -1 }]);
    expect(lookupRawDump('DUMP-PERSIST')).toHaveLength(1);

    // The rows must exist on disk: this is what a restarted process reads.
    const db = getDB('db/media/rawdumps.db');
    const row = db.query('SELECT COUNT(*) AS n FROM raw_dump WHERE dump_id = ?').get('DUMP-PERSIST');
    expect(Number(row.n)).toBe(1);
  });

  test('re-dumping the same bundle replaces it instead of duplicating', () => {
    const payload = [{ id: 'PHOTO-1', message: image(), index: -1 }];
    rememberRawDump('DUMP-TWICE', payload);
    rememberRawDump('DUMP-TWICE', payload);
    expect(lookupRawDump('DUMP-TWICE')).toHaveLength(1);
    expect(dumpCount()).toBeGreaterThan(0);
  });

  test('.runraw replays a cached dump and retargets children', async () => {
    rememberRawDump('DUMP-REPLAY', [
      { id: 'PHOTO-1', message: image(), index: -1 },
      {
        id: 'CHILD',
        index: -1,
        message: {
          messageContextInfo: {
            messageAssociation: {
              associationType: 12,
              parentMessageKey: { id: 'PHOTO-1', remoteJid: CHAT, fromMe: true },
            },
          },
          videoMessage: { url: 'https://mmg.whatsapp.net/v', mimetype: 'video/mp4' },
        },
      },
    ]);

    const { sock, calls } = spySock();
    const message = fakeMessage({
      text: '.runraw',
      quoted: { key: { id: 'DUMP-REPLAY' }, message: { conversation: '' }, text: '' },
    });
    await runraw.handler(message, ctx(sock));

    expect(calls.relay).toHaveLength(2);
    const parentID = calls.relay[0].options.messageId;
    expect(calls.relay[1].message.messageContextInfo.messageAssociation.parentMessageKey.id).toBe(parentID);
  });

  test('a dump the cache does not know still replays from pasted JSON', async () => {
    const { sock, calls } = spySock();
    const message = fakeMessage({
      quoted: { key: { id: 'UNKNOWN-DUMP' }, message: { conversation: '' }, text: JSON.stringify(image()) },
    });
    await runraw.handler(message, ctx(sock));
    expect(calls.relay).toHaveLength(1);
  });
});

describe('.rawmsg renders a rich code block', () => {
  test('sends through the rich builder and caches under the sent ID', async () => {
    remember('CACHE-RAW-1', image());
    const { sock, calls } = spySock();
    const message = fakeMessage({
      text: '.rawmsg',
      quoted: { key: { id: 'CACHE-RAW-1' }, message: image(), text: '' },
    });

    await rawmsg.handler(message, ctx(sock));

    expect(calls.relay).toHaveLength(1);
    const sent = calls.relay[0].message;
    // A rich message carries the code block as a rich response (Baileys nests
    // it under botForwardedMessage), never as a plain conversation body.
    const findRich = (node, depth = 0) => {
      if (!node || typeof node !== 'object' || depth > 6) return null;
      if (node.richResponseMessage) return node.richResponseMessage;
      if (node.interactiveMessage) return node.interactiveMessage;
      for (const value of Object.values(node)) {
        const found = findRich(value, depth + 1);
        if (found) return found;
      }
      return null;
    };
    const rich = findRich(sent);
    expect(rich).not.toBeNull();
    expect(sent.conversation).toBeUndefined();
    // The payload JSON itself must be in there, not just an empty shell.
    expect(JSON.stringify(rich)).toContain('mmg.whatsapp.net');

    // The dump is cached under the ID the rich message was sent with, so a
    // reply to it replays the bundle.
    const dumpID = calls.relay[0].options.messageId;
    expect(lookupRawDump(dumpID).length).toBeGreaterThan(0);
  });
});
