const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const rpc = require('../src/services/rpc');

describe('rpc', () => {
  it('activities punya name dan type', () => {
    const list = rpc.activities();
    assert.ok(list.length >= 1);
    for (const activity of list) {
      assert.ok(activity.name, 'name wajib');
      assert.equal(typeof activity.type, 'number');
    }
  });

  it('buildPresence menyusun payload', () => {
    const presence = rpc.buildPresence({ name: 'X', type: 3, state: 'Y' });
    assert.equal(presence.activities[0].name, 'X');
    assert.equal(presence.activities[0].type, 3);
    assert.equal(presence.activities[0].state, 'Y');
    assert.ok(presence.status);
  });
});
