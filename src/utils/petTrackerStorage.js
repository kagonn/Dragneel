// Penyimpanan Pet Tracker (catchlist) GLOBAL per user, lintas server.
// Satu baris = satu pet yang ditemukan pada satu pesan hunt.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

let db = null;
let dbPath = null;

function paths() {
  const dir = path.resolve(process.cwd(), 'data');
  return { dir, dbFile: path.join(dir, 'pet-tracker.db') };
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS pet_finds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    slot INTEGER NOT NULL,
    pet_key TEXT NOT NULL,
    pet_name TEXT NOT NULL,
    emoji TEXT NOT NULL,
    rank TEXT NOT NULL,
    rank_emoji TEXT,
    with_gems INTEGER NOT NULL DEFAULT 0,
    found_at INTEGER NOT NULL,
    UNIQUE(message_id, slot)
  );
  CREATE INDEX IF NOT EXISTS idx_pet_finds_user_time ON pet_finds(user_id, found_at);
  CREATE INDEX IF NOT EXISTS idx_pet_finds_user_rank ON pet_finds(user_id, rank);
  -- Konfigurasi tracker per user (global). Default nonaktif sampai rank diatur.
  CREATE TABLE IF NOT EXISTS pet_tracker_config (
    user_id TEXT NOT NULL PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    ranks TEXT NOT NULL DEFAULT ''
  );
`;

function getDb() {
  const { dir, dbFile } = paths();
  if (db && dbPath === dbFile) return db;
  if (db) { try { db.close(); } catch { /* ganti path */ } db = null; }
  fs.mkdirSync(dir, { recursive: true });
  db = new DatabaseSync(dbFile);
  dbPath = dbFile;
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  // Migrasi untuk DB lama: tambah kolom rank_emoji bila belum ada.
  const columns = db.prepare('PRAGMA table_info(pet_finds)').all();
  if (!columns.some(column => column.name === 'rank_emoji')) {
    db.exec('ALTER TABLE pet_finds ADD COLUMN rank_emoji TEXT');
  }
  if (!columns.some(column => column.name === 'with_gems')) {
    db.exec('ALTER TABLE pet_finds ADD COLUMN with_gems INTEGER NOT NULL DEFAULT 0');
  }
  return db;
}

// Simpan hasil hunt. `finds` berurutan; `slot` menjaga urutan dan mencegah
// duplikat saat pesan yang sama diproses ulang (create lalu update).
function recordFinds({ userId, guildId, channelId, messageId, foundAt, withGems, finds }) {
  if (!userId || !messageId || !Array.isArray(finds) || !finds.length) return 0;
  const database = getDb();
  const stmt = database.prepare(`
    INSERT OR IGNORE INTO pet_finds
      (user_id, guild_id, channel_id, message_id, slot, pet_key, pet_name, emoji, rank, rank_emoji, with_gems, found_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  let inserted = 0;
  database.exec('BEGIN');
  try {
    finds.forEach((find, index) => {
      const slot = find.slot != null ? find.slot : index;
      const result = stmt.run(
        userId, guildId || '', channelId || '', messageId, slot,
        find.petKey || '', find.petName || '', find.emoji || find.petName || '',
        find.rank || 'normal', find.rankEmoji || null, withGems ? 1 : 0, Number(foundAt) || Date.now(),
      );
      inserted += Number(result.changes) || 0;
    });
    database.exec('COMMIT');
  } catch (error) {
    try { database.exec('ROLLBACK'); } catch { /* sudah rollback */ }
    throw error;
  }
  return inserted;
}

function buildWhere(userId, options = {}) {
  let where = 'WHERE user_id = ?';
  const params = [userId];
  const ranks = Array.isArray(options.ranks) ? options.ranks.filter(Boolean) : [];
  if (ranks.length) {
    where += ` AND rank IN (${ranks.map(() => '?').join(',')})`;
    params.push(...ranks);
  } else if (options.rank) {
    where += ' AND rank = ?';
    params.push(String(options.rank));
  }
  if (options.gems === true) where += ' AND with_gems = 1';
  else if (options.gems === false) where += ' AND with_gems = 0';
  if (Number.isFinite(options.from)) { where += ' AND found_at >= ?'; params.push(options.from); }
  if (Number.isFinite(options.to)) { where += ' AND found_at <= ?'; params.push(options.to); }
  return { where, params };
}

