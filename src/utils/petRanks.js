// Pemetaan rank pet: huruf/nama → kanonik, dan emoji rank asli.
const battleEmoji = require('../services/battleEmoji');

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

// Quality wakil untuk rank standar, agar battleEmoji.rankEmoji() memilih emoji
// rank asli (custom) yang sudah di-mirror dari Lucy.
const RANK_QUALITY = { common: 10, uncommon: 30, rare: 50, epic: 70, mythic: 87, legendary: 96.5, fabled: 99.5 };

// Fallback unicode HANYA dipakai bila emoji rank asli tidak tersedia.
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

// Emoji rank asli: standar lewat battleEmoji (custom), khusus lewat token yang
// tersimpan dari pesan catch (`specialTokens`), fallback unicode.
function rankEmoji(rank, specialTokens = {}) {
  if (RANK_QUALITY[rank] != null) return battleEmoji.rankEmoji(RANK_QUALITY[rank]);
  return specialTokens[rank] || RANK_EMOJI[rank] || rank;
}

function rankEmojis(ranks, specialTokens = {}) {
  return (ranks || []).map(rank => rankEmoji(rank, specialTokens)).join(' ');
}

module.exports = { RANK_ALIASES, RANK_EMOJI, RANK_QUALITY, normalizeRanks, rankEmoji, rankEmojis };
