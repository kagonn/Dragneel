// Pet Tracker (catchlist) global per user. Membaca pesan hasil hunt Lucy
// ("Kamu menemukan: …"), menyimpan pet + waktu, dan diatribusikan ke user yang
// memicu hunt (perintah `lucy hunt`/`lh`/dst) di channel yang sama.
const { getGuildSettings } = require('../utils/storage');
const trigger = require('../utils/lucyTrigger');
const storage = require('../utils/petTrackerStorage');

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
    return { prefix, rank };
  }
  return null;
}

function rankFromName(name) {
  return findPrefix(name)?.rank || 'unknown';
}

function stripPrefix(name) {
  const hit = findPrefix(name);
  return prettyName(hit ? String(name).slice(hit.prefix.length) : name);
}

// Ambil daftar pet dari teks setelah "menemukan:" (satu baris).
function parseFoundList(listText) {
  const finds = [];
  const re = /<a?:(\w+):(\d+)>|:([a-z0-9_+-]+):/gi;
  let match;
  while ((match = re.exec(String(listText || '')))) {
    if (match[1] && match[2]) {
      finds.push({ slot: finds.length, petKey: match[2], petName: stripPrefix(match[1]), emoji: match[0], rank: rankFromName(match[1]) });
    } else if (match[3]) {
      const shortcode = match[3].toLowerCase();
      finds.push({ slot: finds.length, petKey: shortcode, petName: prettyName(shortcode), emoji: ':' + shortcode + ':', rank: 'normal' });
    }
  }
  return finds;
}

function parseFinds(message) {
  const text = messageText(message);
  const match = /(?:kamu\s+)?menemukan\s*:\s*([^\n]+)/i.exec(text);
  if (!match) return null;
  const finds = parseFoundList(match[1]);
  return finds.length ? finds : null;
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

async function attributeUser(message) {
  const key = pendingKey(message.guildId, message.channelId);
  const entry = pendingHunts.get(key);
  if (entry && Date.now() - entry.at <= PENDING_TTL) return entry.userId;
  if (message.reference?.messageId) {
    try {
      const ref = await message.channel.messages.fetch(message.reference.messageId);
      if (ref?.author && !ref.author.bot) return ref.author.id;
    } catch { /* reference tidak bisa diambil */ }
  }
  const member = resolveMember(message.guild, usernameFrom(messageText(message)));
  return member?.id || null;
}

async function handleMessage(message) {
  if (!message || !message.guildId) return false;
  prunePending();
  if (!message.author?.bot) {
    const settings = getGuildSettings(message.guildId);
    if (trigger.matchAction(message.content || '', settings.lucyReminder?.lucyPrefixes) === 'hunt') {
      pendingHunts.set(pendingKey(message.guildId, message.channelId), { userId: message.author.id, at: Date.now() });
    }
    return false;
  }
  if (message.author?.id !== LUCY_BOT_ID) return false;
  const finds = parseFinds(message);
  if (!finds) return false;
  const userId = await attributeUser(message);
  pendingHunts.delete(pendingKey(message.guildId, message.channelId));
  if (!userId) {
    console.warn('[PetTracker] hasil hunt tanpa user; pesan ' + (message.id || '?'));
    return false;
  }
  // Default NONAKTIF: hanya merekam setelah user mengatur rank yang di-track.
  const config = storage.getConfig(userId);
  if (!config.enabled || !config.ranks.length) return false;
  const tracked = finds.filter(find => config.ranks.includes(find.rank));
  if (!tracked.length) return false;
  storage.recordFinds({
    userId,
    guildId: message.guildId,
    channelId: message.channelId,
    messageId: message.id,
    foundAt: Number(message.createdTimestamp) || Date.now(),
    finds: tracked,
  });
  return true;
}

module.exports = {
  LUCY_BOT_ID, PENDING_TTL, pendingHunts,
  parseFinds, parseFoundList, rankFromName, stripPrefix, prettyName, usernameFrom,
  resolveMember, attributeUser, handleMessage,
};
