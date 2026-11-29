const fs = require('node:fs');
const path = require('node:path');

function filePath() {
  return path.resolve(process.cwd(), 'data', 'quest-helper.json');
}

function defaultGuild() {
  return { channelId: null, quests: {}, helpers: {}, panel: null };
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
  guild.panel ||= null;
  data[guildId] = guild;
  return guild;
}

function getGuild(guildId) {
  const guild = guildOf(readAll(), guildId);
  return JSON.parse(JSON.stringify(guild));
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

function increment(guildId, channelId, ownerId, type, helperId) {
  const data = readAll();
  const guild = guildOf(data, guildId);
  if (guild.channelId !== channelId) return { changed: 0, completed: 0 };
  const card = guild.quests[ownerId];
  if (!card) return { changed: 0, completed: 0 };
  let changed = 0;
  let completed = 0;
  for (const quest of card.quests) {
    if (quest.type !== type || quest.progress >= quest.target) continue;
    quest.progress += 1;
    changed += 1;
    if (quest.progress >= quest.target) completed += 1;
  }
  if (changed) {
    card.quests = card.quests.filter(quest => quest.progress < quest.target);
    card.updatedAt = Date.now();
    if (!card.quests.length) delete guild.quests[ownerId];
    guild.helpers[helperId] = (Number(guild.helpers[helperId]) || 0) + 1;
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
  getGuild, setChannel, upsertCard, removeByMessageId, increment, allQuests,
  getPanel, setPanel, clearPanel, leaderboard,
};
