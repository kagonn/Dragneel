// Auto delete pesan di channel target. Konfigurasi per server:
//   { enabled, channelIds[], from: all|bot|user, match: contains|exact|regex,
//     keywords[], delaySeconds, ignoreCommands }
// `keywords` kosong = semua pesan. `from` bot = semua bot (termasuk bot ini).
const { getGuildSettings, matchPrefix } = require('../utils/storage');

const FROMS = ['all', 'bot', 'user'];
const MATCHES = ['contains', 'exact', 'regex'];
const BOT_MODES = ['off', 'include', 'exclude'];

function normalizeFrom(value) {
  const v = String(value || '').toLowerCase();
  return FROMS.includes(v) ? v : 'all';
}

function normalizeMatch(value) {
  const v = String(value || '').toLowerCase();
  return MATCHES.includes(v) ? v : 'contains';
}

function normalizeKeywords(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(item => String(item ?? '').trim()).filter(Boolean))];
}

function normalizeBotMode(value) {
  const v = String(value || '').toLowerCase();
  return BOT_MODES.includes(v) ? v : 'off';
}

function normalizeIds(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(id => String(id ?? '').trim()).filter(id => /^\d{17,20}$/.test(id)))];
}

function matchesFrom(message, from) {
  const isBot = Boolean(message?.author?.bot);
  if (from === 'bot') return isBot;
  if (from === 'user') return !isBot;
  return true;
}

// Filter bot berdasarkan daftar ID. Hanya berlaku untuk pesan bot; pesan user
// tidak terpengaruh. `include` = hanya bot di daftar, `exclude` = semua bot
// kecuali yang di daftar.
function matchesBot(message, config) {
  if (!message?.author?.bot) return true;
  const mode = normalizeBotMode(config?.botMode);
  if (mode === 'off') return true;
  const listed = normalizeIds(config?.botIds).includes(message.author.id);
  return mode === 'include' ? listed : !listed;
}

function matchesContent(content, match, keywords) {
  const list = normalizeKeywords(keywords);
  if (!list.length) return true;
  const text = String(content || '');
  if (match === 'regex') {
    return list.some(pattern => {
      try { return new RegExp(pattern, 'i').test(text); } catch { return false; }
    });
  }
  if (match === 'exact') {
    const trimmed = text.trim().toLowerCase();
    return list.some(keyword => trimmed === keyword.toLowerCase());
  }
  const lower = text.toLowerCase();
  return list.some(keyword => lower.includes(keyword.toLowerCase()));
}

// Pengecualian: pesan tidak dihapus bila ID-nya ada di `keepIds` atau isinya
// cocok dengan `keepKeywords`. Berlaku untuk human maupun bot.
function matchesKeep(message, config) {
  const ids = normalizeIds(config?.keepIds);
  if (ids.includes(String(message?.id || ''))) return true;
  const keywords = normalizeKeywords(config?.keepKeywords);
  if (!keywords.length) return false;
  // Kalau keepBotIds diisi, pengecualian isi hanya berlaku untuk bot tersebut.
  const keepBots = normalizeIds(config?.keepBotIds);
  if (keepBots.length && !keepBots.includes(String(message?.author?.id || ''))) return false;
  return matchesContent(message?.content, normalizeMatch(config?.keepMatch), keywords);
}

function isCommandMessage(message, prefix) {
  if (!prefix) return false;
  return matchPrefix(message?.content || '', prefix) !== null;
}

// Cek apakah pesan cocok dengan konfigurasi (tanpa menghapus).
function shouldDelete(message, config, prefix) {
  if (!message || !config?.enabled) return false;
  if (!message.guildId || message.system) return false;
  const channelIds = Array.isArray(config.channelIds) ? config.channelIds : [];
  if (!channelIds.includes(message.channelId)) return false;
  if (matchesKeep(message, config)) return false;
  if (config.ignoreCommands && isCommandMessage(message, prefix)) return false;
  if (!matchesFrom(message, config.from)) return false;
  if (!matchesBot(message, config)) return false;
  return matchesContent(message.content, config.match, config.keywords);
}

async function handleMessage(message) {
  if (!message || !message.guildId) return false;
  const settings = getGuildSettings(message.guildId);
  const config = settings.autoDelete;
  if (!shouldDelete(message, config, settings.prefix)) return false;
  const delay = Math.max(0, Number(config.delaySeconds) || 0) * 1000;
  if (delay > 0) {
    setTimeout(() => { message.delete().catch(() => {}); }, delay).unref?.();
  } else {
    await message.delete().catch(() => {});
  }
  return true;
}

function describe(config) {
  const c = config || {};
  const fromLabel = { all: 'semua', bot: 'bot', user: 'user' }[normalizeFrom(c.from)] || 'semua';
  const matchLabel = { contains: 'mengandung', exact: 'sama persis', regex: 'regex' }[normalizeMatch(c.match)];
  const keywords = normalizeKeywords(c.keywords);
  const botMode = normalizeBotMode(c.botMode);
  const botIds = normalizeIds(c.botIds);
  const botLabel = { off: 'nonaktif', include: 'hanya bot di daftar', exclude: 'semua bot kecuali daftar' }[botMode];
  const keepIds = normalizeIds(c.keepIds);
  const keepKeywords = normalizeKeywords(c.keepKeywords);
  const keepBots = normalizeIds(c.keepBotIds);
  const keepParts = [];
  if (keepIds.length) keepParts.push('ID ' + keepIds.map(id => '`' + id + '`').join(', '));
  if (keepKeywords.length) keepParts.push('isi ' + keepKeywords.map(k => '`' + k + '`').join(', '));
  if (keepBots.length) keepParts.push('hanya bot ' + keepBots.map(id => '`' + id + '`').join(', '));
  return [
    `**Auto Delete:** ${c.enabled ? 'aktif' : 'nonaktif'}`,
    `**Channel target:** ${(c.channelIds || []).length ? c.channelIds.map(id => `<#${id}>`).join(', ') : '-'}`,
    `**Dari:** ${fromLabel}`,
    `**Filter bot:** ${botLabel}${botIds.length ? ' — ' + botIds.map(id => '`' + id + '`').join(', ') : ''}`,
    `**Cocok isi:** ${matchLabel}${keywords.length ? ' — ' + keywords.map(k => '`' + k + '`').join(', ') : ' (kosong = semua pesan)'}`,
    `**Dikecualikan:** ${keepParts.length ? keepParts.join(' • ') : '-'}`,
    `**Jeda hapus:** ${Math.max(0, Number(c.delaySeconds) || 0)} detik`,
    `**Abaikan perintah:** ${c.ignoreCommands ? 'ya' : 'tidak'}`,
  ].join('\n');
}

module.exports = {
  FROMS, MATCHES, BOT_MODES, normalizeFrom, normalizeMatch, normalizeKeywords,
  normalizeBotMode, normalizeIds, matchesFrom, matchesBot, matchesContent, matchesKeep,
  isCommandMessage, shouldDelete, handleMessage, describe,
};
