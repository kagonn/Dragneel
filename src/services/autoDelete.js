// Auto delete pesan di channel target. Konfigurasi per server:
//   { enabled, channelIds[], from: all|bot|user, match: contains|exact|regex,
//     keywords[], delaySeconds, ignoreCommands }
// `keywords` kosong = semua pesan. `from` bot = semua bot (termasuk bot ini).
const { getGuildSettings, matchPrefix } = require('../utils/storage');

const FROMS = ['all', 'bot', 'user'];
const MATCHES = ['contains', 'exact', 'regex'];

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

function matchesFrom(message, from) {
  const isBot = Boolean(message?.author?.bot);
  if (from === 'bot') return isBot;
  if (from === 'user') return !isBot;
  return true;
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
  if (config.ignoreCommands && isCommandMessage(message, prefix)) return false;
  if (!matchesFrom(message, config.from)) return false;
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
  return [
    `**Auto Delete:** ${c.enabled ? 'aktif' : 'nonaktif'}`,
    `**Channel target:** ${(c.channelIds || []).length ? c.channelIds.map(id => `<#${id}>`).join(', ') : '-'}`,
    `**Dari:** ${fromLabel}`,
    `**Cocok isi:** ${matchLabel}${keywords.length ? ' — ' + keywords.map(k => '`' + k + '`').join(', ') : ' (kosong = semua pesan)'}`,
    `**Jeda hapus:** ${Math.max(0, Number(c.delaySeconds) || 0)} detik`,
    `**Abaikan perintah:** ${c.ignoreCommands ? 'ya' : 'tidak'}`,
  ].join('\n');
}

module.exports = {
  FROMS, MATCHES, normalizeFrom, normalizeMatch, normalizeKeywords,
  matchesFrom, matchesContent, isCommandMessage, shouldDelete, handleMessage, describe,
};
