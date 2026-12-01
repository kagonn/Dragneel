// Command catchlist Pet Tracker: `[prefix]pettrack` / `dpt`.
// `dpt` = bantuan, `dpt list` = tampilkan catchlist dengan filter rank/tanggal.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const storage = require('../utils/petTrackerStorage');

const BUTTON_PREFIX = 'pettrack:';
const PAGE_SIZE = 10;
const WIB_OFFSET = 7 * 60 * 60 * 1000;
const COLOR = 0x2b8fd9;

function helpText(prefix) {
  return [
    '🐾 **Pet Tracker** — catat pet yang kamu temukan saat hunt (global, lintas server).',
    `\`${prefix} pettrack list\` — lihat catchlist`,
    `\`${prefix} pettrack list rank:fabled\` — filter rank`,
    `\`${prefix} pettrack list from:2026-11-01 to:2026-12-01\` — filter tanggal`,
    `\`${prefix} pettrack list page:2\` — halaman`,
    `\`${prefix} pettrack reset confirm\` — hapus semua catchlist kamu`,
    '',
    'Rank: normal, common, uncommon, rare, epic, mythic, legendary, fabled, special, hidden, distorted, cpatreon.',
  ].join('\n');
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
  const filters = { rank: null, from: null, to: null, page: 1 };
  for (const arg of args || []) {
    const match = /^(rank|from|to|page)[:=](.+)$/i.exec(arg);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const value = match[2].trim();
    if (key === 'rank') filters.rank = value.toLowerCase();
    else if (key === 'page') filters.page = Math.max(1, parseInt(value, 10) || 1);
    else if (key === 'from') filters.from = startOfDayWib(value);
    else if (key === 'to') {
      const start = startOfDayWib(value);
      if (start != null) filters.to = start + 24 * 60 * 60 * 1000 - 1;
    }
  }
  return filters;
}

function filterLabel(filters) {
  return [
    filters.rank ? `rank=\`${filters.rank}\`` : 'semua rank',
    filters.from != null ? `dari ${formatDate(filters.from)}` : 'awal',
    filters.to != null ? `sampai ${formatDate(filters.to)}` : 'sekarang',
  ].join(', ');
}

function buttonId(page, filters) {
  const rank = filters.rank || '-';
  const from = filters.from != null ? String(filters.from) : '-';
  const to = filters.to != null ? String(filters.to) : '-';
  return BUTTON_PREFIX + page + ':' + rank + ':' + from + ':' + to;
}

function buildView({ userId, displayName, avatar, filters }) {
  const query = { rank: filters.rank, from: filters.from, to: filters.to };
  const total = storage.countFinds(userId, query);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, Number(filters.page) || 1), pages);
  const offset = (page - 1) * PAGE_SIZE;
  const { rows } = storage.listFinds(userId, { ...query, limit: PAGE_SIZE, offset });
  const description = rows.length
    ? rows.map((row, index) => {
      const n = offset + index + 1;
      const url = `https://discord.com/channels/${row.guild_id}/${row.channel_id}/${row.message_id}`;
      return `**(${n})** ${row.emoji} **${row.pet_name}** · \`${row.rank}\` — [link](${url}) on <t:${Math.floor(row.found_at / 1000)}:s>`;
    }).join('\n')
    : '_Belum ada catch. Jalankan hunt dulu._';
  const counts = storage.rankCounts(userId);
  const rankText = counts.length ? counts.map(item => `\`${item.rank}\` ×${item.count}`).join(', ') : '-';
  const embed = new EmbedBuilder()
    .setAuthor({ name: `${displayName || 'User'}'s catchlist`, iconURL: avatar || undefined })
    .setColor(COLOR)
    .setDescription(description)
    .addFields({
      name: 'Settings',
      value: [
        `**Tracked ranks:** ${rankText}`,
        `**Filters:** ${filterLabel(filters)}`,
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

async function handlePetTrackCommand(message, args, prefix, deps = {}) {
  const send = deps.send || ((m, payload) => m.reply({ ...payload, allowedMentions: { repliedUser: false, parse: [] } }));
  const sub = (args[0] || '').toLowerCase();

  if (!sub || ['help', 'bantuan', '?'].includes(sub)) {
    return send(message, { content: helpText(prefix) });
  }

  if (['reset', 'hapus', 'clear'].includes(sub)) {
    if ((args[1] || '').toLowerCase() !== 'confirm') {
      return send(message, { content: `⚠️ Ini akan menghapus **semua** catchlist kamu. Jalankan \`${prefix} pettrack reset confirm\` untuk lanjut.` });
    }
    const removed = storage.clearFinds(message.author.id);
    return send(message, { content: `🗑️ Catchlist kamu dihapus (${removed} entri).` });
  }

  const looksLikeFilter = /^(rank|from|to|page)[:=]/i.test(args[0] || '');
  if (sub !== 'list' && !looksLikeFilter) {
    return send(message, { content: helpText(prefix) });
  }
  const filters = parseFilters(sub === 'list' ? args.slice(1) : args);
  const displayName = message.member?.displayName || message.author?.username || 'User';
  const avatar = typeof message.author?.displayAvatarURL === 'function' ? message.author.displayAvatarURL() : undefined;
  const { embed, components } = buildView({ userId: message.author.id, displayName, avatar, filters });
  return send(message, { embeds: [embed], components });
}

function isButton(customId) {
  return typeof customId === 'string' && customId.startsWith(BUTTON_PREFIX);
}

async function handleButton(interaction) {
  if (!isButton(interaction?.customId)) return false;
  const parts = interaction.customId.split(':');
  const filters = {
    page: Math.max(1, parseInt(parts[1], 10) || 1),
    rank: parts[2] && parts[2] !== '-' ? parts[2] : null,
    from: parts[3] && parts[3] !== '-' ? Number(parts[3]) : null,
    to: parts[4] && parts[4] !== '-' ? Number(parts[4]) : null,
  };
  const displayName = interaction.member?.displayName || interaction.user?.username || 'User';
  const avatar = typeof interaction.user?.displayAvatarURL === 'function' ? interaction.user.displayAvatarURL() : undefined;
  const { embed, components } = buildView({ userId: interaction.user.id, displayName, avatar, filters });
  await interaction.update({ embeds: [embed], components });
  return true;
}

module.exports = {
  handlePetTrackCommand, handleButton, isButton, buildView,
  parseFilters, startOfDayWib, formatDate, helpText, BUTTON_PREFIX,
};
