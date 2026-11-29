const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const helper = require('../src/services/questHelper');
const store = require('../src/utils/questStorage');

let tempDir;
beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quest-helper-'));
  process.chdir(tempDir);
});
afterEach(() => {
  process.chdir(ROOT);
  fs.rmSync(tempDir, { recursive: true, force: true });
});

const OWNER = '1515658233174294569';
const HELPER = '123456789012345678';

function questMessage({ description, owner = OWNER } = {}) {
  return {
    id: '1576462833502388306',
    channelId: 'quest-channel',
    guildId: 'guild-1',
    author: { id: helper.LUCY_BOT_ID, bot: true },
    components: [{
      type: 17,
      components: [
        { type: 10, content: `## 📜 Log Quest <@${owner}>` },
        { type: 10, content: '-# Selesaikan quest untuk mendapatkan hadiah!' },
        {
          type: 12,
          items: [{
            description: description || "1. Minta teman berdoa untukmu 15 kali!: 9/15; 2. Minta teman berdoa untukmu 3 kali!: 0/3; 3. Katakan 'lucy' 50 kali!: 0/50",
          }],
        },
      ],
    }],
  };
}


function lucyHelp(content) {
  return {
    id: 'lucy-help',
    guildId: 'guild-1',
    channelId: 'quest-channel',
    author: { id: helper.LUCY_BOT_ID, bot: true },
    content,
    react: async () => {},
  };
}

test('parser membaca quest sosial dan mengabaikan quest sendiri', () => {
  const parsed = helper.parseQuestMessage(questMessage());
  assert.equal(parsed.ownerId, OWNER);
  assert.equal(parsed.quests.length, 2);
  assert.deepEqual(parsed.quests.map(q => q.type), ['pray', 'pray']);
  assert.deepEqual(parsed.quests.map(q => [q.progress, q.target]), [[9, 15], [0, 3]]);
  assert.equal(parsed.quests[0].command, `lucy pray ${OWNER}`);
});

test('parser mengenali Curse, Aksi, dan Cookie', () => {
  const parsed = helper.parseQuestMessage(questMessage({
    description: 'Minta teman mengutukmu 3 kali!: 1/3; Minta teman gunakan command aksi ke kamu 4x: 0/4; terima cookie dari 2 teman: 1/2',
  }));
  assert.deepEqual(parsed.quests.map(q => q.type), ['curse', 'action', 'cookie']);
  assert.deepEqual(parsed.quests.map(q => q.target), [3, 4, 2]);
});

test('panel menampilkan quest, progres, dan command salin', () => {
  store.setChannel('guild-1', 'quest-channel');
  store.upsertCard('guild-1', 'quest-channel', OWNER, 'msg-1', helper.parseQuestMessage(questMessage()).quests);
  const payload = helper.panelPayload('guild-1', 'quest-channel');
  const container = payload.components[0].toJSON();
  const text = container.components.filter(c => c.type === 10).map(c => c.content).join('\n');
  assert.equal(payload.flags, 32768);
  assert.equal(container.type, 17);
  assert.equal(container.accent_color, 0x5865F2);
  assert.ok(container.components.some(c => c.type === 14));
  assert.match(text, /🙏 Pray \(2\)/);
  assert.match(text, /\[9\/15\]/);
  assert.match(text, new RegExp(`<@${OWNER}>.*\[9/15\].*lucy pray ${OWNER}`));
  assert.doesNotMatch(text, /Minta teman/);
});


test('panel menyembunyikan Action saat dinonaktifkan', () => {
  store.setChannel('guild-1', 'quest-channel');
  store.upsertCard('guild-1', 'quest-channel', OWNER, 'msg-1', [{
    type: 'action', text: 'Minta teman gunakan command aksi ke kamu 4x', target: 4, progress: 0, command: `lucy hug ${OWNER}`,
  }]);
  const payload = helper.panelPayload('guild-1', 'quest-channel');
  const container = payload.components[0].toJSON();
  const text = container.components.filter(c => c.type === 10).map(c => c.content).join('\n');
  assert.doesNotMatch(text, /Aksi/);
  assert.match(text, /Belum ada quest sosial/);
});

test('bantuan yang cocok menambah progres semua quest tipe yang sama dan memberi reaksi', async () => {
  store.setChannel('guild-1', 'quest-channel');
  store.upsertCard('guild-1', 'quest-channel', OWNER, 'msg-1', helper.parseQuestMessage(questMessage()).quests);
  const reactions = [];
  const message = lucyHelp(`**🙏 | <@${HELPER}>** berdoa untuk **<@${OWNER}>**! Semoga keberuntungan menyertaimu.`);
  message.react = async emoji => { reactions.push(emoji); };
  assert.equal(await helper.handleMessage(message), true);
  assert.deepEqual(reactions, [helper.UP1]);
  const card = store.getGuild('guild-1').quests[OWNER];
  assert.deepEqual(card.quests.map(q => q.progress), [10, 1]);
  assert.equal(store.leaderboard('guild-1')[0].userId, HELPER);
});


