// Quest Helper: membaca kartu Log Quest Lucy, menyimpan quest sosial, dan
// menampilkan panel bantuan per channel.
const {
  ContainerBuilder, EmbedBuilder, MessageFlags, SeparatorBuilder, TextDisplayBuilder,
} = require('discord.js');
const { getGuildSettings, DEFAULT_PREFIX } = require('../utils/storage');
const { isAdmin, isDeveloper } = require('../commands/prefix');
const store = require('../utils/questStorage');

const LUCY_BOT_ID = process.env.LUCY_BOT_ID || '1438615298012872817';
const UP1 = '<:Up1:1576467795854758080>';
const TYPES = Object.freeze({
  pray: { label: 'Pray', emoji: '🙏', command: 'pray' },
  curse: { label: 'Curse', emoji: '💀', command: 'curse' },
  action: { label: 'Aksi', emoji: '🤗', command: 'hug' },
  cookie: { label: 'Cookie', emoji: '🍪', command: 'cookie' },
});
// Action dinonaktifkan sementara. Parser tetap menyimpan datanya supaya
// revisi berikutnya tidak kehilangan quest yang sudah terbaca.
const TYPE_ORDER = ['pray', 'curse', 'cookie'];
const ACTION_COMMANDS = new Set([
  'bite', 'boop', 'cuddle', 'fuck', 'greet', 'handholding', 'highfive', 'hold',
  'hug', 'kill', 'kiss', 'lick', 'nom', 'pat', 'pats', 'poke', 'punch', 'sex',
  'slap', 'snuggle', 'stare', 'tickle', 'wave',
]);
const refreshQueues = new Map();

function dataOf(message) {
  if (!message) return {};
  if (typeof message.toJSON === 'function') {
    try {
      const json = message.toJSON();
      if (json && typeof json === 'object') return json;
    } catch { /* fallback */ }
  }
  return message.message || message;
}

function componentTexts(components = [], out = []) {
  for (const raw of components || []) {
    const component = raw?.data && raw.data.type ? raw.data : raw;
    if (!component || typeof component !== 'object') continue;
    if (component.type === 10 && typeof component.content === 'string') out.push(component.content);
    if (component.type === 12 && Array.isArray(component.items)) {
      for (const item of component.items) {
        if (typeof item?.description === 'string') out.push(item.description);
      }
    }
    if (Array.isArray(component.components)) componentTexts(component.components, out);
  }
  return out;
}

function classify(text) {
  if (/cookie|kukis|kue/i.test(text)) return 'cookie';
  if (/kutuk|mengutuk|ngutuk|curse|santet/i.test(text)) return 'curse';
  if (/aksi|action/i.test(text)) return 'action';
  if (/doa|berdoa|pray/i.test(text)) return 'pray';
  return null;
}

function parseQuestLine(raw, ownerId) {
  const line = String(raw || '').trim().replace(/^\d+\s*[.)]\s*/, '').replace(/\s+/g, ' ');
  const match = line.match(/^(.+?):\s*(\d+)\s*\/\s*(\d+)\s*$/);
  if (!match) return null;
  const text = match[1].trim();
  const type = classify(text);
  if (!type) return null;
  const target = Number(match[3]);
  const progress = Number(match[2]);
  if (!Number.isFinite(target) || target <= 0 || !Number.isFinite(progress)) return null;
  return {
    type,
    text,
    target,
    progress: Math.max(0, Math.min(target, progress)),
    command: `lucy ${TYPES[type].command} ${ownerId}`,
  };
}

function parseQuestMessage(message) {
  const data = dataOf(message);
  const components = data.components || data.message?.components || [];
  const text = componentTexts(components).join('\n');
  if (!/Log Quest/i.test(text)) return null;
  const ownerId = (text.match(/Log Quest\s*<@!?(\d+)>/i) || [])[1]
    || (text.match(/<@!?(\d+)>/) || [])[1]
    || null;
  if (!ownerId) return null;
  const descriptions = [];
  const walk = (nodes = []) => {
    for (const raw of nodes) {
      const component = raw?.data && raw.data.type ? raw.data : raw;
      if (!component || typeof component !== 'object') continue;
      if (component.type === 12 && Array.isArray(component.items)) {
        for (const item of component.items) if (typeof item?.description === 'string') descriptions.push(item.description);
      }
      if (Array.isArray(component.components)) walk(component.components);
    }
  };
  walk(components);
  const quests = descriptions
    .flatMap(description => String(description).split(/;\s*/))
    .map(line => parseQuestLine(line, ownerId))
    .filter(quest => quest && quest.progress < quest.target);
  return {
    ownerId,
    quests,
    sourceMessageId: data.id || message?.id || null,
    sourceChannelId: data.channelId || message?.channelId || null,
    sourceGuildId: data.guildId || message?.guildId || null,
  };
}

