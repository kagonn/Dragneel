// Chart perbandingan stat hewan berdasarkan level (rumus OwO yang sudah ada).
// X = level, Y = stat. Garis melengkung + band bottleneck (selisih tertinggi
// vs terendah) dan penanda level saat selisih mencapai 10%.
const { createCanvas } = require('@napi-rs/canvas');
const owoBattle = require('../data/owoBattle');
const staticDex = require('../data/animalRanks.json');

const staticIndex = new Map();
for (const animal of staticDex.animals || []) {
  for (const key of [animal.key, animal.emojiName, animal.name]) {
    if (key) staticIndex.set(String(key).toLowerCase(), animal);
  }
}

const STAT_ALIASES = {
  hp: 'hp', health: 'hp',
  att: 'att', attack: 'att', atk: 'att',
  pr: 'pr', protection: 'pr', def: 'pr',
  wp: 'wp', wisdom: 'wp',
  mag: 'mag', magic: 'mag',
  mr: 'mr',
};
const STAT_LABELS = { hp: 'HP', att: 'ATT', pr: 'PR', wp: 'WP', mag: 'MAG', mr: 'MR' };
const COLORS = ['#a6f36b', '#6bb8f3', '#f36b8f', '#f3c96b', '#b38bf3', '#6bf3d0'];
const THEME = { bg: '#10131b', surface: '#171c27', grid: '#2a3343', text: '#edf1f8', muted: '#8e9aae' };
const DEFAULT_END = 100;
const WIDTH = 960;
const HEIGHT = 440;
const PAD = { top: 112, right: 48, bottom: 56, left: 78 };

function readRange(text) {
  const match = /^(\d+)\s*[-.]{1,2}\s*(\d+)$/.exec(String(text || '').trim());
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  return { start: Math.min(a, b), end: Math.max(a, b) };
}

function parseChartArgs(tokens = []) {
  const animals = [];
  let stat = null;
  let start = 1;
  let end = DEFAULT_END;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = String(tokens[i]);
    const lower = token.toLowerCase();
    if (lower.startsWith('-')) {
      const body = lower.slice(1);
      const range = readRange(body);
      if (range) { start = range.start; end = range.end; continue; }
      if (['lvl', 'level', 'lv'].includes(body)) {
        const next = readRange(tokens[i + 1]);
        if (next) { start = next.start; end = next.end; i += 1; continue; }
      }
      const key = STAT_ALIASES[body];
      if (key) { stat = key; continue; }
      return { error: 'Opsi tidak dikenal: ' + token };
    }
    const range = animals.length ? readRange(lower) : null;
    if (range) { start = range.start; end = range.end; continue; }
    animals.push(token);
  }
  if (!animals.length) return { error: 'Sebutkan minimal satu hewan.' };
  if (!stat) return { error: 'Sebutkan stat: -hp, -att, -pr, -wp, -mag, -mr.' };
  const max = owoBattle.MAX_LEVEL || 1000;
  start = Math.max(1, Math.min(start, max));
  end = Math.max(start, Math.min(end, max));
  return { animals, stat, start, end };
}

function resolvePet(name) {
  const dexStore = require('../utils/animalDexStorage');
  let dex = null;
  try { dex = dexStore.resolveAnimal(name); } catch { dex = null; }
  if (dex && dex.stats && Object.keys(dex.stats).length) {
    return {
      name: dex.name || name,
      source: 'dex',
      coeffs: {
        hp: Number(dex.stats.hp) || 0,
        att: Number(dex.stats.attack) || 0,
        pr: Number(dex.stats.protection) || 0,
        wp: Number(dex.stats.wisdom) || 0,
        mag: Number(dex.stats.magic) || 0,
        mr: Number(dex.stats.mr) || 0,
      },
    };
  }
  const staticHit = staticIndex.get(String(name || '').trim().toLowerCase());
  if (staticHit && staticHit.stats) {
    return {
      name: staticHit.name,
      source: 'static',
      coeffs: {
        hp: Number(staticHit.stats.hp) || 0,
        att: Number(staticHit.stats.attack) || 0,
        pr: Number(staticHit.stats.protection) || 0,
        wp: Number(staticHit.stats.wisdom) || 0,
        mag: Number(staticHit.stats.magic) || 0,
        mr: Number(staticHit.stats.mr) || 0,
      },
    };
  }
  const owo = owoBattle.findAnimal(name);
  if (owo) {
    return {
      name: owo.name || name,
      source: 'owo',
      coeffs: { hp: owo.hp, att: owo.att, pr: owo.pr, wp: owo.wp, mag: owo.mag, mr: owo.mr },
    };
  }
  return null;
}