test('cookie sukses dari balasan Lucy menambah progres target', async () => {
  store.setChannel('guild-1', 'quest-channel');
  store.upsertCard('guild-1', 'quest-channel', OWNER, 'msg-1', [{
    type: 'cookie', text: 'terima cookie dari 2 teman', target: 2, progress: 0, command: `lucy cookie ${OWNER}`,
  }]);
  const message = lucyHelp(`**<a:cookieeat:1525252081932435536> | <@${HELPER}>**! Kamu dapat cookie dari **<@${OWNER}>**! *nom nom nom c:<*`);
  assert.equal(await helper.handleMessage(message), true);
  assert.equal(store.getGuild('guild-1').quests[OWNER].quests[0].progress, 1);
});

test('pesan user sendiri tidak langsung menambah progres', async () => {
  store.setChannel('guild-1', 'quest-channel');
  store.upsertCard('guild-1', 'quest-channel', OWNER, 'msg-1', helper.parseQuestMessage(questMessage()).quests);
  const message = {
    id: 'user-command',
    guildId: 'guild-1',
    channelId: 'quest-channel',
    author: { id: HELPER, bot: false },
    content: `lucy pray ${OWNER}`,
    react: async () => {},
  };
  assert.equal(await helper.handleMessage(message), false);
  assert.deepEqual(store.getGuild('guild-1').quests[OWNER].quests.map(q => q.progress), [9, 0]);
});

test('bantuan salah tidak menambah progres', async () => {
  store.setChannel('guild-1', 'quest-channel');
  store.upsertCard('guild-1', 'quest-channel', OWNER, 'msg-1', helper.parseQuestMessage(questMessage()).quests);
  const message = lucyHelp(`**⏱ | ${HELPER}**! Pelan-pelan dan coba lagi command-nya **<t:1795935494:R>**`);
  assert.equal(await helper.handleMessage(message), false);
  assert.deepEqual(store.getGuild('guild-1').quests[OWNER].quests.map(q => q.progress), [9, 0]);
});



test('command aksi Lucy dikenali parser tetapi tidak dihitung saat dinonaktifkan', async () => {
  store.setChannel('guild-1', 'quest-channel');
  store.upsertCard('guild-1', 'quest-channel', OWNER, 'msg-1', [{
    type: 'action', text: 'Minta teman gunakan command aksi ke kamu 4x', target: 4, progress: 0, command: `lucy hug ${OWNER}`,
  }]);
  assert.deepEqual(helper.parseHelpCommand(`lucy kill ${OWNER}`), { type: 'action', targetId: OWNER });
  assert.equal(helper.parseHelpCommand(`lucy battle ${OWNER}`), null);
  const reactions = [];
  const message = {
    id: 'action-help',
    guildId: 'guild-1',
    channelId: 'quest-channel',
    author: { id: HELPER, bot: false },
    content: `lucy kill ${OWNER}`,
    react: async emoji => { reactions.push(emoji); },
  };
  assert.equal(await helper.handleMessage(message), false);
  assert.deepEqual(reactions, []);
  assert.equal(store.getGuild('guild-1').quests[OWNER].quests[0].progress, 0);
});

test('cooldown Pray dan Curse 5 menit per helper', () => {
  store.setChannel('guild-1', 'quest-channel');
  store.upsertCard('guild-1', 'quest-channel', OWNER, 'msg-1', [{
    type: 'pray', text: 'Minta teman berdoa untukmu 10 kali!', target: 10, progress: 0, command: `lucy pray ${OWNER}`,
  }]);
  const start = Date.UTC(2026, 0, 1, 0, 0);
  assert.equal(store.increment('guild-1', 'quest-channel', OWNER, 'pray', HELPER, start).changed, 1);
  const blocked = store.increment('guild-1', 'quest-channel', OWNER, 'pray', HELPER, start + 4 * 60 * 1000);
  assert.equal(blocked.changed, 0);
  assert.equal(blocked.cooldown.remainingMs, 60 * 1000);
  assert.equal(store.increment('guild-1', 'quest-channel', OWNER, 'pray', HELPER, start + 5 * 60 * 1000).changed, 1);
});


test('helper berbeda ke target yang sama tetap dihitung', () => {
  store.setChannel('guild-1', 'quest-channel');
  store.upsertCard('guild-1', 'quest-channel', OWNER, 'msg-1', [{
    type: 'pray', text: 'Minta teman berdoa untukmu 10 kali!', target: 10, progress: 0, command: `lucy pray ${OWNER}`,
  }]);
  const now = Date.UTC(2026, 0, 1, 0, 0);
  assert.equal(store.increment('guild-1', 'quest-channel', OWNER, 'pray', 'helper-a', now).changed, 1);
  assert.equal(store.increment('guild-1', 'quest-channel', OWNER, 'pray', 'helper-b', now + 1000).changed, 1);
  assert.equal(store.increment('guild-1', 'quest-channel', OWNER, 'pray', 'helper-c', now + 2000).changed, 1);
  assert.equal(store.getGuild('guild-1').quests[OWNER].quests[0].progress, 3);
});

