const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const chart = require('../src/services/petChart');

describe('pet chart parsing', () => {
  it('membaca hewan, stat, dan rentang level', () => {
    assert.deepStrictEqual(
      chart.parseChartArgs(['snail', 'dragon', '-hp', '-50-100']),
      { animals: ['snail', 'dragon'], stat: 'hp', start: 50, end: 100 },
    );
    assert.deepStrictEqual(
      chart.parseChartArgs(['snail', '-att', '-lvl', '10-20']),
      { animals: ['snail'], stat: 'att', start: 10, end: 20 },
    );
    assert.ok(chart.parseChartArgs(['snail']).error);
    assert.ok(chart.parseChartArgs(['-hp']).error);
  });
});

describe('pet chart render', () => {
  it('menghasilkan PNG', () => {
    const snail = chart.resolvePet('snail');
    assert.ok(snail);
    const series = chart.buildSeries([snail, snail], 'hp', 50, 60);
    assert.strictEqual(series[0].points.length, 11);
    const buffer = chart.renderPetChart({ series, stat: 'hp', start: 50, end: 60 });
    assert.ok(Buffer.isBuffer(buffer));
    assert.deepStrictEqual([...buffer.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  });

  it('handler membalas dengan file chart', async () => {
    const { handlePetCommand } = require('../src/commands/petChart');
    const sent = [];
    const message = { reply: async payload => { sent.push(payload); } };
    assert.strictEqual(await handlePetCommand(message, ['chart', 'snail', '-hp', '-50-60'], 'd'), true);
    assert.strictEqual(sent[0].files.length, 1);
    assert.match(sent[0].content, /HP/);
  });
});

describe('pet chart pr/mr percent', () => {
  it('PR/MR memakai persen mitigasi (0-80%)', () => {
    const snail = chart.resolvePet('snail');
    const low = chart.statAt(snail.coeffs, 'pr', 1);
    const high = chart.statAt(snail.coeffs, 'pr', 100);
    assert.ok(low >= 0 && low <= 80);
    assert.ok(high > low);
    assert.ok(high <= 80);
  });
});

describe('pet chart static dex fallback', () => {
  it('mencari hewan dari animalRanks.json (emoji name)', () => {
    const ldear = chart.resolvePet('ldear');
    assert.ok(ldear);
    assert.strictEqual(ldear.source, 'static');
    assert.strictEqual(ldear.name, 'Ldear');
    assert.strictEqual(ldear.coeffs.mag, 11);
  });
});
