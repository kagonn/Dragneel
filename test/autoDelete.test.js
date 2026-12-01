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
