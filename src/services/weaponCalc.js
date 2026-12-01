// Kalkulator kualitas senjata Lucy. Kartu weapon dikirim Lucy sebagai pesan
// Components V2 (type 10). Reaksi 📊 dipasang otomatis; saat diklik, bot
// membalas dengan ringkasan quality, blueprint, dan peluang reroll.
//
// Kualitas tiap slot dibaca dari nilai efek yang tertulis di kartu lalu
// dibalik memakai rentang di `owoBattle.json` / `owoPassives.json`:
//   quality = (nilai - min) / (max - min) * 100
// "Kualitas: X%" di kartu adalah rata-rata seluruh slot (senjata + pasif).
const { EmbedBuilder } = require('discord.js');
const owo = require('../data/owoBattle');
const passiveData = require('../data/owoPassives');
const battleEmoji = require('./battleEmoji');

const REACTION = '📊';
const LUCY_BOT_ID = process.env.LUCY_BOT_ID || '1438615298012872817';

// Ambang rank sama dengan battleEmoji: common → fabled.
const RANK_THRESHOLDS = [0.2, 0.2, 0.2, 0.2, 0.14, 0.05, 0.01];

function messageData(message) {
  if (!message) return {};
  if (typeof message.toJSON === 'function') {
    try {
      const json = message.toJSON();
      if (json && typeof json === 'object') return json;
    } catch { /* pakai bentuk mentah */ }
  }
  return message.message || message;
}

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

function percentages(text) {
  const values = [];
  const re = /(\d+(?:[.,]\d+)?)\s*%/g;
  let match;
  while ((match = re.exec(String(text || '')))) values.push(Number(match[1].replace(',', '.')));
  return values;
}

function number(text) {
  const match = /(\d+(?:[.,]\d+)?)/.exec(String(text || ''));
  return match ? Number(match[1].replace(',', '.')) : null;
}

function invertQuality(value, range) {
  if (value == null || !Array.isArray(range)) return null;
  const [min, max] = range;
  if (max === min) return 100;
  const q = ((value - min) / (max - min)) * 100;
  return Math.max(0, Math.min(100, q));
}

function aliasOf(entry) {
  return entry?.aliases?.[0] || String(entry?.name || '').toLowerCase();
}

// Baris pasif/buff berformat `<emoji> **Nama** - deskripsi`.
function slotLines(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = /^<a?:\w+:\d+>\s*\*\*(.+?)\*\*\s*-\s*(.+)$/.exec(line.trim());
    if (match) out.push({ name: match[1].trim(), desc: match[2].trim() });
  }
  return out;
}

function parseWeaponCard(message) {
  const data = messageData(message);
  const authorId = data.author?.id || data.authorId || message?.author?.id;
  if (authorId !== LUCY_BOT_ID) return null;
  const text = componentTexts(data.components || []).join('\n');
  if (!text) return null;
  if (!/\*\*Nama:\*\*/.test(text) || !/\*\*Kualitas:\*\*/.test(text)
    || !/\*\*Kerusakan:\*\*/.test(text) || !/\*\*Biaya WP:\*\*/.test(text)) return null;

  const name = (/\*\*Nama:\*\*\s*(.+?)\s*$/m.exec(text) || [])[1];
  if (!name) return null;
  const descLine = (/\*\*Deskripsi:\*\*\s*(.+)$/m.exec(text) || [])[1] || '';
  const lines = slotLines(text);
  return {
    messageId: data.id || message?.id || null,
    name: name.trim(),
    owner: ((/\*\*Pemilik:\*\*\s*(.+?)\s*$/m.exec(text) || [])[1] || '').replace(/^@/, '').trim(),
    code: ((/\*\*ID:\*\*\s*`([^`]+)`/.exec(text) || [])[1] || '').trim(),
    sell: number((/\*\*Nilai Jual:\*\*\s*([\d.,]+)/.exec(text) || [])[1]),
    quality: number((/\*\*Kualitas:\*\*[^\n]*?([\d.,]+)\s*%/.exec(text) || [])[1]),
    wear: ((/\*\*Kerusakan:\*\*\s*`([^`]+)`/.exec(text) || [])[1] || '').trim(),
    wp: number((/\*\*Biaya WP:\*\*\s*([\d.,]+)/.exec(text) || [])[1]),
    reroll: (() => {
      const match = /Perubahan Reroll:\s*(\d+)\s*\|\s*Percobaan Reroll:\s*(\d+)/.exec(text);
      return match ? { changed: Number(match[1]), attempts: Number(match[2]) } : null;
    })(),
    descPcts: percentages(descLine),
    lines,
  };
}

