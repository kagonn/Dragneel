// Kalkulator kualitas senjata Lucy. Kartu weapon dikirim Lucy sebagai pesan
// Components V2 (type 10). Bot mengirim pesan ringkasan (tier, senjata,
// blueprint) + tombol "📊 Detail"; saat tombol diklik, pesan itu diganti
// dengan informasi senjata (bukan ephemeral, bukan reply).
//
// Kualitas tiap slot dibaca dari nilai efek yang tertulis di kartu lalu
// dibalik memakai rentang di `owoBattle.json` / `owoPassives.json`:
//   quality = (nilai - min) / (max - min) * 100
// "Kualitas: X%" di kartu adalah rata-rata seluruh slot (senjata + pasif).
const {
  ContainerBuilder, TextDisplayBuilder, SectionBuilder, ThumbnailBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
} = require('discord.js');
const owo = require('../data/owoBattle');
const passiveData = require('../data/owoPassives');
const battleEmoji = require('./battleEmoji');
const dexStore = require('../utils/animalDexStorage');
const animalDex = require('./animalDex');

const LUCY_BOT_ID = process.env.LUCY_BOT_ID || '1438615298012872817';
const DETAIL_PREFIX = 'weapon_detail:';
const ACCENT = 0x3498db; // garis container biru
const EXPIRED_ACCENT = 0x4f545c; // abu-abu gelap saat kedaluwarsa
const EXPIRE_MS = Math.max(1, Number(process.env.WEAPON_CALC_EXPIRE_MINUTES || 15)) * 60 * 1000;
const expiryTimers = new Map(); // cardId -> timer

// Ambang rank sama dengan battleEmoji: common → fabled.
const RANK_THRESHOLDS = [0.2, 0.2, 0.2, 0.2, 0.14, 0.05, 0.01];

// Cegah kiriman ganda saat kartu yang sama dibuat lalu diperbarui Lucy.
const responded = new Map();
const RESPOND_TTL = 30 * 60 * 1000;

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

// Cari URL gambar senjata (thumbnail/accessory type 11 atau media gallery).
function componentImageUrl(components = []) {
  for (const raw of components || []) {
    const component = raw?.data && raw.data.type ? raw.data : raw;
    if (!component || typeof component !== 'object') continue;
    if (component.type === 11 && component.media?.url) return component.media.url;
    if (component.accessory?.media?.url) return component.accessory.media.url;
    if (component.type === 12 && Array.isArray(component.items)) {
      for (const item of component.items) if (item?.media?.url) return item.media.url;
    }
    if (Array.isArray(component.components)) {
      const found = componentImageUrl(component.components);
      if (found) return found;
    }
  }
  return null;
}

function emojiTokens(text) {
  return [...String(text || '').matchAll(/<a?:\w+:\d+>/g)].map(match => match[0]);
}

function percentages(text) {
  const values = [];
  const re = /(\d+(?:[.,]\d+)?)\s*%/g;
  let match;
  while ((match = re.exec(String(text || '')))) values.push(Number(match[1].replace(',', '.')));
  return values;
}

// Nilai efek di kartu Lucy ditulis **bold**, kadang tanpa tanda % (mis.
// Frost Armor `**12.5**`). Ambil angka pertama dari tiap segmen bold; kalau
// tidak ada bold, jatuh ke angka ber-persen.
function boldNumbers(text) {
  const values = [];
  const re = /\*\*(.+?)\*\*/g;
  let match;
  while ((match = re.exec(String(text || '')))) {
    const num = /(-?\d+(?:[.,]\d+)?)/.exec(match[1]);
    if (num) values.push(Number(num[1].replace(',', '.')));
  }
  return values;
}

