// Command catchlist Pet Tracker: `[prefix]pettrack` / `dpt`.
// `dpt` langsung menampilkan catchlist; `pettrack list add S M H` mengatur rank
// yang di-track. Tracker default NONAKTIF sampai ada rank yang diatur.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { getGuildSettings } = require('../utils/storage');
const storage = require('../utils/petTrackerStorage');

const BUTTON_PREFIX = 'pettrack:';
const PAGE_SIZE = 10;
const WIB_OFFSET = 7 * 60 * 60 * 1000;
const COLOR = 0x2b8fd9;

const RANK_ALIASES = {
  c: 'common', common: 'common',
  u: 'uncommon', uncommon: 'uncommon',
  r: 'rare', rare: 'rare',
  e: 'epic', epic: 'epic',
  m: 'mythic', mythic: 'mythic', mitik: 'mythic',
  l: 'legendary', legendary: 'legendary',
  f: 'fabled', fabled: 'fabled', fable: 'fabled',
  s: 'special', special: 'special', spesial: 'special',
  h: 'hidden', hidden: 'hidden',
  d: 'distorted', distorted: 'distorted',
  cp: 'cpatreon', cpatreon: 'cpatreon',
  p: 'patreon', patreon: 'patreon',
  n: 'normal', normal: 'normal',
};

// Emoji per rank, dipakai di tampilan supaya tidak memakai label teks.
const RANK_EMOJI = {
  normal: '🐾', common: '⚪', uncommon: '🟢', rare: '🔵', epic: '🟣',
  mythic: '🟠', legendary: '🟡', fabled: '🔴', special: '⭐', hidden: '👻',
  distorted: '🌀', cpatreon: '💎', patreon: '💖',
};

function normalizeRanks(inputs) {
  const out = [];
  for (const input of inputs || []) {
    const key = String(input || '').toLowerCase().replace(/[^a-z]/g, '');
    const rank = RANK_ALIASES[key];
    if (rank && !out.includes(rank)) out.push(rank);
  }
  return out;
}

function rankEmojis(ranks) {
  return (ranks || []).map(rank => RANK_EMOJI[rank] || rank).join(' ');
}

function helpText(prefix) {
  return [
    '🐾 **Pet Tracker** — catat pet yang kamu temukan saat hunt (global, lintas server).',
    `\`${prefix} pettrack list add S M H\` — track rank (S=special, M=mythic, H=hidden, dst.)`,
    `\`${prefix} pettrack list remove S\` — hapus rank dari track`,
    `\`${prefix} pettrack list clear\` — kosongkan rank (tracker off)`,
    `\`${prefix} pettrack on|off\` — aktif/nonaktif`,
    `\`${prefix} pettrack status\` — lihat konfigurasi`,
    `\`${prefix} pettrack list\` — lihat catchlist`,
    `\`${prefix} pettrack list rank:fabled from:2026-11-01 to:2026-12-01 page:2\` — filter`,
    `\`${prefix} pettrack reset confirm\` — hapus semua catchlist kamu`,
    `\`${prefix} pettrack reset all confirm\` — (admin) hapus semua catchlist semua user`,
    '',
    'Huruf rank: C common, U uncommon, R rare, E epic, M mythic, L legendary, F fabled, S special, H hidden, D distorted, CP cpatreon, P patreon, N normal.',
  ].join('\n');
}