// Hitung quality tiap slot dari nilai yang tertulis di kartu.
function calculate(card) {
  const def = owo.findWeapon(card.name);
  const result = {
    card,
    def,
    weaponSlots: [],
    buffSlots: [],
    passiveSlots: [],
    warnings: [],
    weaponValues: [],
    passiveValues: [],
    average: card.quality ?? 0,
    maxQuality: card.quality ?? 0,
    passiveMin: card.quality ?? 0,
    rerollChances: [],
    blueprint: '',
  };
  if (!def) {
    result.warnings.push(`Senjata **${card.name}** belum ada di data battle.`);
    return result;
  }

  const fallback = card.quality ?? owo.DEFAULT_QUALITY;
  const statRanges = def.qualityList || [];
  result.weaponSlots = statRanges.map((range, i) => {
    const value = card.descPcts[i] ?? null;
    const quality = invertQuality(value, range);
    if (quality == null) result.warnings.push('Stat senjata tidak terbaca dari kartu; memakai kualitas rata-rata.');
    return {
      label: (def.ability?.stat || owo.statOrder?.[i + 1] || 'stat').toUpperCase(),
      value,
      range,
      quality: quality ?? fallback,
    };
  });

  for (const id of def.buffList || []) {
    const bdef = owo.buffById(id);
    if (!bdef) continue;
    const line = card.lines.find(item => item.name.toLowerCase() === bdef.name.toLowerCase());
    const values = line ? percentages(line.desc) : [];
    result.buffSlots.push({
      def: bdef,
      slots: (bdef.qualityList || []).map((range, i) => ({
        label: bdef.name,
        value: values[i] ?? null,
        range,
        quality: invertQuality(values[i], range) ?? fallback,
      })),
    });
  }

  result.mana = {
    label: 'WP',
    value: card.wp,
    range: def.manaRange,
    quality: def.manaRange ? (invertQuality(card.wp, def.manaRange) ?? fallback) : null,
  };

  for (const line of card.lines) {
    const pdef = passiveData.get(line.name);
    if (!pdef) continue;
    const values = percentages(line.desc);
    result.passiveSlots.push({
      def: pdef,
      slots: (pdef.qualityList || []).map((range, i) => ({
        label: pdef.name,
        value: values[i] ?? null,
        range,
        quality: invertQuality(values[i], range) ?? fallback,
      })),
    });
  }

  const weaponValues = [
    ...result.weaponSlots.map(slot => slot.quality),
    ...result.buffSlots.flatMap(buff => buff.slots.map(slot => slot.quality)),
    ...(result.mana?.quality != null ? [result.mana.quality] : []),
  ];
  const passiveValues = result.passiveSlots.flatMap(passive => passive.slots.map(slot => slot.quality));
  const allValues = [...weaponValues, ...passiveValues];

  result.weaponValues = weaponValues;
  result.passiveValues = passiveValues;
  result.average = mean(allValues);
  result.maxQuality = mean([...weaponValues, ...passiveValues.map(() => 100)]);
  result.passiveMin = mean([...weaponValues, ...passiveValues.map(() => 0)]);
  result.rerollChances = rankChances(sum(weaponValues), weaponValues.length, passiveValues.length);
  result.blueprint = buildBlueprint(def, weaponValues, result.passiveSlots);
  return result;
}