function effectValues(text) {
  const bold = boldNumbers(text);
  return bold.length ? bold : percentages(text);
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
    const match = /^(<a?:\w+:\d+>)\s*\*\*(.+?)\*\*\s*-\s*(.+)$/.exec(line.trim());
    if (match) out.push({ emoji: match[1], name: match[2].trim(), desc: match[3].trim() });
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
  return {
    messageId: data.id || message?.id || null,
    name: name.trim(),
    owner: ((/\*\*Pemilik:\*\*\s*(.+?)\s*$/m.exec(text) || [])[1] || '').replace(/^@/, '').trim(),
    code: ((/\*\*ID:\*\*\s*`([^`]+)`/.exec(text) || [])[1] || '').trim(),
    sell: number((/\*\*Nilai Jual:\*\*\s*([\d.,]+)/.exec(text) || [])[1]),
    quality: number((/\*\*Kualitas:\*\*[^\n]*?([\d.,]+)\s*%/.exec(text) || [])[1]),
    wear: ((/\*\*Kerusakan:\*\*\s*`([^`]+)`/.exec(text) || [])[1] || '').trim(),
    wp: number((/\*\*Biaya WP:\*\*\s*([\d.,]+)/.exec(text) || [])[1]),
    descPcts: effectValues(descLine),
    lines: slotLines(text),
    image: componentImageUrl(data.components || []),
    tokens: [...new Set(emojiTokens(text))],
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
  result.weaponSlots = (def.qualityList || []).map((range, i) => {
    const value = card.descPcts[i] ?? null;
    const quality = invertQuality(value, range);
    if (quality == null) result.warnings.push('Stat senjata tidak terbaca dari kartu; memakai kualitas rata-rata.');
    return {
      statKey: def.ability?.stat || owo.statOrder?.[i + 1] || 'att',
      value,
      range,
      quality: quality ?? fallback,
    };
  });

  for (const id of def.buffList || []) {
    const bdef = owo.buffById(id);
    if (!bdef) continue;
    const line = card.lines.find(item => item.name.toLowerCase() === bdef.name.toLowerCase());
    const values = line ? effectValues(line.desc) : [];
    result.buffSlots.push({
      def: bdef,
      emoji: line?.emoji || null,
      slots: (bdef.qualityList || []).map((range, i) => ({
        value: values[i] ?? null,
        range,
        quality: invertQuality(values[i], range) ?? fallback,
      })),
    });
  }

  result.mana = {
    value: card.wp,
    range: def.manaRange,
    quality: def.manaRange ? (invertQuality(card.wp, def.manaRange) ?? fallback) : null,
  };

  for (const line of card.lines) {
    const pdef = passiveData.get(line.name);
    if (!pdef) continue;
    const values = effectValues(line.desc);
    result.passiveSlots.push({
      def: pdef,
      slots: (pdef.qualityList || []).map((range, i) => ({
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

function rankBoundaries() {
  const bounds = [0];
  let acc = 0;
  for (const threshold of RANK_THRESHOLDS) { acc += threshold; bounds.push(acc * 100); }
  return bounds;
}

function rankChances(fixedSum, fixedCount, rerollCount) {
  if (!rerollCount) return [];
  const total = fixedCount + rerollCount;
  const bounds = rankBoundaries();
  const chances = [];
  for (let i = 0; i < battleEmoji.RANK_NAMES.length; i++) {
    const lo = (bounds[i] * total - fixedSum) / 100;
    const hi = (bounds[i + 1] * total - fixedSum) / 100;
    const chance = Math.max(0, irwinHallCdf(hi, rerollCount) - irwinHallCdf(lo, rerollCount));
    if (chance > 0.0005) chances.push({ name: battleEmoji.RANK_NAMES[i], chance });
  }
  return chances;
}

// Emoji rank memakai quality bulat, sama seperti angka yang ditampilkan Lucy.
function rankEmoji(quality) {
  return battleEmoji.rankEmoji(Math.round(quality));
}

function weaponEmoji(id, quality) {
  return battleEmoji.weaponEmoji(id, Math.round(quality));
}

function passiveEmoji(id, quality) {
  return battleEmoji.passiveEmoji(id, Math.round(quality));
}

// Token emoji dari kartu (mis. buff Poison) dipakai bila sudah di-mirror.
function resolveToken(token, fallback) {
  const match = /^<a?:(\w+):(\d+)>$/.exec(token || '');
  if (!match) return fallback;
  const id = match[2];
  const mapped = dexStore.getEmojiToken(id);
  if (mapped && animalDex.tokenIsLive(mapped)) return mapped;
  return animalDex.isRenderableToken(id) ? token : fallback;
}

function pct(value) {
  return String(Math.round(Number(value)));
}

function rangeText(range) {
  return Array.isArray(range) ? `${range[0]}-${range[1]}` : '-';
}

function slotLine(label, slot) {
  const value = slot.value == null ? '?' : String(Math.round(Number(slot.value) * 100) / 100);
  return `${label} **${value}** (Range: ${rangeText(slot.range)} — ${rankEmoji(slot.quality)} ${pct(slot.quality)}%)`;
}

// Ringkasan: tier emoji + kualitas saat ini + senjata + blueprint.
function summaryText(calc) {
  if (!calc.def) return `⚠️ Senjata **${calc.card.name}** belum ada di data battle.`;
  return `${rankEmoji(calc.average)} **${pct(calc.average)}%**｜`
    + `${weaponEmoji(calc.def.id, calc.average)} \`${calc.blueprint}\``;
}

function breakdownLines(calc) {
  const lines = calc.weaponSlots.map(slot => slotLine(battleEmoji.statIcon(slot.statKey), slot));
  for (const buff of calc.buffSlots) {
    const label = resolveToken(buff.emoji, '✨');
    lines.push(...buff.slots.map(slot => slotLine(label, slot)));
  }
  if (calc.mana && calc.mana.quality != null) lines.push(slotLine(battleEmoji.statIcon('wp'), calc.mana));
  for (const passive of calc.passiveSlots) {
    const avg = mean(passive.slots.map(slot => slot.quality));
    const label = passiveEmoji(passive.def.id, avg);
    lines.push(...passive.slots.map(slot => slotLine(label, slot)));
  }
  return lines;
}

function detailSections(calc) {
  const { card } = calc;
  const header = [`## ${card.name}${card.code ? ` (\`${card.code}\`)` : ''}`, `**Kualitas:** ${rankEmoji(calc.average)} ${pct(calc.average)}%`];
  if (card.sell != null) header.push(`**Nilai Jual:** ${card.sell}`);
  const sections = [header.join('\n')];

  if (calc.def) {
    const breakdown = breakdownLines(calc);
    if (breakdown.length) sections.push(['### Breakdown', ...breakdown].join('\n'));

    if (calc.rerollChances.length) {
      sections.push([
        '### Passive reroll chances',
        ...calc.rerollChances.map(row => `${rankEmoji(boundsMid(row.name))} ${row.name}: **${pct(row.chance * 100)}%**`),
      ].join('\n'));
    }
  }
  if (calc.warnings.length) sections.push(['### Catatan', ...calc.warnings].join('\n'));
  if (calc.blueprint) sections.push(`-# \`${calc.blueprint}\``);
  return sections;
}

function boundsMid(rankName) {
  const index = battleEmoji.RANK_NAMES.indexOf(rankName);
  const bounds = rankBoundaries();
  return index < 0 ? 0 : (bounds[index] + bounds[index + 1]) / 2;
}

function buildSummaryContainer(calc, cardId) {
  const container = new ContainerBuilder().setAccentColor(ACCENT);
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(summaryText(calc)));
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${DETAIL_PREFIX}${cardId}`)
        .setLabel('Detail')
        .setEmoji('📊')
        .setStyle(ButtonStyle.Secondary),
    ),
  );
  return container;
}

// Versi kedaluwarsa: container abu-abu, tombol di-disable, ada tanda kedaluwarsa.
function buildExpiredContainer(text, cardId) {
  const container = new ContainerBuilder().setAccentColor(EXPIRED_ACCENT);
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`${text}\n-# ⏳ Tombol kedaluwarsa`));
  container.addActionRowComponents(
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${DETAIL_PREFIX}${cardId}`)
        .setLabel('Detail')
        .setEmoji('📊')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
    ),
  );
  return container;
}

function clearExpiry(cardId) {
  const timer = expiryTimers.get(cardId);
  if (timer) {
    clearTimeout(timer);
    expiryTimers.delete(cardId);
  }
}

function scheduleExpiry(cardId, sent, text) {
  clearExpiry(cardId);
  const timer = setTimeout(() => {
    expiryTimers.delete(cardId);
    sent.edit({
      components: [buildExpiredContainer(text, cardId)],
      flags: MessageFlags.IsComponentsV2,
    }).catch(() => {});
  }, EXPIRE_MS);
  if (typeof timer.unref === 'function') timer.unref();
  expiryTimers.set(cardId, timer);
}

function buildDetailContainer(calc) {
  const container = new ContainerBuilder().setAccentColor(ACCENT);
  const sections = detailSections(calc);
  const [header, ...rest] = sections;
  const image = calc.card.image;
  if (image) {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(header))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(image)),
    );
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(header));
  }
  for (const section of rest) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(section));
  }
  return container;
}

function pruneResponded(now) {
  for (const [id, at] of responded) {
    if (now - at > RESPOND_TTL) responded.delete(id);
  }
}

// Kirim ringkasan + tombol Detail (sekali per pesan, bukan reply).
async function autoRespond(message) {
  if (!message || message.author?.id !== LUCY_BOT_ID) return false;
  const card = parseWeaponCard(message);
  if (!card) return false;
  const cardId = card.messageId || message.id;
  const now = Date.now();
  pruneResponded(now);
  if (responded.has(cardId)) return false;
  responded.set(cardId, now);
  try {
    // Mirror emoji dari kartu (mis. buff) agar label bisa tampil sebagai emoji.
    if (card.tokens.length) await animalDex.mirrorEmojiTokens(card.tokens).catch(() => {});
    const calc = calculate(card);
    const sent = await message.channel.send({
      components: [buildSummaryContainer(calc, cardId)],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    });
    scheduleExpiry(cardId, sent, summaryText(calc));
    return true;
  } catch (error) {
    responded.delete(cardId);
    throw error;
  }
}

function isDetailButton(customId) {
  return typeof customId === 'string' && customId.startsWith(DETAIL_PREFIX);
}

// Klik "📊 Detail": ganti pesan ringkasan dengan informasi senjata.
async function handleButton(interaction) {
  if (!isDetailButton(interaction?.customId)) return false;
  const cardId = interaction.customId.slice(DETAIL_PREFIX.length);
  clearExpiry(cardId);
  let card = null;
  try {
    const source = await interaction.channel.messages.fetch(cardId);
    card = parseWeaponCard(source);
  } catch { /* pesan sumber hilang */ }
  if (!card) {
    const error = new ContainerBuilder().setAccentColor(ACCENT)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent('Kartu weapon tidak ditemukan lagi.'));
    await interaction.update({ components: [error] });
    return true;
  }
  await interaction.update({ components: [buildDetailContainer(calculate(card))] });
  return true;
}

module.exports = {
  LUCY_BOT_ID, DETAIL_PREFIX, parseWeaponCard, calculate, buildBlueprint, invertQuality,
  rankChances, summaryText, detailSections, buildSummaryContainer, buildDetailContainer,
  buildExpiredContainer, autoRespond, isDetailButton, handleButton,
};
