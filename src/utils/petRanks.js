// Pemetaan rank pet: huruf/nama → kanonik, dan emoji per rank.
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

// Emoji per rank; dipakai di tampilan supaya tidak memakai label teks.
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

module.exports = { RANK_ALIASES, RANK_EMOJI, normalizeRanks, rankEmojis };
