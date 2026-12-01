// Pet Tracker (catchlist) global per user. Alur seperti OwO/Neon:
// pesan catch ("… caught a **special** <rank emoji> <pet emoji>") dideteksi,
// disimpan (pet + rank + waktu + link), lalu dibalas notifikasi embed.
// Diatribusikan ke user yang memicu hunt (`lucy hunt`/`lh`/dst) di channel itu.
const { EmbedBuilder } = require('discord.js');
const { getGuildSettings } = require('../utils/storage');
const trigger = require('../utils/lucyTrigger');
const storage = require('../utils/petTrackerStorage');
const { normalizeRanks, rankEmoji, speciesInfo } = require('../utils/petRanks');
const animalDex = require('./animalDex');
const dexStore = require('../utils/animalDexStorage');

const LUCY_BOT_ID = process.env.LUCY_BOT_ID || '1438615298012872817';
const PENDING_TTL = 120 * 1000;

// Prefiks nama emoji custom → rank. Urut dari yang terpanjang.
const RANK_PREFIXES = [
  ['cpatreon', 'cpatreon'], ['cp', 'cpatreon'],
  ['patreon', 'patreon'], ['p', 'patreon'],
  ['special', 'special'], ['s', 'special'],
  ['hidden', 'hidden'], ['h', 'hidden'],
  ['distorted', 'distorted'], ['d', 'distorted'],
  ['fabled', 'fabled'], ['f', 'fabled'],
  ['legendary', 'legendary'], ['l', 'legendary'],
  ['mythic', 'mythic'], ['m', 'mythic'],
  ['epic', 'epic'], ['e', 'epic'],
  ['rare', 'rare'], ['r', 'rare'],
  ['uncommon', 'uncommon'], ['u', 'uncommon'],
  ['common', 'common'], ['c', 'common'],
  ['gem', 'gem'], ['g', 'gem'],
];

// Perintah hunt user yang belum menghasilkan pesan hasil, per guild:channel.
const pendingHunts = new Map();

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
    if (typeof embed.title === 'string') out.push(embed.title);
    if (typeof embed.description === 'string') out.push(embed.description);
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

function prettyName(raw) {
  return String(raw || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, ch => ch.toUpperCase());
}

function findPrefix(name) {
  const lower = String(name || '').toLowerCase();
  for (const [prefix, rank] of RANK_PREFIXES) {
    if (!lower.startsWith(prefix) || lower.length <= prefix.length) continue;
    // Hindari salah tebak untuk nama pendek seperti "dog" (d + "og").
    if (prefix.length === 1 && lower.length - prefix.length < 3) continue;
    // Prefiks "g"/"gem" hanya berlaku bila sisanya memang spesies gem (gpanda).
    if (rank === 'gem') {
      const info = speciesInfo(lower.slice(prefix.length));
      if (!info || info.rank !== 'gem') continue;
    }
    return { prefix, rank };
  }
  return null;
}

function rankFromName(name) {
  // Dex menang atas tebakan prefiks (mis. dowan_ha = cpatreon, bukan distorted).
  const info = speciesInfo(name);
  if (info && info.rank) return info.rank;
  return findPrefix(name)?.rank || 'unknown';
}

function stripPrefix(name) {
  const hit = findPrefix(name);
  return prettyName(hit ? String(name).slice(hit.prefix.length) : name);
}

// Ambil daftar pet dari teks setelah "menemukan:" (satu baris).
// Nama tampilan: buang prefiks rank bila memang prefiks rank itu, kecuali
// patreon/cpatreon (huruf awal sudah bagian dari nama, mis. Pbird).
function displayPetName(emojiName, rank, dexName) {
  const name = String(dexName || emojiName);
  if (['patreon', 'cpatreon'].includes(rank)) return prettyName(name);
  const prefixes = RANK_PREFIXES.filter(([, r]) => r === rank).map(([p]) => p);
  const lower = name.toLowerCase();
  for (const prefix of prefixes) {
    if (prefix.length === 1 && lower.length - prefix.length < 3) continue;
    if (lower.startsWith(prefix) && lower.length > prefix.length) {
      return prettyName(name.slice(prefix.length));
    }
  }
  return prettyName(name);
}

function parseFoundList(listText) {
  const finds = [];
  const re = /<a?:(\w+):(\d+)>|:([a-z0-9_+-]+):/gi;
  let match;
  while ((match = re.exec(String(listText || '')))) {
    if (match[1] && match[2]) {
      // Lewati emoji gem (fgem1, lgem2, cgem3, gem) — itu item, bukan pet.
      if (/^(?:[curemlf]gem\d*|gem)$/i.test(match[1])) continue;
      const info = speciesInfo(match[1]);
      const rank = info ? info.rank : rankFromName(match[1]);
      finds.push({
        slot: finds.length,
        petKey: match[2],
        petName: info ? displayPetName(match[1], rank, info.name) : stripPrefix(match[1]),
        emoji: match[0],
        rank,
      });
    } else if (match[3]) {
      const shortcode = match[3].toLowerCase();
      const species = speciesInfo(shortcode);
      finds.push({
        slot: finds.length,
        petKey: shortcode,
        petName: species ? species.name : prettyName(shortcode),
        emoji: ':' + shortcode + ':',
        rank: species ? species.rank : 'normal',
      });
    }
  }
  return finds;
}

