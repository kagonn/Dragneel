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
// Cadangan unicode bila emoji custom rank gagal dipakai saat reaksi.
const UNICODE_FALLBACK = ['⚪', '🟢', '🔵', '🟣', '🟠', '🟡', '🔴'];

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

function embedTexts(embeds = []) {
  const out = [];
  for (const raw of embeds || []) {
    const embed = raw?.data || raw;
    if (!embed || typeof embed !== 'object') continue;
    for (const key of ['title', 'description', 'footer']) {
      if (typeof embed[key] === 'string') out.push(embed[key]);
      if (embed[key] && typeof embed[key].text === 'string') out.push(embed[key].text);
    }
    for (const field of embed.fields || []) {
      if (typeof field?.name === 'string') out.push(field.name);
      if (typeof field?.value === 'string') out.push(field.value);
    }
  }
  return out;
}

function messageText(message) {
  const data = typeof message?.toJSON === 'function' ? message.toJSON() : message;
  const parts = [];
  if (typeof data?.content === 'string' && data.content) parts.push(data.content);
  parts.push(...componentTexts(data?.components || []));
  parts.push(...embedTexts(data?.embeds || []));
  return parts.join('\n');
}

// Index rank tertinggi dari senjata yang muncul, atau null bila bukan pesan crate.
function highestRank(message) {
  if ((message?.author?.id || message?.authorId) !== LUCY_BOT_ID) return null;
  const text = messageText(message);
  // Pesan crate selalu menyebut "Crate". "menemukan" saja juga muncul di pesan
  // hunt biasa, jadi butuh keduanya agar hunt tidak dianggap crate.
  if (!/crate/i.test(text) || !/menemukan/i.test(text)) return null;
  let highest = -1;
  for (const match of text.matchAll(/<a?:\w+:(\d+)>/g)) {
    const rank = rankById.get(match[1]);
    if (rank != null && rank > highest) highest = rank;
  }
  if (highest < 0) {
    console.warn('[CrateReact] crate text but no known weapon emoji; snippet: ' + text.slice(0, 120).replace(/\s+/g, ' '));
    return null;
  }
  return highest;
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
  const emoji = reactionFor(rank);
  if (!emoji) return false;
  try {
    await message.react(emoji);
    console.log('[CrateReact] reacted ' + RANKS[rank] + ' ' + emoji + ' to ' + (message.id || '?'));
    return true;
  } catch (error) {
    const fallback = rank === EPIC_INDEX ? '👎' : UNICODE_FALLBACK[rank];
    if (fallback && fallback !== emoji) {
      try {
        await message.react(fallback);
        console.log('[CrateReact] reacted fallback ' + RANKS[rank] + ' ' + fallback + ' to ' + (message.id || '?'));
        return true;
      } catch (error2) {
        console.error('[CrateReact] react failed:', error2.message);
        return false;
      }
    }
    console.error('[CrateReact] react failed:', error.message);
    return false;
  }
}

module.exports = { LUCY_BOT_ID, RANKS, RANK_MID, EPIC_INDEX, rankById, highestRank, reactionFor, autoReact };