test('cooldown Aksi 5 detik per helper', () => {
  store.setChannel('guild-1', 'quest-channel');
  store.upsertCard('guild-1', 'quest-channel', OWNER, 'msg-1', [{
    type: 'action', text: 'Minta teman gunakan command aksi ke kamu 10x', target: 10, progress: 0, command: `lucy action ${OWNER}`,
  }]);
  const start = Date.UTC(2026, 0, 1, 0, 0);
  assert.equal(store.increment('guild-1', 'quest-channel', OWNER, 'action', HELPER, start).changed, 1);
  assert.equal(store.increment('guild-1', 'quest-channel', OWNER, 'action', HELPER, start + 4999).changed, 0);
  assert.equal(store.increment('guild-1', 'quest-channel', OWNER, 'action', HELPER, start + 5000).changed, 1);
});

test('cookie satu kali per hari WIB dan reset pukul 00.00', () => {
  store.setChannel('guild-1', 'quest-channel');
  store.upsertCard('guild-1', 'quest-channel', OWNER, 'msg-1', [{
    type: 'cookie', text: 'terima cookie dari 10 teman', target: 10, progress: 0, command: `lucy cookie ${OWNER}`,
  }]);
  const beforeMidnight = Date.UTC(2026, 0, 1, 16, 59); // 23:59 WIB
  const afterMidnight = Date.UTC(2026, 0, 1, 17, 0); // 00:00 WIB
  assert.equal(store.wibDay(beforeMidnight), '2026-01-01');
  assert.equal(store.wibDay(afterMidnight), '2026-01-02');
  assert.equal(store.increment('guild-1', 'quest-channel', OWNER, 'cookie', HELPER, beforeMidnight).changed, 1);
  assert.equal(store.increment('guild-1', 'quest-channel', OWNER, 'cookie', HELPER, beforeMidnight + 1000).changed, 0);
  assert.equal(store.increment('guild-1', 'quest-channel', OWNER, 'cookie', HELPER, afterMidnight).changed, 1);
});

test('pesan quest diedit menghapus quest yang sudah tidak ada', async () => {
  store.setChannel('guild-1', 'quest-channel');
  await helper.handleMessage(questMessage());
  assert.equal(store.getGuild('guild-1').quests[OWNER].quests.length, 2);
  const edited = questMessage({ description: 'Minta teman berdoa untukmu 15 kali!: 10/15' });
  await helper.handleUpdate(edited);
  assert.equal(store.getGuild('guild-1').quests[OWNER].quests.length, 1);
});

test('panel lama dihapus dan panel baru disimpan', async () => {
  store.setChannel('guild-1', 'quest-channel');
  store.setPanel('guild-1', 'quest-channel', 'old-panel');
  let deleted = false;
  const channel = {
    messages: {
      fetch: async id => ({ id, delete: async () => { deleted = true; } }),
    },
    send: async () => ({ id: 'new-panel' }),
  };
  const client = { channels: { cache: new Map([['quest-channel', channel]]) } };
  await helper.refreshPanel(client, 'guild-1', 'quest-channel');
  assert.equal(deleted, true);
  assert.equal(store.getPanel('guild-1').messageId, 'new-panel');
});


test('restore menyegarkan kartu dan panel setelah restart', async () => {
  store.setChannel('guild-1', 'quest-channel');
  store.upsertCard('guild-1', 'quest-channel', OWNER, 'msg-1', [{
    type: 'pray', text: 'Minta teman berdoa untukmu 15 kali!', target: 15, progress: 1, command: `lucy pray ${OWNER}`,
  }]);
  store.setPanel('guild-1', 'quest-channel', 'old-panel');
  const edited = { ...questMessage({ description: 'Minta teman berdoa untukmu 15 kali!: 7/15' }), id: 'msg-1' };
  let deleted = false;
  const channel = {
    messages: {
      fetch: async id => {
        if (id === 'msg-1') return edited;
        if (id === 'old-panel') return { delete: async () => { deleted = true; } };
        return null;
      },
    },
    send: async () => ({ id: 'new-panel' }),
  };
  const client = { channels: { cache: new Map([['quest-channel', channel]]) } };
  await helper.restore(client);
  assert.equal(store.getGuild('guild-1').quests[OWNER].quests[0].progress, 7);
  assert.equal(deleted, true);
  assert.equal(store.getPanel('guild-1').messageId, 'new-panel');
});

test('command dquest terdeteksi dengan prefix server', () => {
  assert.deepEqual(helper.parseCommand('dquest', 'd'), { args: [] });
  assert.deepEqual(helper.parseCommand('d quest set channel', 'd'), { args: ['set', 'channel'] });
  assert.deepEqual(helper.parseCommand('!dquest top', 'd'), { args: ['top'] });
  assert.equal(helper.parseCommand('dquesting', 'd'), null);
});
