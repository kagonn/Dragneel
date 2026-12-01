// Reaksi otomatis untuk pesan buka Weapon Crate dari Lucy. Bot membaca emoji
// senjata yang ditemukan, menentukan rank tertinggi, lalu memberi reaksi berupa
// emoji rank itu sendiri — kecuali Epic yang memakai 👎 (bukan emoji Epic).
const owo = require('../data/owoBattle');
const battleEmoji = require('./battleEmoji');

const LUCY_BOT_ID = process.env.LUCY_BOT_ID || '1438615298012872817';

// Urutan rank sama dengan array emoji senjata (common → fabled).
const RANKS = ['common', 'uncommon', 'rare', 'epic', 'mythic', 'legendary', 'fabled'];
// Quality wakil tiap rank agar rankEmoji() memilih emoji rank yang tepat.
const RANK_MID = [10, 30, 50, 70, 87, 96.5, 99.5];
const EPIC_INDEX = RANKS.indexOf('epic');

// ID emoji senjata → index rank. Mencakup varian biasa dan pristine.
const rankById = new Map();
for (const weapon of owo.weapons()) {
  for (const key of ['emojis', 'pristineEmojis']) {
    (weapon[key] || []).forEach((token, index) => {
      const id = /:(\d+)>/.exec(token || '')?.[1];
      if (id) rankById.set(id, index);
    });
  }
}

function componentTexts(components = []) {
  const out = [];
  for (const raw of components || []) {
    const component = raw?.data && raw.data.type ? raw.data : raw;
    if (!component || typeof component !== 'object') continue;
    if (component.type === 10 && typeof component.content === 'string') out.push(component.content);
    if (Array.isArray(component.components)) out.push(...componentTexts(component.components));
  }
  return out;
}

function messageText(message) {
  const data = typeof message?.toJSON === 'function' ? message.toJSON() : message;
  const parts = [];
  if (typeof data?.content === 'string' && data.content) parts.push(data.content);
  parts.push(...componentTexts(data?.components || []));
  return parts.join('\n');
}

// Index rank tertinggi dari senjata yang muncul, atau null bila bukan pesan crate.
function highestRank(message) {
  if ((message?.author?.id || message?.authorId) !== LUCY_BOT_ID) return null;
  const text = messageText(message);
  if (!/menemukan/i.test(text) || !/crate/i.test(text)) return null;
  let highest = -1;
  for (const match of text.matchAll(/<a?:\w+:(\d+)>/g)) {
    const rank = rankById.get(match[1]);
    if (rank != null && rank > highest) highest = rank;
  }
  return highest >= 0 ? highest : null;
}

// Emoji rank itu sendiri, kecuali Epic → 👎.
function reactionFor(rank) {
  if (rank == null || rank < 0) return null;
  if (rank === EPIC_INDEX) return '👎';
  return battleEmoji.rankEmoji(RANK_MID[rank]);
}

async function autoReact(message) {
  const rank = highestRank(message);
  if (rank == null) return false;
  try {
    await message.react(reactionFor(rank));
    return true;
  } catch {
    return false;
  }
}

module.exports = { LUCY_BOT_ID, RANKS, RANK_MID, EPIC_INDEX, rankById, highestRank, reactionFor, autoReact };
