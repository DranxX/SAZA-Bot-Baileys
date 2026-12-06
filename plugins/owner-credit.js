// By DranxX Creative
import { setPremiumCredits, addPremiumCredits, removePremiumCredits } from '../lib/premiumStore.js';

// ── Helpers (sama pola dengan owner-premium) ──────────────────────────────

function getTarget(message, args) {
  if (message.quoted?.sender) {
    return { jid: message.quoted.sender, consumedArgs: 0 };
  }

  const mentioned = message.mentionedJid?.[0];
  if (mentioned) {
    return { jid: mentioned, consumedArgs: 0 };
  }

  let hasNumberArg = false;
  for (const arg of args || []) {
    const stripped = arg.replace(/\D/g, '');
    if (stripped.length >= 7) {
      hasNumberArg = true;
      break;
    }
  }

  if (!hasNumberArg && message.chat && !message.chat.endsWith('@g.us')) {
    return { jid: message.chat, consumedArgs: 0 };
  }

  const raw = String(args?.[0] || '').replace(/[^0-9]/g, '');
  if (raw) {
    return { jid: `${raw}@s.whatsapp.net`, consumedArgs: 1 };
  }

  return { jid: null, consumedArgs: 0 };
}

function targetPhone(jid, groupMetadata) {
  if (!jid) return '';
  if (jid.endsWith('@s.whatsapp.net')) {
    return jid.split(':')[0].split('@')[0];
  }
  return '';
}

function replyMention(sock, message, text, mentions) {
  return sock.sendMessage(message.chat, {
    text,
    mentions
  }, {
    quoted: message,
    ephemeralExpiration: message.contextInfo?.expiration
  });
}

function mention(number) {
  return `@${number}`;
}

function phoneJid(number) {
  return `${number}@s.whatsapp.net`;
}

// ── Plugin ────────────────────────────────────────────────────────────────

export default {
  command: ['addcredit', 'decredit', 'setcredit'],
  description: 'Kelola credit premium (tambah/kurangi/atur)',
  category: 'owner',

  handler: async (message, { commandName, args, isOwner, sock, groupMetadata }) => {
    if (!isOwner) return;

    const target = getTarget(message, args);
    if (!target.jid) return message.reply('Target wajib reply/tag/nomor.');

    const amount = parseInt((args || []).find(a => /^\d+$/.test(a)), 10);
    if (!amount || amount < 0) {
      return message.reply(`Jumlah credit wajib berupa angka, contoh: .${commandName} @user 10`);
    }

    const number = targetPhone(target.jid, groupMetadata);
    const mentions = number ? [phoneJid(number)] : [];
    const display = number ? mention(number) : 'User';

    let result;
    let verb;
    if (commandName === 'addcredit') {
      result = addPremiumCredits(target.jid, null, groupMetadata, amount);
      verb = `+${amount} credit`;
    } else if (commandName === 'decredit') {
      result = removePremiumCredits(target.jid, null, groupMetadata, amount);
      verb = `-${amount} credit`;
    } else {
      result = setPremiumCredits(target.jid, null, groupMetadata, amount);
      verb = `credit diatur ke ${amount}`;
    }

    if (!result.ok) return message.reply(`${display} ${result.error}`);
    return replyMention(sock, message, `${display} ${verb}.\nCredits: ${result.entry.credits}.`, mentions);
  }
};
