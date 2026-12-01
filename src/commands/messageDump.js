// Dump JSON satu pesan (semua tipe: content, embed, Components V2, attachment)
// untuk developer. Balas pesan, kirim link/ID, atau ambil pesan terbaru di channel.
const { AttachmentBuilder } = require('discord.js');

function reply(message, content, extra = {}) {
  return message.reply({ content, allowedMentions: { repliedUser: false, parse: [] }, ...extra });
}

function parseSource(args = []) {
  for (const arg of args) {
    const text = String(arg);
    if (/^\d{17,20}$/.test(text)) return { type: 'id', id: text };
    const link = text.match(/^<?https?:\/\/(?:www\.)?discord(?:app)?\.com\/channels\/(\d+)\/(\d+)\/(\d+)>?$/i);
    if (link) return { type: 'link', guildId: link[1], channelId: link[2], messageId: link[3] };
  }
  return null;
}

async function resolveMessage(message, source) {
  if (source?.type === 'link') {
    const channel = message.client?.channels?.cache?.get(source.channelId)
      || await message.client?.channels?.fetch?.(source.channelId).catch(() => null);
    return channel?.messages?.fetch?.(source.messageId).catch(() => null) || null;
  }
  if (source?.type === 'id') {
    return message.channel?.messages?.fetch?.(source.id).catch(() => null) || null;
  }
  if (message.reference?.messageId) {
    const found = await message.channel?.messages?.fetch?.(message.reference.messageId).catch(() => null);
    if (found) return found;
  }
  if (message.reference?.resolved) return message.reference.resolved;
  // Tanpa balasan/link: ambil pesan terbaru di channel (semua tipe).
  const collection = await message.channel?.messages?.fetch?.({ limit: 1 }).catch(() => null);
  if (!collection) return null;
  if (typeof collection.first === 'function') return collection.first() || null;
  return Object.values(collection)[0] || null;
}

function messageData(message) {
  let data = null;
  try {
    if (typeof message.toJSON === 'function') data = message.toJSON();
  } catch { /* fallback manual */ }
  if (!data || typeof data !== 'object') {
    const list = value => [...(value?.values?.() || [])];
    data = {
      id: message.id,
      channelId: message.channelId,
      guildId: message.guildId,
      createdTimestamp: message.createdTimestamp,
      type: message.type,
      system: message.system,
      content: message.content,
      authorId: message.author?.id,
      pinned: message.pinned,
      tts: message.tts,
      embeds: (message.embeds || []).map(embed => embed?.toJSON?.() || embed),
      components: (message.components || []).map(comp => comp?.toJSON?.() || comp),
      attachments: list(message.attachments).map(att => att?.toJSON?.() || att),
      stickers: list(message.stickers).map(sticker => sticker?.toJSON?.() || sticker),
      reference: message.reference || null,
      flags: message.flags?.bitfield ?? message.flags ?? null,
    };
  }
  return { capturedAt: new Date().toISOString(), ...data };
}

async function handleDumpCommand(message, args, prefix, deps = {}) {
  const isDeveloper = deps.isDeveloper || (() => false);
  if (!isDeveloper(message)) return reply(message, 'Fitur debug pesan hanya untuk developer bot.');
  const source = parseSource(args);
  const target = await resolveMessage(message, source);
  if (!target) {
    return reply(message, 'Pesan tidak ditemukan. Balas pesan, kirim link/ID, atau jalankan di channel yang berisi pesan.');
  }
  const data = messageData(target);
  const file = new AttachmentBuilder(Buffer.from(JSON.stringify(data, null, 2), 'utf8'), { name: 'message-debug.json' });
  const content = `Debug pesan \`${target.id}\` (${target.author?.username || 'unknown'}${target.author?.bot ? ' • bot' : ''}).`;
  if (message.author?.send) {
    try {
      await message.author.send({ content, files: [file], allowedMentions: { parse: [] } });
      return true;
    } catch { /* fallback ke channel */ }
  }
  await reply(message, content, { files: [file] });
  return true;
}

module.exports = { handleDumpCommand, parseSource, messageData, resolveMessage };
