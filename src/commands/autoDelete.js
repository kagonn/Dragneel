// Perintah `[prefix]autodelete ...` untuk mengatur penghapusan otomatis pesan.
// Hak akses (admin/developer) dicek oleh pemanggil di commands/prefix.js.
const { getGuildSettings, updateGuildSettings } = require('../utils/storage');
const autoDelete = require('../services/autoDelete');

function helpText(prefix) {
  return [
    '🗑️ **Auto Delete** — hapus otomatis pesan di channel target.',
    `\`${prefix} autodelete on|off\` — aktif/nonaktif`,
    `\`${prefix} autodelete channel <#ch> [<#ch2> ...]\` — set channel target`,
    `\`${prefix} autodelete channel add|remove <#ch>\` — tambah/hapus channel`,
    `\`${prefix} autodelete channel clear\` — kosongkan channel`,
    `\`${prefix} autodelete from all|bot|user\` — filter sumber`,
    `\`${prefix} autodelete bot include|exclude <@bot|ID>\` — whitelist/blacklist bot`,
    `\`${prefix} autodelete bot add|remove <@bot|ID>\` — ubah daftar bot`,
    `\`${prefix} autodelete bot off|clear\` — matikan/kosongkan filter bot`,
    `\`${prefix} autodelete match contains|exact|regex\` — cara cocok isi`,
    `\`${prefix} autodelete filter <kata1, kata2>\` — kata kunci isi (kosong = semua)`,
    `\`${prefix} autodelete filter clear\` — hapus filter`,
    `\`${prefix} autodelete delay <0-86400>\` — jeda hapus (detik)`,
    `\`${prefix} autodelete keep add|remove <link|ID>\` — kecualikan pesan tertentu`,
    `\`${prefix} autodelete keep clear\` — kosongkan pengecualian ID`,
    `\`${prefix} autodelete keepbot add|remove <@bot|ID>\` — batasi pengecualian isi ke bot tertentu`,
    `\`${prefix} autodelete keepbot clear\` — kosongkan batas bot`,
    `\`${prefix} autodelete keepfilter <kata1, kata2>\` — kecualikan berdasarkan isi`,
    `\`${prefix} autodelete keepfilter clear\``,
    `\`${prefix} autodelete keepmatch contains|exact|regex\``,
    `\`${prefix} autodelete ignore on|off\` — abaikan pesan perintah`,
    `\`${prefix} autodelete status\` — lihat pengaturan`,
  ].join('\n');
}

function parseChannelIds(args) {
  const ids = [];
  for (const arg of args || []) {
    const match = /^<#(\d{17,20})>$/.exec(arg) || /^(\d{17,20})$/.exec(arg);
    if (match) ids.push(match[1]);
  }
  return ids;
}

function parseBotIds(args) {
  const ids = [];
  for (const arg of args || []) {
    const match = /^<@!?(\d{17,20})>$/.exec(arg) || /^(\d{17,20})$/.exec(arg);
    if (match) ids.push(match[1]);
  }
  return ids;
}

// Terima link pesan Discord atau ID pesan mentah.
function parseMessageIds(args) {
  const ids = [];
  for (const arg of args || []) {
    const link = /\/channels\/\d{17,20}\/\d{17,20}\/(\d{17,20})/.exec(arg);
    const raw = /^(\d{17,20})$/.exec(arg);
    const id = link ? link[1] : raw ? raw[1] : null;
    if (id) ids.push(id);
  }
  return ids;
}

function isTextChannel(message, id) {
  const channel = message.guild?.channels?.cache?.get(id);
  return Boolean(channel && channel.isTextBased?.() && !channel.isThread?.());
}

function updateConfig(guildId, patch) {
  return updateGuildSettings(guildId, settings => ({
    ...settings,
    autoDelete: { ...settings.autoDelete, ...patch },
  })).autoDelete;
}