function mean(values) {
  if (!values.length) return 0;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function qualityText(values) {
  return values.map(value => Math.round(value)).join(',');
}

function isDefaultQuality(values) {
  return values.length > 0 && values.every(value => Math.round(value) === owo.DEFAULT_QUALITY);
}

function buildBlueprint(def, weaponValues, passiveSlots) {
  const parts = [aliasOf(def)];
  if (!isDefaultQuality(weaponValues)) parts.push(qualityText(weaponValues));
  for (const passive of passiveSlots) {
    parts.push(aliasOf(passive.def));
    const values = passive.slots.map(slot => slot.quality);
    if (!isDefaultQuality(values)) parts.push(qualityText(values));
  }
  return parts.join(' ');
}

// Peluang rank kualitas total setelah reroll pasif. Quality pasif baru dianggap
// acak seragam 0-100 per slot; stat senjata tetap. Distribusi jumlah n nilai
// seragam mengikuti Irwin-Hall.
function factorial(n) {
  let value = 1;
  for (let i = 2; i <= n; i++) value *= i;
  return value;
}

function binom(n, k) {
  return factorial(n) / (factorial(k) * factorial(n - k));
}

function irwinHallCdf(x, n) {
  if (x <= 0) return 0;
  if (x >= n) return 1;
  let total = 0;
  for (let k = 0; k <= Math.floor(x); k++) {
    total += (k % 2 ? -1 : 1) * binom(n, k) * Math.pow(x - k, n);
  }
  return total / factorial(n);
}

function rankChances(fixedSum, fixedCount, rerollCount) {
  if (!rerollCount) return [];
  const total = fixedCount + rerollCount;
  const bounds = [0];
  let acc = 0;
  for (const threshold of RANK_THRESHOLDS) { acc += threshold; bounds.push(acc * 100); }
  const chances = [];
  for (let i = 0; i < battleEmoji.RANK_NAMES.length; i++) {
    const lo = (bounds[i] * total - fixedSum) / 100;
    const hi = (bounds[i + 1] * total - fixedSum) / 100;
    const chance = Math.max(0, irwinHallCdf(hi, rerollCount) - irwinHallCdf(lo, rerollCount));
    if (chance > 0.0005) chances.push({ name: battleEmoji.RANK_NAMES[i], chance });
  }
  return chances;
}

function pct(value) {
  const rounded = Math.round(Number(value) * 100) / 100;
  return String(rounded);
}

function rangeText(range) {
  return Array.isArray(range) ? `${range[0]}-${range[1]}` : '-';
}

function slotLine(slot) {
  const value = slot.value == null ? '?' : pct(slot.value);
  return `${slot.label} **${value}** (Range: ${rangeText(slot.range)} — ${battleEmoji.rankEmoji(slot.quality)} ${pct(slot.quality)}%)`;
}

function buildEmbeds(calc) {
  const { card, def } = calc;
  const content = def
    ? `${battleEmoji.rankEmoji(calc.maxQuality)} **${pct(calc.maxQuality)}%** max｜${battleEmoji.weaponEmoji(def.id, calc.average)} \`${calc.blueprint}\``
    : `⚠️ Senjata **${card.name}** belum ada di data battle.`;

  const description = [
    `**Pemilik:** ${card.owner || '-'}`,
    `**Kualitas:** ${battleEmoji.rankEmoji(calc.average)} ${pct(calc.average)}%`,
    `**Nilai Jual:** ${card.sell == null ? '-' : card.sell}`,
    `**Kerusakan:** ${card.wear || '-'}`,
    `**Biaya WP:** ${card.wp == null ? '-' : card.wp}`,
  ].join('\n');

  const embed = new EmbedBuilder()
    .setColor(0x5865F2)
    .setTitle(`${card.name}${card.code ? ` (\`${card.code}\`)` : ''}`)
    .setDescription(description);

  if (def) {
    embed.addFields({
      name: 'Quality ranges',
      value: [
        `Reroll pasif: Min **${pct(calc.passiveMin)}%** ⁞ Max **${pct(calc.maxQuality)}%**`,
        'Reroll stat: Min **0%** ⁞ Max **100%**',
      ].join('\n'),
    });

    const breakdown = [
      ...calc.weaponSlots.map(slotLine),
      ...calc.buffSlots.flatMap(buff => buff.slots.map(slotLine)),
      ...(calc.mana && calc.mana.quality != null ? [slotLine(calc.mana)] : []),
      ...calc.passiveSlots.flatMap(passive => passive.slots.map(slotLine)),
    ];
    if (breakdown.length) embed.addFields({ name: 'Breakdown', value: breakdown.join('\n') });

    if (calc.rerollChances.length) {
      embed.addFields({
        name: 'Passive reroll chances',
        value: calc.rerollChances.map(row => `${battleEmoji.rankEmoji(boundsMid(row.name))} ${row.name}: **${pct(row.chance * 100)}%**`).join('\n'),
      });
    }
  }

  if (calc.warnings.length) embed.addFields({ name: 'Catatan', value: calc.warnings.join('\n') });
  if (card.reroll) embed.setFooter({ text: `Reroll: ${card.reroll.changed} | Percobaan: ${card.reroll.attempts}` });

  return { content, embeds: [embed] };
}

// Titik tengah band rank, untuk memilih emoji di daftar peluang.
function boundsMid(rankName) {
  const index = battleEmoji.RANK_NAMES.indexOf(rankName);
  let acc = 0;
  const bounds = [0];
  for (const threshold of RANK_THRESHOLDS) { acc += threshold; bounds.push(acc * 100); }
  return index < 0 ? 0 : (bounds[index] + bounds[index + 1]) / 2;
}

async function autoReact(message) {
  if (!message || message.author?.id !== LUCY_BOT_ID) return false;
  if (!parseWeaponCard(message)) return false;
  try {
    await message.react(REACTION);
    return true;
  } catch {
    return false;
  }
}

async function handleReaction(reaction, user) {
  if (!reaction || user?.bot || reaction.emoji?.name !== REACTION) return false;
  let message = reaction.message;
  if (message?.partial && message.fetch) message = await message.fetch();
  const card = parseWeaponCard(message);
  if (!card) return false;
  const payload = buildEmbeds(calculate(card));
  if (message?.reply) await message.reply({ ...payload, allowedMentions: { parse: [] } });
  return true;
}

module.exports = {
  REACTION, LUCY_BOT_ID, parseWeaponCard, calculate, buildEmbeds, buildBlueprint,
  invertQuality, rankChances, autoReact, handleReaction,
};
