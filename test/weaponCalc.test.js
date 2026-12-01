const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const calc = require('../src/services/weaponCalc');

const LUCY = '1438615298012872817';
const IMAGE = 'https://cdn.discordapp.com/emojis/1541880874210041997.png';

const CARD = [
  '## Poison Dagger milik nnneozen',
  '**Nama:** Poison Dagger',
  '**Pemilik:** @nnneozen',
  '**ID:** `NZ1`',
  '**Nilai Jual:** 15000',
  '**Kualitas:** <a:legendary:1521986904222990356> 99%',
  '**Kerusakan:** `WORN`',
  '**Biaya WP:** 100 <:wp:1523723591194120354>',
  '**Deskripsi:** Memberikan **100%** dari <:att:1541928417069375498> Physical Attack kamu kepada satu musuh dan memberikan <:poison:1541832883881246900> **Poison** selama 3 giliran.',
  '',
  '<:poison:1541832883881246900> **Poison** - Memberikan damage sebesar **50%** dari <:mg:1523723618016563210>MAG kamu sebagai <:poison:1541832883881246900> damage murni di akhir giliran.',
  '',
  '<:lgslayer:1552764447796494337> **Giant Slayer** - Berikan **24.55%** damage lebih besar kepada boss.',
  '-# Perubahan Reroll: 7 | Percobaan Reroll: 153',
].join('\n');

function weaponMessage(content = CARD, authorId = LUCY, withImage = true) {
  const section = {
    type: 9,
    components: [{ type: 10, content }],
  };
  if (withImage) section.accessory = { type: 11, media: { url: IMAGE } };
  return {
    id: '1576954343247323147',
    author: { id: authorId, bot: true },
    components: [{ type: 17, components: [section] }],
  };
}

describe('parse kartu weapon Lucy', () => {
  it('membaca field utama, gambar, dan token emoji', () => {
    const card = calc.parseWeaponCard(weaponMessage());
    assert.equal(card.name, 'Poison Dagger');
    assert.equal(card.owner, 'nnneozen');
    assert.equal(card.code, 'NZ1');
    assert.equal(card.sell, 15000);
    assert.equal(card.quality, 99);
    assert.equal(card.image, IMAGE);
    assert.ok(card.tokens.includes('<:poison:1541832883881246900>'));
  });

  it('mengabaikan pesan yang bukan kartu weapon', () => {
    assert.equal(calc.parseWeaponCard(weaponMessage('## Bukan kartu')), null);
    assert.equal(calc.parseWeaponCard(weaponMessage(CARD, '123')), null);
  });
});

describe('perhitungan quality weapon', () => {
  it('membalik nilai kartu menjadi quality tiap slot', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage()));
    assert.deepEqual(result.weaponValues, [100, 100, 100]);
    assert.equal(result.passiveValues.length, 1);
    assert.ok(Math.abs(result.passiveValues[0] - 97) < 1e-9);
    assert.equal(result.average, 99.25);
    assert.equal(result.maxQuality, 100);
    assert.equal(result.passiveMin, 75);
  });

  it('membuat blueprint hanya dengan quality non-default', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage()));
    assert.equal(result.blueprint, 'pdagger gslay 97');
  });

  it('membagi peluang reroll pasif ke rank yang mungkin', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage()));
    const total = result.rerollChances.reduce((sum, row) => sum + row.chance, 0);
    assert.ok(Math.abs(total - 1) < 1e-9);
  });
});

