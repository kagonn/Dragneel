const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const dump = require('../src/commands/messageDump');

describe('messageDump parseSource', () => {
  it('membaca ID dan link pesan', () => {
    assert.deepEqual(dump.parseSource(['123456789012345678']), { type: 'id', id: '123456789012345678' });
    assert.deepEqual(
      dump.parseSource(['https://discord.com/channels/111111111111111111/222222222222222222/333333333333333333']),
      { type: 'link', guildId: '111111111111111111', channelId: '222222222222222222', messageId: '333333333333333333' },
    );
    assert.equal(dump.parseSource(['nope']), null);
  });
});

describe('messageDump messageData', () => {
  it('memakai toJSON dan menambah capturedAt', () => {
    const data = dump.messageData({ id: 'm', toJSON: () => ({ id: 'm', content: 'hi', components: [{ type: 17 }] }) });
    assert.equal(data.id, 'm');
    assert.equal(data.content, 'hi');
    assert.equal(data.components[0].type, 17);
    assert.ok(data.capturedAt);
  });
});
