// Debug pesan developer: menyimpan snapshot pesan dan editnya di memori,
// lalu mengirimkannya sebagai file JSON/TXT lewat `d dbgmsg dump`.
const util = require('node:util');
const storage = require('../utils/messageDebugStorage');

const records = new Map();
const recent = new Map();

function snapshot(message) {
  if (!message) return null;
  try {
    if (typeof message.toJSON === 'function') return message.toJSON();
  } catch { /* fall through */ }
  return message.message || message;
}

function messageKey(guildId, messageId) {
  return `${guildId}:${messageId}`;
}

function bucket(guildId) {
  if (!records.has(guildId)) records.set(guildId, []);
  return records.get(guildId);
}

function matches(config, message) {
  if (!config.enabled) return false;
  const channelId = message?.channelId || message?.channel?.id;
  if (config.channels.length && !config.channels.includes(channelId)) return false;
  const authorId = message?.author?.id || message?.authorId;
  if (config.targets.length && !config.targets.includes(authorId)) return false;
  return true;
}

function add(guildId, event, message, previous = null) {
  const config = storage.getConfig(guildId);
  if (!matches(config, message)) return false;
  const entry = {
    event,
    capturedAt: new Date().toISOString(),
    message: snapshot(message),
  };
  if (previous) entry.previous = snapshot(previous);
  const list = bucket(guildId);
  list.push(entry);
  if (list.length > config.limit) list.splice(0, list.length - config.limit);
  if (message?.id) recent.set(messageKey(guildId, message.id), entry);
  return true;
}

async function handleCreate(message) {
  if (!message?.guildId) return false;
  return add(message.guildId, 'create', message);
}

async function handleUpdate(oldMessage, newMessage) {
  if (!newMessage?.guildId) return false;
  let message = newMessage;
  if (message.partial && typeof message.fetch === 'function') {
    message = await message.fetch().catch(() => message);
  }
  const cached = message?.id ? recent.get(messageKey(message.guildId, message.id)) : null;
  return add(message.guildId, 'update', message, oldMessage || cached?.message || null);
}

async function handleDelete(message) {
  if (!message?.guildId) return false;
  const cached = message?.id ? recent.get(messageKey(message.guildId, message.id)) : null;
  const probe = message.author ? message : cached?.message;
  if (!probe) return false;
  return add(message.guildId, 'delete', probe);
}

function all(guildId) {
  return [...(records.get(guildId) || [])];
}

function clear(guildId) {
  records.delete(guildId);
  for (const key of recent.keys()) {
    if (key.startsWith(guildId + ':')) recent.delete(key);
  }
}

function dump(guildId, { format, limit } = {}) {
  const config = storage.getConfig(guildId);
  const outputFormat = storage.normalizeFormat(format) || config.format;
  const outputLimit = storage.normalizeLimit(limit) || config.limit;
  const rows = all(guildId).slice(-outputLimit);
  const content = outputFormat === 'txt'
    ? util.inspect(rows, { depth: null, colors: false, maxArrayLength: null, breakLength: 120 })
    : JSON.stringify(rows, null, 2);
  const extension = outputFormat === 'txt' ? 'txt' : 'json';
  return {
    content,
    filename: `message-debug-${guildId}-${Date.now()}.${extension}`,
    contentType: outputFormat === 'txt' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    format: outputFormat,
    count: rows.length,
  };
}

module.exports = {
  handleCreate, handleUpdate, handleDelete, all, clear, dump, snapshot, matches,
};