function parseHelpCommand(content) {
  const match = String(content || '').trim().match(/^lucy\s+([a-z]+)\s+(?:<@!?)?(\d{17,20})>?$/i);
  if (!match) return null;
  const command = match[1].toLowerCase();
  if (command !== 'action' && command !== 'aksi' && !ACTION_COMMANDS.has(command)) return null;
  return { type: 'action', targetId: match[2] };
}


function parseLucyHelp(message) {
  const data = dataOf(message);
  const text = String(data.content || '');
  if (/Log Quest/i.test(text)) return null;
  const mentions = [...text.matchAll(/<@!?(\d{17,20})>/g)].map(match => match[1]);
  if (mentions.length < 2) return null;
  let type = null;
  if (/berdoa|pray/i.test(text)) type = 'pray';
  else if (/mengutuk|ngutuk|kutuk|curse/i.test(text)) type = 'curse';
  else if (/cookie/i.test(text) && /dapat cookie|mendapat cookie/i.test(text)) type = 'cookie';
  if (!type) return null;
  const [actorId, targetId] = mentions;
  if (actorId === targetId) return null;
  return { type, actorId, targetId };
}

function parseCommand(content, prefix) {
  const text = String(content || '');
  const candidates = [...new Set([prefix + 'quest', prefix + ' quest', '!dquest', '!d quest'].filter(Boolean))];
  for (const candidate of candidates) {
    if (!text.toLowerCase().startsWith(candidate.toLowerCase())) continue;
    const rest = text.slice(candidate.length).trim();
    if (rest && !/^\s/.test(text.slice(candidate.length))) continue;
    return { args: rest.split(/\s+/).filter(Boolean) };
  }
  return null;
}

function questGroups(guildId, channelId) {
  const cards = store.allQuests(guildId, channelId);
  const groups = new Map(TYPE_ORDER.map(type => [type, []]));
  for (const card of cards) {
    for (const quest of card.quests) {
      if (!groups.has(quest.type)) continue;
      groups.get(quest.type).push({ ...quest, ownerId: card.ownerId });
    }
  }
  return TYPE_ORDER
    .map(type => ({ type, list: groups.get(type) }))
    .filter(group => group.list.length);
}

function questLines(guildId, channelId) {
  const lines = [];
  for (const group of questGroups(guildId, channelId)) {
    lines.push(`**${TYPES[group.type].emoji} ${TYPES[group.type].label} (${group.list.length})**`);
    for (const quest of group.list) {
      lines.push(`<@${quest.ownerId}> \`[${quest.progress}/${quest.target}]\` — \`${quest.command}\``);
    }
  }
  return lines;
}

function clip(text, max) {
  const value = String(text || '');
  return value.length <= max ? value : value.slice(0, max - 1) + '…';
}

function panelPayload(guildId, channelId) {
  const groups = questGroups(guildId, channelId);
  const helpers = store.leaderboard(guildId, 3);
  const footer = helpers.length
    ? '🏆 Helper: ' + helpers.map(row => `<@${row.userId}> ${row.count}`).join(' • ')
    : '🏆 Belum ada helper.';
  const total = groups.reduce((sum, group) => sum + group.list.length, 0);
  const container = new ContainerBuilder()
    .setAccentColor(0x5865F2)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `## 📜 Quest Helper\n-# ${total} quest • <#${channelId}> • Ketuk command untuk menyalin.`,
    ))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
  if (groups.length) {
    for (const group of groups) {
      const lines = [`### ${TYPES[group.type].emoji} ${TYPES[group.type].label} (${group.list.length})`];
      for (const quest of group.list) {
        lines.push(`**<@${quest.ownerId}>** \`[${quest.progress}/${quest.target}]\` — \`${quest.command}\``);
      }
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(lines.join('\n'), 4000)));
      container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
    }
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent('Belum ada quest sosial di channel ini.'));
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
  }
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(clip(footer, 4000)));
  return {
    components: [container],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  };
}

function leaderboardPayload(guildId) {
  const rows = store.leaderboard(guildId, 10);
  return {
    embeds: [new EmbedBuilder()
      .setColor(0xF1C40F)
      .setTitle('🏆 Leaderboard Helper Quest')
      .setDescription(rows.length
        ? rows.map((row, index) => `${index + 1}. <@${row.userId}> — **${row.count}** bantuan`).join('\n')
        : 'Belum ada bantuan yang tercatat.')],
  };
}

