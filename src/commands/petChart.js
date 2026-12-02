const { AttachmentBuilder } = require('discord.js');
const { parseChartArgs, resolvePet, buildSeries, renderPetChart, STAT_LABELS } = require('../services/petChart');

const MAX_PETS = 6;

function usage(prefix) {
  return [
    '📈 **Pet Stat Chart** — bandingkan stat hewan per level.',
    `\`${prefix} pet chart <hewan...> -<stat> -<levelAwal>-<levelAkhir>\``,
    `Contoh: \`${prefix} pet chart snail dragon -hp -50-100\``,
    'Stat: hp, att, pr, wp, mag, mr.',
    'Hewan diambil dari Animal Dex (fallback data OwO).',
  ].join('\n');
}

async function handlePetCommand(message, args, prefix) {
  const sub = (args[0] || '').toLowerCase();
  if (sub !== 'chart') {
    await message.reply({ content: usage(prefix), allowedMentions: { repliedTo: false, parse: [] } });
    return true;
  }
  const parsed = parseChartArgs(args.slice(1));
  if (parsed.error) {
    await message.reply({ content: '❌ ' + parsed.error + '\n\n' + usage(prefix), allowedMentions: { repliedTo: false, parse: [] } });
    return true;
  }
  if (parsed.animals.length > MAX_PETS) {
    await message.reply({ content: 'Maksimal ' + MAX_PETS + ' hewan per chart.', allowedMentions: { repliedTo: false, parse: [] } });
    return true;
  }
  const pets = parsed.animals.map(resolvePet);
  const missing = parsed.animals.filter((name, index) => !pets[index]);
  if (missing.length) {
    await message.reply({
      content: 'Hewan tidak ditemukan di dex/OwO: **' + missing.join(', ') + '**.\nPastikan namanya ada di `' + prefix + ' dex`.',
      allowedMentions: { repliedTo: false, parse: [] },
    });
    return true;
  }
  const series = buildSeries(pets, parsed.stat, parsed.start, parsed.end);
  const buffer = renderPetChart({ series, stat: parsed.stat, start: parsed.start, end: parsed.end });
  const file = new AttachmentBuilder(buffer, { name: 'pet-chart.png' });
  await message.reply({
    content: '📈 **' + (STAT_LABELS[parsed.stat] || parsed.stat.toUpperCase()) + '** — '
      + pets.map(pet => pet.name).join(' vs ')
      + ' • Lv ' + parsed.start + '–' + parsed.end,
    files: [file],
    allowedMentions: { repliedTo: false, parse: [] },
  });
  return true;
}

module.exports = { handlePetCommand, usage };