function statAt(coeffs, stat, level) {
  const stats = owoBattle.baseStats(coeffs, level);
  if (stat === 'pr' || stat === 'mr') {
    // Tampilkan sebagai persen mitigasi (0–80%), bukan nilai resistance mentah.
    const res = Number(stats[stat]) || 0;
    const percent = (res / (100 + res)) * 80;
    return Math.round(percent * 10) / 10;
  }
  return Number(stats[stat]) || 0;
}

function buildSeries(pets, stat, start, end) {
  const levels = [];
  for (let level = start; level <= end; level += 1) levels.push(level);
  return pets.map((pet, index) => ({
    name: pet.name,
    color: COLORS[index % COLORS.length],
    points: levels.map(level => ({ level, value: statAt(pet.coeffs, stat, level) })),
  }));
}

function niceMax(value) {
  if (!Number.isFinite(value) || value <= 0) return 10;
  const step = Math.pow(10, Math.floor(Math.log10(value)));
  for (const factor of [1, 2, 2.5, 5, 10]) {
    const candidate = step * factor;
    if (candidate >= value) return candidate;
  }
  return step * 10;
}

function niceMin(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const step = Math.pow(10, Math.floor(Math.log10(value)));
  return Math.max(0, Math.floor(value / step) * step);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Kurva Catmull-Rom → bezier, supaya garis antar level halus (melengkung).
function curvedPath(ctx, coords) {
  if (!coords.length) return;
  ctx.beginPath();
  ctx.moveTo(coords[0].x, coords[0].y);
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[i - 1] || coords[i];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[i + 2] || p2;
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
  }
}

