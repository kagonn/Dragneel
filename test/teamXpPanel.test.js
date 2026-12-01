const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
let tempDir;
const { MessageFlags } = require('discord.js');
const panelModule = require('../src/services/teamXpPanel');
beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'team-xp-panel-'));
  process.chdir(tempDir);
});
afterEach(() => {
  process.chdir(ROOT);
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function parsedTeam() {
  return {
    name: 'tim uji',
    streak: 0,
    teamCount: 1,
    isActive: true,
    slots: [
      { slot: 1, label: 'satu', level: 1, xpCurrent: 1000, xpMax: 1001, xpMaxed: false },
    ],
  };
}

test('panel punya tombol impor, forecast, pengaturan, dan info', () => {
  const panel = panelModule.createPanel('user-1', parsedTeam());
  const payload = panelModule.statsPayload(panel);
  const buttons = payload.components[0].components.map(button => button.data.label);
  assert.deepEqual(buttons, ['Impor', 'Prediksi', 'Pengaturan', 'Info']);
  assert.match(payload.embeds[0].data.footer.text, /Streak saat ini/);
});

test('bonus Llumi dan streak maksimum kosong secara default', () => {
  const panel = panelModule.createPanel('user-default', parsedTeam());
  assert.equal(panel.settings.llumiBonusPercent, null);
  assert.equal(panel.settings.maxStreak, null);
  assert.match(panelModule.statsPayload(panel).embeds[0].data.footer.text, /Llumi —/);
});

test('tombol prediksi hanya bisa dipakai pemilik panel', async () => {
  const panel = panelModule.createPanel('user-owner', parsedTeam());
  let replyPayload = null;
  let updated = false;
  await panelModule.handleButton({
    customId: `xp_panel:${panel.id}:forecast`,
    user: { id: 'user-lain' },
    reply: async payload => { replyPayload = payload; },
    update: async () => { updated = true; },
  });
  assert.match(replyPayload.content, /milik orang lain/);
  assert.equal(updated, false);
});

test('tombol prediksi pemilik mengirim tampilan ephemeral', async () => {
  const panel = panelModule.createPanel('user-owner', parsedTeam());
  let replyPayload = null;
  let updated = false;
  await panelModule.handleButton({
    customId: `xp_panel:${panel.id}:forecast`,
    user: { id: 'user-owner' },
    reply: async payload => { replyPayload = payload; },
    update: async () => { updated = true; },
  });
  assert.equal(updated, false);
  assert.equal(replyPayload.flags, MessageFlags.Ephemeral);
  assert.match(replyPayload.embeds[0].data.title, /Prediksi Level/);
});

test('modal pengaturan memuat lima field yang diminta', () => {
  const panel = panelModule.createPanel('user-2', parsedTeam());
  const modal = panelModule.settingsModal(panel).toJSON();
  const labels = modal.components.map(row => row.components[0].label);
  assert.deepEqual(labels, [
    'Battle per hari (1-5760)',
    'Rata-rata XP/hunt',
    'Bonus XP Llumi (%) (opsional)',
    'Peluang seri (%)',
    'Streak maksimum (opsional)',
  ]);
});

test('validasi pengaturan menolak nilai di luar batas', () => {
  const panel = panelModule.createPanel('user-3', parsedTeam());
  assert.match(panelModule.parseSettings({ battlesPerDay: 0, avgHuntXp: 0, tieRate: 2, maxStreak: 1 }, panel).error, /1-5760/);
  assert.match(panelModule.parseSettings({ battlesPerDay: 3000, avgHuntXp: -1, tieRate: 2, maxStreak: 1 }, panel).error, /XP\/hunt/);
  assert.match(panelModule.parseSettings({ battlesPerDay: 3000, avgHuntXp: 0, tieRate: 101, maxStreak: 1 }, panel).error, /0-100/);
  const ok = panelModule.parseSettings({ battlesPerDay: 3000, avgHuntXp: 0, tieRate: 2, maxStreak: 100000 }, panel);
  assert.equal(ok.settings.tieRate, 2);
  const empty = panelModule.parseSettings({ battlesPerDay: 3000, avgHuntXp: 0, tieRate: 2, maxStreak: '' }, panel);
  assert.equal(empty.settings.maxStreak, null);
  assert.equal(empty.settings.llumiBonusPercent, null);
});

test('streak maksimum opsional tidak diambil dari kartu dan tidak menjadi cap', () => {
  const data = parsedTeam();
  data.streak = 10;
  data.streakMax = 500;
  const panel = panelModule.createPanel('user-max', data);
  const payload = panelModule.statsPayload(panel);
  assert.match(payload.embeds[0].data.footer.text, /Streak maks —/);
  const forecast = panelModule.forecastPayload(panel);
  assert.match(forecast.embeds[0].data.footer.text, /Streak maks [\d.]+/);
  panel.settings.maxStreak = 500;
  assert.match(panelModule.statsPayload(panel).embeds[0].data.footer.text, /Streak maks 500/);
});

test('forecast menghasilkan baris level-up dan tombol kembali ke statistik', () => {
  const panel = panelModule.createPanel('user-4', parsedTeam());
  const payload = panelModule.forecastPayload(panel);
  assert.match(payload.embeds[0].data.description, /Key: Lvl/);
  assert.match(payload.embeds[0].data.description, /🆙/);
  const labels = payload.components[0].components.map(button => button.data.label);
  assert.deepEqual(labels, ['Impor', 'Prediksi', 'Pengaturan', 'Info']);
});

test('pengaturan tersimpan saat panel baru dibuka lagi', async () => {
  const panel = panelModule.createPanel('user-persist', parsedTeam());
  const values = {
    battles_per_day: '1200',
    avg_xp_hunt: '21',
    llumi_bonus: '1000',
    tie_rate: '5',
    max_streak: '',
  };
  await panelModule.handleModal({
    customId: `xp_panel:${panel.id}:settings_modal`,
    user: { id: 'user-persist' },
    fields: { getTextInputValue: key => values[key] },
    update: async () => {},
    reply: async () => {},
  });
  const next = panelModule.createPanel('user-persist', parsedTeam());
  assert.equal(next.settings.battlesPerDay, 1200);
  assert.equal(next.settings.avgHuntXp, 21);
  assert.equal(next.settings.llumiBonusPercent, 1000);
  assert.equal(next.settings.tieRate, 5);
  assert.equal(next.settings.maxStreak, null);
});

test('modal submit mengubah pengaturan panel', async () => {
  const panel = panelModule.createPanel('user-5', parsedTeam());
  const updates = [];
  const values = {
    battles_per_day: '1200',
    avg_xp_hunt: '21',
    llumi_bonus: '1000',
    tie_rate: '5',
    max_streak: '200000',
  };
  const interaction = {
    customId: `xp_panel:${panel.id}:settings_modal`,
    user: { id: 'user-5' },
    fields: { getTextInputValue: key => values[key] },
    update: async payload => updates.push(payload),
    reply: async () => {},
  };
  await panelModule.handleModal(interaction);
  assert.equal(panel.settings.battlesPerDay, 1200);
  assert.equal(panel.settings.avgHuntXp, 21);
  assert.equal(panel.settings.llumiBonusPercent, 1000);
  assert.equal(panel.settings.tieRate, 5);
  assert.equal(panel.settings.maxStreak, 200000);
  assert.equal(updates.length, 1);
});
