// By DranxX Creative
import { getPlugin, getAllPlugins } from './lib/pluginLoader.js';
import { isBanned, addTemporaryBan } from './lib/banStore.js';
import { getPremiumProfile } from './lib/premiumStore.js';
import { cached as cachedLoad, invalidate } from './lib/singleflight.js';
import { check as checkAntispam, sweep as antispamSweep } from './lib/antispam.js';
import { logTag } from './lib/logger.js';
import { run as gatedRun } from './lib/commandGate.js';
import { isSelfGroup } from './lib/selfGroup.js';
import config from './lib/config.js';

const ACTIVE_AI = new Map();

// ── Group metadata cache: single-flight + 24h TTL + stale fallback (per chat JID) ──
const GROUP_METADATA_TTL_MS = 86400000; // 24h
const registeredSocks = new WeakSet();

async function getGroupMetadata(sock, chatJid) {
  if (!registeredSocks.has(sock)) {
    registeredSocks.add(sock);
    sock.ev.on('group-participants.update', (update) => invalidate('gm:' + update.id));
    sock.ev.on('groups.update', (updates) => {
      for (const u of updates) invalidate('gm:' + u.id);
    });
  }
  return cachedLoad('gm:' + chatJid, GROUP_METADATA_TTL_MS, () => sock.groupMetadata(chatJid));
}

// Periodic cleanup of antispam tracking; unref so it never holds the process alive
setInterval(() => antispamSweep(), 5 * 60 * 1000).unref?.();

// ── LID→phone cache ──────────────────────────────────────────────────
const lidPhoneCache = new Map();

async function resolveLidPhone(sock, jid) {
  if (!jid?.endsWith('@lid')) return null;
  if (lidPhoneCache.has(jid)) return lidPhoneCache.get(jid);
  try {
    const pn = await sock.signalRepository?.lidMapping?.getPNForLID(jid);
    if (pn) { lidPhoneCache.set(jid, pn); return pn; }
  } catch {}
  // Jangan cache kegagalan — percobaan berikutnya harus tetap mencoba resolve.
  return null;
}

// ── Helpers ──────────────────────────────────────────────────────────
function cleanPhone(jid) { return (jid || '').replace(/@.*$/, '').replace(/:.*$/, ''); }

/**
 * Whether a group participant is the identity described by phone and/or lid.
 * Modern groups address members by LID, so matching only `participant.id`
 * silently turned real admins into "not admin".
 */
function participantMatches(participant, phone, lid) {
  const ids = [participant?.id, participant?.phoneNumber, participant?.lid]
    .map((id) => cleanPhone(id).replace(/\D/g, ''))
    .filter(Boolean);
  return ids.some((id) => (phone && id === phone) || (lid && id === lid));
}

/** Resolves the group admin flags for this sender / this bot session. */
function resolveAdminFlags(groupMetadata, senderPhone, senderLid, botNum, botLid) {
  let isGroupAdmin = false;
  let isBotGroupAdmin = false;
  for (const participant of groupMetadata?.participants || []) {
    const isAdmin = participant?.admin === 'admin' || participant?.admin === 'superadmin';
    if (!isAdmin) continue;
    if (participantMatches(participant, senderPhone, senderLid)) isGroupAdmin = true;
    if (participantMatches(participant, botNum, botLid)) isBotGroupAdmin = true;
  }
  return { isGroupAdmin, isBotGroupAdmin };
}