function listFinds(userId, options = {}) {
  const database = getDb();
  const { where, params } = buildWhere(userId, options);
  const limit = Math.max(1, Math.min(50, Number(options.limit) || 10));
  const offset = Math.max(0, Number(options.offset) || 0);
  const total = Number(database.prepare(`SELECT COUNT(*) AS c FROM pet_finds ${where}`).get(...params).c) || 0;
  const rows = database.prepare(
    `SELECT * FROM pet_finds ${where} ORDER BY found_at DESC, id DESC LIMIT ? OFFSET ?`,
  ).all(...params, limit, offset);
  return { total, rows };
}

function countFinds(userId, options = {}) {
  const database = getDb();
  const { where, params } = buildWhere(userId, options);
  return Number(database.prepare(`SELECT COUNT(*) AS c FROM pet_finds ${where}`).get(...params).c) || 0;
}

function rankCounts(userId) {
  const database = getDb();
  return database.prepare(
    'SELECT rank, COUNT(*) AS count FROM pet_finds WHERE user_id = ? GROUP BY rank ORDER BY count DESC',
  ).all(userId);
}

function clearFinds(userId) {
  const database = getDb();
  const result = database.prepare('DELETE FROM pet_finds WHERE user_id = ?').run(userId);
  return Number(result.changes) || 0;
}

// Hapus catchlist milik user; bila `ranks` diisi, hanya rank tersebut.
function deleteFinds(userId, ranks) {
  const list = Array.isArray(ranks) ? ranks.filter(Boolean) : [];
  if (!list.length) return clearFinds(userId);
  const database = getDb();
  const placeholders = list.map(() => '?').join(',');
  const result = database.prepare(`DELETE FROM pet_finds WHERE user_id = ? AND rank IN (${placeholders})`).run(userId, ...list);
  return Number(result.changes) || 0;
}

// Hapus entri gem yang keliru tersimpan sebagai pet (nama Gem/Gem1/...).
function deleteGemFinds(userId) {
  const database = getDb();
  const result = database.prepare(
    "DELETE FROM pet_finds WHERE user_id = ? AND (pet_name GLOB 'Gem[0-9]*' OR pet_name = 'Gem')",
  ).run(userId);
  return Number(result.changes) || 0;
}

// Hapus SEMUA data tracker (semua user): finds + konfigurasi. Admin/developer only.
function clearAll() {
  const database = getDb();
  const finds = database.prepare('DELETE FROM pet_finds').run();
  database.prepare('DELETE FROM pet_tracker_config').run();
  return Number(finds.changes) || 0;
}

// Emoji rank terakhir yang tersimpan per rank (untuk tampilan "Tracked ranks").
function rankEmojiMap() {
  const database = getDb();
  const rows = database.prepare(`
    SELECT f.rank, f.rank_emoji
    FROM pet_finds f
    JOIN (SELECT rank, MAX(id) AS max_id FROM pet_finds
          WHERE rank_emoji IS NOT NULL AND rank_emoji != '' GROUP BY rank) m
      ON f.id = m.max_id
  `).all();
  const map = {};
  for (const row of rows) map[row.rank] = row.rank_emoji;
  return map;
}

function getConfig(userId) {
  const database = getDb();
  const row = database.prepare('SELECT enabled, ranks FROM pet_tracker_config WHERE user_id = ?').get(userId);
  if (!row) return { enabled: false, ranks: [] };
  return {
    enabled: Boolean(row.enabled),
    ranks: String(row.ranks || '').split(',').map(item => item.trim()).filter(Boolean),
  };
}

function setConfig(userId, config = {}) {
  const database = getDb();
  const enabled = config.enabled ? 1 : 0;
  const ranks = Array.isArray(config.ranks) ? [...new Set(config.ranks.map(String).filter(Boolean))] : [];
  database.prepare(`
    INSERT INTO pet_tracker_config (user_id, enabled, ranks) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled, ranks = excluded.ranks
  `).run(userId, enabled, ranks.join(','));
  return { enabled: Boolean(enabled), ranks };
}

module.exports = { recordFinds, listFinds, countFinds, rankCounts, rankEmojiMap, clearFinds, deleteFinds, deleteGemFinds, clearAll, getConfig, setConfig, getDb };
