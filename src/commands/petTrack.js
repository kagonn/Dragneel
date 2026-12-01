// Command catchlist Pet Tracker: `[prefix]pettrack` / `[prefix]pt` (dpt).
// `dpt` = tampilkan catchlist; `dpt L M` = track & tampilkan rank Legendary/Mythic.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { getGuildSettings } = require('../utils/storage');
const storage = require('../utils/petTrackerStorage');
const { RANK_ALIASES, RANK_EMOJI, normalizeRanks, rankEmoji, rankEmojis } = require('../utils/petRanks');

const BUTTON_PREFIX = 'pettrack:';
const PAGE_SIZE = 10;
const WIB_OFFSET = 7 * 60 * 60 * 1000;
const COLOR = 0x2b8fd9;

function helpText(prefix) {
  return [
    '🐾 **Pet Tracker** — catat pet yang kamu temukan saat hunt (global, lintas server).',
    `\`${prefix}pt\` — lihat catchlist`,
    `\`${prefix}pt L M\` — track & tampilkan rank Legendary + Mythic`,
    `\`${prefix}pt add S\` / \`${prefix}pt remove S\` — tambah/hapus rank yang di-track`,
    `\`${prefix}pt on\` / \`${prefix}pt off\` — aktif/nonaktif`,
    `\`${prefix}pt status\` — lihat konfigurasi`,
    `\`${prefix}pt delete all confirm\` — hapus semua catchlist kamu`,
    `\`${prefix}pt delete L M\` — hapus catchlist rank Legendary/Mythic`,
    '',
    'Huruf rank: C common, U uncommon, R rare, E epic, M mythic, L legendary, F fabled, S special, H hidden, D distorted, CP cpatreon, P patreon, G gem, N normal.',
  ].join('\n');
}

function statusText(config, specialTokens = {}) {
  return `**Pet Tracker:** ${config.enabled ? 'aktif' : 'nonaktif'}\n**Tracked ranks:** ${rankEmojis(config.ranks, specialTokens) || '-'}`;
}

