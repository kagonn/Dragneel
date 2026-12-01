// Rich Presence (RPC) untuk profil bot. Teks berputar tiap beberapa detik.
// Konfigurasi lewat env (semua opsional):
//   RPC_ENABLED=true|false, RPC_INTERVAL_MS, RPC_STATUS, RPC_PREFIX,
//   RPC_STREAM_URL, RPC_LARGE_IMAGE, RPC_LARGE_TEXT, RPC_SMALL_IMAGE,
//   RPC_SMALL_TEXT, RPC_BUTTON_LABEL, RPC_BUTTON_URL.
const { ActivityType } = require('discord.js');

const INTERVAL_MS = Math.max(15000, Number(process.env.RPC_INTERVAL_MS) || 30000);
const STATUS = String(process.env.RPC_STATUS || 'online').toLowerCase();
const PREFIX = process.env.RPC_PREFIX || 'd';
const STREAM_URL = process.env.RPC_STREAM_URL || '';
const LARGE_IMAGE = process.env.RPC_LARGE_IMAGE || '';
const LARGE_TEXT = process.env.RPC_LARGE_TEXT || 'Dragneel';
const SMALL_IMAGE = process.env.RPC_SMALL_IMAGE || '';
const SMALL_TEXT = process.env.RPC_SMALL_TEXT || '';
const BUTTON_LABEL = process.env.RPC_BUTTON_LABEL || '';
const BUTTON_URL = process.env.RPC_BUTTON_URL || '';

function assets() {
  if (!LARGE_IMAGE && !SMALL_IMAGE) return undefined;
  const out = {};
  if (LARGE_IMAGE) out.largeImageKey = LARGE_IMAGE;
  if (LARGE_TEXT) out.largeText = LARGE_TEXT;
  if (SMALL_IMAGE) out.smallImageKey = SMALL_IMAGE;
  if (SMALL_TEXT) out.smallText = SMALL_TEXT;
  return out;
}

function buttons() {
  if (!BUTTON_LABEL || !BUTTON_URL) return undefined;
  return [{ label: BUTTON_LABEL, url: BUTTON_URL }];
}

function activities() {
  const list = [
    { name: `${PREFIX} help`, type: ActivityType.Watching, state: 'Dragneel • bot utility Lucy' },
    { name: 'Lucy hunt & battle', type: ActivityType.Playing, state: `Ketik ${PREFIX} help` },
    { name: 'Animal Dex', type: ActivityType.Watching, state: `${PREFIX} dex lawliet` },
    { name: 'Pet Tracker', type: ActivityType.Watching, state: `${PREFIX}pt` },
    { name: 'Boss Raid', type: ActivityType.Competing, state: `${PREFIX} boss` },
    { name: 'Lucy', type: ActivityType.Listening, state: 'say Lucy' },
  ];
  if (STREAM_URL) list.push({ name: 'Dragneel', type: ActivityType.Streaming, url: STREAM_URL, state: `${PREFIX} help` });
  return list.map(activity => ({ ...activity, assets: assets(), buttons: buttons() }));
}

function buildPresence(activity) {
  const entry = { name: activity.name, type: activity.type };
  if (activity.state) entry.state = activity.state;
  if (activity.details) entry.details = activity.details;
  if (activity.url) entry.url = activity.url;
  if (activity.assets) entry.assets = activity.assets;
  if (activity.buttons) entry.buttons = activity.buttons;
  return { status: STATUS, activities: [entry] };
}

function startRpc(client) {
  if (!client?.user?.setPresence) return null;
  if (String(process.env.RPC_ENABLED ?? 'true').toLowerCase() === 'false') return null;
  const list = activities();
  if (!list.length) return null;
  let index = 0;
  const tick = () => {
    const activity = list[index % list.length];
    index += 1;
    try {
      client.user.setPresence(buildPresence(activity));
    } catch (error) {
      // Sebagian field RPC (assets/buttons) bisa ditolak untuk bot; pakai versi dasar.
      try { client.user.setPresence({ status: STATUS, activities: [{ name: activity.name, type: activity.type }] }); }
      catch { console.warn('[RPC] ' + error.message); }
    }
  };
  tick();
  const timer = setInterval(tick, INTERVAL_MS);
  timer.unref?.();
  return timer;
}

module.exports = { INTERVAL_MS, activities, buildPresence, startRpc };
