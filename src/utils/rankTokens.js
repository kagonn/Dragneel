// Pemetaan rank (huruf/nama → kanonik) dan token emoji rank resmi.
// Tanpa dependensi agar bisa dipakai dex & pet tracker tanpa siklus impor.
const RANK_ALIASES = {
  c: 'common', common: 'common',
  u: 'uncommon', uncommon: 'uncommon',
  r: 'rare', rare: 'rare',
  e: 'epic', epic: 'epic',
  m: 'mythic', mythic: 'mythic', mythical: 'mythic', mitik: 'mythic',
  l: 'legendary', legendary: 'legendary',
  f: 'fabled', fabled: 'fabled', fable: 'fabled',
  s: 'special', special: 'special', spesial: 'special',
  h: 'hidden', hidden: 'hidden',
  d: 'distorted', distorted: 'distorted',
  cp: 'cpatreon', cpatreon: 'cpatreon',
  p: 'patreon', patreon: 'patreon',
  n: 'normal', normal: 'normal',
  g: 'gem', gem: 'gem',
};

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
  gem: '<a:gem:1522265989046210710>',
};

function normalizeRank(value) {
  const key = String(value || '').toLowerCase().replace(/[^a-z]/g, '');
  return RANK_ALIASES[key] || null;
}

function rankToken(value) {
  const rank = normalizeRank(value);
  return rank ? (RANK_TOKENS[rank] || null) : null;
}

module.exports = { RANK_ALIASES, RANK_TOKENS, normalizeRank, rankToken };