function helpEmbed() {
  return new EmbedBuilder()
    .setColor(0x5865F2)
    .setTitle('📜 Quest Helper')
    .setDescription([
      'Membantu quest sosial Lucy di channel quest.',
      '',
      '`dquest` — tampilkan panel quest semua user',
      '`dquest top` — leaderboard helper',
      '`dquest set channel` — jadikan channel ini channel quest (admin/developer)',
      '',
      'Pray/Curse/Cookie dihitung dari balasan sukses Lucy.',
      'Action sementara dinonaktifkan.',
    ].join('\n'));
}

async function resolveChannel(client, channelId) {
  if (!client?.channels) return null;
  return client.channels.cache?.get?.(channelId)
    || (client.channels.fetch ? client.channels.fetch(channelId).catch(() => null) : null);
}

async function refreshPanel(client, guildId, channelId) {
  const cfg = store.getGuild(guildId);
  if (cfg.channelId !== channelId) return null;
  const channel = await resolveChannel(client, channelId);
  if (!channel?.send) return null;
  const old = cfg.panel;
  if (old?.messageId && old.channelId === channelId) {
    const previous = await channel.messages?.fetch?.(old.messageId).catch(() => null);
    if (previous?.delete) await previous.delete().catch(() => {});
  }
  const sent = await channel.send({ ...panelPayload(guildId, channelId), allowedMentions: { parse: [] } });
  if (sent?.id) store.setPanel(guildId, channelId, sent.id);
  return sent;
}

function queueRefresh(client, guildId, channelId) {
  const key = guildId + ':' + channelId;
  const previous = refreshQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(() => refreshPanel(client, guildId, channelId));
  refreshQueues.set(key, next);
  next.finally(() => { if (refreshQueues.get(key) === next) refreshQueues.delete(key); });
  return next;
}

async function handleCommand(message, args) {
  if (!message.guildId) return false;
  const guildId = message.guildId;
  const prefix = getGuildSettings(guildId).prefix || DEFAULT_PREFIX;
  const sub = (args[0] || '').toLowerCase();
  if (sub === 'help') {
    await message.reply({ embeds: [helpEmbed()], allowedMentions: { parse: [] } });
    return true;
  }
  if (sub === 'set' && (args[1] || '').toLowerCase() === 'channel') {
    if (!(isAdmin(message) || isDeveloper(message))) {
      await message.reply({ content: 'Hanya admin atau developer yang bisa mengatur channel quest.', allowedMentions: { parse: [] } });
      return true;
    }
    const previous = store.getGuild(guildId).panel;
    store.setChannel(guildId, message.channelId);
    if (previous?.messageId) {
      const oldChannel = await resolveChannel(message.client, previous.channelId);
      const oldMessage = await oldChannel?.messages?.fetch?.(previous.messageId).catch(() => null);
      if (oldMessage?.delete) await oldMessage.delete().catch(() => {});
    }
    await message.reply({ content: `✅ Channel <#${message.channelId}> dijadikan channel quest. Gunakan \`${prefix}quest\` untuk panel.`, allowedMentions: { parse: [] } });
    await queueRefresh(message.client, guildId, message.channelId);
    return true;
  }
  if (sub === 'top' || sub === 'leaderboard') {
    await message.reply({ ...leaderboardPayload(guildId), allowedMentions: { parse: [] } });
    return true;
  }
  const cfg = store.getGuild(guildId);
  if (!cfg.channelId) {
    await message.reply({ content: `Channel quest belum diset. Admin/developer bisa memakai \`${prefix}quest set channel\`.`, allowedMentions: { parse: [] } });
    return true;
  }
  await queueRefresh(message.client, guildId, cfg.channelId);
  return true;
}

async function captureQuestMessage(message) {
  const guildId = message?.guildId;
  const channelId = message?.channelId;
  if (!guildId || !channelId) return false;
  const cfg = store.getGuild(guildId);
  if (!cfg.channelId || cfg.channelId !== channelId) return false;
  const parsed = parseQuestMessage(message);
  if (!parsed) return false;
  store.upsertCard(guildId, channelId, parsed.ownerId, parsed.sourceMessageId || message.id, parsed.quests);
  queueRefresh(message.client, guildId, channelId).catch(() => {});
  return true;
}