// ── Main handler ─────────────────────────────────────────────────────
export async function msgHandler(upsert, sock, message) {
  const _receivedAt = Date.now();
  try {
    if (!message?.sender) return;
    const text = message.text || '';

    const isGroup = message.isGroup;
    const sender = message.sender;

    let groupMetadata = null;
    if (isGroup) {
      try { groupMetadata = await getGroupMetadata(sock, message.chat); } catch {}
    }

    let cleanSender = cleanPhone(sender).replace(/\D/g, '');
    if (sender.endsWith('@lid')) {
      let resolved = null;
      if (groupMetadata?.participants) {
        const p = groupMetadata.participants.find(part => part.id && (part.id === sender || part.id.startsWith(cleanPhone(sender) + '@')));
        if (p?.phoneNumber) resolved = p.phoneNumber;
      }
      if (!resolved) {
        resolved = await resolveLidPhone(sock, sender);
      }
      if (resolved) cleanSender = cleanPhone(resolved).replace(/\D/g, '');
    }

    const ownerNum = String(config.owner || '').replace(/\D/g, '');
    const botNum = String(config.bot || '').replace(/\D/g, '');
    const isOwner = message.key.fromMe || cleanSender === ownerNum || cleanSender === botNum;

    const senderLid = sender.endsWith('@lid') ? cleanPhone(sender).replace(/\D/g, '') : '';
    const botLid = cleanPhone(sock.user?.lid || sock.user?.id || '').replace(/\D/g, '');
    const { isGroupAdmin, isBotGroupAdmin } = isGroup
      ? resolveAdminFlags(groupMetadata, cleanSender, senderLid, botNum, botLid)
      : { isGroupAdmin: false, isBotGroupAdmin: false };

    for (const p of getAllPlugins()) {
      if (p.before) try { await p.before(message, { sock, text, isGroup, isOwner, config, budy: text }); } catch {}
    }

    if (!text) return;

    const status = config.status || 'public';
    if (status === 'self' && cleanSender !== botNum && cleanSender !== ownerNum) return;
    if (status === 'ponly' && isGroup) return;
    if (status === 'gonly' && !isGroup) return;

    // Ban check (silent)
    if (!isOwner) {
      const senderLid = sender.endsWith('@lid') ? sender : null;
      const banResult = isBanned(sender, senderLid, groupMetadata);
      if (banResult.banned) return;
    }

    // Per-group self mode: groups in the list only serve the owner (or the bot
    // itself). Dropped silently so the gate never leaks its own existence.
    if (isGroup && !isOwner && cleanSender !== botNum && isSelfGroup(message.chat)) return;

    const prefix = config.prefix || '.';
    let cmdName = '', args = [];
    if (text.startsWith(prefix)) {
      const parts = text.slice(prefix.length).trim().split(/\s+/);
      cmdName = parts[0]?.toLowerCase() || '';
      args = parts.slice(1);
    } else if (text.startsWith('$ ') && isOwner) {
      cmdName = '$'; args = [text.slice(2).trim()];
    }
    if (!cmdName) return;

    const plugin = getPlugin(cmdName);
    if (!plugin) return;

    // A hidden command is unavailable in this session (for example .rvo on a
    // web-class pairing). It answers with the reason instead of silence.
    if (plugin.hidden?.()) {
      if (plugin.hiddenReply) return message.reply(plugin.hiddenReply);
      return;
    }

    // ── Tier resolve + anti-spam (per contact, sebelum mutation apa pun) ──
    let isPremium = false;
    if (!isOwner) {
      const pJid = cleanSender ? cleanSender + '@s.whatsapp.net' : sender;
      const senderLid = sender.endsWith('@lid') ? sender : null;
      isPremium = !!getPremiumProfile(pJid, senderLid, groupMetadata).isPremium;

      const raw = upsert?.messages?.[0];
      const msgTsMs = raw?.messageTimestamp ? Math.round(raw.messageTimestamp * 1000) : 0;
      const spam = checkAntispam(cleanSender, { isOwner, isPremium }, config, msgTsMs);
      if (!spam.allowed) {
        if (spam.ban) {
          addTemporaryBan(sender, groupMetadata, Math.ceil(spam.banMs / 1000), 'spam');
          return message.reply(`🚫 Kamu di-banned sementara (${Math.round(spam.banMs / 60000)} menit) karena spam command.`);
        }
        if (spam.warn) return message.reply('⚠️ Jangan spam command. Beri jeda sebentar antar command ya.');
        return;
      }
    }

    const ukey = cleanPhone(sender);
    if (plugin.category === 'ai') {
      const act = ACTIVE_AI.get(ukey);
      if (act && Date.now() - act < 300000) return message.reply('⏳ AI sedang memproses. Tunggu selesai dulu ya.');
      ACTIVE_AI.set(ukey, Date.now());
    }

    const ctx = { sock, message, prefix, args, q: args.join(' '), budy: text, commandName: cmdName, sender, isGroup, isOwner, ownerNum, botNum, groupMetadata, isGroupAdmin, isBotGroupAdmin, _receivedAt, senderPhone: cleanSender, pushname: message.pushName || '' };

    // Execution log
    const chatType = isGroup ? 'group' : 'dm';
    logTag('cmd', `${cmdName} ${cleanSender} (${chatType})` + (args.length ? ' args: ' + args.join(' ') : ''));

    const tier = (isOwner || isPremium) ? 'premium' : 'free';
    try {
      await gatedRun(cleanSender, tier, () => plugin.handler(message, ctx), config, { parallel: !!plugin.parallel });
    } catch (err) {
      if (err.code === 'EBUSY') await message.reply('⏳ Masih ada command yang diproses. Tunggu sebentar ya.').catch(() => {});
      else if (err.code === 'EQUEUEFULL') await message.reply('⏳ Antrean command penuh. Coba lagi sebentar lagi.').catch(() => {});
      else if (err.code === 'ETIMEDOUT') await message.reply('⏳ Command kamu kehabisan waktu menunggu antrean. Coba lagi ya.').catch(() => {});
      else {
        console.error('[' + cmdName + ']', err.message);
        await message.reply('Error: ' + err.message).catch(() => {});
      }
    } finally { if (plugin.category === 'ai') ACTIVE_AI.delete(ukey); }
  } catch (err) { console.error('[handler]', err.message); }
}
