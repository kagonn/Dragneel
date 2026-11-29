const fs = require('node:fs');
const path = require('node:path');

function filePath() {
  return path.resolve(process.cwd(), 'data', 'quest-helper.json');
}

const COOLDOWN_MS = Object.freeze({
  pray: 5 * 60 * 1000,
  curse: 5 * 60 * 1000,
  action: 5 * 1000,
});
const COOKIE_TZ = 'Asia/Jakarta';

function defaultGuild() {
  return { channelId: null, quests: {}, helpers: {}, cooldowns: {}, panel: null };
}

function wibDay(now = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: COOKIE_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(now));
  const part = type => parts.find(item => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function nextWibMidnight(now = Date.now()) {
  const day = 24 * 60 * 60 * 1000;
  const offset = 7 * 60 * 60 * 1000;
  return Math.floor((now + offset) / day) * day + day - offset;
}

function cooldownInfo(guild, helperId, type, now = Date.now()) {
  const entry = guild.cooldowns?.[helperId] || {};
  if (type === 'cookie') {
    const active = entry.cookieDay === wibDay(now);
    return { active, remainingMs: active ? Math.max(0, nextWibMidnight(now) - now) : 0 };
  }
  const duration = COOLDOWN_MS[type] || 0;
  const last = Number(entry[type]) || 0;
  const remainingMs = Math.max(0, last + duration - now);
  return { active: remainingMs > 0, remainingMs };
}

function readAll() {
  const file = filePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, '{}\n');
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAll(data) {
  const file = filePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

function guildOf(data, guildId) {
  const guild = data[guildId] || defaultGuild();
  guild.quests ||= {};
  guild.helpers ||= {};
  guild.cooldowns ||= {};
  guild.panel ||= null;
  data[guildId] = guild;
  return guild;
}

function getGuild(guildId) {
  const guild = guildOf(readAll(), guildId);
  return JSON.parse(JSON.stringify(guild));
}

function guildIds() {
  const data = readAll();
  return Object.keys(data).filter(guildId => data[guildId]?.channelId);
}

function setChannel(guildId, channelId) {
  const data = readAll();
  const guild = guildOf(data, guildId);
  const changed = guild.channelId !== channelId;
  guild.channelId = channelId;
  if (changed) {
    guild.quests = {};
    guild.panel = null;
  }
  writeAll(data);
  return { changed, channelId };
}

function mergeQuests(existing = [], incoming = []) {
  const byKey = new Map(existing.map(quest => [quest.type + '|' + quest.text, quest]));
  const out = [];
  for (const quest of incoming) {
    const key = quest.type + '|' + quest.text;
    const old = byKey.get(key);
    const sameTarget = old && old.target === quest.target;
    out.push({
      ...quest,
      progress: sameTarget ? Math.max(Number(old.progress) || 0, Number(quest.progress) || 0) : quest.progress,
    });
  }
  return out;
}

function upsertCard(guildId, channelId, ownerId, messageId, quests) {
  const data = readAll();
  const guild = guildOf(data, guildId);
  if (guild.channelId !== channelId) return null;
  const existing = guild.quests[ownerId];
  const merged = mergeQuests(existing?.quests || [], quests);
  if (!merged.length) delete guild.quests[ownerId];
  else {
    guild.quests[ownerId] = {
      ownerId,
      messageId,
      updatedAt: Date.now(),
      quests: merged,
    };
  }
  writeAll(data);
  return guild.quests[ownerId] || null;
}

function removeByMessageId(guildId, messageId) {
  const data = readAll();
  const guild = guildOf(data, guildId);
  let removed = null;
  for (const [ownerId, card] of Object.entries(guild.quests)) {
    if (card.messageId !== messageId) continue;
    removed = { ownerId, card };
    delete guild.quests[ownerId];
  }
  writeAll(data);
  return removed;
}

function increment(guildId, channelId, ownerId, type, helperId, now = Date.now()) {
  const data = readAll();
  const guild = guildOf(data, guildId);
  if (guild.channelId !== channelId) return { changed: 0, completed: 0 };
  const card = guild.quests[ownerId];
  if (!card) return { changed: 0, completed: 0 };
  const matching = card.quests.filter(quest => quest.type === type && quest.progress < quest.target);
  if (!matching.length) return { changed: 0, completed: 0 };
  const cooldown = cooldownInfo(guild, helperId, type, now);
  if (cooldown.active) return { changed: 0, completed: 0, cooldown };
  let changed = 0;
  let completed = 0;
  for (const quest of matching) {
    quest.progress += 1;
    changed += 1;
    if (quest.progress >= quest.target) completed += 1;
  }
  if (changed) {
    card.quests = card.quests.filter(quest => quest.progress < quest.target);
    card.updatedAt = now;
    if (!card.quests.length) delete guild.quests[ownerId];
    guild.helpers[helperId] = (Number(guild.helpers[helperId]) || 0) + 1;
    guild.cooldowns[helperId] ||= {};
    if (type === 'cookie') guild.cooldowns[helperId].cookieDay = wibDay(now);
    else guild.cooldowns[helperId][type] = now;
    writeAll(data);
  }
  return { changed, completed, helpers: { ...guild.helpers } };
}

function allQuests(guildId, channelId) {
  const guild = getGuild(guildId);
  if (guild.channelId !== channelId) return [];
  return Object.values(guild.quests)
    .filter(card => Array.isArray(card.quests) && card.quests.length)
    .map(card => ({ ownerId: card.ownerId, messageId: card.messageId, quests: card.quests }));
}

function getPanel(guildId) {
  return getGuild(guildId).panel;
}

function setPanel(guildId, channelId, messageId) {
  const data = readAll();
  const guild = guildOf(data, guildId);
  guild.panel = messageId ? { channelId, messageId } : null;
  writeAll(data);
}

function clearPanel(guildId, messageId) {
  const data = readAll();
  const guild = guildOf(data, guildId);
  if (!messageId || guild.panel?.messageId === messageId) guild.panel = null;
  writeAll(data);
}

function leaderboard(guildId, limit = 10) {
  const guild = getGuild(guildId);
  return Object.entries(guild.helpers)
    .map(([userId, count]) => ({ userId, count: Number(count) || 0 }))
    .sort((a, b) => b.count - a.count || a.userId.localeCompare(b.userId))
    .slice(0, limit);
}

module.exports = {
  COOLDOWN_MS, COOKIE_TZ, wibDay, nextWibMidnight, cooldownInfo, guildIds,
  getGuild, setChannel, upsertCard, removeByMessageId, increment, allQuests,
  getPanel, setPanel, clearPanel, leaderboard,
};