function parseFinds(message) {
  const text = messageText(message);
  // Pesan crate juga memakai "dan menemukan:"; itu isi senjata, bukan pet hunt.
  if (/crate/i.test(text)) return null;
  const match = /(?:kamu\s+)?menemukan\s*:\s*([^\n]+)/i.exec(text);
  if (!match) return null;
  const finds = parseFoundList(match[1]);
  return finds.length ? finds : null;
}

// Pesan catch tunggal: "… and caught a **special** <rank emoji> <pet emoji>!"
function parseCatch(message) {
  const text = messageText(message);
  // Kata bold harus rank valid, lalu diikuti 1–2 emoji (rank emoji + pet emoji).
  const match = /\*\*([a-z]+)\*\*\s*((?:<a?:\w+:\d+>\s*){1,2})/i.exec(text);
  if (!match) return null;
  const rank = normalizeRanks([match[1]])[0];
  if (!rank) return null;
  const emojis = [...match[2].matchAll(/<a?:(\w+):(\d+)>/g)];
  if (!emojis.length) return null;
  // Bila ada rank emoji + pet emoji, pet adalah emoji terakhir.
  const pet = emojis[emojis.length - 1];
  const rankEmojiToken = emojis.length >= 2 ? emojis[0][0] : null;
  return { slot: 0, petKey: pet[2], petName: pet[1], emoji: pet[0], rank, rankEmoji: rankEmojiToken };
}

// Token hasil mirror bila ada; selain itu pakai token asli.
function resolveToken(token) {
  const id = /:(\d+)>/.exec(token || '')?.[1];
  if (!id) return token;
  try { return dexStore.getEmojiToken(id) || token; } catch { return token; }
}

function usernameFrom(text) {
  const match = /\*\*\s*[^*|]*\|\s*([^*]+?)\s*\*\*/.exec(String(text || ''));
  return match ? match[1].trim() : '';
}

function resolveMember(guild, name) {
  const lower = String(name || '').toLowerCase();
  const cache = guild?.members?.cache;
  if (!lower || !cache || typeof cache.find !== 'function') return null;
  return cache.find(member =>
    member.user?.username?.toLowerCase() === lower ||
    member.displayName?.toLowerCase() === lower ||
    member.nickname?.toLowerCase() === lower) || null;
}

function pendingKey(guildId, channelId) {
  return String(guildId) + ':' + String(channelId);
}

function prunePending(now = Date.now()) {
  for (const [key, entry] of pendingHunts) {
    if (now - entry.at > PENDING_TTL) pendingHunts.delete(key);
  }
}

async function attributeEntry(message) {
  // Nama hunter di header hunt paling akurat; pakai bila member bisa di-resolve.
  const name = usernameFrom(messageText(message));
  const member = resolveMember(message.guild, name);
  if (member) {
    return { userId: member.id, name: member.displayName || member.user?.username || name, messageId: null };
  }
  const key = pendingKey(message.guildId, message.channelId);
  const entry = pendingHunts.get(key);
  if (entry && Date.now() - entry.at <= PENDING_TTL) return entry;
  if (message.reference?.messageId) {
    try {
      const ref = await message.channel.messages.fetch(message.reference.messageId);
      if (ref?.author && !ref.author.bot) {
        return { userId: ref.author.id, name: ref.member?.displayName || ref.author.username || '', messageId: ref.id };
      }
    } catch { /* reference tidak bisa diambil */ }
  }
  return null;
}