async function handleAutoDeleteCommand(message, args, prefix, deps = {}) {
  const send = deps.send || ((m, content) => m.reply({ content, allowedMentions: { repliedUser: false, parse: [] } }));
  const sub = (args[0] || 'status').toLowerCase();
  const rest = args.slice(1);
  const reply = (text, config) => send(message, config ? text + '\n' + autoDelete.describe(config) : text);

  if (['help', 'bantuan', '?'].includes(sub)) return send(message, helpText(prefix));

  if (['status', 'info', 'cek'].includes(sub)) {
    return send(message, autoDelete.describe(getGuildSettings(message.guildId).autoDelete));
  }

  if (['on', 'nyalakan', 'aktifkan'].includes(sub) || ['off', 'matikan', 'nonaktifkan'].includes(sub)) {
    const enabled = ['on', 'nyalakan', 'aktifkan'].includes(sub);
    return reply(`✅ Auto Delete ${enabled ? 'diaktifkan' : 'dinonaktifkan'}.`, updateConfig(message.guildId, { enabled }));
  }

  if (['channel', 'ch', 'target'].includes(sub)) {
    const action = (rest[0] || '').toLowerCase();
    if (['clear', 'reset', 'kosong'].includes(action)) {
      return reply('🗑️ Channel target dikosongkan.', updateConfig(message.guildId, { channelIds: [] }));
    }
    const addRemove = ['add', 'tambah', 'remove', 'hapus', 'set'].includes(action);
    const ids = parseChannelIds(addRemove ? rest.slice(1) : rest);
    if (!ids.length) {
      return send(message, `Format: \`${prefix} autodelete channel <#channel|ID> [lagi...]\` atau \`${prefix} autodelete channel add|remove <#channel>\``);
    }
    const invalid = ids.filter(id => !isTextChannel(message, id));
    if (invalid.length) return send(message, '❌ Channel tidak valid: ' + invalid.map(id => '`' + id + '`').join(', '));
    const current = getGuildSettings(message.guildId).autoDelete.channelIds || [];
    let next;
    if (['add', 'tambah'].includes(action)) next = [...new Set([...current, ...ids])];
    else if (['remove', 'hapus'].includes(action)) next = current.filter(id => !ids.includes(id));
    else next = [...new Set(ids)];
    return reply('✅ Channel target diperbarui.', updateConfig(message.guildId, { channelIds: next }));
  }

  if (['from', 'dari', 'sumber'].includes(sub)) {
    const value = (rest[0] || '').toLowerCase();
    if (!autoDelete.FROMS.includes(value)) return send(message, `Format: \`${prefix} autodelete from all|bot|user\``);
    return reply('✅ Filter sumber diperbarui.', updateConfig(message.guildId, { from: value }));
  }

  if (['bot', 'bots'].includes(sub)) {
    const action = (rest[0] || '').toLowerCase();
    const current = getGuildSettings(message.guildId).autoDelete;
    if (['off', 'nonaktif', 'disable'].includes(action)) {
      return reply('✅ Filter bot dimatikan.', updateConfig(message.guildId, { botMode: 'off' }));
    }
    if (['clear', 'reset', 'kosong'].includes(action)) {
      return reply('🗑️ Filter bot dikosongkan.', updateConfig(message.guildId, { botMode: 'off', botIds: [] }));
    }
    if (['include', 'exclude', 'add', 'tambah', 'remove', 'hapus', 'set'].includes(action)) {
      const ids = parseBotIds(rest.slice(1));
      if (!ids.length) return send(message, `Format: \`${prefix} autodelete bot include|exclude|add|remove <@bot|ID> [lagi...]\``);
      let botMode = autoDelete.normalizeBotMode(current.botMode);
      let botIds;
      if (['include', 'exclude'].includes(action)) { botMode = action; botIds = [...new Set(ids)]; }
      else if (['add', 'tambah'].includes(action)) botIds = [...new Set([...(current.botIds || []), ...ids])];
      else if (['remove', 'hapus'].includes(action)) botIds = (current.botIds || []).filter(id => !ids.includes(id));
      else botIds = [...new Set(ids)];
      return reply('✅ Filter bot diperbarui.', updateConfig(message.guildId, { botMode, botIds }));
    }
    return send(message, `Format: \`${prefix} autodelete bot off|clear|include <@bot>|exclude <@bot>|add <@bot>|remove <@bot>\``);
  }

  if (['match', 'cocok'].includes(sub)) {
    const value = (rest[0] || '').toLowerCase();
    if (!autoDelete.MATCHES.includes(value)) return send(message, `Format: \`${prefix} autodelete match contains|exact|regex\``);
    return reply('✅ Mode cocok diperbarui.', updateConfig(message.guildId, { match: value }));
  }

  if (['keep', 'kecuali'].includes(sub)) {
    const action = (rest[0] || '').toLowerCase();
    if (['clear', 'reset', 'kosong'].includes(action)) {
      return reply('🗑️ Pengecualian pesan dikosongkan.', updateConfig(message.guildId, { keepIds: [] }));
    }
    const addRemove = ['add', 'tambah', 'remove', 'hapus', 'set'].includes(action);
    const ids = parseMessageIds(addRemove ? rest.slice(1) : rest);
    if (!ids.length) {
      return send(message, `Format: \`${prefix} autodelete keep add <link|ID>\` atau \`${prefix} autodelete keep remove <link|ID>\``);
    }
    const current = getGuildSettings(message.guildId).autoDelete.keepIds || [];
    let next;
    if (['add', 'tambah'].includes(action)) next = [...new Set([...current, ...ids])];
    else if (['remove', 'hapus'].includes(action)) next = current.filter(id => !ids.includes(id));
    else next = [...new Set(ids)];
    return reply('✅ Pengecualian pesan diperbarui.', updateConfig(message.guildId, { keepIds: next }));
  }

  if (['keepbot', 'kecualibot'].includes(sub)) {
    const action = (rest[0] || '').toLowerCase();
    if (['clear', 'reset', 'kosong'].includes(action)) {
      return reply('🗑️ Batas bot untuk pengecualian isi dikosongkan.', updateConfig(message.guildId, { keepBotIds: [] }));
    }
    const addRemove = ['add', 'tambah', 'remove', 'hapus', 'set'].includes(action);
    const ids = parseBotIds(addRemove ? rest.slice(1) : rest);
    if (!ids.length) {
      return send(message, `Format: \`${prefix} autodelete keepbot add|remove <@bot|ID>\` atau \`${prefix} autodelete keepbot clear\``);
    }
    const current = getGuildSettings(message.guildId).autoDelete.keepBotIds || [];
    let next;
    if (['add', 'tambah'].includes(action)) next = [...new Set([...current, ...ids])];
    else if (['remove', 'hapus'].includes(action)) next = current.filter(id => !ids.includes(id));
    else next = [...new Set(ids)];
    return reply('✅ Batas bot untuk pengecualian isi diperbarui.', updateConfig(message.guildId, { keepBotIds: next }));
  }

  if (['keepfilter', 'kecualifilter'].includes(sub)) {
    if (['clear', 'reset', 'kosong'].includes((rest[0] || '').toLowerCase())) {
      return reply('🗑️ Filter kecuali dikosongkan.', updateConfig(message.guildId, { keepKeywords: [] }));
    }
    const text = rest.join(' ').trim();
    if (!text) return send(message, `Format: \`${prefix} autodelete keepfilter <kata1, kata2>\` atau \`${prefix} autodelete keepfilter clear\``);
    const keywords = [...new Set(text.split(',').map(item => item.trim()).filter(Boolean))];
    return reply('✅ Filter kecuali diperbarui.', updateConfig(message.guildId, { keepKeywords: keywords }));
  }

  if (['keepmatch', 'kecualimatch'].includes(sub)) {
    const value = (rest[0] || '').toLowerCase();
    if (!autoDelete.MATCHES.includes(value)) return send(message, `Format: \`${prefix} autodelete keepmatch contains|exact|regex\``);
    return reply('✅ Mode cocok kecuali diperbarui.', updateConfig(message.guildId, { keepMatch: value }));
  }

  if (['filter', 'isi'].includes(sub)) {
    if (['clear', 'reset', 'kosong'].includes((rest[0] || '').toLowerCase())) {
      return reply('🗑️ Filter isi dikosongkan (semua pesan).', updateConfig(message.guildId, { keywords: [] }));
    }
    const text = rest.join(' ').trim();
    if (!text) return send(message, `Format: \`${prefix} autodelete filter <kata1, kata2>\` atau \`${prefix} autodelete filter clear\``);
    const keywords = [...new Set(text.split(',').map(item => item.trim()).filter(Boolean))];
    return reply('✅ Filter isi diperbarui.', updateConfig(message.guildId, { keywords }));
  }

  if (['delay', 'jeda'].includes(sub)) {
    const seconds = Number(rest[0]);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 86400) {
      return send(message, `Format: \`${prefix} autodelete delay <0-86400 detik>\``);
    }
    return reply('✅ Jeda hapus diperbarui.', updateConfig(message.guildId, { delaySeconds: Math.floor(seconds) }));
  }

  if (['ignore', 'abaikan'].includes(sub)) {
    const value = (rest[0] || '').toLowerCase();
    if (!['on', 'off', 'ya', 'tidak', 'true', 'false'].includes(value)) {
      return send(message, `Format: \`${prefix} autodelete ignore on|off\``);
    }
    const ignoreCommands = ['on', 'ya', 'true'].includes(value);
    return reply('✅ Pengaturan abaikan perintah diperbarui.', updateConfig(message.guildId, { ignoreCommands }));
  }

  return send(message, helpText(prefix));
}

module.exports = { handleAutoDeleteCommand, helpText, parseChannelIds, parseBotIds, parseMessageIds };