describe('tampilan ringkasan dan detail', () => {
  it('ringkasan memakai kualitas saat ini (bukan max) dan blueprint inline code', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage()));
    const summary = calc.summaryText(result);
    assert.match(summary, /\*\*99%\*\*/);
    assert.doesNotMatch(summary, /max/);
    assert.match(summary, /`pdagger gslay 97`/);
  });

  it('detail membuang kepemilikan, WP, reroll, kerusakan, dan Quality ranges', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage()));
    const text = calc.detailSections(result).join('\n');
    assert.match(text, /Kualitas/);
    assert.match(text, /Nilai Jual/);
    assert.doesNotMatch(text, /Quality ranges/);
    assert.match(text, /Breakdown/);
    assert.match(text, /Passive reroll chances/);
    assert.match(text, /99%/);
    assert.doesNotMatch(text, /99\.25/);
    assert.doesNotMatch(text, /Pemilik/);
    assert.doesNotMatch(text, /Biaya WP/);
    assert.doesNotMatch(text, /Kerusakan/);
    assert.doesNotMatch(text, /Reroll: 7/);
  });

  it('detail punya footer blueprint dalam inline code', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage()));
    const sections = calc.detailSections(result);
    assert.equal(sections[sections.length - 1], '-# `pdagger gslay 97`');
  });

  it('label stat memakai emoji, bukan teks', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage()));
    const breakdown = calc.detailSections(result).find(section => section.startsWith('### Breakdown'));
    assert.doesNotMatch(breakdown, /\bATT\b/);
    assert.doesNotMatch(breakdown, /Poison/);
    assert.doesNotMatch(breakdown, /Giant Slayer/);
  });

  it('ringkasan memakai Components V2 biru + tombol Detail', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage()));
    const summary = calc.buildSummaryContainer(result, '123').toJSON();
    assert.equal(summary.type, 17);
    assert.equal(summary.accent_color, 0x3498db);
    const button = summary.components.find(c => c.type === 1).components[0];
    assert.equal(button.label, 'Detail');
    assert.equal(button.custom_id, 'weapon_detail:123');
  });

  it('pesan kedaluwarsa: abu-abu, tombol disabled, ada tanda kedaluwarsa', () => {
    const expired = calc.buildExpiredContainer('**99%**｜`pdagger gslay 97`', '123').toJSON();
    assert.equal(expired.type, 17);
    assert.equal(expired.accent_color, 0x4f545c);
    const text = expired.components.find(c => c.type === 10);
    assert.match(text.content, /kedaluwarsa/);
    const button = expired.components.find(c => c.type === 1).components[0];
    assert.equal(button.disabled, true);
    assert.equal(button.custom_id, 'weapon_detail:123');
  });

  it('detail menyertakan gambar senjata dan tanpa tombol', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage()));
    const detail = calc.buildDetailContainer(result).toJSON();
    assert.equal(detail.type, 17);
    const section = detail.components.find(c => c.type === 9);
    assert.ok(section, 'header section');
    assert.equal(section.accessory.media.url, IMAGE);
    assert.ok(!detail.components.some(c => c.type === 1), 'tanpa action row');
  });
});

const GAXE = [
  '## Glacial Axe milik nnneozen',
  '**Nama:** Glacial Axe',
  '**Pemilik:** @nnneozen',
  '**ID:** `3KIF`',
  '**Tipe:** `BOSS`',
  '**Nilai Jual:** 250',
  '**Kualitas:** <:uncommon:1521986825307029614> 28%',
  '**Kerusakan:** `WORN`',
  '**Biaya WP:** 246 <:wp:1523723591194120354>',
  '**Deskripsi:** Berikan **46.6%** dari <:att:1541928417069375498>STR kamu kepada lawan secara acak dan berikan **Freeze** selama 2 giliran',
  '',
  '<:freeze:1541832584869314692> **Freeze** - Membekukan musuh. Musuh tersebut tidak dapat menyerang pada giliran berikutnya.',
  '',
  '<:usac:1541919898576617472> **Sacrifice** - Saat hewan ini mati, sembuhkan rekan satu tim sebesar **31.25%** dari <:hp:1541928276165922906>HP maksimalnya dan pulihkan **24%** dari <:wp:1523723591194120354>WP maksimalnya',
  '<:ufarmor:1550617437656055919> **Frost Armor** - Saat kamu menerima damage, berikan **12.5** <:frostbite:1550622145309311059>Frostbite kepada penyerang. Saat mencapai 100 stack, berikan 1 stack <:freeze:1541832584869314692>Freeze kepada target.',
].join('\n');

describe('efek pasif tanpa tanda persen', () => {
  it('Frost Armor membaca 12.5 dan quality 25%, total 28%', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage(GAXE)));
    const frarm = result.passiveSlots.find(p => p.def.name === 'Frost Armor');
    assert.equal(frarm.slots[0].value, 12.5);
    assert.equal(frarm.slots[0].quality, 25);
    assert.equal(result.blueprint, 'gaxe 33,14 sac 25,45 frarm 25');
    assert.equal(Math.round(result.average), 28);
  });
});