async function handleMessage(message) {
  if (!message || !message.guildId) return false;
  prunePending();
  if (!message.author?.bot) {
    const settings = getGuildSettings(message.guildId);
    if (trigger.matchAction(message.content || '', settings.lucyReminder?.lucyPrefixes) === 'hunt') {
      pendingHunts.set(pendingKey(message.guildId, message.channelId), {
        userId: message.author.id,
        name: message.member?.displayName || message.author.username || '',
        messageId: message.id,
        at: Date.now(),
      });
    }
    return false;
  }
  if (message.author?.id !== LUCY_BOT_ID) return false;
  const caught = parseCatch(message);
  const finds = caught ? [caught] : parseFinds(message);
  if (!finds || !finds.length) return false;
  // "with gems" = hunt memakai gem (baris "hunt diperkuat oleh …").
  const withGems = /diperkuat oleh/i.test(messageText(message));
  if (caught) {
    const tokens = [caught.emoji, caught.rankEmoji].filter(Boolean);
    await animalDex.mirrorEmojiTokens(tokens).catch(() => {});
    caught.emoji = resolveToken(caught.emoji);
    if (caught.rankEmoji) caught.rankEmoji = resolveToken(caught.rankEmoji);
  }
  const entry = await attributeEntry(message);
  pendingHunts.delete(pendingKey(message.guildId, message.channelId));
  if (!entry) {
    console.warn('[PetTracker] catch tanpa user; pesan ' + (message.id || '?'));
    return false;
  }
  // Default NONAKTIF: hanya merekam setelah user mengatur rank yang di-track.
  const config = storage.getConfig(entry.userId);
  if (!config.enabled || !config.ranks.length) return false;
  const tracked = finds.filter(find => config.ranks.includes(find.rank));
  if (!tracked.length) {
    // Log hanya bila ada pet custom (special/patreon/dll) agar tidak spam.
    if (finds.some(find => String(find.emoji).startsWith('<'))) {
      console.log('[PetTracker] no match msg=' + message.id + ' user=' + entry.userId
        + ' found=' + [...new Set(finds.map(find => find.rank))].join(',')
        + ' tracked=' + config.ranks.join(','));
    }
    return false;
  }
  storage.recordFinds({
    userId: entry.userId,
    guildId: message.guildId,
    channelId: message.channelId,
    messageId: message.id,
    foundAt: Number(message.createdTimestamp) || Date.now(),
    withGems,
    finds: tracked,
  });
  if (caught) await notifyCatch(message, entry, caught).catch(() => {});
  else await notifyHunt(message, entry, tracked).catch(() => {});
  return true;
}

function lookupAnimal(name) {
  try {
    const key = animalDex.normalizeName(name);
    return key ? dexStore.getAnimal(key) : null;
  } catch {
    return null;
  }
}

async function notifyCatch(message, entry, find) {
  const settings = getGuildSettings(message.guildId);
  const prefix = settings.prefix || 'd';
  const rankToken = find.rankEmoji || rankEmoji(find.rank);
  const embed = new EmbedBuilder()
    .setAuthor({ name: `${entry.name || 'User'}, you found a ${find.rank}!` })
    .setTitle(`${rankToken} ${find.emoji} **${find.petName}**`.trim())
    .setColor(0x51b6e8)
    .setFooter({ text: `Use \`${prefix} pettrack list\` to see your catchlist.` });
  const animal = lookupAnimal(find.petName);
  if (animal) {
    const top = ['hp', 'attack', 'protection']
      .map(key => `${animalDex.STAT_ICONS[key]} \`${animal[key] ?? '?'}\``).join(' ');
    const bottom = ['wisdom', 'magic', 'mr']
      .map(key => `${animalDex.STAT_ICONS[key]} \`${animal[key] ?? '?'}\``).join(' ');
    embed.addFields({ name: 'Stats', value: `${top}\n${bottom}`, inline: true });
  }
  await message.reply({
    content: `<@${entry.userId}>`,
    embeds: [embed],
    allowedMentions: { users: [entry.userId] },
  });
}

// Notifikasi untuk hasil hunt list: ringkas pet yang di-track (beserta jumlah).
async function notifyHunt(message, entry, tracked) {
  const settings = getGuildSettings(message.guildId);
  const prefix = settings.prefix || 'd';
  const specialTokens = storage.rankEmojiMap();
  const groups = new Map();
  for (const find of tracked) {
    const key = find.rank + '|' + find.petName;
    const item = groups.get(key) || { ...find, count: 0 };
    item.count += 1;
    groups.set(key, item);
  }
  const lines = [...groups.values()].map(item => {
    const rankToken = item.rankEmoji || rankEmoji(item.rank, specialTokens);
    return `${rankToken} ${item.emoji} **${item.petName}**${item.count > 1 ? ' ×' + item.count : ''}`;
  });
  const embed = new EmbedBuilder()
    .setAuthor({ name: `${entry.name || 'User'}, kamu menemukan ${tracked.length} pet yang di-track!` })
    .setDescription(lines.join('\n'))
    .setColor(0x51b6e8)
    .setFooter({ text: `Use \`${prefix} pettrack list\` to see your catchlist.` });
  await message.reply({
    content: `<@${entry.userId}>`,
    embeds: [embed],
    allowedMentions: { users: [entry.userId] },
  });
}

module.exports = {
  LUCY_BOT_ID, PENDING_TTL, pendingHunts,
  parseFinds, parseFoundList, parseCatch, rankFromName, stripPrefix, prettyName, displayPetName, usernameFrom,
  resolveMember, attributeEntry, lookupAnimal, notifyCatch, notifyHunt, handleMessage,
};
