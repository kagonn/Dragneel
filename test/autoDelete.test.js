const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const ad = require('../src/services/autoDelete');

function msg(overrides = {}) {
  return { guildId: '1', channelId: '10', system: false, content: 'hello', author: { bot: false }, ...overrides };
}

const base = {
  enabled: true,
  channelIds: ['10'],
  from: 'all',
  match: 'contains',
  keywords: [],
  delaySeconds: 0,
  ignoreCommands: true,
};

describe('autoDelete normalisasi', () => {
  it('menormalkan from/match/keywords', () => {
    assert.equal(ad.normalizeFrom('BOT'), 'bot');
    assert.equal(ad.normalizeFrom('x'), 'all');
    assert.equal(ad.normalizeMatch('regex'), 'regex');
    assert.equal(ad.normalizeMatch('x'), 'contains');
    assert.deepEqual(ad.normalizeKeywords([' a ', 'a', '', 'b']), ['a', 'b']);
  });
});

describe('autoDelete filter isi', () => {
  it('contains / exact / regex / kosong', () => {
    assert.equal(ad.matchesContent('Hello World', 'contains', ['world']), true);
    assert.equal(ad.matchesContent('Hello World', 'contains', ['xyz']), false);
    assert.equal(ad.matchesContent('Hello World', 'exact', ['hello world']), true);
    assert.equal(ad.matchesContent('Hello World', 'exact', ['hello']), false);
    assert.equal(ad.matchesContent('abc123', 'regex', ['\\d+']), true);
    assert.equal(ad.matchesContent('abc', 'regex', ['(']), false, 'regex tidak valid diabaikan');
    assert.equal(ad.matchesContent('anything', 'contains', []), true);
  });
});

describe('autoDelete filter sumber', () => {
  it('all / bot / user', () => {
    assert.equal(ad.matchesFrom({ author: { bot: true } }, 'bot'), true);
    assert.equal(ad.matchesFrom({ author: { bot: true } }, 'user'), false);
    assert.equal(ad.matchesFrom({ author: { bot: false } }, 'user'), true);
    assert.equal(ad.matchesFrom({ author: { bot: true } }, 'all'), true);
  });
});

describe('autoDelete filter bot (include/exclude)', () => {
  const A = '111111111111111111';
  const B = '222222222222222222';
  const botMsg = id => msg({ author: { bot: true, id } });
  const userMsg = msg({ author: { bot: false, id: '999999999999999999' } });

  it('include = hanya bot di daftar', () => {
    assert.equal(ad.matchesBot(botMsg(A), { botMode: 'include', botIds: [A] }), true);
    assert.equal(ad.matchesBot(botMsg(B), { botMode: 'include', botIds: [A] }), false);
    assert.equal(ad.matchesBot(userMsg, { botMode: 'include', botIds: [A] }), true, 'user tidak terpengaruh');
  });

  it('exclude = semua bot kecuali daftar', () => {
    assert.equal(ad.matchesBot(botMsg(A), { botMode: 'exclude', botIds: [A] }), false);
    assert.equal(ad.matchesBot(botMsg(B), { botMode: 'exclude', botIds: [A] }), true);
    assert.equal(ad.matchesBot(botMsg(A), { botMode: 'off', botIds: [A] }), true);
  });

  it('shouldDelete menerapkan filter bot', () => {
    assert.equal(ad.shouldDelete(botMsg(A), { ...base, botMode: 'include', botIds: [A] }, 'd'), true);
    assert.equal(ad.shouldDelete(botMsg(B), { ...base, botMode: 'include', botIds: [A] }, 'd'), false);
    assert.equal(ad.shouldDelete(botMsg(B), { ...base, botMode: 'exclude', botIds: [A] }, 'd'), true);
    assert.equal(ad.shouldDelete(botMsg(A), { ...base, botMode: 'exclude', botIds: [A] }, 'd'), false);
  });
});

describe('autoDelete command parseBotIds', () => {
  it('membaca mention dan ID mentah', () => {
    const { parseBotIds } = require('../src/commands/autoDelete');
    assert.deepEqual(
      parseBotIds(['<@111111111111111111>', '<@!222222222222222222>', '333333333333333333', 'nope']),
      ['111111111111111111', '222222222222222222', '333333333333333333'],
    );
  });
});

describe('autoDelete pengecualian (keep)', () => {
  const K = '999999999999999999';

  it('keepIds mencegah penghapusan', () => {
    assert.equal(ad.shouldDelete(msg({ id: K }), { ...base, keepIds: [K] }, 'd'), false);
    assert.equal(ad.shouldDelete(msg({ id: K }), { ...base, keepIds: [] }, 'd'), true);
  });

  it('keepKeywords mencegah penghapusan', () => {
    assert.equal(ad.shouldDelete(msg({ content: 'pin penting' }), { ...base, keepKeywords: ['penting'] }, 'd'), false);
    assert.equal(ad.shouldDelete(msg({ content: 'biasa' }), { ...base, keepKeywords: ['penting'] }, 'd'), true);
  });

  it('parseMessageIds menerima link dan ID', () => {
    const { parseMessageIds } = require('../src/commands/autoDelete');
    assert.deepEqual(
      parseMessageIds(['https://discord.com/channels/111111111111111111/222222222222222222/333333333333333333', '444444444444444444', 'nope']),
      ['333333333333333333', '444444444444444444'],
    );
  });
});

describe('autoDelete shouldDelete', () => {
  it('menghormati channel, from, isi, dan abaikan perintah', () => {
    assert.equal(ad.shouldDelete(msg(), base, 'd'), true);
    assert.equal(ad.shouldDelete(msg({ channelId: '11' }), base, 'd'), false);
    assert.equal(ad.shouldDelete(msg({ content: 'd help' }), base, 'd'), false);
    assert.equal(ad.shouldDelete(msg({ content: 'd help' }), { ...base, ignoreCommands: false }, 'd'), true);
    assert.equal(ad.shouldDelete(msg({ author: { bot: true } }), { ...base, from: 'user' }, 'd'), false);
    assert.equal(ad.shouldDelete(msg({ author: { bot: true } }), { ...base, from: 'bot' }, 'd'), true);
    assert.equal(ad.shouldDelete(msg(), { ...base, enabled: false }, 'd'), false);
    assert.equal(ad.shouldDelete(msg({ content: 'loot drop' }), { ...base, keywords: ['loot'] }, 'd'), true);
    assert.equal(ad.shouldDelete(msg({ content: 'loot drop' }), { ...base, keywords: ['rare'] }, 'd'), false);
  });
});

describe('autoDelete keepbot', () => {
  it('pengecualian isi hanya berlaku untuk bot tertentu', () => {
    const botA = '111111111111111111';
    const botB = '222222222222222222';
    const user = '333333333333333333';
    const config = { ...base, botMode: 'off', keepKeywords: ['hewan baru'], keepMatch: 'contains', keepBotIds: [botA] };
    assert.equal(ad.shouldDelete(msg({ content: 'HEWAN BARU', author: { id: botA, bot: true } }), config, 'd'), false, 'botA + isi cocok = aman');
    assert.equal(ad.shouldDelete(msg({ content: 'lain', author: { id: botA, bot: true } }), config, 'd'), true, 'botA isi lain = hapus');
    assert.equal(ad.shouldDelete(msg({ content: 'HEWAN BARU', author: { id: user, bot: false } }), config, 'd'), true, 'user tidak boleh lolos');
    assert.equal(ad.shouldDelete(msg({ content: 'HEWAN BARU', author: { id: botB, bot: true } }), config, 'd'), true, 'bot lain tidak boleh lolos');
  });
});
