const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_FORMAT = 'json';
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;

function filePath() {
  return path.resolve(process.cwd(), 'data', 'message-debug.json');
}

function defaultConfig() {
  return {
    enabled: false,
    targets: [],
    channels: [],
    format: DEFAULT_FORMAT,
    limit: DEFAULT_LIMIT,
  };
}

function readAll() {
  const file = filePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, '{}\n');
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAll(data) {
  const file = filePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

function normalizeId(value) {
  const match = String(value ?? '').trim().match(/^(?:<@!?|<#)?(\d{17,20})>?$/);
  return match ? match[1] : '';
}

function normalizeFormat(value) {
  const format = String(value ?? '').trim().toLowerCase();
  return ['json', 'txt'].includes(format) ? format : '';
}

function normalizeLimit(value) {
  const limit = Number.parseInt(value, 10);
  if (!Number.isFinite(limit) || limit < 1) return null;
  return Math.min(MAX_LIMIT, limit);
}

function normalizeConfig(raw = {}) {
  const config = defaultConfig();
  config.enabled = raw.enabled === true;
  config.targets = Array.isArray(raw.targets)
    ? [...new Set(raw.targets.map(normalizeId).filter(Boolean))]
    : [];
  config.channels = Array.isArray(raw.channels)
    ? [...new Set(raw.channels.map(normalizeId).filter(Boolean))]
    : [];
  config.format = normalizeFormat(raw.format) || DEFAULT_FORMAT;
  config.limit = normalizeLimit(raw.limit) || DEFAULT_LIMIT;
  return config;
}

function getConfig(guildId) {
  const data = readAll();
  return normalizeConfig(data[guildId]);
}

function setConfig(guildId, next) {
  const data = readAll();
  data[guildId] = normalizeConfig(next);
  writeAll(data);
  return data[guildId];
}

function updateConfig(guildId, updater) {
  const data = readAll();
  data[guildId] = normalizeConfig(updater(normalizeConfig(data[guildId])));
  writeAll(data);
  return data[guildId];
}

module.exports = {
  DEFAULT_FORMAT, DEFAULT_LIMIT, MAX_LIMIT,
  filePath, defaultConfig, normalizeId, normalizeFormat, normalizeLimit,
  getConfig, setConfig, updateConfig,
};
