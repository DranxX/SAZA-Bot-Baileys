// By DranxX Creative
/**
 * Regression tests for raw-payload sends.
 *
 * Baileys' `sendMessage()` rebuilds content through its typed builder and
 * rejects a raw IMessage with "Invalid media type", so `.rstc` annotations,
 * `.tema` protocol messages and `.runraw` payloads must go through
 * `relayMessage()`. These tests pin that down without a live socket.
 */
import { describe, expect, test } from 'bun:test';
import runraw from '../plugins/runraw.js';
import tema from '../plugins/tema.js';

function spySock() {
  const calls = { relay: [], send: [] };
  const sock = {
    relayMessage: async (jid, message, options) => {
      calls.relay.push({ jid, message, options });
      return 'RELAY-ID';
    },
    sendMessage: async (jid, content, options) => {
      calls.send.push({ jid, content, options });
      return { key: { id: 'SEND-ID' } };
    },
    query: async () => ({ tag: 'iq', attrs: {}, content: [] }),
  };
  return { sock, calls };
}

function fakeMessage(overrides = {}) {
  return {
    key: { remoteJid: '120363000000000000@g.us', fromMe: true, id: 'CMD-1' },
    id: 'CMD-1',
    chat: '120363000000000000@g.us',
    sender: '628111@s.whatsapp.net',
    senderPhone: '628111',
    isGroup: true,
    fromMe: true,
    text: '.runraw',
    mtype: 'conversation',
    message: { conversation: '.runraw' },
    quoted: null,
    reply: async (text) => ({ text }),
    react: async () => ({}),
    ...overrides,
  };
}

function ctx(sock, overrides = {}) {
  return {
    sock,
    prefix: '.',
    args: [],
    q: '',
    budy: '',
    isGroup: true,
    isGroupAdmin: true,
    isOwner: true,
    ownerNum: '628111',
    botNum: '628222',
    ...overrides,
  };
}

describe('raw payload sends use relayMessage', () => {
  test('.runraw relays a pasted JSON payload instead of sendMessage', async () => {
    const { sock, calls } = spySock();
    const message = fakeMessage({
      quoted: {
        key: { id: 'DUMP-1', fromMe: true, remoteJid: '120363000000000000@g.us' },
        message: { conversation: '```json\n{"conversation":"halo"}\n```' },
        text: '```json\n{"conversation":"halo"}\n```',
      },
    });

    await runraw.handler(message, ctx(sock));

    expect(calls.relay).toHaveLength(1);
    expect(calls.send).toHaveLength(0);
    expect(calls.relay[0].message.conversation).toBe('halo');
  });

  test('.runraw refuses a protocolMessage payload', async () => {
    const { sock, calls } = spySock();
    const message = fakeMessage({
      quoted: {
        key: { id: 'DUMP-2', fromMe: true, remoteJid: '120363000000000000@g.us' },
        message: { conversation: 'x' },
        text: '```json\n{"protocolMessage":{"type":0}}\n```',
      },
    });

    await runraw.handler(message, ctx(sock));

    expect(calls.relay).toHaveLength(0);
    expect(calls.send).toHaveLength(0);
  });

  test('.tema relays the CHAT_THEME_SETTING protocol message', async () => {
    const { sock, calls } = spySock();
    const message = fakeMessage({ text: '.tema pink', message: { conversation: '.tema pink' } });

    await tema.handler(message, ctx(sock, { q: 'pink', args: ['pink'] }));

    expect(calls.relay).toHaveLength(1);
    expect(calls.send).toHaveLength(0);
    const relayed = calls.relay[0].message;
    expect(relayed.protocolMessage.type).toBe(34);
    expect(relayed.protocolMessage.chatThemeSetting.solidColor).toBeDefined();
  });

  test('.tema rejects a non-admin caller', async () => {
    const { sock, calls } = spySock();
    const message = fakeMessage({ text: '.tema pink' });

    await tema.handler(message, ctx(sock, { q: 'pink', args: ['pink'], isGroupAdmin: false, isOwner: false }));

    expect(calls.relay).toHaveLength(0);
  });
});