async function handleLucyConfirmation(message) {
  if (!message?.guildId || !message?.channelId) return false;
  const cfg = store.getGuild(message.guildId);
  if (!cfg.channelId || cfg.channelId !== message.channelId) return false;
  const parsed = parseLucyHelp(message);
  if (!parsed) return false;
  const result = store.increment(message.guildId, message.channelId, parsed.targetId, parsed.type, parsed.actorId);
  if (!result.changed) return false;
  try { await message.react(UP1); } catch { /* reaksi opsional */ }
  queueRefresh(message.client, message.guildId, message.channelId).catch(() => {});
  return true;
}

async function handleHelp(message) {
  if (!message?.guildId || !message?.channelId) return false;
  const cfg = store.getGuild(message.guildId);
  if (!cfg.channelId || cfg.channelId !== message.channelId) return false;
  const command = parseHelpCommand(message.content);
  if (!command || !TYPE_ORDER.includes(command.type) || command.targetId === message.author?.id) return false;
  const result = store.increment(message.guildId, message.channelId, command.targetId, command.type, message.author.id);
  if (!result.changed) return false;
  try { await message.react(UP1); } catch { /* reaksi opsional */ }
  queueRefresh(message.client, message.guildId, message.channelId).catch(() => {});
  return true;
}


// Saat bot restart, event edit/hapus yang terjadi selama offline tidak bisa
// diputar ulang. Karena itu kartu quest yang tersimpan di-fetch ulang dan panel
// dibangun kembali dari data terbaru Lucy.
async function restore(client) {
  for (const guildId of store.guildIds()) {
    const cfg = store.getGuild(guildId);
    if (!cfg.channelId) continue;
    const channel = await resolveChannel(client, cfg.channelId);
    if (!channel?.messages?.fetch) continue;
    for (const card of Object.values(cfg.quests)) {
      const message = await channel.messages.fetch(card.messageId).catch(() => undefined);
      if (message === undefined) continue;
      if (!message) {
        store.removeByMessageId(guildId, card.messageId);
        continue;
      }
      const parsed = parseQuestMessage(message);
      if (parsed) {
        store.upsertCard(guildId, cfg.channelId, parsed.ownerId, parsed.sourceMessageId || message.id, parsed.quests);
      } else {
        store.removeByMessageId(guildId, card.messageId);
      }
    }
    await queueRefresh(client, guildId, cfg.channelId);
  }
}

async function handleMessage(message) {
  if (!message) return false;
  if (message.author?.id === LUCY_BOT_ID) {
    const confirmed = await handleLucyConfirmation(message);
    const captured = await captureQuestMessage(message);
    return confirmed || captured;
  }
  if (message.author?.bot) return false;
  const prefix = (message.guildId && getGuildSettings(message.guildId).prefix) || DEFAULT_PREFIX;
  const command = parseCommand(message.content, prefix);
  if (command) return handleCommand(message, command.args);
  return handleHelp(message);
}

async function handleUpdate(message) {
  if (!message || message.author?.id !== LUCY_BOT_ID) return false;
  const guildId = message.guildId;
  const channelId = message.channelId;
  if (!guildId || !channelId) return false;
  const cfg = store.getGuild(guildId);
  if (!cfg.channelId || cfg.channelId !== channelId) return false;
  const parsed = parseQuestMessage(message);
  if (parsed) {
    store.upsertCard(guildId, channelId, parsed.ownerId, parsed.sourceMessageId || message.id, parsed.quests);
  } else {
    const removed = store.removeByMessageId(guildId, message.id);
    if (!removed) return false;
  }
  queueRefresh(message.client, guildId, channelId).catch(() => {});
  return true;
}

async function handleDelete(message) {
  const guildId = message?.guildId || message?.guild?.id;
  if (!guildId) return false;
  const cfg = store.getGuild(guildId);
  if (cfg.panel?.messageId === message.id) {
    store.clearPanel(guildId, message.id);
    return true;
  }
  if (cfg.channelId !== message.channelId) return false;
  const removed = store.removeByMessageId(guildId, message.id);
  if (!removed) return false;
  queueRefresh(message.client, guildId, cfg.channelId).catch(() => {});
  return true;
}

module.exports = {
  LUCY_BOT_ID, UP1, TYPES, TYPE_ORDER, parseQuestLine, parseQuestMessage,
  ACTION_COMMANDS, parseHelpCommand, parseLucyHelp, parseCommand, questLines, panelPayload, leaderboardPayload,
  helpEmbed, refreshPanel, queueRefresh, restore, captureQuestMessage, handleLucyConfirmation, handleMessage,
  handleUpdate, handleDelete,
};
