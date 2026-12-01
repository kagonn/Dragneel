// Pemetaan rank pet: huruf/nama → kanonik, dan emoji rank asli.
const battleEmoji = require('../services/battleEmoji');

const { RANK_ALIASES, RANK_TOKENS } = require('./rankTokens');

// Quality wakil untuk rank standar, agar battleEmoji.rankEmoji() memilih emoji
// rank asli (custom) yang sudah di-mirror dari Lucy.
const RANK_QUALITY = { common: 10, uncommon: 30, rare: 50, epic: 70, mythic: 87, legendary: 96.5, fabled: 99.5 };

const GEM = '<a:gem:1522265989046210710>';

// Fallback unicode HANYA dipakai bila token emoji rank pun tidak tersedia.
const RANK_EMOJI = {
  normal: '🐾', common: '⚪', uncommon: '🟢', rare: '🔵', epic: '🟣',
  mythic: '🟠', legendary: '🟡', fabled: '🔴', special: '⭐', hidden: '👻',
  distorted: '🌀', cpatreon: '💎', patreon: '💖', gem: '💎',
};

// Spesies hewan → rank (referensi OwO/Lucy). Shortcode unicode; angka di
// belakang diabaikan (mis. pig2 → pig).
const SPECIES = {
  // common
  bee: { name: 'Bee', rank: 'common' },
  bug: { name: 'Bug', rank: 'common' },
  snail: { name: 'Snail', rank: 'common' },
  beetle: { name: 'Beetle', rank: 'common' },
  butterfly: { name: 'Butterfly', rank: 'common' },
  // uncommon
  baby_chick: { name: 'Chick', rank: 'uncommon' },
  chick: { name: 'Chick', rank: 'uncommon' },
  mouse: { name: 'Mouse', rank: 'uncommon' },
  chicken: { name: 'Chicken', rank: 'uncommon' },
  rooster: { name: 'Chicken', rank: 'uncommon' },
  rabbit: { name: 'Rabbit', rank: 'uncommon' },
  chipmunk: { name: 'Chipmunk', rank: 'uncommon' },
  // rare
  sheep: { name: 'Sheep', rank: 'rare' },
  pig: { name: 'Pig', rank: 'rare' },
  cow: { name: 'Cow', rank: 'rare' },
  dog: { name: 'Dog', rank: 'rare' },
  cat: { name: 'Cat', rank: 'rare' },
  // epic
  crocodile: { name: 'Crocodile', rank: 'epic' },
  tiger: { name: 'Tiger', rank: 'epic' },
  penguin: { name: 'Penguin', rank: 'epic' },
  elephant: { name: 'Elephant', rank: 'epic' },
  whale: { name: 'Whale', rank: 'epic' },
  // mythic
  dragon: { name: 'Dragon', rank: 'mythic' },
  unicorn: { name: 'Unicorn', rank: 'mythic' },
  snowman: { name: 'Snowman', rank: 'mythic' },
  ghost: { name: 'Ghost', rank: 'mythic' },
  dove: { name: 'Dove', rank: 'mythic' },
  // patreon
  pbird: { name: 'Pbird', rank: 'patreon' },
  pdolphin: { name: 'Pdolphin', rank: 'patreon' },
  pogre: { name: 'Pogre', rank: 'patreon' },
  pscorpion: { name: 'Pscorpion', rank: 'patreon' },
  ptiger: { name: 'Ptiger', rank: 'patreon' },
  // gem
  camel: { name: 'Camel', rank: 'gem' },
  fish: { name: 'Fish', rank: 'gem' },
  panda: { name: 'Panda', rank: 'gem' },
  shrimp: { name: 'Shrimp', rank: 'gem' },
  spider: { name: 'Spider', rank: 'gem' },
  // legendary
  deer: { name: 'Deer', rank: 'legendary' },
  fox: { name: 'Fox', rank: 'legendary' },
  lion: { name: 'Lion', rank: 'legendary' },
  owl: { name: 'Owl', rank: 'legendary' },
  squid: { name: 'Squid', rank: 'legendary' },
  // fabled
  boar: { name: 'Boar', rank: 'fabled' },
  eagle: { name: 'Eagle', rank: 'fabled' },
  frog: { name: 'Frog', rank: 'fabled' },
  gorilla: { name: 'Gorilla', rank: 'fabled' },
  wolf: { name: 'Wolf', rank: 'fabled' },
  // hidden
  koala: { name: 'Koala', rank: 'hidden' },
  lizard: { name: 'Lizard', rank: 'hidden' },
  monkey: { name: 'Monkey', rank: 'hidden' },
  snake: { name: 'Snake', rank: 'hidden' },
  octopus: { name: 'Octopus', rank: 'hidden' },
  // distorted
  glitchparrot: { name: 'Glitchparrot', rank: 'distorted' },
  glitchotter: { name: 'Glitchotter', rank: 'distorted' },
  glitchraccoon: { name: 'Glitchraccoon', rank: 'distorted' },
  glitchflamingo: { name: 'Glitchflamingo', rank: 'distorted' },
  glitchzebra: { name: 'GlitchZebra', rank: 'distorted' },
};

// Data dex hasil ekspor (opsional): melengkapi/menimpa tabel manual.
let DEX_SPECIES = {};
try {
  const data = require('../data/animalRanks.json');
  for (const animal of data.animals || []) {
    if (!animal?.key) continue;
    const entry = { name: animal.name, rank: animal.rank };
    DEX_SPECIES[animal.key] = DEX_SPECIES[animal.key] || entry;
    const base = animal.key.replace(/\d+$/, '');
    DEX_SPECIES[base] = DEX_SPECIES[base] || entry;
  }
} catch {
  DEX_SPECIES = {};
}

function speciesInfo(shortcode) {
  const raw = String(shortcode || '').toLowerCase();
  const base = raw.replace(/\d+$/, '');
  return DEX_SPECIES[raw] || DEX_SPECIES[base] || SPECIES[base] || null;
}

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

module.exports = { RANK_ALIASES, RANK_EMOJI, RANK_TOKENS, RANK_QUALITY, GEM, SPECIES, normalizeRanks, rankEmoji, rankEmojis, speciesInfo };
