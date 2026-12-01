const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const calc = require('../src/services/weaponCalc');

const LUCY = '1438615298012872817';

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

function weaponMessage(content = CARD, authorId = LUCY) {
  return {
    id: '1576954343247323147',
    author: { id: authorId, bot: true },
    components: [{
      type: 17,
      components: [{ type: 9, components: [{ type: 10, content }] }],
    }],
  };
}

describe('parse kartu weapon Lucy', () => {
  it('membaca field utama kartu', () => {
    const card = calc.parseWeaponCard(weaponMessage());
    assert.equal(card.name, 'Poison Dagger');
    assert.equal(card.owner, 'nnneozen');
    assert.equal(card.code, 'NZ1');
    assert.equal(card.sell, 15000);
    assert.equal(card.quality, 99);
    assert.equal(card.wear, 'WORN');
    assert.equal(card.wp, 100);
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
  it('ringkasan memuat max% dan blueprint dalam inline code', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage()));
    const summary = calc.summaryText(result);
    assert.match(summary, /max/);
    assert.match(summary, /`pdagger gslay 97`/);
  });

  it('detail membuang kepemilikan, WP, reroll, dan kerusakan', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage()));
    const text = calc.detailSections(result).join('\n');
    assert.match(text, /Kualitas/);
    assert.match(text, /Nilai Jual/);
    assert.match(text, /Quality ranges/);
    assert.match(text, /Breakdown/);
    assert.match(text, /Passive reroll chances/);
    assert.doesNotMatch(text, /Pemilik/);
    assert.doesNotMatch(text, /Biaya WP/);
    assert.doesNotMatch(text, /Kerusakan/);
    assert.doesNotMatch(text, /Reroll: 7/);

  });

  it('container memakai Components V2 dengan accent biru', () => {
    const result = calc.calculate(calc.parseWeaponCard(weaponMessage()));
    const summary = calc.buildSummaryContainer(result, '123').toJSON();
    assert.equal(summary.type, 17);
    assert.equal(summary.accent_color, 0x3498db);
    const button = summary.components.find(c => c.type === 1).components[0];
    assert.equal(button.type, 2);
    assert.equal(button.label, 'Detail');
    assert.equal(button.custom_id, 'weapon_detail:123');
  });
});