function renderPetChart({ series, stat, start, end }) {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = THEME.bg;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = THEME.surface;
  roundRect(ctx, 16, 16, WIDTH - 32, HEIGHT - 32, 18);
  ctx.fill();

  const label = (STAT_LABELS[stat] || stat.toUpperCase()) + (['pr', 'mr'].includes(stat) ? ' (%)' : '');
  ctx.fillStyle = '#a6f36b';
  ctx.font = 'bold 24px sans-serif';
  ctx.fillText('Pet Stat Chart', 40, 58);
  const titleWidth = ctx.measureText('Pet Stat Chart').width;
  ctx.fillStyle = THEME.text;
  ctx.fillText('— ' + label, 40 + titleWidth + 8, 58);
  ctx.fillStyle = THEME.muted;
  ctx.font = '14px sans-serif';
  ctx.fillText('Level ' + start + '–' + end + ' • ' + series.length + ' hewan • area abu = bottleneck', 40, 80);

  // Legenda (maks 2 kolom × 3 baris) di kanan atas.
  const columns = series.length > 3 ? 2 : 1;
  ctx.font = 'bold 13px sans-serif';
  series.forEach((s, index) => {
    const col = Math.floor(index / 3);
    const row = index % 3;
    const x = WIDTH - 40 - (columns - 1 - col) * 168;
    const y = 48 + row * 20;
    const last = s.points[s.points.length - 1]?.value ?? 0;
    const text = s.name + '  ' + last.toLocaleString('id-ID');
    ctx.textAlign = 'right';
    ctx.fillStyle = s.color;
    ctx.fillText(text, x, y);
    const textWidth = ctx.measureText(text).width;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x - textWidth - 26, y - 4);
    ctx.lineTo(x - textWidth - 8, y - 4);
    ctx.stroke();
  });
  ctx.textAlign = 'left';

  const plot = { x: PAD.left, y: PAD.top, w: WIDTH - PAD.left - PAD.right, h: HEIGHT - PAD.top - PAD.bottom };
  const values = series.flatMap(s => s.points.map(p => p.value));
  const maxV = Math.max(...values);
  const minV = Math.min(...values);
  const padding = (maxV - minV) * 0.08 || 1;
  const top = niceMax(maxV + padding);
  const bottom = niceMin(minV - padding);
  const baseY = plot.y + plot.h;
  const levels = series[0]?.points.length || 1;
  // X = level, Y = stat.
  const stepX = levels > 1 ? plot.w / (levels - 1) : 0;
  const xForIndex = index => plot.x + index * stepX;
  const yForValue = value => baseY - ((value - bottom) / Math.max(1, top - bottom)) * plot.h;

  // Grid horizontal + label Y (nilai stat)
  ctx.strokeStyle = THEME.grid;
  ctx.lineWidth = 1;
  ctx.font = '12px sans-serif';
  for (let i = 0; i <= 5; i += 1) {
    const value = bottom + ((top - bottom) / 5) * i;
    const y = yForValue(value);
    ctx.beginPath();
    ctx.moveTo(plot.x, y);
    ctx.lineTo(plot.x + plot.w, y);
    ctx.stroke();
    ctx.fillStyle = THEME.muted;
    ctx.textAlign = 'right';
    ctx.fillText(Math.round(value).toLocaleString('id-ID'), plot.x - 10, y + 4);
  }
  ctx.textAlign = 'left';

  // Label X (level)
  ctx.fillStyle = THEME.muted;
  ctx.textAlign = 'center';
  const ticks = Math.min(6, levels);
  for (let i = 0; i < ticks; i += 1) {
    const index = Math.round((i / Math.max(1, ticks - 1)) * (levels - 1));
    ctx.fillText('Lv ' + series[0].points[index].level, xForIndex(index), baseY + 24);
  }
  ctx.textAlign = 'left';

  // Bottleneck: area antara stat tertinggi dan terendah per level, plus level
  // pertama saat selisihnya mencapai 10% (bottleneck mulai terasa).
  const gaps = [];
  for (let i = 0; i < levels; i += 1) {
    let max = -Infinity;
    let min = Infinity;
    for (const s of series) {
      const value = s.points[i].value;
      if (value > max) max = value;
      if (value < min) min = value;
    }
    gaps.push({ max, min, gap: max - min, pct: max > 0 ? (max - min) / max : 0 });
  }
  if (series.length > 1) {
    ctx.beginPath();
    for (let i = 0; i < levels; i += 1) {
      const x = xForIndex(i);
      const y = yForValue(gaps[i].max);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (let i = levels - 1; i >= 0; i -= 1) ctx.lineTo(xForIndex(i), yForValue(gaps[i].min));
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fill();

    const threshold = gaps.findIndex(g => g.pct >= 0.1);
    if (threshold >= 0) {
      const x = xForIndex(threshold);
      ctx.strokeStyle = 'rgba(255, 200, 100, 0.55)';
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(x, plot.y);
      ctx.lineTo(x, baseY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#f3c96b';
      ctx.font = '11px sans-serif';
      ctx.fillText('Bottleneck Lv ' + series[0].points[threshold].level, x + 4, plot.y + 12);
    }

    const last = gaps[gaps.length - 1];
    ctx.fillStyle = THEME.muted;
    ctx.font = '12px sans-serif';
    ctx.fillText(
      'Gap Lv ' + series[0].points[levels - 1].level + ': '
        + Math.round(last.gap).toLocaleString('id-ID') + ' (' + Math.round(last.pct * 100) + '%)',
      plot.x,
      HEIGHT - 40
    );
  }

  // Penanda pergantian pemimpin (bottleneck): garis putus-putus vertikal di
  // level saat hewan dengan stat tertinggi berganti.
  if (series.length > 1) {
    let leader = -1;
    for (let i = 0; i < levels; i += 1) {
      let best = 0;
      for (let s = 1; s < series.length; s += 1) {
        if (series[s].points[i].value > series[best].points[i].value) best = s;
      }
      if (leader !== -1 && best !== leader) {
        const x = xForIndex(i);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(x, plot.y);
        ctx.lineTo(x, baseY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = THEME.muted;
        ctx.font = '11px sans-serif';
        ctx.fillText('Lv ' + series[0].points[i].level, x + 4, plot.y + 24);
      }
      leader = best;
    }
  }

  // Garis tiap hewan: glow tipis + garis melengkung utama.
  series.forEach(s => {
    const coords = s.points.map((p, i) => ({ x: xForIndex(i), y: yForValue(p.value) }));
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = s.color + '33';
    ctx.lineWidth = 10;
    curvedPath(ctx, coords);
    ctx.stroke();
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2.5;
    curvedPath(ctx, coords);
    ctx.stroke();
  });

  const formula = ['pr', 'mr'].includes(stat)
    ? '(res / (100 + res)) × 80%  •  res = 25 + lvl × ' + stat + 'r × 2'
    : owoBattle.formulas?.[stat];
  ctx.fillStyle = THEME.muted;
  ctx.font = '12px sans-serif';
  if (formula) ctx.fillText('Rumus: ' + formula, plot.x, HEIGHT - 24);

  return canvas.toBuffer('image/png');
}

module.exports = {
  STAT_ALIASES, STAT_LABELS, COLORS, DEFAULT_END,
  parseChartArgs, resolvePet, statAt, buildSeries, renderPetChart,
};