function wibParts(ms) {
  const date = new Date(ms + WIB_OFFSET);
  return { y: date.getUTCFullYear(), mo: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

function formatDate(ms) {
  const { y, mo, d } = wibParts(ms);
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function startOfDayWib(value) {
  const text = String(value || '').trim().toLowerCase();
  if (['today', 'hariini', 'hari-ini'].includes(text)) {
    const { y, mo, d } = wibParts(Date.now());
    return Date.UTC(y, mo - 1, d) - WIB_OFFSET;
  }
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text) || /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(text);
  if (!match) return null;
  let y, mo, d;
  if (match[1].length === 4) { y = +match[1]; mo = +match[2]; d = +match[3]; }
  else { d = +match[1]; mo = +match[2]; y = +match[3]; }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d) - WIB_OFFSET;
}

function parseFilters(args) {
  const filters = { ranks: [], rank: null, from: null, to: null, page: 1 };
  for (const arg of args || []) {
    const match = /^(rank|from|to|page)[:=](.+)$/i.exec(arg);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const value = match[2].trim();
    if (key === 'rank') filters.rank = normalizeRanks([value])[0] || value.toLowerCase();
    else if (key === 'page') filters.page = Math.max(1, parseInt(value, 10) || 1);
    else if (key === 'from') filters.from = startOfDayWib(value);
    else if (key === 'to') {
      const start = startOfDayWib(value);
      if (start != null) filters.to = start + 24 * 60 * 60 * 1000 - 1;
    }
  }
  return filters;
}

function filterLabel(filters, specialTokens = {}) {
  let rankPart;
  if (filters.ranks && filters.ranks.length) rankPart = `rank=${filters.ranks.map(rank => rankEmoji(rank, specialTokens)).join(' ')}`;
  else if (filters.rank) rankPart = `rank=${rankEmoji(filters.rank, specialTokens)}`;
  else rankPart = 'semua rank';
  return [
    rankPart,
    filters.from != null ? `dari ${formatDate(filters.from)}` : 'awal',
    filters.to != null ? `sampai ${formatDate(filters.to)}` : 'sekarang',
  ].join(', ');
}

function buttonId(page, filters) {
  const rankParam = filters.ranks && filters.ranks.length ? filters.ranks.join(',') : (filters.rank || '-');
  const from = filters.from != null ? String(filters.from) : '-';
  const to = filters.to != null ? String(filters.to) : '-';
  return BUTTON_PREFIX + page + ':' + rankParam + ':' + from + ':' + to;
}

function buildView({ userId, displayName, avatar, filters, prefix }) {
  const config = storage.getConfig(userId);
  const specialTokens = storage.rankEmojiMap();
  const query = { ranks: filters.ranks, rank: filters.rank, from: filters.from, to: filters.to };
  const total = storage.countFinds(userId, query);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, Number(filters.page) || 1), pages);
  const offset = (page - 1) * PAGE_SIZE;
  const { rows } = storage.listFinds(userId, { ...query, limit: PAGE_SIZE, offset });
  let description = rows.length
    ? rows.map((row, index) => {
      const n = offset + index + 1;
      const url = `https://discord.com/channels/${row.guild_id}/${row.channel_id}/${row.message_id}`;
      const rankToken = row.rank_emoji || rankEmoji(row.rank, specialTokens);
      return `**(${n})** ${row.emoji} ${rankToken} — [link](${url}) on <t:${Math.floor(row.found_at / 1000)}:s>`;
    }).join('\n')
    : '_Belum ada catch._';
  if (!config.enabled || !config.ranks.length) {
    description += `\n\n_Tracker nonaktif. Atur rank dulu: \`${prefix || 'd'}pt L M\`_`;
  }
  const embed = new EmbedBuilder()
    .setAuthor({ name: `${displayName || 'User'}'s catchlist`, iconURL: avatar || undefined })
    .setColor(COLOR)
    .setDescription(description)
    .addFields({
      name: 'Settings',
      value: [
        `**Tracked ranks:** ${rankEmojis(config.ranks, specialTokens) || '-'}`,
        `**Filters:** ${filterLabel(filters, specialTokens)}`,
        `**Total:** ${total} entri`,
      ].join('\n'),
    })
    .setFooter({ text: `Page ${page}/${pages} (${total} entri)` });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(buttonId(page - 1, filters))
      .setEmoji('◀️').setLabel('Prev').setStyle(ButtonStyle.Secondary)
      .setDisabled(page <= 1),
    new ButtonBuilder()
      .setCustomId(buttonId(page + 1, filters))
      .setEmoji('▶️').setLabel('Next').setStyle(ButtonStyle.Secondary)
      .setDisabled(page >= pages),
  );
  return { embed, components: [row] };
}

function renderView(message, prefix, filters) {
  const displayName = message.member?.displayName || message.author?.username || 'User';
  const avatar = typeof message.author?.displayAvatarURL === 'function' ? message.author.displayAvatarURL() : undefined;
  return buildView({ userId: message.author.id, displayName, avatar, filters, prefix });
}

