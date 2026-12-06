// By DranxX Creative
/**
 * Per-type replay coverage for `.runraw`: every shape a real capture can hold
 * goes through the handler with a recording socket. This keeps photo, live
 * photo, HD copy, album, live location, poll and video-note replays honest
 * instead of only the happy path being tested.
 *
 * Two replay sources, both covered:
 *   - the dump cache (`.rawmsg` → reply `.runraw`), which keeps original IDs and
 *     is therefore the path that can retarget children,
 *   - pasted JSON text, which has no IDs, so payloads must still go out intact.
 */
import { describe, expect, test } from 'bun:test';
import runraw from '../plugins/runraw.js';
import { rememberRawDump } from '../lib/rawDump.js';

const CHAT = '120363000000000000@g.us';
const MOTION_PHOTO = 12; // waE2E.MessageAssociation.MOTION_PHOTO
const MEDIA_ALBUM = 6; // waE2E.MessageAssociation.MEDIA_ALBUM

function spySock() {
  const calls = { relay: [] };
  const sock = {
    relayMessage: async (jid, message, options) => {
      calls.relay.push({ jid, message, options });
      return 'RELAY-ID';
    },
    sendMessage: async () => ({ key: { id: 'SEND-ID' } }),
  };
  return { sock, calls };
}

function fakeMessage(quoted) {
  return {
    key: { remoteJid: CHAT, fromMe: true, id: 'CMD-1' },
    id: 'CMD-1',
    chat: CHAT,
    text: '.runraw',
    mtype: 'conversation',
    message: { conversation: '.runraw' },
    quoted,
    reply: async (text) => ({ text }),
  };
}

const ctx = (sock, overrides = {}) => ({ sock, prefix: '.', args: [], q: '', isOwner: true, ...overrides });

const image = (extra = {}) => ({
  imageMessage: {
    url: 'https://mmg.whatsapp.net/x',
    mimetype: 'image/jpeg',
    mediaKey: 'a2V5',
    directPath: '/v/t62/x',
    fileSha256: 'c2hh',
    fileEncSha256: 'ZW5j',
    ...extra,
  },
});

/** Wraps content into an associated child of `parentID`. */
function child(parentID, kind, content, wrapped = false) {
  const payload = {
    messageContextInfo: {
      messageAssociation: {
        associationType: kind,
        parentMessageKey: { id: parentID, remoteJid: CHAT, fromMe: true },
      },
    },
    ...content,
  };
  // Some clients deliver children inside this wrapper; both shapes must replay.
  return wrapped ? { associatedChildMessage: { message: payload } } : payload;
}

const motionPhotoChild = (parentID, wrapped) =>
  child(parentID, MOTION_PHOTO, { videoMessage: { url: 'https://mmg.whatsapp.net/v', mimetype: 'video/mp4' } }, wrapped);

const albumItem = (parentID, url) => child(parentID, MEDIA_ALBUM, { imageMessage: { url, mimetype: 'image/jpeg' } });

/** Replays a captured bundle the way `.rawmsg` + reply `.runraw` does. */
async function replayCached(payloads, overrides = {}) {
  const dumpID = 'DUMP-CACHE-1';
  rememberRawDump(
    dumpID,
    payloads.map((p, i) => ({ id: p.id ?? `PAYLOAD-${i}`, message: p.message ?? p })),
  );
  const { sock, calls } = spySock();
  const quoted = { key: { id: dumpID }, message: { conversation: '' }, text: '' };
  await runraw.handler(fakeMessage(quoted), ctx(sock, overrides));
  return calls.relay;
}

/** Replays pasted JSON text, which carries no message IDs. */
async function replayPasted(payloads) {
  const { sock, calls } = spySock();
  const quoted = {
    key: { id: 'PASTED-1' },
    message: { conversation: '' },
    text: payloads.map((p) => JSON.stringify(p)).join('\n'),
  };
  await runraw.handler(fakeMessage(quoted), ctx(sock));
  return calls.relay;
}

