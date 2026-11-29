const { AttachmentBuilder } = require('discord.js');
const storage = require('../utils/messageDebugStorage');
const debug = require('../services/messageDebug');

const HELP = [
  '`d dbgmsg on|off` — aktifkan/matikan perekaman',
  '`d dbgmsg target add|remove|clear <id>` — filter author',
  '`d dbgmsg target list` — daftar target',
  '`d dbgmsg channel add|remove|clear <id>` — filter channel',
  '`d dbgmsg channel list` — daftar channel',
  '`d dbgmsg format json|txt` — format file',
  '`d dbgmsg limit <1-1000>` — jumlah record yang disimpan',
  '`d dbgmsg dump [json|txt] [limit]` — kirim file debug',
  '`d dbgmsg clear` — hapus record di memori',
].join('\n');

function reply(message, content, extra = {}) {
  return message.reply({
    content,
    allowedMentions: { repliedUser: false, parse: [] },
    ...extra,
  });
}

function idOf(value) {
  return storage.normalizeId(value);
}

function listText(title, ids, mention = false) {
  if (!ids.length) return `${title}: belum ada.`;
  return `${title}:\n${ids.map(id => `- ${mention ? `<#${id}>` : `<@${id}>`} (\`${id}\`)`).join('\n')}`;
}

function statusText(guildId) {
  const config = storage.getConfig(guildId);
  return [
    '**🐞 Debug Pesan**',
    `Status: **${config.enabled ? 'ON' : 'OFF'}**`,
    `Target: **${config.targets.length}**${config.targets.length ? ` — ${config.targets.map(id => `<@${id}>`).join(', ')}` : ''}`,
    `Channel: **${config.channels.length}**${config.channels.length ? ` — ${config.channels.map(id => `<#${id}>`).join(', ')}` : ''}`,
    `Format: **${config.format}** • Limit: **${config.limit}**`,
    `Record tersimpan: **${debug.all(guildId).length}**`,
    '',
    HELP,
  ].join('\n');
}

async function sendDump(message, args) {
  const format = args.find(arg => storage.normalizeFormat(arg));
  const limitArg = args.find(arg => /^\d+$/.test(arg));
  const result = debug.dump(message.guildId, { format, limit: limitArg });
  const file = new AttachmentBuilder(Buffer.from(result.content, 'utf8'), {
    name: result.filename,
    description: `${result.count} record debug pesan`,
  });
  return reply(message, `📦 File debug (${result.count} record, ${result.format.toUpperCase()}).`, {
    files: [file],
  });
}

async function handleDebugCommand(message, args, prefix, deps = {}) {
  const isDeveloper = deps.isDeveloper || (() => false);
  if (!isDeveloper(message)) {
    return reply(message, 'Fitur debug pesan hanya untuk developer bot.');
  }
  if (!message.guildId) return reply(message, 'Debug pesan hanya bisa dijalankan di server.');

  const [rawAction, rawSub, ...rest] = args;
  const action = (rawAction || 'status').toLowerCase();
  const sub = (rawSub || '').toLowerCase();

  if (['help', 'bantuan'].includes(action)) return reply(message, statusText(message.guildId));
  if (['status', 'info'].includes(action)) return reply(message, statusText(message.guildId));

  if (['on', 'off'].includes(action)) {
    const enabled = action === 'on';
    storage.updateConfig(message.guildId, config => ({ ...config, enabled }));
    return reply(message, enabled
      ? '✅ Debug pesan diaktifkan. Pesan akan disimpan di memori sampai `d dbgmsg clear`.'
      : '🔕 Debug pesan dimatikan. Record yang sudah ada tetap tersimpan sampai di-clear.');
  }

  if (['target', 'channel'].includes(action)) {
    const field = action === 'target' ? 'targets' : 'channels';
    if (['list', 'daftar'].includes(sub)) {
      const ids = storage.getConfig(message.guildId)[field];
      return reply(message, listText(action === 'target' ? 'Target' : 'Channel', ids, action === 'channel'));
    }
    if (['clear', 'reset'].includes(sub)) {
      storage.updateConfig(message.guildId, config => ({ ...config, [field]: [] }));
      return reply(message, `✅ Daftar ${action} dikosongkan.`);
    }
    if (!['add', 'remove', 'hapus'].includes(sub)) {
      return reply(message, `Format: \`${prefix} dbgmsg ${action} add|remove|clear <id>\` atau \`${prefix} dbgmsg ${action} list\`.`);
    }
    const id = idOf(rest[0]);
    if (!id) return reply(message, `ID ${action} tidak valid.`);
    const config = storage.getConfig(message.guildId);
    const current = new Set(config[field]);
    if (sub === 'add') current.add(id);
    else current.delete(id);
    storage.updateConfig(message.guildId, old => ({ ...old, [field]: [...current] }));
    return reply(message, `${sub === 'add' ? '✅ Ditambahkan' : '🗑️ Dihapus'}: ${action} \`${id}\`.`);
  }

  if (action === 'format') {
    const format = storage.normalizeFormat(sub);
    if (!format) return reply(message, 'Format harus `json` atau `txt`.');
    storage.updateConfig(message.guildId, config => ({ ...config, format }));
    return reply(message, `✅ Format debug: **${format}**.`);
  }

  if (action === 'limit') {
    const limit = storage.normalizeLimit(sub);
    if (!limit) return reply(message, `Limit harus angka 1-${storage.MAX_LIMIT}.`);
    storage.updateConfig(message.guildId, config => ({ ...config, limit }));
    return reply(message, `✅ Limit record: **${limit}**.`);
  }

  if (action === 'dump') {
    return sendDump(message, [rawSub, ...rest].filter(Boolean));
  }

  if (['clear', 'hapus'].includes(action)) {
    debug.clear(message.guildId);
    return reply(message, '🗑️ Record debug di memori sudah dihapus.');
  }

  return reply(message, statusText(message.guildId));
}

module.exports = { handleDebugCommand, statusText };