async function handlePetTrackCommand(message, args, prefix, deps = {}) {
  const send = deps.send || ((m, payload) => m.reply({ ...payload, allowedMentions: { repliedUser: false, parse: [] } }));
  const userId = message.author.id;
  const sub = (args[0] || '').toLowerCase();
  const rawSub = String(deps.rawSub || '').toLowerCase();

  if (['help', 'bantuan', '?'].includes(sub)) return send(message, { content: helpText(prefix) });

  if (['status', 'info'].includes(sub)) {
    return send(message, { content: statusText(storage.getConfig(userId), storage.rankEmojiMap()) });
  }

  // Admin/developer saja — sengaja tidak ditampilkan di bantuan publik.
  if (sub === 'reset') {
    if (!deps.admin) return send(message, { content: '⛔ Hanya admin server atau developer yang bisa reset semua user.' });
    if ((args[1] || '').toLowerCase() !== 'all' || (args[2] || '').toLowerCase() !== 'confirm') {
      return send(message, { content: `⚠️ Jalankan \`${prefix}pt reset all confirm\` untuk menghapus data SEMUA user.` });
    }
    const removed = storage.clearAll();
    return send(message, { content: `🗑️ Semua catchlist dihapus (${removed} entri, semua user).` });
  }

  if (['on', 'off', 'clear', 'kosong'].includes(sub)) {
    const config = storage.getConfig(userId);
    if (sub === 'on' && !config.ranks.length) {
      return send(message, { content: `⚠️ Belum ada rank di-track. Set dulu: \`${prefix}pt L M\`` });
    }
    const enabled = sub === 'on';
    const ranks = ['clear', 'kosong'].includes(sub) ? [] : config.ranks;
    const saved = storage.setConfig(userId, { enabled: enabled && ranks.length > 0, ranks });
    return send(message, { content: statusText(saved, storage.rankEmojiMap()) });
  }

  if (['add', 'tambah', 'remove', 'hapus'].includes(sub)) {
    const input = normalizeRanks(args.slice(1));
    if (!input.length) return send(message, { content: `Format: \`${prefix}pt add L M\` atau \`${prefix}pt remove L M\`` });
    const config = storage.getConfig(userId);
    const ranks = ['add', 'tambah'].includes(sub)
      ? [...new Set([...config.ranks, ...input])]
      : config.ranks.filter(rank => !input.includes(rank));
    const saved = storage.setConfig(userId, { enabled: ranks.length > 0, ranks });
    return send(message, { content: statusText(saved, storage.rankEmojiMap()) });
  }

  if (['delete', 'del'].includes(sub)) {
    const rest = args.slice(1);
    if ((rest[0] || '').toLowerCase() === 'all') {
      if ((rest[1] || '').toLowerCase() !== 'confirm') {
        return send(message, { content: `⚠️ Ini akan menghapus **semua** catchlist kamu. Jalankan \`${prefix}pt delete all confirm\` untuk lanjut.` });
      }
      const removed = storage.deleteFinds(userId, null);
      return send(message, { content: `🗑️ Catchlist kamu dihapus (${removed} entri).` });
    }
    const ranks = normalizeRanks(rest);
    if (!ranks.length) return send(message, { content: `Format: \`${prefix}pt delete L M\` atau \`${prefix}pt delete all confirm\`` });
    const removed = storage.deleteFinds(userId, ranks);
    return send(message, { content: `🗑️ Catchlist rank ${rankEmojis(ranks, storage.rankEmojiMap())} dihapus (${removed} entri).` });
  }

  // Filter lama: rank:... from:... to:... page:...
  if (/^(rank|from|to|page)[:=]/i.test(args[0] || '')) {
    const { embed, components } = renderView(message, prefix, parseFilters(args));
    return send(message, { embeds: [embed], components });
  }

  // `dpt L M` — set rank yang di-track + tampilkan yang tersimpan untuk rank itu.
  const ranks = normalizeRanks(args);
  if (ranks.length) {
    storage.setConfig(userId, { enabled: true, ranks });
    const { embed, components } = renderView(message, prefix, { ranks, page: 1 });
    return send(message, { embeds: [embed], components });
  }

  if (!sub) {
    if (['pt', 'dpt'].includes(rawSub)) {
      const { embed, components } = renderView(message, prefix, { page: 1 });
      return send(message, { embeds: [embed], components });
    }
    return send(message, { content: helpText(prefix) });
  }

  return send(message, { content: helpText(prefix) });
}

function isButton(customId) {
  return typeof customId === 'string' && customId.startsWith(BUTTON_PREFIX);
}

async function handleButton(interaction) {
  if (!isButton(interaction?.customId)) return false;
  const parts = interaction.customId.split(':');
  const rankParam = parts[2] && parts[2] !== '-' ? parts[2] : '';
  const filters = {
    page: Math.max(1, parseInt(parts[1], 10) || 1),
    ranks: rankParam ? rankParam.split(',').filter(Boolean) : [],
    rank: null,
    from: parts[3] && parts[3] !== '-' ? Number(parts[3]) : null,
    to: parts[4] && parts[4] !== '-' ? Number(parts[4]) : null,
  };
  const displayName = interaction.member?.displayName || interaction.user?.username || 'User';
  const avatar = typeof interaction.user?.displayAvatarURL === 'function' ? interaction.user.displayAvatarURL() : undefined;
  const prefix = getGuildSettings(interaction.guildId).prefix;
  const { embed, components } = buildView({ userId: interaction.user.id, displayName, avatar, filters, prefix });
  await interaction.update({ embeds: [embed], components });
  return true;
}

module.exports = {
  handlePetTrackCommand, handleButton, isButton, buildView, normalizeRanks, rankEmojis,
  parseFilters, startOfDayWib, formatDate, helpText, statusText, BUTTON_PREFIX, RANK_EMOJI, RANK_ALIASES,
};