describe('.runraw from a captured dump', () => {
  test('replays a photo unchanged with a fresh stanza ID', async () => {
    const relayed = await replayCached([{ id: 'PHOTO-1', message: image() }]);
    expect(relayed).toHaveLength(1);
    expect(relayed[0].jid).toBe(CHAT);
    expect(relayed[0].message.imageMessage.mimetype).toBe('image/jpeg');
    expect(relayed[0].options.messageId).toMatch(/^3EB0[0-9A-F]{16}$/);
  });

  test('replays a live photo pair and retargets the child', async () => {
    const relayed = await replayCached([
      { id: 'PHOTO-1', message: image() },
      { id: 'LIVE-CHILD', message: motionPhotoChild('PHOTO-1') },
    ]);
    expect(relayed).toHaveLength(2);
    const parentID = relayed[0].options.messageId;
    const assoc = relayed[1].message.messageContextInfo.messageAssociation;
    expect(assoc.parentMessageKey.id).toBe(parentID);
    expect(assoc.parentMessageKey.remoteJid).toBe(CHAT);
    expect(assoc.parentMessageKey.fromMe).toBe(true);
    expect(assoc.associationType).toBe(MOTION_PHOTO);
    expect(relayed[1].message.videoMessage).toBeDefined();
  });

  test('retargets a child delivered inside associatedChildMessage', async () => {
    const relayed = await replayCached([
      { id: 'PHOTO-1', message: image() },
      { id: 'LIVE-CHILD', message: motionPhotoChild('PHOTO-1', true) },
    ]);
    expect(relayed).toHaveLength(2);
    const parentID = relayed[0].options.messageId;
    const assoc = relayed[1].message.associatedChildMessage.message.messageContextInfo.messageAssociation;
    expect(assoc.parentMessageKey.id).toBe(parentID);
  });

  test('replays an album container plus items in order', async () => {
    const relayed = await replayCached([
      { id: 'ALBUM-1', message: { albumMessage: { expectedImageCount: 2, expectedVideoCount: 0 } } },
      { id: 'ALBUM-ITEM-1', message: albumItem('ALBUM-1', 'https://mmg.whatsapp.net/a') },
      { id: 'ALBUM-ITEM-2', message: albumItem('ALBUM-1', 'https://mmg.whatsapp.net/b') },
    ]);
    expect(relayed).toHaveLength(3);
    expect(relayed[0].message.albumMessage).toBeDefined();
    const albumID = relayed[0].options.messageId;
    for (const item of relayed.slice(1)) {
      expect(item.message.messageContextInfo.messageAssociation.parentMessageKey.id).toBe(albumID);
    }
  });

  test('replays live location, poll and video note untouched', async () => {
    const liveLocation = {
      liveLocationMessage: { degreesLatitude: -6.2, degreesLongitude: 106.8, accuracyInMeters: 15, sequenceNumber: 7 },
    };
    const poll = {
      pollCreationMessage: {
        name: 'makan apa',
        options: [{ optionName: 'nasi' }, { optionName: 'mie' }],
        selectableOptionsCount: 1,
      },
    };
    const ptv = { ptvMessage: { url: 'https://mmg.whatsapp.net/ptv', mimetype: 'video/mp4' } };
    const voiceNote = { audioMessage: { url: 'https://mmg.whatsapp.net/a.ogg', mimetype: 'audio/ogg; codecs=opus', ptt: true } };
    const sticker = { stickerMessage: { url: 'https://mmg.whatsapp.net/s.webp', mimetype: 'image/webp' } };
    const document = { documentMessage: { url: 'https://mmg.whatsapp.net/d.pdf', fileName: 'laporan.pdf' } };
    const contact = { contactMessage: { displayName: 'Budi', vcard: 'BEGIN:VCARD' } };
    const location = { locationMessage: { degreesLatitude: -6.2, degreesLongitude: 106.8 } };
    const text = { extendedTextMessage: { text: 'cek https://example.com' } };

    for (const payload of [liveLocation, poll, ptv, voiceNote, sticker, document, contact, location, text]) {
      const relayed = await replayCached([{ id: 'SINGLE', message: payload }]);
      expect(relayed).toHaveLength(1);
      const key = Object.keys(payload)[0];
      const sent = relayed[0].message[key];
      expect(sent).toBeDefined();
      // Compare numbers through the proto Long shape so the assertion is about
      // the value the receiver sees, not the encoding.
      const num = (value) => (typeof value === 'number' ? value : Number(value?.low ?? value));
      for (const [field, value] of Object.entries(payload[key])) {
        const got = typeof value === 'number' ? num(sent[field]) : sent[field];
        expect(got).toEqual(value);
      }
      expect(relayed[0].message.messageContextInfo ?? null).toBeNull();
    }
  });

  test('refuses a protocolMessage anywhere in the bundle without sending', async () => {
    const relayed = await replayCached([
      { id: 'PHOTO-1', message: image() },
      { id: 'REVOKE', message: { protocolMessage: { type: 'REVOKE' } } },
    ]);
    expect(relayed).toHaveLength(0);
  });

  test('replays exactly the numbered payload', async () => {
    const relayed = await replayCached(
      [
        { id: 'ONE', message: image() },
        { id: 'TWO', message: image({ url: 'https://mmg.whatsapp.net/second' }) },
      ],
      { q: '2' },
    );
    expect(relayed).toHaveLength(1);
    expect(relayed[0].message.imageMessage.url).toBe('https://mmg.whatsapp.net/second');
  });
});

describe('.runraw from pasted JSON', () => {
  test('relays every payload intact even though pasted dumps carry no IDs', async () => {
    const relayed = await replayPasted([image(), motionPhotoChild('ORIGINAL-PARENT')]);
    expect(relayed).toHaveLength(2);
    expect(relayed[0].message.imageMessage.mimetype).toBe('image/jpeg');
    expect(relayed[1].message.videoMessage).toBeDefined();
  });

  test('refuses a protocolMessage before sending anything', async () => {
    expect(await replayPasted([image(), { protocolMessage: { type: 'REVOKE' } }])).toHaveLength(0);
  });
});
