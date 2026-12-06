// By DranxX Creative
/**
 * Unit tests for `.rawmsg` / `.runraw` plumbing: associated-child indexing,
 * bundle assembly and enrichment, and JSON payload extraction from a dump.
 */
import { describe, expect, test } from 'bun:test';
import { clearAssociated, lookupAssociated, rememberAssociated } from '../lib/associatedCache.js';
import { remember } from '../lib/mediaCache.js';
import { buildRawBundle, enrichBundle } from '../lib/rawBundle.js';
import { extractJsonObjects, parsePayloads } from '../lib/rawJson.js';

const MOTION_PHOTO = 12;

function livePhotoChild(parentID) {
  return {
    messageContextInfo: {
      messageAssociation: {
        associationType: MOTION_PHOTO,
        parentMessageKey: { id: parentID, remoteJid: '120363000000000001@g.us', fromMe: false },
      },
    },
    associatedChildMessage: {
      message: { videoMessage: { url: 'https://example.test/live.mp4', seconds: 2 } },
    },
  };
}

describe('associated cache', () => {
  test('indexes a child under its parent and dedupes redelivery', () => {
    clearAssociated();
    rememberAssociated('B-PARENT-A-CHILD', livePhotoChild('B-PARENT-A'));
    rememberAssociated('B-PARENT-A-CHILD', livePhotoChild('B-PARENT-A'));
    const children = lookupAssociated('B-PARENT-A');
    expect(children).toHaveLength(1);
  });

  test('ignores a message without an association or with itself as parent', () => {
    clearAssociated();
    rememberAssociated('B-SELF-1', { conversation: 'halo' });
    rememberAssociated('B-SELF-2', {
      messageContextInfo: { messageAssociation: { associationType: 12, parentMessageKey: { id: 'B-SELF-2' } } },
    });
    expect(lookupAssociated('B-SELF-1')).toHaveLength(0);
    expect(lookupAssociated('B-SELF-2')).toHaveLength(0);
  });
});

describe('raw bundle', () => {
  test('dumps parent plus child for a live photo', () => {
    clearAssociated();
    remember('B-BUNDLE-PARENT', { imageMessage: { url: 'https://example.test/p.jpg' } });
    rememberAssociated('B-BUNDLE-CHILD', livePhotoChild('B-BUNDLE-PARENT'));

    const { rootID, payloads } = buildRawBundle('B-BUNDLE-PARENT');
    expect(rootID).toBe('B-BUNDLE-PARENT');
    expect(payloads).toHaveLength(2);
    expect(payloads[1].id).toBe('B-BUNDLE-CHILD');
  });

  test('enrichBundle recovers a child missing from an old dump', () => {
    clearAssociated();
    remember('B-ENRICH-PARENT', { imageMessage: { url: 'https://example.test/p.jpg' } });
    rememberAssociated('B-ENRICH-CHILD', livePhotoChild('B-ENRICH-PARENT'));

    const stored = [{ id: 'B-ENRICH-PARENT', message: { imageMessage: {} }, index: -1 }];
    const enriched = enrichBundle(stored);
    expect(enriched).toHaveLength(2);
    expect(enriched[1].id).toBe('B-ENRICH-CHILD');
  });

  test('enrichBundle is idempotent', () => {
    clearAssociated();
    remember('B-IDEMP-PARENT', { imageMessage: {} });
    rememberAssociated('B-IDEMP-CHILD', livePhotoChild('B-IDEMP-PARENT'));

    const once = enrichBundle([{ id: 'B-IDEMP-PARENT', message: { imageMessage: {} }, index: -1 }]);
    const twice = enrichBundle(once);
    expect(twice).toHaveLength(once.length);
  });
});

describe('json payload extraction', () => {
  test('finds every top-level object, ignoring braces inside strings', () => {
    const text = '```json\n{"conversation":"a } b"}\n```\n```json\n{"imageMessage":{"caption":"x"}}\n```';
    const objects = extractJsonObjects(text);
    expect(objects).toHaveLength(2);
    expect(JSON.parse(objects[0]).conversation).toBe('a } b');
  });

  test('decodes a dump back into payloads, including base64 binary fields', () => {
    const dump = '{"imageMessage":{"mediaKey":"b64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}}';
    const payloads = parsePayloads(dump);
    expect(payloads).toHaveLength(1);
    expect(payloads[0].message.imageMessage.mediaKey.length).toBe(32);
  });

  test('skips blocks that are not message payloads', () => {
    expect(parsePayloads('{"nothing": 1}')).toHaveLength(0);
  });
});