function statusText(config) {
  return `**Pet Tracker:** ${config.enabled ? 'aktif' : 'nonaktif'}\n**Tracked ranks:** ${rankEmojis(config.ranks) || '-'}`;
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

function filterLabel(filters) {
  return [
    filters.rank ? `rank=${RANK_EMOJI[filters.rank] || filters.rank}` : 'semua rank',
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

function buildView({ userId, displayName, avatar, filters, prefix }) {
  const config = storage.getConfig(userId);
  const query = { rank: filters.rank, from: filters.from, to: filters.to };
  const total = storage.countFinds(userId, query);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, Number(filters.page) || 1), pages);
  const offset = (page - 1) * PAGE_SIZE;
  const { rows } = storage.listFinds(userId, { ...query, limit: PAGE_SIZE, offset });
  let description = rows.length
    ? rows.map((row, index) => {
      const n = offset + index + 1;
      const url = `https://discord.com/channels/${row.guild_id}/${row.channel_id}/${row.message_id}`;
      return `**(${n})** ${row.emoji} — [link](${url}) on <t:${Math.floor(row.found_at / 1000)}:s>`;
    }).join('\n')
    : '_Belum ada catch._';
  if (!config.enabled || !config.ranks.length) {
    description += `\n\n_Tracker nonaktif. Atur rank dulu: \`${prefix || 'd'} pettrack list add S M H\`_`;
  }
  const embed = new EmbedBuilder()
    .setAuthor({ name: `${displayName || 'User'}'s catchlist`, iconURL: avatar || undefined })
    .setColor(COLOR)
    .setDescription(description)
    .addFields({
      name: 'Settings',
      value: [
        `**Tracked ranks:** ${rankEmojis(config.ranks) || '-'}`,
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

  // `dpt` (prefix + "pt") langsung menampilkan catchlist.
  if (!sub) {
    if (['pt', 'dpt'].includes(rawSub)) {
      const { embed, components } = renderView(message, prefix, parseFilters([]));
      return send(message, { embeds: [embed], components });
    }
    return send(message, { content: helpText(prefix) });
  }

  if (['help', 'bantuan', '?'].includes(sub)) return send(message, { content: helpText(prefix) });

  if (['on', 'nyalakan', 'aktifkan', 'off', 'matikan', 'nonaktifkan'].includes(sub)) {
    const config = storage.getConfig(userId);
    const enabled = ['on', 'nyalakan', 'aktifkan'].includes(sub);
    if (enabled && !config.ranks.length) {
      return send(message, { content: `⚠️ Belum ada rank di-track. Set dulu: \`${prefix} pettrack list add S M H\`` });
    }
    return send(message, { content: statusText(storage.setConfig(userId, { enabled, ranks: config.ranks })) });
  }

  if (['status', 'info'].includes(sub)) {
    return send(message, { content: statusText(storage.getConfig(userId)) });
  }

  if (['reset', 'hapus', 'clear'].includes(sub)) {
    const target = (args[1] || '').toLowerCase();
    if (['all', 'semua'].includes(target)) {
      if (!deps.admin) {
        return send(message, { content: '⛔ Hanya admin server atau developer yang bisa reset semua user.' });
      }
      if ((args[2] || '').toLowerCase() !== 'confirm') {
        return send(message, { content: `⚠️ Ini akan menghapus **SEMUA** catchlist semua user. Jalankan \`${prefix} pettrack reset all confirm\` untuk lanjut.` });
      }
      const removed = storage.clearAll();
      return send(message, { content: `🗑️ Semua catchlist dihapus (${removed} entri, semua user).` });
    }
    if (target !== 'confirm') {
      return send(message, { content: `⚠️ Ini akan menghapus **semua** catchlist kamu. Jalankan \`${prefix} pettrack reset confirm\` untuk lanjut.` });
    }
    const removed = storage.clearFinds(userId);
    return send(message, { content: `🗑️ Catchlist kamu dihapus (${removed} entri).` });
  }

  if (sub === 'list') {
    const action = (args[1] || '').toLowerCase();
    if (['add', 'tambah', 'remove', 'hapus', 'clear', 'reset', 'kosong'].includes(action)) {
      const config = storage.getConfig(userId);
      let ranks = [...config.ranks];
      if (['clear', 'reset', 'kosong'].includes(action)) {
        ranks = [];
      } else {
        const input = normalizeRanks(args.slice(2));
        if (!input.length) return send(message, { content: `Format: \`${prefix} pettrack list add S M H\`` });
        if (['add', 'tambah'].includes(action)) ranks = [...new Set([...ranks, ...input])];
        else ranks = ranks.filter(rank => !input.includes(rank));
      }
      const saved = storage.setConfig(userId, { enabled: ranks.length > 0, ranks });
      return send(message, { content: statusText(saved) });
    }
    const { embed, components } = renderView(message, prefix, parseFilters(args.slice(1)));
    return send(message, { embeds: [embed], components });
  }

  if (/^(rank|from|to|page)[:=]/i.test(args[0] || '')) {
    const { embed, components } = renderView(message, prefix, parseFilters(args));
    return send(message, { embeds: [embed], components });
  }

  return send(message, { content: helpText(prefix) });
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
  const prefix = getGuildSettings(interaction.guildId).prefix;
  const { embed, components } = buildView({ userId: interaction.user.id, displayName, avatar, filters, prefix });
  await interaction.update({ embeds: [embed], components });
  return true;
}

module.exports = {
  handlePetTrackCommand, handleButton, isButton, buildView, normalizeRanks, rankEmojis,
  parseFilters, startOfDayWib, formatDate, helpText, statusText, BUTTON_PREFIX, RANK_EMOJI, RANK_ALIASES,
};
