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

// Token emoji rank resmi (dipakai bila hasil mirror tidak tersedia).
const RANK_TOKENS = {
  common: '<:common:1521986808169369700>',
  uncommon: '<:uncommon:1521986825307029614>',
  rare: '<:rare:1521986845213458482>',
  epic: '<:epic:1521986864444084224>',
  mythic: '<:mythic:1521986888246755448>',
  legendary: '<a:legendary:1521986904222990356>',
  fabled: '<a:fabled:1521986967674290411>',
  special: '<:special:1524011571062243469>',
  hidden: '<a:hidden:1541933814690087002>',
  distorted: '<a:distorted:1541933796491006003>',
  cpatreon: '<a:cpatreon:1541932219772313661>',
  patreon: '<:patreon:1541932179817504822>',
};
const GEM = '<a:gem:1522265989046210710>';

// Fallback unicode HANYA dipakai bila token emoji rank pun tidak tersedia.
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
  const token = specialTokens[rank] || RANK_TOKENS[rank];
  if (RANK_QUALITY[rank] != null) {
    const resolved = battleEmoji.rankEmoji(RANK_QUALITY[rank]);
    // Hasil mirror/source battleEmoji dipakai hanya bila berupa emoji custom.
    return resolved && resolved.startsWith('<') ? resolved : (token || resolved);
  }
  return token || RANK_EMOJI[rank] || rank;
}

function rankEmojis(ranks, specialTokens = {}) {
  return (ranks || []).map(rank => rankEmoji(rank, specialTokens)).join(' ');
}

module.exports = { RANK_ALIASES, RANK_EMOJI, RANK_TOKENS, RANK_QUALITY, GEM, normalizeRanks, rankEmoji, rankEmojis };
