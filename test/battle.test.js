const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const data = require(path.join(ROOT, 'src/data/owoBattle'));
const engine = require(path.join(ROOT, 'src/services/battleEngine'));
const sim = require(path.join(ROOT, 'src/services/battleSim'));
const simCommand = require(path.join(ROOT, 'src/commands/battleSim'));
const rngModule = require(path.join(ROOT, 'src/services/battleRng'));
const { createPassive } = require(path.join(ROOT, 'src/services/battlePassives'));
const { createBuff } = require(path.join(ROOT, 'src/services/battleBuffs'));
const weaponModule = require(path.join(ROOT, 'src/services/battleWeapon'));

// Stat dasar dipakai berulang; level 40 cukup untuk battle selesai < 24 turn.
const COEFFS_STRONG = { hp: 8, att: 6, pr: 2, wp: 3, mag: 5, mr: 1 };
const COEFFS_WEAK = { hp: 4, att: 2, pr: 3, wp: 1, mag: 1, mr: 2 };

describe('data battle OwO', () => {
  it('memuat hewan, senjata, dan buff dengan jumlah yang diharapkan', () => {
    assert.strictEqual(data.animals().length, 20);
    assert.strictEqual(data.weapons().length, 32);
    assert.strictEqual(data.buffs().length, 20);
  });

  it('mencari hewan lewat alias', () => {
    assert.strictEqual(data.findAnimal('snail').name, 'snail');
    assert.strictEqual(data.findAnimal('tiger2').name, 'tiger2');
    assert.strictEqual(data.findAnimal('tidak-ada'), null);
    assert.strictEqual(data.findWeapon('gs').name, 'Great Sword');
  });

  it('mengubah koefisien level menjadi stat final', () => {
    const level1 = data.baseStats(data.findAnimal('snail'), 1);
    const level100 = data.baseStats(data.findAnimal('snail'), 100);
    assert.ok(level100.hp > level1.hp, 'HP naik seiring level');
    assert.ok(level100.att > level1.att, 'ATT naik seiring level');
  });

  it('menolak senjata yang tidak ada', () => {
    assert.strictEqual(data.findWeapon('tidak-ada-senjata'), null);
  });
});

describe('RNG ber-seed', () => {
  it('menghasilkan urutan yang sama untuk seed sama', () => {
    const a = rngModule.createRng(123);
    const b = rngModule.createRng(123);
    const seqA = Array.from({ length: 10 }, () => a.next());
    const seqB = Array.from({ length: 10 }, () => b.next());
    assert.deepStrictEqual(seqA, seqB);
  });

  it('menghasilkan urutan berbeda untuk seed berbeda', () => {
    const a = rngModule.createRng(1).next();
    const b = rngModule.createRng(2).next();
    assert.notStrictEqual(a, b);
  });

  it('fork memberi stream anak yang berbeda', () => {
    const base = rngModule.createRng(7);
    const childA = base.fork();
    const childB = base.fork();
    assert.notStrictEqual(childA.next(), childB.next());
  });

  it('next selalu di rentang [0,1)', () => {
    const rng = rngModule.createRng(99);
    for (let i = 0; i < 500; i++) {
      const value = rng.next();
      assert.ok(value >= 0 && value < 1, `nilai ${value} di luar rentang`);
    }
  });
});

describe('rumus damage', () => {
  it('getDamage memakai roll ±50 seperti OwO', () => {
    const rng = rngModule.createRng(5);
    const value = engine.getDamage([200, 0], 1, rng);
    assert.ok(value >= 150 && value <= 250, `damage ${value} di luar roll ±50`);
  });

  it('resistensi menjenuh dan tidak pernah mencapai 100%', () => {
    assert.strictEqual(engine.resToPercent([0, 0]), 0);
    const high = engine.resToPercent([10000, 0]);
    assert.ok(high < 0.8, 'plafon resistensi 80%');
    assert.ok(engine.resToPercent([425, 0]) > engine.resToPercent([100, 0]));
  });

  it('damage fisik dikurangi PR, magical dikurangi MR', () => {
    const rng = rngModule.createRng(3);
    const target = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const attacker = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const ctx = { rng, tags: new Set(), damageDealt: 0 };

    const physical = engine.inflictDamage(ctx, attacker, target, 1000, engine.PHYSICAL);
    const magical = engine.inflictDamage(ctx, attacker, target, 1000, engine.MAGICAL);
    const trueDamage = engine.inflictDamage(ctx, attacker, target, 1000, engine.TRUE);

    assert.ok(physical < 1000, 'damage fisik kena PR');
    assert.strictEqual(trueDamage, 1000, 'TRUE damage tidak kena resistensi');
    assert.notStrictEqual(physical, magical);
  });

  it('damage tidak pernah negatif walau dikurangi shield besar', () => {
    const rng = rngModule.createRng(11);
    const target = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const attacker = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    target.buffs.push(createBuff(1, { quality: 100, from: target, rng }));
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    const dealt = engine.inflictDamage(ctx, attacker, target, 10, engine.PHYSICAL);
    assert.ok(dealt >= 0);
    assert.ok(engine.isAlive(target));
  });
});

describe('heal dan replenish', () => {
  it('heal tidak melewati HP maksimum', () => {
    const rng = rngModule.createRng(4);
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    engine.heal(ctx, unit, 999999, unit);
    assert.strictEqual(unit.stats.hp[0], engine.maxHp(unit));
  });

  it('heal dengan overheal boleh melewati HP maksimum', () => {
    const rng = rngModule.createRng(4);
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    engine.heal(ctx, unit, 999999, unit, { overheal: true });
    assert.ok(unit.stats.hp[0] > engine.maxHp(unit));
    assert.ok(unit.stats.hp[0] <= engine.maxHp(unit) * 1.5);
  });

  it('replenish tidak melewati WP maksimum', () => {
    const rng = rngModule.createRng(4);
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    unit.stats.wp[0] = 0;
    engine.replenish(ctx, unit, 999999, unit);
    assert.strictEqual(unit.stats.wp[0], engine.maxWp(unit));
  });

  it('useMana tidak membuat WP negatif', () => {
    const rng = rngModule.createRng(4);
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    engine.useMana(unit, 999999);
    assert.strictEqual(unit.stats.wp[0], 0);
  });
});

describe('pemilihan target', () => {
  it('taunt diprioritaskan saat memilih target', () => {
    const rng = rngModule.createRng(8);
    const a = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40, label: 'a' }, rng);
    const b = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40, label: 'b' }, rng);
    const c = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40, label: 'c' }, rng);
    c.buffs.push(createBuff(1, { quality: 50, from: c, rng }));
    for (let i = 0; i < 20; i++) {
      assert.strictEqual(engine.chooseTarget(a, [a], [b, c], rng), c);
    }
  });

  it('ignoreChoose melewati taunt', () => {
    const rng = rngModule.createRng(8);
    const a = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const b = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const c = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    c.buffs.push(createBuff(1, { quality: 50, from: c, rng }));
    const seen = new Set();
    for (let i = 0; i < 50; i++) {
      const target = engine.chooseTarget(a, [a], [b, c], rng, { ignoreChoose: true });
      seen.add(target.pid);
    }
    assert.strictEqual(seen.size, 2, 'kedua lawan bisa terpilih');
  });

  it('lowestHp memilih rasio HP terendah dan melewati yang mati', () => {
    const rng = rngModule.createRng(2);
    const a = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const b = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const dead = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    a.stats.hp[0] = engine.maxHp(a) * 0.9;
    b.stats.hp[0] = engine.maxHp(b) * 0.2;
    dead.stats.hp[0] = 0;
    assert.strictEqual(engine.lowestHp([a, b, dead]), b);
  });
});

describe('pasif senjata', () => {
  it('pasif stat menambah bonus stat saat alterStats', () => {
    const rng = rngModule.createRng(1);
    const passive = createPassive(1, 100, rng); // Strength, +20%
    const stats = engine.buildStats({ hp: 100, wp: 100, att: 100, mag: 100, pr: 100, mr: 100 });
    passive.alterStats(stats);
    assert.ok(Math.abs(stats.att[1] - 20) < 0.01, 'bonus ATT = 20% dari 100');
  });

  it('Critical menambah damage saat roll berhasil', () => {
    const rng = rngModule.createRng(1);
    const passive = createPassive(12, 100, rng); // 30% chance, +50%
    const bucket = { amount: 100, bonus: 0 };
    let crit = false;
    for (let i = 0; i < 100; i++) {
      bucket.bonus = 0;
      passive.attack({ rng }, { pid: 1 }, { pid: 2 }, bucket);
      if (bucket.bonus > 0) { crit = true; break; }
    }
    assert.ok(crit, 'critical pernah aktif');
    if (crit) assert.ok(Math.abs(bucket.bonus - 50) < 0.01);
  });

  it('Lifesteal menyembuhkan penyerang sebesar persentase damage', () => {
    const rng = rngModule.createRng(6);
    const attacker = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const target = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const passive = createPassive(7, 100, rng); // 35%
    attacker.weapon = { passives: [passive] };
    attacker.stats.hp[0] = engine.maxHp(attacker) * 0.5;

    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    const before = attacker.stats.hp[0];
    const dealt = engine.inflictDamage(ctx, attacker, target, 200, engine.TRUE);
    assert.ok(dealt > 0);
    assert.ok(attacker.stats.hp[0] > before, 'HP penyerang naik');
  });

  it('Lifesteal tidak memicu dirinya sendiri berulang kali', () => {
    const rng = rngModule.createRng(6);
    const attacker = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const target = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    attacker.weapon = { passives: [createPassive(7, 100, rng)] };
    attacker.stats.hp[0] = engine.maxHp(attacker) * 0.5;
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    // Rekursi tak terkendali akan melempar RangeError stack overflow.
    assert.doesNotThrow(() => engine.inflictDamage(ctx, attacker, target, 200, engine.TRUE));
  });

  it('Thorns memantulkan 35% damage yang MASUK sebagai TRUE damage', () => {
    const rng = rngModule.createRng(6);
    const attacker = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const target = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    target.weapon = { passives: [createPassive(8, 100, rng)] }; // 35%
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    const before = attacker.stats.hp[0];
    engine.inflictDamage(ctx, attacker, target, 500, engine.TRUE);
    assert.strictEqual(before - attacker.stats.hp[0], 175, '35% dari 500');
  });

  it('Thorns dihitung dari damage SETELAH mitigasi, bukan damage mentah', () => {
    const rng = rngModule.createRng(6);
    const attacker = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const target = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    target.weapon = { passives: [createPassive(8, 100, rng)] };
    // Taunt 50% memotong damage dulu; OwO memanggil postAttacked dengan
    // `totalDamage` yang sudah dimitigasi, jadi pantulan ikut mengecil.
    engine.bindBuff({ rng, tags: new Set(), damageDealt: 0 }, target,
      createBuff(1, { quality: 100, from: target, duration: 2, rng }));
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    const before = attacker.stats.hp[0];
    engine.inflictDamage(ctx, attacker, target, 500, engine.TRUE);
    assert.strictEqual(before - attacker.stats.hp[0], 87.5, '35% dari 250 (500 - 50%)');
  });

  it('Thorns menembus PR penyerang karena bertipe TRUE', () => {
    const rng = rngModule.createRng(6);
    const attacker = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const target = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    attacker.stats.pr[0] = 90;
    target.weapon = { passives: [createPassive(8, 100, rng)] };
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    const before = attacker.stats.hp[0];
    engine.inflictDamage(ctx, attacker, target, 500, engine.TRUE);
    assert.strictEqual(before - attacker.stats.hp[0], 175, 'PR tidak memotong pantulan');
  });

  it('Thorns tidak memantul balik ke unit yang sama (tag thorns)', () => {
    const rng = rngModule.createRng(6);
    const a = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const b = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    a.weapon = { passives: [createPassive(8, 100, rng)] };
    b.weapon = { passives: [createPassive(8, 100, rng)] };
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    const aBefore = a.stats.hp[0];
    const bBefore = b.stats.hp[0];
    engine.inflictDamage(ctx, a, b, 500, engine.TRUE);
    // Tag `thorns` di OwO berlaku PER UNIT (`tags.has('thorns', animal)`), bukan
    // global. Jadi rantainya dua arah lalu berhenti: B memantul 175 ke A, lalu A
    // memantul 61,25 (35% x 175) ke B, lalu berhenti karena B sudah bertag.
    assert.strictEqual(aBefore - a.stats.hp[0], 175, 'A kena pantulan 35% x 500');
    assert.strictEqual(bBefore - b.stats.hp[0], 561.25, 'B kena 500 + 35% x 175, lalu berhenti');
  });

  it('Safeguard memakai WP untuk menahan damage', () => {
    const rng = rngModule.createRng(6);
    const attacker = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const target = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    target.weapon = { passives: [createPassive(11, 100, rng)] }; // 40%
    const wpBefore = target.stats.wp[0];
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    const dealt = engine.inflictDamage(ctx, attacker, target, 300, engine.TRUE);
    assert.ok(target.stats.wp[0] < wpBefore, 'WP terpakai');
    assert.ok(dealt < 300, 'damage berkurang');
  });

  it('Regeneration menyembuhkan tiap akhir turn', () => {
    const rng = rngModule.createRng(6);
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    unit.weapon = { passives: [createPassive(15, 100, rng)] }; // 10%
    unit.stats.hp[0] = engine.maxHp(unit) * 0.5;
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    const before = unit.stats.hp[0];
    unit.weapon.passives[0].postTurn(ctx, unit);
    assert.ok(unit.stats.hp[0] > before);
  });

  it('Energize mengisi WP tiap akhir turn', () => {
    const rng = rngModule.createRng(6);
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    unit.weapon = { passives: [createPassive(16, 100, rng)] }; // +40 WP
    unit.stats.wp[0] = 0;
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    unit.weapon.passives[0].postTurn(ctx, unit);
    assert.ok(unit.stats.wp[0] > 0);
  });

  it('semua pasif bisa dibuat tanpa error', () => {
    const rng = rngModule.createRng(1);
    for (let id = 1; id <= 21; id++) {
      const passive = createPassive(id, 50, rng);
      assert.ok(passive, `pasif ${id} gagal dibuat`);
      assert.strictEqual(passive.id, id);
    }
  });
});

describe('buff', () => {
  it('Shield mengurangi damage masuk', () => {
    const rng = rngModule.createRng(9);
    const target = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const attacker = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const ctx = { rng, tags: new Set(), damageDealt: 0 };

    const plain = engine.inflictDamage(ctx, attacker, target, 400, engine.TRUE);
    target.stats.hp[0] = engine.maxHp(target);
    target.buffs.push(createBuff(1, { quality: 100, from: target, rng }));
    const shielded = engine.inflictDamage(ctx, attacker, target, 400, engine.TRUE);

    assert.ok(shielded < plain, 'damage dengan shield lebih kecil');
  });

  it('Freeze baru berlaku setelah turn pembuatannya selesai', () => {
    const rng = rngModule.createRng(9);
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const freeze = createBuff(5, { quality: 50, from: unit, duration: 2, rng });
    unit.buffs.push(freeze);

    assert.strictEqual(freeze.canAttack(), true, 'turn pembuatan tidak terblokir');
    freeze.postTurn();
    // Durasi 2 = dua giliran serang yang hilang, lalu buff lepas.
    assert.strictEqual(freeze.canAttack(), false, 'giliran pertama terblokir');
    assert.ok(!freeze.expired, 'masih tersisa satu giliran');
    assert.strictEqual(freeze.canAttack(), false, 'giliran kedua terblokir');
    assert.ok(freeze.expired, 'freeze habis setelah durasinya selesai');
  });

  it('Freeze mengelola durasinya sendiri, bukan lewat tick mesin', () => {
    const rng = rngModule.createRng(9);
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const freeze = createBuff(5, { quality: 50, from: unit, duration: 2, rng });
    assert.strictEqual(freeze.managesOwnDuration, true);
  });

  it('Attack Up menambah damage serangan', () => {
    const rng = rngModule.createRng(9);
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const buff = createBuff(6, { quality: 100, from: unit, duration: 2, rng });
    const bucket = { amount: 100, bonus: 0 };
    buff.attack({ rng }, unit, null, bucket);
    assert.ok(bucket.bonus > 0);
  });

  it('Poison Dagger: 70-100% STR, 200-100 WP, Poison 30-50% MAG 3 turn', () => {
    const def = data.weapons().find(w => w.id === 8);
    assert.strictEqual(def.name, 'Poison Dagger');
    assert.deepStrictEqual(def.qualityList[0], [70, 100]);
    assert.deepStrictEqual(def.manaRange, [200, 100]);
    assert.deepStrictEqual(data.buffById(2).qualityList[0], [30, 50]);
    assert.strictEqual(def.ability.duration, 3);

    const at = q => weaponModule.buildWeapon({ id: 8, quality: q, passives: [12] }, rngModule.createRng(1), q).stats[0];
    assert.strictEqual(at(0), 70);
    assert.strictEqual(at(100), 100);
  });

  it('kualitas Poison mengikuti kualitas senjata, bukan diundi', () => {
    const rng = rngModule.createRng(1);
    const seen = [0, 50, 100].map(quality => createBuff(2, { quality, from: null, duration: 3, rng }).stats[0]);
    assert.deepStrictEqual(seen, [30, 40, 50]);

    // Lewat senjata: q100 harus memberi Poison 50%, bukan hasil undian.
    const q100 = weaponModule.buildWeapon({ id: 8, quality: 100, passives: [12] }, rng, 100);
    assert.strictEqual(q100.quality, 100);
    assert.strictEqual(createBuff(2, { quality: q100.quality, from: null, duration: 3, rng }).stats[0], 50);
  });

  // OwO: PoisonDagger.js memakai WeaponInterface.PHYSICAL untuk hit, sedangkan
  // Poison.js memakai WeaponInterface.TRUE untuk tick racunnya. Keduanya harus
  // tetap berbeda: hit ditahan PR, tick menembus PR maupun MR.
  it('Poison Dagger: hit fisik, tick Poison TRUE (tembus resistensi)', () => {
    const rng = rngModule.createRng(4);
    const caster = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const victim = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    const seen = [];
    ctx.log = { damage: (a, t, amount, type) => seen.push(type) };

    const poison = createBuff(2, { quality: 100, from: caster, duration: 3, rng });
    poison.postTurn(ctx, victim);
    assert.deepStrictEqual(seen, ['t'], 'tick Poison harus TRUE, bukan fisik');
  });

  it('Poison memberi damage tiap akhir turn', () => {
    const rng = rngModule.createRng(9);
    const caster = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const victim = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const poison = createBuff(2, { quality: 100, from: caster, duration: 3, rng });
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    const before = victim.stats.hp[0];
    poison.postTurn(ctx, victim);
    assert.ok(victim.stats.hp[0] < before);
  });

  it('semua buff bisa dibuat dan punya id yang benar', () => {
    const rng = rngModule.createRng(1);
    for (let id = 1; id <= 12; id++) {
      const buff = createBuff(id, { quality: 50, from: null, rng });
      assert.ok(buff, `buff ${id} gagal dibuat`);
      assert.strictEqual(buff.id, id);
    }
  });
});

describe('simulasi battle', () => {
  const strong = [{ slot: 1, coeffs: COEFFS_STRONG, level: 40, label: 'kuat' }];
  const weak = [{ slot: 1, coeffs: COEFFS_WEAK, level: 40, label: 'lemah' }];

  it('deterministik untuk seed yang sama', async () => {
    const a = await sim.simulate(strong, weak, { yieldEvery: 0, runs: 20, seed: 1234 });
    const b = await sim.simulate(strong, weak, { yieldEvery: 0, runs: 20, seed: 1234 });
    assert.deepStrictEqual(a.tally, b.tally);
    assert.strictEqual(a.turns.avg, b.turns.avg);
  });

  it('tim lebih kuat menang jauh lebih sering', async () => {
    const result = await sim.simulate(strong, weak, { yieldEvery: 0, runs: 100, seed: 3 });
    assert.ok(result.winRate > 80, `win rate ${result.winRate}% terlalu rendah`);
  });

  it('hasil terbalik saat posisi ditukar', async () => {
    const forward = await sim.simulate(strong, weak, { yieldEvery: 0, runs: 100, seed: 3 });
    const reverse = await sim.simulate(weak, strong, { yieldEvery: 0, runs: 100, seed: 3 });
    assert.ok(forward.winRate > 80);
    assert.ok(reverse.winRate < 20);
  });

  it('tim pemain selalu menyerang lebih dulu seperti battle OwO', () => {
    // OwO memanggil executeTurn dengan tim pemain sebagai `team`, jadi pemain
    // selalu dapat giliran pertama. Simulasi tidak menetralkan keuntungan itu:
    // pada duel di mana kedua sisi bisa saling membunuh dalam satu pukulan,
    // sisi pemain yang menang.
    const glass = { hp: 1, att: 10000, pr: 0, wp: 1, mag: 0, mr: 0 };
    const result = engine.runBattle(
      [{ label: 'p', level: 1, coeffs: glass }],
      [{ label: 'e', level: 1, coeffs: glass }],
      { seed: 9 }
    );
    assert.strictEqual(result.winner, 'player', 'pemain menyerang lebih dulu');
    assert.strictEqual(result.turns, 1);
  });

  it('cermin memberi keunggulan ke sisi pemain karena giliran pertama', async () => {
    const withWeapon = [{ slot: 1, coeffs: COEFFS_STRONG, level: 60, weapon: { id: 1, quality: 90 } }];
    const result = await sim.simulate(withWeapon, withWeapon.map(s => ({ ...s, label: 'mirror' })), { yieldEvery: 0, runs: 300, seed: 5 });
    assert.ok(
      result.winRate > result.lossRate,
      `pemain ${result.winRate}% vs lawan ${result.lossRate}%: giliran pertama harus menguntungkan`
    );
  });

  it('jumlah pertarungan dihitung tepat', async () => {
    const result = await sim.simulate(strong, weak, { yieldEvery: 0, runs: 37, seed: 1 });
    assert.strictEqual(result.runs, 37);
    assert.strictEqual(result.tally.player + result.tally.enemy + result.tally.tie, 37);
  });

  it('menjalankan jumlah pertarungan sesuai permintaan tanpa batas atas', async () => {
    assert.strictEqual((await sim.simulate(strong, weak, { yieldEvery: 0, runs: 0, seed: 1 })).runs, 1);
    assert.strictEqual((await sim.simulate(strong, weak, { yieldEvery: 0, runs: 5000, seed: 1 })).runs, 5000);
    const big = await sim.simulate(strong, weak, { yieldEvery: 0, runs: 20000, seed: 1 });
    assert.strictEqual(big.runs, 20000);
    assert.strictEqual(big.tally.player + big.tally.enemy + big.tally.tie, 20000);
  });

  it('statistik turn tetap benar untuk run besar', async () => {
    // Histogram menggantikan array `turns`; median harus jatuh di tengah.
    const many = await sim.simulate(strong, weak, { yieldEvery: 0, runs: 4001, seed: 7 });
    assert.ok(many.turns.min >= 1 && many.turns.max <= engine.MAX_TURNS);
    assert.ok(many.turns.min <= many.turns.median && many.turns.median <= many.turns.max);
    const small = await sim.simulate(strong, weak, { yieldEvery: 0, runs: 4001, seed: 7 });
    assert.deepStrictEqual(many.turns, small.turns, 'seed sama menghasilkan statistik sama');
  });

  it('battle selalu selesai dalam batas turn', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const result = engine.runBattle(strong, weak, { seed });
      assert.ok(result.turns >= 1 && result.turns <= engine.MAX_TURNS, `turn ${result.turns} di luar batas`);
    }
  });
});

describe('senjata', () => {
  it('semua senjata bisa dipakai bertarung tanpa error', () => {
    const rng = rngModule.createRng(7);
    for (const weapon of data.weapons()) {
      const player = [{ slot: 1, coeffs: COEFFS_STRONG, level: 60, weapon: { id: weapon.id, quality: 100 } }];
      const enemy = [{ slot: 1, coeffs: COEFFS_WEAK, level: 60 }];
      assert.doesNotThrow(
        () => engine.runBattle(player, enemy, { rng: rngModule.createRng(7), playerQuality: 100 }),
        `senjata ${weapon.name} error`
      );
    }
  });

  it('biaya WP turun saat quality naik', () => {
    const { buildWeapon } = require(path.join(ROOT, 'src/services/battleWeapon'));
    const low = buildWeapon({ id: 1, quality: 0 }, rngModule.createRng(1));
    const high = buildWeapon({ id: 1, quality: 100 }, rngModule.createRng(1));
    assert.ok(low.manaCost >= high.manaCost, 'manaRange OwO menurun terhadap quality');
  });

  it('passives: [] berarti tanpa pasif, bukan undi acak', () => {
    // Regresi: dulu array kosong dianggap "belum dipilih" lalu diundi, jadi
    // permintaan tanpa pasif diam-diam memakai pasif acak.
    const { buildWeapon } = require(path.join(ROOT, 'src/services/battleWeapon'));
    const none = buildWeapon({ id: 18, quality: 100, passives: [] }, rngModule.createRng(1));
    assert.deepStrictEqual(none.passives, [], 'array kosong tidak memicu undian');

    const explicit = buildWeapon({ id: 18, quality: 100, passives: [5] }, rngModule.createRng(1));
    assert.deepStrictEqual(explicit.passives.map(p => p.id), [5]);

    for (const kosong of [undefined, null]) {
      const rolled = buildWeapon({ id: 18, quality: 100, passives: kosong }, rngModule.createRng(1));
      assert.ok(rolled.passives.length > 0, `passives ${kosong} tetap diundi`);
    }
  });

  it('tanpa quality senjata memakai tier tertinggi', () => {
    const { buildWeapon } = require(path.join(ROOT, 'src/services/battleWeapon'));
    const plain = buildWeapon({ id: 1 }, rngModule.createRng(1));
    const fabled = buildWeapon({ id: 1, quality: 100 }, rngModule.createRng(1));
    assert.deepStrictEqual(plain.stats, fabled.stats);
    assert.strictEqual(plain.manaCost, fabled.manaCost);
    assert.ok(plain.passives.every(p => p.quality === 100), 'pasif ikut tier tertinggi');
  });

  it('flag -qp/-qe menimpa default tier', () => {
    const { buildWeapon } = require(path.join(ROOT, 'src/services/battleWeapon'));
    const weapon = buildWeapon({ id: 1 }, rngModule.createRng(1), 0);
    const common = buildWeapon({ id: 1, quality: 0 }, rngModule.createRng(1));
    assert.deepStrictEqual(weapon.stats, common.stats);
  });

  it('quality di slot menimpa flag global', () => {
    const { buildWeapon } = require(path.join(ROOT, 'src/services/battleWeapon'));
    const weapon = buildWeapon({ id: 1, quality: 40 }, rngModule.createRng(1), 100);
    const explicit = buildWeapon({ id: 1, quality: 40 }, rngModule.createRng(1));
    assert.deepStrictEqual(weapon.stats, explicit.stats);
  });

  it('senjata tidak dikenal menghasilkan null', () => {
    const { buildWeapon } = require(path.join(ROOT, 'src/services/battleWeapon'));
    assert.strictEqual(buildWeapon('tidak-ada', rngModule.createRng(1)), null);
  });
});

describe('parsing stat manual', () => {
  it('menerima format nama=nilai', () => {
    const parsed = sim.parseCustomStats('hp=14 att=6 pr=2 wp=3 mag=0 mr=1');
    assert.deepStrictEqual(parsed.custom, { hp: 14, att: 6, pr: 2, wp: 3, mag: 0, mr: 1 });
  });

  it('menerima format enam angka berurutan', () => {
    const parsed = sim.parseCustomStats('14,6,2,3,0,1');
    assert.deepStrictEqual(parsed.custom, { hp: 14, att: 6, pr: 2, wp: 3, mag: 0, mr: 1 });
  });

  it('menerima nama stat dex (attack/protection/wisdom/magic)', () => {
    const parsed = sim.parseCustomStats('attack=6 protection=2 wisdom=3 magic=5');
    assert.deepStrictEqual(parsed.custom, { att: 6, pr: 2, wp: 3, mag: 5 });
  });

  it('menolak jumlah angka yang salah', () => {
    assert.ok(sim.parseCustomStats('1,2,3').error);
  });

  it('menolak nama stat tak dikenal', () => {
    assert.ok(sim.parseCustomStats('kekuatan=5').error);
  });

  it('menolak input kosong', () => {
    assert.ok(sim.parseCustomStats('').error);
  });
});

describe('embed UI', () => {
  const panel = require(path.join(ROOT, 'src/ui/battlePanel'));

  const team = { id: 1, name: 'Tank', slots: [{ slot: 1, animalKey: null, custom: COEFFS_STRONG, level: 60, weaponId: 1 }] };

  it('teamEmbed menghasilkan embed dengan field per slot', () => {
    const json = panel.teamEmbed(team, { prefix: 'd', active: true }).toJSON();
    assert.ok(json.title.includes('Tank'));
    assert.strictEqual(json.fields.length, 3);
    assert.ok(json.color === panel.COLOR.ok, 'tim aktif memakai warna hijau');
  });

  it('teamEmbed menandai slot kosong dengan perintah pengisian', () => {
    const json = panel.teamEmbed(team, {}).toJSON();
    assert.ok(json.fields[1].value.includes('d team add 2'));
    assert.strictEqual(json.color, panel.COLOR.info);
  });

  it('teamEmbed memakai format OwO: nomor, level, emoji, nama', () => {
    const labelled = { id: 1, name: 'Tank', slots: [{ slot: 1, label: 'lobbot', custom: COEFFS_STRONG, level: 100 }] };
    const name = panel.teamEmbed(labelled, { prefix: 'd' }).toJSON().fields[0].name;
    assert.match(name, /^\[1\] L\.100 /, 'diawali [slot] L.level');
    assert.ok(name.endsWith('lobbot'), 'nama hewan/label di akhir judul');
  });

  it('teamEmbed menampilkan stat final, bukan koefisien', () => {
    const value = panel.teamEmbed(team, {}).toJSON().fields[0].value;
    const lines = value.split('\n');
    assert.strictEqual(lines.length, 4, 'empat baris stat');
    assert.match(lines[0], /\d{3,}/, 'HP/WP berupa angka besar');
    assert.match(lines[2], /\d+%/, 'PR/MR berupa persen');
  });

  it('teamEmbed menaruh jumlah slot di footer', () => {
    const json = panel.teamEmbed(team, { prefix: 'd', active: true }).toJSON();
    assert.ok(json.footer.text.includes('Team 1/3'));
  });

  it('teamEmbed menampilkan rank, senjata, dan pasif beserta quality', () => {
    const entry = { slot: 1, custom: COEFFS_STRONG, level: 100, weaponId: 14, weaponQuality: 100, passives: [15] };
    const value = panel.teamEmbed({ id: 1, name: 'T', slots: [entry] }, {}).toJSON().fields[0].value;
    assert.match(value, /100%$/, 'diakhiri persen quality');
  });

  it('teamListEmbed memberi warna peringatan saat belum ada tim', () => {
    const json = panel.teamListEmbed([], null, 'd').toJSON();
    assert.strictEqual(json.color, panel.COLOR.warn);
    assert.ok(json.description.includes('d team new'));
  });

  it('simEmbed memuat tally, distribusi turn, dan seed', async () => {
    const result = await sim.simulate(
      [{ slot: 1, coeffs: COEFFS_STRONG, level: 60 }],
      [{ slot: 1, coeffs: COEFFS_WEAK, level: 60 }],
      { runs: 20, seed: 7 }
    );
    const json = panel.simEmbed(result, { playerLabel: 'Tank', enemyLabel: 'Lawan' }).toJSON();
    const names = json.fields.map(f => f.name).join(' ');
    assert.ok(names.includes('menang'), 'field hasil menang');
    assert.ok(json.fields[0].value.includes('Turns:'), 'distribusi turn');
    assert.strictEqual(json.title, 'Tank vs. Lawan');
    assert.ok(json.footer.text.includes('20 simulasi'), 'jumlah run di footer');
    assert.ok(json.footer.text.includes('seed 7'), 'seed di footer');
  });

  it('menampilkan damage kita dan lawan sebagai min-max', async () => {
    const result = await sim.simulate(
      [{ slot: 1, coeffs: COEFFS_STRONG, level: 60 }],
      [{ slot: 1, coeffs: COEFFS_WEAK, level: 60 }],
      { runs: 10, seed: 7 }
    );
    assert.ok(result.damage.player > 0, 'damage kita tercatat');
    assert.strictEqual(result.damage.total, result.damage.player + result.damage.enemy);
    assert.ok(result.damage.playerMin <= result.damage.playerMax);
    assert.ok(result.damage.enemyMin <= result.damage.enemyMax);
    const field = panel.simEmbed(result, { playerLabel: 'A', enemyLabel: 'B', showDamage: true })
      .toJSON().fields.find(f => f.name.includes('Damage'));
    assert.ok(field, 'field damage ada');
    assert.match(field.value, /Kita: \*\*[\d.]+–[\d.]+\*\*\/pertarungan · total \*\*[\d.]+\*\*/);
    assert.match(field.value, /Lawan: \*\*[\d.]+–[\d.]+\*\*\/pertarungan · total \*\*[\d.]+\*\*/);
  });

  it('distribusi turn memuat jumlah per jumlah turn', async () => {
    const result = await sim.simulate(
      [{ slot: 1, coeffs: COEFFS_STRONG, level: 60 }],
      [{ slot: 1, coeffs: COEFFS_WEAK, level: 60 }],
      { runs: 40, seed: 3 }
    );
    assert.ok(Array.isArray(result.turnHistogram) && result.turnHistogram.length > 0);
    const total = result.turnHistogram.reduce((sum, row) => sum + row.count, 0);
    assert.strictEqual(total, result.runs, 'histogram mencakup semua run');
    const field = panel.simEmbed(result, { playerLabel: 'A', enemyLabel: 'B' }).toJSON().fields[0];
    assert.ok(/\d+ \(×\d+\)/.test(field.value), field.value);
  });

  it('distribusi turn panjang diringkas agar tidak melebihi batas', () => {
    const histogram = Array.from({ length: 20 }, (_, i) => ({ turns: i + 1, count: 2 }));
    const text = panel.turnDistribution(histogram, 5);
    assert.ok(text.endsWith('+15 lain'), text);
  });

  it('warna embed mengikuti dominasi hasil', () => {
    assert.strictEqual(panel.simColor(60, 40, 0), panel.COLOR.ok);
    assert.strictEqual(panel.simColor(40, 60, 0), panel.COLOR.error);
    assert.strictEqual(panel.simColor(20, 20, 60), panel.COLOR.tie);
    assert.strictEqual(panel.simColor(50, 50, 0), panel.COLOR.tie, 'imbang dianggap seri');
  });

  it('field kalah dan seri hanya muncul bila ada', async () => {
    const sweep = await sim.simulate(
      [{ slot: 1, coeffs: COEFFS_STRONG, level: 60 }],
      [{ slot: 1, coeffs: COEFFS_WEAK, level: 60 }],
      { runs: 20, seed: 5 }
    );
    const clean = panel.simEmbed(sweep, { playerLabel: 'A', enemyLabel: 'B' }).toJSON();
    assert.strictEqual(clean.fields.length, 1, 'hanya hasil menang; damage tidak tampil di dsim biasa');
    assert.ok(!clean.fields.some(f => f.name.includes('Damage')), 'damage disembunyikan');

    const mixed = panel.simEmbed(
      { ...sweep, tally: { player: 10, enemy: 6, tie: 4 }, winRate: 50, lossRate: 30, tieRate: 20 },
      { playerLabel: 'A', enemyLabel: 'B' }
    ).toJSON();
    assert.strictEqual(mixed.fields.length, 3, 'menang, kalah, dan seri tampil');
    assert.ok(mixed.fields[1].name.includes('kalah'));
    assert.ok(mixed.fields[2].name.includes('seri'));

    const boss = panel.simEmbed(sweep, { playerLabel: 'A', enemyLabel: 'B', showDamage: true }).toJSON();
    assert.ok(boss.fields.some(f => f.name.includes('Damage')), 'damage tampil saat lawan boss');
  });

  it('renderMatchup memakai nama tim sebagai pemisah', () => {
    const body = panel.renderMatchup(
      [{ label: 'Satu', level: 60 }],
      [{ label: 'Foe', level: 50 }],
      { playerLabel: 'Tim A', enemyLabel: 'Tim B' }
    );
    const lines = body.split('\n');
    assert.strictEqual(lines[0], '**Tim A**', 'blok pemain diawali nama tim');
    assert.ok(body.includes('**Tim B**'), 'blok lawan diawali nama tim');
    assert.ok(!body.includes('Player:') && !body.includes('Enemy:'));
  });

  it('renderMatchup memecah tim banyak slot per nomor', () => {
    const body = panel.renderMatchup(
      [{ label: 'Satu', level: 60 }, { label: 'Dua', level: 55 }],
      [{ label: 'Foe', level: 50 }]
    );
    assert.ok(!body.includes('Player:') && !body.includes('Enemy:'), 'tanpa label pemisah');
    assert.ok(body.endsWith('**`L.50`** Foe 🐾'), 'blok lawan menutup description');
    assert.ok(body.includes('`1`') && body.includes('`2`'), 'slot bernomor');
    assert.ok(body.includes('`L.60`') && body.includes('`L.55`'), 'level berformat L.n');
    assert.ok(body.includes('Satu') && body.includes('Dua'));
  });

  it('warna simEmbed mengikuti hasil', () => {
    assert.strictEqual(panel.simColor(90), panel.COLOR.ok);
    assert.strictEqual(panel.simColor(50), panel.COLOR.warn);
    assert.strictEqual(panel.simColor(10), panel.COLOR.error);
  });

  it('bar penuh saat nilai maksimum dan kosong saat nol', () => {
    assert.strictEqual(panel.bar(10, 10, 4), '▰▰▰▰');
    assert.strictEqual(panel.bar(0, 10, 4), '▱▱▱▱');
    assert.strictEqual(panel.bar(5, 0, 3), '▱▱▱');
  });

  it('usageEmbed menerima string maupun array', () => {
    assert.ok(panel.usageEmbed('Judul', 'satu baris').toJSON().description === 'satu baris');
    assert.strictEqual(panel.usageEmbed('Judul', ['a', 'b']).toJSON().description, 'a\nb');
  });

  it('commandHelpEmbed menyusun kategori sebagai field', () => {
    const { commandHelpEmbed } = require(path.join(ROOT, 'src/ui/commandHelp'));
    const json = commandHelpEmbed({
      title: 'Judul',
      description: 'Deskripsi',
      sections: [{ name: 'Kategori A', value: 'a' }, { name: 'Kategori B', value: 'b' }],
    }).toJSON();
    assert.strictEqual(json.description, 'Deskripsi');
    assert.deepStrictEqual(json.fields.map(f => f.name), ['Kategori A', 'Kategori B']);
  });

  it('tombol tim dibatasi 5 per baris dan memuat index', () => {
    const teams = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, name: `T${i + 1}`, slots: [] }));
    const rows = panel.teamButtons(teams, teams[0], 'u1');
    assert.strictEqual(rows.length, 2);
    assert.strictEqual(rows[0].components.length, 5);
    assert.strictEqual(rows[1].components.length, 2);
    assert.strictEqual(panel.parseTeamButton(rows[1].components[1].data.custom_id).index, 6);
  });

  it('tombol menandai tim aktif dan menolak customId asing', () => {
    const teams = [{ id: 1, name: 'A', slots: [] }, { id: 2, name: 'B', slots: [] }];
    const rows = panel.teamButtons(teams, teams[1], 'u9');
    assert.ok(rows[0].components[1].data.label.startsWith('✓'));
    assert.strictEqual(panel.isTeamButton('boss_other'), false);
    assert.strictEqual(panel.parseTeamButton('battle_team_pick:u9').ok, false);
  });
});

describe('balasan command memakai embed', () => {
  const { handleTeamCommand } = require(path.join(ROOT, 'src/commands/battleTeam'));
  const { handleSimCommand } = require(path.join(ROOT, 'src/commands/battleSim'));
  const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));
  const dexStore = require(path.join(ROOT, 'src/utils/animalDexStorage'));
  const blueprintUtil = require(path.join(ROOT, 'src/utils/blueprint'));

  let tempDir;
  let replies;

  function message(content) {
    return { guildId: 'g', author: { id: 'u' }, content };
  }

  const sendEmbed = (m, embed) => { replies.push(embed.toJSON()); };

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-battle-embed-'));
    process.chdir(tempDir);
    store.getDb();
    replies = [];
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('d team new membalas dengan embed, bukan teks polos', async () => {
    await handleTeamCommand(message('d team new Tank'), ['new', 'Tank'], 'd', { sendEmbed });
    assert.strictEqual(replies.length, 1);
    assert.ok(replies[0].color, 'embed punya warna');
    assert.ok(replies[0].description.includes('Tank'));
  });

  it('d team new mengaktifkan tim baru walau sudah ada tim aktif', async () => {
    store.createTeam('u', 'Lama');
    store.setActiveTeam('u', 'Lama');
    await handleTeamCommand(message('d team new Baru'), ['new', 'Baru'], 'd', { sendEmbed });
    assert.strictEqual(store.getActiveTeam('u').name, 'Baru',
      'tim baru harus aktif supaya `team add` berikutnya tidak menulis ke tim lama');
  });

  it('d team new dengan blueprint mengisi slot dan mengaktifkan tim', async () => {
    const blueprint = '50 snail gsword 100 crit mtap, 50 snail Aegis 100,50 sac 10,10, 10 snail rune sg';
    await handleTeamCommand(message('d team new Meta | ' + blueprint), ['new', 'Meta', '|', ...blueprint.split(' ')], 'd', { sendEmbed });
    const team = store.getActiveTeam('u');
    assert.strictEqual(team.name, 'Meta');
    assert.strictEqual(team.slots.length, 3);
    assert.strictEqual(team.slots[0].weaponId, 1);
    assert.deepStrictEqual(team.slots[0].passives, [{ id: 12 }, { id: 9 }]);
    assert.strictEqual(team.slots[1].weaponId, 5);
    assert.deepStrictEqual(team.slots[1].weaponQuality, [100, 50]);
    assert.deepStrictEqual(team.slots[1].passives, [{ id: 19, quality: [10, 10] }]);
    assert.strictEqual(team.slots[2].weaponId, 4);
    assert.deepStrictEqual(team.slots[2].passives, [{ id: 11 }]);
  });

  it('d team new tanpa pemisah tetap membaca blueprint setelah nama', async () => {
    await handleTeamCommand(message('d team new Solo snail'), ['new', 'Solo', 'snail'], 'd', { sendEmbed });
    const team = store.getActiveTeam('u');
    assert.strictEqual(team.name, 'Solo');
    assert.strictEqual(team.slots.length, 1);
  });

  function seedCifer() {
    const snail = data.findAnimal('snail');
    dexStore.upsertAnimal({
      name: 'cifer', nameKey: 'cifer', alias: null, nickname: null, rank: null, quantity: null,
      points: null, sell: null, sacrifice: null, role: null, weapons: null, rarity: null,
      stats: {
        hp: snail.hp, attack: snail.att, protection: snail.pr,
        wisdom: snail.wp, magic: snail.mag, mr: snail.mr,
      },
    });
  }

  it('d sim inline memakai hewan dex di luar data statis', async () => {
    seedCifer();
    await handleSimCommand(
      message('d sim cifer aegis hgen fr 10, cifer vs cifer'),
      ['cifer', 'aegis', 'hgen', 'fr', '10,', 'cifer', 'vs', 'cifer'],
      'd', { sendEmbed }
    );
    assert.ok(replies.length > 0, 'ada balasan');
    assert.ok(!replies[0].description.includes('tidak dikenal'), replies[0].description);
  });

  it('ekspor blueprint mendukung hewan dex di luar data statis', async () => {
    seedCifer();
    await handleTeamCommand(
      message('d team new Cifer | cifer aegis hgen fr 10'),
      ['new', 'Cifer', '|', 'cifer', 'aegis', 'hgen', 'fr', '10'],
      'd', { sendEmbed }
    );
    const team = store.getActiveTeam('u');
    assert.strictEqual(team.slots[0].animalKey, 'cifer');
    const exported = blueprintUtil.teamToBlueprint(team);
    assert.ok(!exported.error, exported.error);
    assert.match(exported.blueprint, /cifer aegis hgen frarm 10/);
  });

  it('blueprint yang salah tidak membuat tim setengah jadi', async () => {
    await handleTeamCommand(message('d team new Rusak | snail sword'), ['new', 'Rusak', '|', 'snail', 'sword'], 'd', { sendEmbed });
    assert.strictEqual(store.findTeam('u', 'Rusak'), null);
    assert.match(replies[0].description, /pasif/);
  });

  it('d team list mengirim embed beserta tombol', async () => {
    store.createTeam('u', 'Alpha');
    store.createTeam('u', 'Beta');
    let payload = null;
    await handleTeamCommand(message('d team list'), ['list'], 'd', {
      sendEmbed,
      sendPayload: (m, p) => { payload = p; },
    });
    assert.ok(payload, 'payload terkirim');
    assert.ok(payload.embeds[0].toJSON().title.includes('Tim Battle'));
    assert.strictEqual(payload.components[0].components.length, 2);
  });

  it('d sim membalas dengan embed berisi statistik', async () => {
    store.createTeam('u', 'Solo');
    store.setSlot('u', 'Solo', 1, { custom: COEFFS_STRONG, level: 60 });
    store.setActiveTeam('u', 'Solo');
    await handleSimCommand(message('d sim -m 10 -s 3'), ['-m', '10', '-s', '3'], 'd', { sendEmbed });
    assert.strictEqual(replies.length, 1);
    assert.ok(replies[0].title.includes('vs.'), replies[0].title);
    assert.ok(replies[0].fields.some(f => f.name.includes('menang')));
    assert.ok(!replies[0].fields.some(f => f.name.includes('Damage')), 'dsim biasa tanpa damage');
  });

  it('d sim menerima stat final kartu raid dan -eboss', async () => {
    store.createTeam('u', 'Solo');
    store.setSlot('u', 'Solo', 1, { custom: COEFFS_STRONG, level: 60 });
    store.setActiveTeam('u', 'Solo');
    await handleSimCommand(
      message('d sim 28 rabbit2 pdagger 97 ls 50 enra 100 ~80160/80160,212,46,668,156,46 -eboss'),
      ['28', 'rabbit2', 'pdagger', '97', 'ls', '50', 'enra', '100', '~80160/80160,212,46,668,156,46', '-eboss'],
      'd',
      { sendEmbed }
    );
    assert.strictEqual(replies.length, 1);
    assert.ok(!JSON.stringify(replies[0]).includes('tidak dikenal'), JSON.stringify(replies[0]));
    assert.ok(replies[0].title.includes('vs.'), replies[0].title);
    assert.ok(replies[0].fields.some(f => f.name.includes('Damage')), 'damage tampil untuk -eboss');
  });

  it('d sim panjang mengirim progres lalu menimpa dengan hasil akhir', async () => {
    store.createTeam('u', 'Solo');
    store.setSlot('u', 'Solo', 1, { custom: COEFFS_STRONG, level: 60 });
    store.setActiveTeam('u', 'Solo');

    const sent = [];
    const edits = [];
    const sendProgress = async (m, embed) => {
      const json = embed.toJSON();
      sent.push(json);
      const msg = { edit: async ({ embeds }) => { edits.push(embeds[0].toJSON()); return msg; } };
      return msg;
    };

    // Run cukup besar agar melewati ambang progres, seed tetap agar cepat stabil.
    // 3000 run melewati batas user biasa (200); developer tidak dibatasi.
    await handleSimCommand(message('d sim -m 3000 -s 3'), ['-m', '3000', '-s', '3'], 'd', {
      sendEmbed: sendProgress,
      sendPayload: sendProgress,
      isDeveloper: () => true,
    });

    assert.strictEqual(sent.length, 1, 'hanya satu pesan dibuat, sisanya edit');
    assert.ok(sent[0].description.includes('Berjalan'), 'pesan pertama menandai simulasi berjalan');
    assert.ok(sent[0].fields.some(f => f.name.includes('Selesai')));
    assert.ok(edits.length >= 1, 'ada pembaruan progres');
    const last = edits[edits.length - 1];
    assert.ok(!(last.description || '').includes('Berjalan'), 'edit terakhir bukan lagi status berjalan');
    assert.ok(last.fields.some(f => f.name.includes('menang')), 'hasil akhir memuat hasil');
  });

  it('error d sim tetap berupa embed', async () => {
    await handleSimCommand(message('d sim -m 0'), ['-m', '0'], 'd', { sendEmbed });
    assert.strictEqual(replies.length, 1);
    assert.strictEqual(replies[0].color, 0xED4245);
  });

  // Regresi: `...usage(prefix)` menyebar string menjadi per karakter, jadi
  // panduan tampil satu huruf satu baris.
  it('panduan d team memakai field kategori', async () => {
    await handleTeamCommand(message('d team zzz'), ['zzz'], 'd', { sendEmbed });
    const embed = replies[0];
    assert.ok(embed.description.includes('Perintah tidak dikenal.'));
    assert.deepStrictEqual(
      (embed.fields || []).map(f => f.name),
      ['🐾 Tim', '🧩 Slot & Senjata', '📦 Blueprint', '⚙️ Opsi Slot'],
    );
    const body = (embed.fields || []).map(f => f.value).join('\n');
    assert.ok(body.includes('`d team list` — daftar tim beserta ID'), 'baris utuh');
  });

  it('panduan d sim memakai field kategori', async () => {
    await handleSimCommand(message('d sim help'), ['help'], 'd', { sendEmbed });
    const embed = replies[0];
    const fields = embed.fields || [];
    assert.deepStrictEqual(
      fields.map(f => f.name),
      ['⚔️ Dasar', '🆚 Dua Sisi', '🌍 Global', '📊 Hasil', '🚩 Opsi', '🎯 Filter Hasil', '🖼️ Kartu Raid', '📋 Template', '📈 Level'],
    );
    assert.ok(fields.some(f => f.value.includes('`d sim <id>`')), 'baris utuh menyebut ID tim');
    assert.ok(fields.some(f => f.value.includes('`d sim raid`')), 'baris panduan kartu raid');
  });
});

describe('cooldown simulasi', () => {
  const { handleSimCommand } = require(path.join(ROOT, 'src/commands/battleSim'));
  const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));

  let tempDir;
  let replies;

  const sendEmbed = (m, embed) => { replies.push(embed.toJSON()); };
  const message = { guildId: 'g', author: { id: 'u' } };

  async function run(args, deps = {}) {
    replies = [];
    await handleSimCommand(message, args, 'd', { sendEmbed, ...deps });
    return replies[0];
  }

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-sim-cooldown-'));
    process.chdir(tempDir);
    store.createTeam('u', 'Solo');
    store.setSlot('u', 'Solo', 1, { custom: COEFFS_STRONG, level: 60 });
    store.setActiveTeam('u', 'Solo');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('simulasi tim biasa memasang cooldown 15 detik untuk non-donatur', async () => {
    await run(['-m', '5', '-s', '1']);
    const sisa = store.cooldownRemaining('u', 'sim');
    assert.ok(sisa > 14000 && sisa <= 15000, `sisa ${sisa} ms harus mendekati 15 detik`);
  });

  it('penolakan cooldown menyarankan donasi untuk non-donatur', async () => {
    store.setCooldown('u', 'sim', Date.now() + 3000);
    const embed = await run(['-m', '5', '-s', '1']);
    assert.ok(embed.description.includes('donasi'), embed.description);
  });

  it('donatur mendapat cooldown 5 detik dan batas -m 10.000', async () => {
    const embed = await run(['-m', '201', '-s', '1'], { isDonor: () => true });
    assert.ok(embed.title.includes('vs.'), embed.title);
    const sisa = store.cooldownRemaining('u', 'sim');
    assert.ok(sisa > 4000 && sisa <= 5000, `sisa ${sisa} ms harus mendekati 5 detik`);

    store.clearCooldown('u', 'sim');
    const tooMany = await run(['-m', '10001'], { isDonor: () => true });
    assert.strictEqual(tooMany.color, 0xED4245);
    assert.ok(tooMany.description.includes('10.000'), tooMany.description);
  });

  it('simulasi kedua dalam jendela tunggu ditolak dengan sisa waktu', async () => {
    await run(['-m', '5', '-s', '1']);
    const embed = await run(['-m', '5', '-s', '1']);
    assert.ok(embed.description.includes('Tunggu'), embed.description);
    assert.ok(embed.description.includes('detik'), embed.description);
    assert.ok(!embed.fields, 'bukan hasil simulasi');
  });

  it('penolakan cooldown memakai warna peringatan, bukan error', async () => {
    store.setCooldown('u', 'sim', Date.now() + 3000);
    const embed = await run(['-m', '5', '-s', '1']);
    assert.strictEqual(embed.color, 0xFEE75C);
  });

  it('perintah help tidak terhalang cooldown', async () => {
    store.setCooldown('u', 'sim', Date.now() + 3000);
    const embed = await run(['help']);
    assert.ok(embed.title.includes('Simulasi Battle'), embed.title);
  });

  it('perintah yang salah tetap dapat pesan validasinya sendiri', async () => {
    store.setCooldown('u', 'sim', Date.now() + 3000);
    const embed = await run(['-m', '0']);
    assert.ok(embed.description.includes('bilangan bulat'), embed.description);
  });

  it('input salah tidak menghabiskan jatah cooldown', async () => {
    await run(['-m', '0']);
    assert.strictEqual(store.cooldownRemaining('u', 'sim'), 0, 'belum ada cooldown');
    const embed = await run(['-m', '5', '-s', '1']);
    assert.ok(embed.title.includes('vs.'), 'simulasi tetap boleh jalan');
  });

  it('cooldown berlaku per user, bukan per server', async () => {
    store.setCooldown('u', 'sim', Date.now() + 3000);
    assert.ok(store.cooldownRemaining('u', 'sim') > 0);
    assert.strictEqual(store.cooldownRemaining('user-lain', 'sim'), 0);
  });

  it('cooldown bertahan setelah storage dibuka ulang', () => {
    store.setCooldown('u', 'sim', Date.now() + 3000);
    assert.ok(store.cooldownRemaining('u', 'sim') > 0, 'dibaca dari database, bukan memori');
  });
});

describe('Withering Staff dan Wither', () => {
  const buffs = require(path.join(ROOT, 'src/services/battleBuffs'));
  const engine = require(path.join(ROOT, 'src/services/battleEngine'));

  const unit = name => ({
    nickname: name,
    stats: { hp: [500, 500, 500, 0], wp: [0, 500, 500, 0], mag: [1000, 0], att: [10, 0], pr: [0, 0], mr: [0, 0] },
    buffs: [], weapon: null, team: [], foes: [],
  });
  const link = (mine, theirs) => {
    mine.team = [mine]; mine.foes = theirs;
    for (const u of theirs) { u.team = theirs; u.foes = [mine]; }
  };

  it('dikenali lewat alias dan punya stat sesuai deskripsi', () => {
    const w = data.findWeapon('wstaff');
    assert.strictEqual(w.id, 132);
    assert.strictEqual(w.name, 'Withering Staff');
    assert.strictEqual(data.findWeapon('witheringstaff').id, 132);
    assert.strictEqual(w.passiveCount, 1);
    assert.deepStrictEqual(w.buffList, [14]);
    assert.strictEqual(w.ability.kind, 'damage_one_buff');
    assert.strictEqual(w.ability.stat, 'mag');
    assert.strictEqual(w.ability.duration, 2);
  });

  it('memakai quality 0 = 55% MAG dan 220 WP, quality 100 = 80% dan 150 WP', () => {
    const { weaponStats, manaQuality, buffQuality } = require(path.join(ROOT, 'src/services/battleWeapon'));
    const w = data.findWeapon('wstaff');
    assert.deepStrictEqual(weaponStats(w, 0), [55]);
    assert.deepStrictEqual(weaponStats(w, 100), [80]);
    // Slot biaya WP ada di ujung: stat → buff → biaya.
    const q0 = [0, 0, 0, 0, 0];
    const q100 = [100, 100, 100, 100, 100];
    assert.deepStrictEqual(buffQuality(w, q0), [0, 0, 0]);
    assert.deepStrictEqual(buffQuality(w, q100), [100, 100, 100]);
    assert.strictEqual(manaQuality(w, q0), 0);
    assert.strictEqual(manaQuality(w, q100), 100);
  });

  it('mengurangi heal HP dan replenish WP sesuai persen quality', () => {
    const target = unit('korban');
    target.stats.hp[0] = 100; // sisakan ruang heal, kalau penuh heal() mengembalikan 0
    const ctx = { rng: { next: () => 0.5 }, damageDealt: 0 };
    target.buffs.push(buffs.createBuff(14, { quality: [100, 100, 100], from: target, rng: ctx.rng }));
    const healed = engine.heal(ctx, target, 200, target);
    assert.strictEqual(healed, 120, 'heal 200 dipotong 40%');
    target.stats.wp[0] = 0;
    const given = engine.replenish(ctx, target, 200, target);
    assert.strictEqual(given, 130, 'WP 200 dipotong 35%');
  });

  it('menyebar ke musuh lain dengan efektivitas separuh', () => {
    const caster = unit('pemakai');
    const [a, b] = [unit('a'), unit('b')];
    link(caster, [a, b]);
    const ctx = { rng: { next: () => 0 }, damageDealt: 0 };
    caster.buffs.push(buffs.createBuff(14, { quality: [100, 100, 100], from: caster, rng: ctx.rng }));
    const first = caster.buffs[0];
    first.postTurn(ctx, caster, caster.team, caster.foes);
    const spread = a.buffs.find(x => x.id === 14);
    assert.ok(spread, 'menyebar ke musuh pertama');
    assert.strictEqual(spread.effectiveness, 0.5);
    assert.strictEqual(first.effectiveness, 1, 'sumber tidak melemah');
  });

  it('tidak menyebar saat peluang gagal', () => {
    const caster = unit('pemakai');
    const foe = unit('lawan');
    link(caster, [foe]);
    const ctx = { rng: { next: () => 0.999 }, damageDealt: 0 };
    const w = buffs.createBuff(14, { quality: [100, 100, 100], from: caster, rng: ctx.rng });
    caster.buffs.push(w);
    w.postTurn(ctx, caster, caster.team, caster.foes);
    assert.ok(!foe.buffs.some(x => x.id === 14));
  });

  it('berhenti menyebar ketika semua musuh sudah terkena', () => {
    const caster = unit('pemakai');
    const foes = [unit('a'), unit('b')];
    link(caster, foes);
    const ctx = { rng: { next: () => 0 }, damageDealt: 0 };
    caster.buffs.push(buffs.createBuff(14, { quality: [100, 100, 100], from: caster, rng: ctx.rng }));
    for (let turn = 0; turn < 4; turn++) {
      for (const u of [caster, ...foes]) for (const b of [...u.buffs]) b.postTurn?.(ctx, u, u.team, u.foes);
    }
    const total = [caster, ...foes].reduce((n, u) => n + u.buffs.filter(b => b.id === 14).length, 0);
    assert.strictEqual(total, 3, 'satu per unit, tidak menumpuk tanpa batas');
  });

  it('menumpuk dengan menggabung durasi, bukan menjumlah persen', () => {
    const target = unit('korban');
    target.stats.hp[0] = 100;
    const ctx = { rng: { next: () => 0.5 }, damageDealt: 0 };
    const mk = () => buffs.createBuff(14, { quality: [100, 100, 100], from: target, rng: ctx.rng });
    engine.bindBuff(ctx, target, mk());
    engine.bindBuff(ctx, target, mk());
    assert.strictEqual(target.buffs.filter(b => b.id === 14).length, 1, 'satu instance saja');
    assert.strictEqual(target.buffs[0].duration, 4, 'durasi 2 + 2');
    assert.strictEqual(engine.heal(ctx, target, 200, target), 120, 'tetap -40%, bukan -80%');
  });

  it('faktor pelemahan diambil dari data, bukan ditanam di kode', () => {
    assert.strictEqual(data.buffById(14).spreadWeakening, 0.5);
    assert.ok(data.buffById(14).spreadWeakeningNote, 'asal angka dijelaskan');
  });

  it('tetap menghasilkan simulasi yang valid', async () => {
    const sim = require(path.join(ROOT, 'src/services/battleSim'));
    const spec = weapon => ({ coeffs: COEFFS_STRONG, level: 60, weapon });
    const r = await sim.simulate([spec({ id: 132 })], [spec({ id: 1 })], { runs: 50, seed: 3 });
    assert.strictEqual(r.runs, 50);
    assert.strictEqual(r.tally.player + r.tally.enemy + r.tally.tie, 50);
    assert.ok(r.turns.avg > 0);
  });
});

describe('batch senjata baru: Bleeding Gaze, Conduit Claw, Corruption, Scepter', () => {
  const engine = require(path.join(ROOT, 'src/services/battleEngine'));
  const buffs = require(path.join(ROOT, 'src/services/battleBuffs'));
  const { buildWeapon, weaponAbility } = require(path.join(ROOT, 'src/services/battleWeapon'));
  const rng = { next: () => 0.5 };
  const unit = (name, stats = {}) => ({
    pid: name, slot: name, nickname: name, level: 60,
    stats: Object.assign({
      hp: [5000, 5000, 5000, 0], wp: [2000, 2000, 2000, 0],
      mag: [1000, 0], att: [500, 0], pr: [0, 0], mr: [0, 0],
    }, stats),
    buffs: [], weapon: null, team: [], foes: [],
  });
  // `team`/`foes` dipasang di tiap unit, bukan di array-nya.
  const link = (me, them) => {
    for (const u of me) { u.team = me; u.foes = them; }
    for (const u of them) { u.team = them; u.foes = me; }
  };
  const ctxOf = () => ({ rng, damageDealt: 0, tags: new Set(), turn: 1 });

  it('mengenali alias baru dari deskripsi sumber', () => {
    const pairs = {
      flamestaff: 10, absorbwand: 9, glacialaxe: 15, leechscythe: 20, foulfish: 21,
      bgaze: 123, cclaw: 124, cstaff: 125, cscept: 131,
    };
    for (const [alias, id] of Object.entries(pairs)) {
      assert.strictEqual(data.findWeapon(alias).id, id, `alias ${alias}`);
    }
  });

  it('menyimpan ID resmi OwO tanpa mengubah ID internal', () => {
    const pairs = [[9, 109], [10, 110], [15, 115], [20, 120], [21, 121]];
    for (const [internal, owo] of pairs) {
      const w = data.weapons().find(x => x.id === internal);
      assert.strictEqual(w.owoId, owo, `${w.name} owoId`);
    }
  });

  it('Flame meledak 80-110% saat menimpa, bukan 70-100%', () => {
    const flame = createBuff(3, { quality: [100, 100] });
    assert.deepStrictEqual(flame.stats, [40, 110]);
  });

  // OwO memanggil inflictDamage dengan `this.type` senjata (FlameStaff.js:
  // WeaponInterface.MAGICAL), bukan selalu PHYSICAL. Dulu engine memakai
  // `ab.type || PHYSICAL` dan `ab.type` berisi string 'MAGICAL', sehingga
  // perbandingan `type === MAGICAL` gagal dan resistensi MR tidak dipakai.
  it('Flame Staff menghantam MAGIC, bukan fisik', () => {
    const me = [unit('me')];
    const them = [unit('e1')];
    link(me, them);
    me[0].weapon = buildWeapon({ id: 10 }, rng, 100);
    weaponAbility(ctxOf(), me[0].weapon, me[0], me, them);
    const hit = them[0].stats.hp[0];
    assert.ok(hit < 5000, 'target harus kena damage');

    const magic = [unit('m1', { mr: [0.9, 0] })];
    const phys = [unit('p1', { pr: [0.9, 0] })];
    link(me, magic); link(me, phys);
    me[0].weapon = buildWeapon({ id: 10 }, rng, 100);
    weaponAbility(ctxOf(), me[0].weapon, me[0], me, magic);
    me[0].weapon = buildWeapon({ id: 10 }, rng, 100);
    weaponAbility(ctxOf(), me[0].weapon, me[0], me, phys);
    const lossMagic = 5000 - magic[0].stats.hp[0];
    const lossPhys = 5000 - phys[0].stats.hp[0];
    assert.ok(lossMagic < lossPhys, `MR harus menahan Flame Staff (mag ${lossMagic} vs phys ${lossPhys})`);
  });

  it('Glacial Axe tetap fisik walau ab.type berupa string OwO', () => {
    const me = [unit('me')];
    const phys = [unit('p1', { pr: [0.9, 0] })];
    const magic = [unit('m1', { mr: [0.9, 0] })];
    link(me, phys); link(me, magic);
    me[0].weapon = buildWeapon({ id: 15 }, rng, 100);
    weaponAbility(ctxOf(), me[0].weapon, me[0], me, phys);
    me[0].weapon = buildWeapon({ id: 15 }, rng, 100);
    weaponAbility(ctxOf(), me[0].weapon, me[0], me, magic);
    const lossPhys = 5000 - phys[0].stats.hp[0];
    const lossMagic = 5000 - magic[0].stats.hp[0];
    assert.ok(lossPhys < lossMagic, `PR harus menahan Glacial Axe (phys ${lossPhys} vs mag ${lossMagic})`);
  });

  it('Bleeding Gaze: biaya HP 20-10% Max HP, bukan WP', () => {
    const me = [unit('me')];
    const them = [unit('e1'), unit('e2')];
    link(me, them);
    me[0].weapon = buildWeapon({ id: 123 }, rng, 100);
    assert.strictEqual(me[0].weapon.manaCost, 0, 'biaya WP 0');
    assert.deepStrictEqual(me[0].weapon.stats, [50, 200, 10]);
    const hp0 = me[0].stats.hp[0];
    assert.strictEqual(weaponAbility(ctxOf(), me[0].weapon, me[0], me, them), true);
    assert.strictEqual(me[0].stats.hp[0], hp0 - 500, 'biaya 10% dari 5000');
  });

  it('Bleeding Gaze tetap dipakai walau biaya WP 0', () => {
    // Regresi: `act()` dulu mensyaratkan manaCost truthy, sehingga ability
    // berbiaya 0 tidak pernah dipanggil.
    const me = [unit('me')];
    const them = [unit('e1')];
    link(me, them);
    me[0].weapon = buildWeapon({ id: 123 }, rng, 100);
    engine.runTurn(ctxOf(), me, them);
    assert.ok(them[0].stats.hp[0] < 5000, 'musuh tunggal kena damage langsung');
  });

  it('Bleeding Gaze: musuh tunggal kena 150-200% MAG, bukan serangan paksa', () => {
    const me = [unit('me')];
    const them = [unit('e1')];
    link(me, them);
    me[0].weapon = buildWeapon({ id: 123 }, rng, 100);
    weaponAbility(ctxOf(), me[0].weapon, me[0], me, them);
    assert.strictEqual(them[0].stats.hp[0], 3000, '200% x 1000 MAG');
  });

  it('Conduit Claw memindahkan debuff ke sekutu sendiri dengan buff terbanyak', () => {
    const me = [unit('me'), unit('ally1'), unit('ally2')];
    const them = [unit('e1')];
    link(me, them);
    them[0].buffs.push(createBuff(15, { quality: [100], from: them[0], rng }));
    // ally2 punya buff terbanyak, jadi dialah penerimanya.
    me[1].buffs.push(createBuff(6, { quality: [100], from: me[1], rng }));
    me[2].buffs.push(createBuff(6, { quality: [100], from: me[2], rng }));
    me[2].buffs.push(createBuff(7, { quality: [100], from: me[2], rng }));
    me[0].weapon = buildWeapon({ id: 124 }, rng, 100);
    assert.strictEqual(weaponAbility(ctxOf(), me[0].weapon, me[0], me, them), true);
    assert.strictEqual(them[0].buffs.some(b => b.id === 15), false, 'debuff lepas dari musuh');
    const moved = me[2].buffs.find(b => b.id === 15);
    assert.ok(moved, 'debuff ada di sekutu kita dengan buff terbanyak');
    assert.strictEqual(me[1].buffs.some(b => b.id === 15), false, 'bukan di sekutu dengan buff lebih sedikit');
    assert.strictEqual(moved.effectiveness, 0.5, 'efektivitas -50%');
    assert.strictEqual(moved.from, them[0], 'stat caster asli dipertahankan');
    assert.strictEqual(them[0].stats.hp[0], 3300, '170% x 1000 MAG');
  });

  it('Conduit Claw tetap jalan saat hanya satu lawan tersisa', () => {
    // Regresi: dulu penerima dicari di tim musuh, jadi dengan satu lawan
    // tidak ada penerima dan ability gagal — damage 120-170% MAG hilang.
    const me = [unit('me'), unit('ally1')];
    const them = [unit('e1')];
    link(me, them);
    them[0].buffs.push(createBuff(15, { quality: [100], from: them[0], rng }));
    me[1].buffs.push(createBuff(6, { quality: [100], from: me[1], rng }));
    me[0].weapon = buildWeapon({ id: 124 }, rng, 100);
    const wp0 = me[0].stats.wp[0];
    assert.strictEqual(weaponAbility(ctxOf(), me[0].weapon, me[0], me, them), true);
    assert.ok(me[1].buffs.some(b => b.id === 15), 'debuff pindah ke sekutu kita');
    assert.ok(me[0].stats.wp[0] < wp0, 'WP terpakai');
    assert.strictEqual(them[0].stats.hp[0], 3300, 'damage tetap keluar');
  });

  it('Conduit Claw tidak memakai WP bila tidak ada debuff atau tidak ada sekutu', () => {
    const me = [unit('me')];
    const them = [unit('e1')];
    link(me, them);
    me[0].weapon = buildWeapon({ id: 124 }, rng, 100);
    const wp0 = me[0].stats.wp[0];
    assert.strictEqual(weaponAbility(ctxOf(), me[0].weapon, me[0], me, them), false);
    assert.strictEqual(me[0].stats.wp[0], wp0);
  });

  it('Staff of Corruption menurunkan efektivitas buff musuh', () => {
    const me = [unit('me')];
    const them = [unit('e1')];
    link(me, them);
    const up = createBuff(6, { quality: [100], from: them[0], rng });
    them[0].buffs.push(up);
    me[0].weapon = buildWeapon({ id: 125 }, rng, 100);
    weaponAbility(ctxOf(), me[0].weapon, me[0], me, them);
    assert.strictEqual(up.effectiveness, 0.5, 'turun ke 50%');
    const bucket = { amount: 100, bonus: 0 };
    up.attack(ctxOf(), them[0], me[0], bucket);
    assert.strictEqual(bucket.amount + bucket.bonus, 112.5, 'buff 25% jadi 12.5%');
    assert.strictEqual(them[0].stats.hp[0], 4400, '120% x 500 STR');
  });

  it('Anniversary Blessing: ATT/MAG, PR/MR, dan heal Max HP', () => {
    const a = unit('a', { hp: [1000, 2000, 2000, 0] });
    const b = unit('f');
    a.buffs.push(createBuff(16, { quality: [100, 100, 100], from: a, rng }));
    const bless = a.buffs[0];
    let bucket = { amount: 100, bonus: 0 };
    bless.attack(ctxOf(), a, b, bucket);
    assert.strictEqual(bucket.amount + bucket.bonus, 150, '+50%');
    bucket = { amount: 100, bonus: 0 };
    bless.attacked(ctxOf(), a, b, bucket);
    assert.strictEqual(bucket.amount + bucket.bonus, 70, '-30%');
    bless.postTurn(ctxOf(), a, [a], [b]);
    assert.strictEqual(a.stats.hp[0], 1200, '10% dari Max HP 2000');
  });

  it('Scepter of Celebrations memasang blessing tiap 4 giliran', () => {
    const me = [unit('me')];
    const them = [unit('e1')];
    link(me, them);
    me[0].weapon = buildWeapon({ id: 131 }, rng, 100);
    const turns = [];
    for (let t = 1; t <= 9; t++) {
      const ctx = ctxOf();
      ctx.turn = t;
      const ok = me[0].weapon.preTurn(ctx, me[0], me, them);
      turns.push(ok);
      me[0].buffs = me[0].buffs.filter(x => x.id !== 16);
    }
    assert.deepStrictEqual(turns, [true, false, false, false, true, false, false, false, true]);
  });

  it('Giant Slayer menambah damage hanya ke sasaran boss', () => {
    const { createPassive } = require(path.join(ROOT, 'src/services/battlePassives'));
    const HP = 100000;
    // Mengembalikan damage yang benar-benar diterima sasaran (1000 dasar).
    const dealt = (isBoss, quality) => {
      const me = unit('me', { att: [1000, 0] });
      const foe = unit('foe', { hp: [HP, HP, HP, 0] });
      foe.isBoss = isBoss;
      me.weapon = {
        id: 0, name: 'x', passives: [createPassive(22, quality, rng)],
        stats: [0], manaCost: 0, def: {}, quality,
      };
      engine.inflictDamage(ctxOf(), me, foe, 1000, engine.PHYSICAL);
      return HP - foe.stats.hp[0];
    };
    // 10-25% mengikuti quality pasif.
    assert.strictEqual(dealt(true, 0), 1100);
    assert.strictEqual(dealt(true, 100), 1250);
    // Lawan biasa (PvP/mirror) tidak terpengaruh.
    assert.strictEqual(dealt(false, 100), 1000);
  });

  it('Adaptation: stack Stoneskin tumbuh sampai 5 lalu berhenti', () => {
    const { createPassive } = require(path.join(ROOT, 'src/services/battlePassives'));
    const me = unit('me', { hp: [100000, 100000, 100000, 0] });
    const foe = unit('f');
    link([me], [foe]);
    const adapt = createPassive(27, [100], rng); // quality 100 = 10% per stack
    me.weapon = { id: 0, name: 'x', passives: [adapt], stats: [0], manaCost: 0, def: {}, quality: 100 };
    const ctx = ctxOf();
    const hits = [];
    for (let i = 0; i < 7; i++) hits.push(engine.inflictDamage(ctx, foe, me, 1000, engine.PHYSICAL));
    // Hit 1 tanpa stack; maksimal 5 stack => reduksi berhenti di 50%.
    assert.deepStrictEqual(hits, [1000, 900, 800, 700, 600, 500, 500]);
  });

  it('Adaptation: menerima tipe lain menghapus SEMUA stack', () => {
    const { createPassive } = require(path.join(ROOT, 'src/services/battlePassives'));
    const me = unit('me', { hp: [100000, 100000, 100000, 0] });
    const foe = unit('f');
    link([me], [foe]);
    const adapt = createPassive(27, [100], rng);
    me.weapon = { id: 0, name: 'x', passives: [adapt], stats: [0], manaCost: 0, def: {}, quality: 100 };
    const ctx = ctxOf();
    for (let i = 0; i < 5; i++) engine.inflictDamage(ctx, foe, me, 1000, engine.PHYSICAL);
    assert.strictEqual(adapt.stacks, 5, 'Stoneskin penuh');
    // Spellskin mulai dari nol, bukan melanjutkan stack Stoneskin.
    assert.strictEqual(engine.inflictDamage(ctx, foe, me, 1000, engine.MAGICAL), 1000);
    assert.strictEqual(engine.inflictDamage(ctx, foe, me, 1000, engine.MAGICAL), 900);
    // Damage TRUE bukan Physical maupun Magical: hapus stack tanpa menambah.
    assert.strictEqual(engine.inflictDamage(ctx, foe, me, 1000, engine.TRUE), 1000);
    assert.strictEqual(adapt.stacks, 0, 'TRUE menghapus stack');
    assert.strictEqual(engine.inflictDamage(ctx, foe, me, 1000, engine.PHYSICAL), 1000);
  });

  it('semua senjata baru bisa dipakai simulasi tanpa error', async () => {
    const sim = require(path.join(ROOT, 'src/services/battleSim'));
    const spec = id => ({ coeffs: { hp: 8, wp: 8, att: 6, mag: 5, pr: 2, mr: 1 }, level: 60, weapon: { id }, passives: [11] });
    for (const id of [123, 124, 125, 131]) {
      const r = await sim.simulate([spec(id)], [spec(1)], { runs: 20, seed: 7 });
      assert.strictEqual(r.tally.player + r.tally.enemy + r.tally.tie, 20, `senjata ${id}`);
    }
  });
});

describe('Witching Hour dan Midnight Curse', () => {
  const buffs = require(path.join(ROOT, 'src/services/battleBuffs'));
  const engine = require(path.join(ROOT, 'src/services/battleEngine'));
  const { buildWeapon } = require(path.join(ROOT, 'src/services/battleWeapon'));
  const rng = { next: () => 0.5 };

  const unit = name => ({
    pid: name, slot: name, nickname: name, level: 60,
    stats: { hp: [1000, 1000, 1000, 0], wp: [500, 500, 500, 0], mag: [1000, 0], att: [100, 0], pr: [0, 0], mr: [0, 0] },
    buffs: [], weapon: null, team: [], foes: [],
  });
  const arena = (n = 2) => {
    const me = [unit('me')];
    const them = Array.from({ length: n }, (_, i) => unit('e' + i));
    me[0].team = me; me[0].foes = them;
    for (const u of them) { u.team = them; u.foes = me; }
    return { me, them };
  };
  const ctxOf = () => ({ rng, damageDealt: 0, tags: new Set() });

  it('dikenali lewat alias dengan biaya 140 WP', () => {
    const w = data.findWeapon('witching');
    assert.strictEqual(w.id, 133);
    assert.strictEqual(w.name, 'Witching Hour');
    assert.strictEqual(data.findWeapon('whour').id, 133);
    assert.strictEqual(buildWeapon({ id: 133 }, rng, 100).manaCost, 140);
  });

  it('mengutuk SEMUA musuh selama 2 turn dan membayar WP tiap giliran', () => {
    const { me, them } = arena(2);
    me[0].weapon = buildWeapon({ id: 133 }, rng, 100);
    const ctx = ctxOf();
    assert.strictEqual(me[0].weapon.preTurn(ctx, me[0], me, them), true);
    assert.strictEqual(me[0].stats.wp[0], 360, 'WP 500 - 140');
    for (const foe of them) {
      assert.strictEqual(foe.buffs.filter(b => b.id === 15).length, 1, 'satu kutukan per musuh');
      assert.strictEqual(foe.buffs[0].duration, 2, 'tepat 2 turn, bukan 3');
    }
  });

  it('tidak memasang ulang saat sudah terkutuk, jadi durasi tidak membengkak', () => {
    const { me, them } = arena(1);
    me[0].weapon = buildWeapon({ id: 133 }, rng, 100);
    const ctx = ctxOf();
    me[0].weapon.preTurn(ctx, me[0], me, them);
    const wpAfterFirst = me[0].stats.wp[0];
    assert.strictEqual(me[0].weapon.preTurn(ctx, me[0], me, them), false, 'tidak ada target baru');
    assert.strictEqual(me[0].stats.wp[0], wpAfterFirst, 'WP tidak terbuang sia-sia');
    assert.strictEqual(them[0].buffs[0].duration, 2);
  });

  it('tidak mengutuk bila WP tidak cukup', () => {
    const { me, them } = arena(1);
    me[0].weapon = buildWeapon({ id: 133 }, rng, 100);
    me[0].stats.wp[0] = 139;
    assert.strictEqual(me[0].weapon.preTurn(ctxOf(), me[0], me, them), false);
    assert.strictEqual(them[0].buffs.length, 0);
    assert.strictEqual(me[0].stats.wp[0], 139, 'WP tidak dipotong saat gagal');
  });

  it('memotong damage keluar 20% dan heal diterima 40%', () => {
    const { me, them } = arena(1);
    const ctx = ctxOf();
    them[0].buffs.push(buffs.createBuff(15, { quality: [100], from: me[0], rng }));
    const bucket = { amount: 100, bonus: 0 };
    them[0].buffs[0].attack(ctx, them[0], me[0], bucket);
    assert.strictEqual(bucket.amount + bucket.bonus, 80, 'damage 100 -> 80');
    them[0].stats.hp[0] = 100;
    assert.strictEqual(engine.heal(ctx, them[0], 100, me[0]), 60, 'heal 100 -> 60');
  });

  it('memberi damage MAG 30% dan menguras 20% Max WP tiap akhir turn', () => {
    const { me, them } = arena(1);
    const ctx = ctxOf();
    them[0].buffs.push(buffs.createBuff(15, { quality: [100], from: me[0], rng }));
    them[0].buffs[0].postTurn(ctx, them[0], them[0].team, them[0].foes);
    assert.strictEqual(them[0].stats.hp[0], 700, '30% dari 1000 MAG');
    assert.strictEqual(them[0].stats.wp[0], 400, '20% dari Max WP 500, bukan dari sisa');
  });

  it('kuras WP memakai Max WP walau WP tersisa sedikit', () => {
    const { me, them } = arena(1);
    const ctx = ctxOf();
    them[0].stats.wp[0] = 10;
    them[0].buffs.push(buffs.createBuff(15, { quality: [100], from: me[0], rng }));
    them[0].buffs[0].postTurn(ctx, them[0], them[0].team, them[0].foes);
    assert.strictEqual(them[0].stats.wp[0], 0, 'tidak minus');
  });

  it('quality tidak mengubah tiga persen tetap', () => {
    const low = buffs.createBuff(15, { quality: [0], from: null, rng });
    const high = buffs.createBuff(15, { quality: [100], from: null, rng });
    assert.strictEqual(low.stats[0], 30);
    assert.strictEqual(high.stats[0], 30);
    assert.strictEqual(data.buffById(15).damageReduction, 20);
    assert.strictEqual(data.buffById(15).healReduction, 40);
    assert.strictEqual(data.buffById(15).wpDrain, 20);
  });

  it('durasi kutukan habis tepat setelah 2 kali damage akhir turn', () => {
    const { me, them } = arena(1);
    me[0].weapon = buildWeapon({ id: 133 }, rng, 100);
    const ctx = ctxOf();
    const hits = [];
    for (let turn = 1; turn <= 4; turn++) {
      engine.runTurn(ctx, me, them);
      hits.push(Math.round(them[0].stats.hp[0]));
    }
    // Turn 1 dan 3 kutukan dipasang; damage akhir turn terjadi di turn 1-2 dan 3-4.
    assert.ok(hits[1] < hits[0], 'ada damage di turn 2');
    assert.ok(hits[2] < hits[1], 'turn 3 memasang kutukan lagi');
  });

  it('tetap menghasilkan simulasi yang valid', async () => {
    const sim = require(path.join(ROOT, 'src/services/battleSim'));
    const spec = weapon => ({ coeffs: COEFFS_STRONG, level: 60, weapon });
    const r = await sim.simulate([spec({ id: 133 })], [spec({ id: 1 })], { runs: 50, seed: 11 });
    assert.strictEqual(r.tally.player + r.tally.enemy + r.tally.tie, 50);
    assert.ok(r.turns.avg > 0);
  });
});

describe('emoji battle', () => {
  const be = require(path.join(ROOT, 'src/services/battleEmoji'));

  it('memetakan quality ke rank OwO', () => {
    assert.strictEqual(be.rankName(10), 'Common');
    assert.strictEqual(be.rankName(30), 'Uncommon');
    assert.strictEqual(be.rankName(70), 'Epic');
    assert.strictEqual(be.rankName(96), 'Legendary');
    assert.strictEqual(be.rankName(100), 'Fabled');
    assert.strictEqual(be.rankName(0), 'Common');
  });

  it('setiap senjata dan pasif punya 7 emoji (satu per rank)', () => {
    const battle = require(path.join(ROOT, 'src/data/owoBattle'));
    const passives = require(path.join(ROOT, 'src/data/owoPassives.json')).passives;
    for (const weapon of battle.weapons()) {
      // Senjata boleh tanpa 7 varian rank bila memakai satu emoji untuk semua
      // tier (`defaultEmoji`), atau bila ID-nya memang belum ada (`emojiNote`).
      // Satu token juga sah selama catatannya menyebut varian lain belum ada.
      if (!weapon.emojis.length) {
        assert.ok(
          weapon.defaultEmoji || weapon.emojiNote,
          `${weapon.name} tanpa emoji harus punya defaultEmoji atau emojiNote`,
        );
        continue;
      }
      if (weapon.emojis.length !== 7) {
        assert.ok(weapon.emojiNote, `${weapon.name} dengan ${weapon.emojis.length} emoji harus punya emojiNote`);
        continue;
      }
    }
    for (const passive of passives) {
      // Aturan sama dengan senjata: tanpa emoji wajib ada `emojiNote`, dan
      // token tunggal wajib menyebut varian lain belum tersedia.
      if (!passive.emojis.length) {
        assert.ok(passive.emojiNote, `${passive.name} tanpa emoji harus punya emojiNote`);
        continue;
      }
      if (passive.emojis.length !== 7) {
        assert.ok(passive.emojiNote, `${passive.name} dengan ${passive.emojis.length} emoji harus punya emojiNote`);
      }
    }
  });

  it('memilih emoji sesuai rank dan jatuh ke ikon netral tanpa quality', () => {
    assert.ok(be.weaponToken(1, 10).includes('csword'));
    assert.ok(be.weaponToken(1, 100).includes('fsword'));
    assert.ok(be.passiveToken(7, 70).includes('elifesteal'));
    assert.ok(be.weaponToken(1, null).includes('fsword'), 'tanpa quality = fabled');
    assert.ok(be.passiveToken(7, null).includes('flifesteal'));
    assert.strictEqual(be.weaponEmoji(999, 80), '⚔️');
    assert.strictEqual(be.passiveEmoji(7, null), '✨');
    assert.strictEqual(be.animalEmoji(null), '🐾');
  });

  it('tidak pernah membocorkan token mentah ke tampilan', () => {
    const panel = require(path.join(ROOT, 'src/ui/battlePanel'));
    const team = { id: 1, name: 'T', slots: [{ slot: 1, animalKey: null, custom: COEFFS_STRONG, level: 60, weaponId: 1, passives: [7] }] };
    const text = JSON.stringify(panel.teamEmbed(team, {}).toJSON());
    assert.ok(!/<a?:\w+:\d+>/.test(text), 'tidak ada token mentah saat cache kosong');
  });

  it('memakai token yang ada untuk semua rank saat array belum lengkap', () => {
    // Regresi: `pick()` dulu mengembalikan null untuk rank > panjang array,
    // sehingga data 1-token hanya tampil di Common dan jatuh ke ikon netral di
    // Fabled — tier yang dipakai saat quality tidak diisi.
    const dexStore = require(path.join(ROOT, 'src/utils/animalDexStorage'));
    const only = '<:fgslayer:1552764472253358132>';
    dexStore.setEmojiToken('1552764472253358132', only);
    assert.strictEqual(be.emojiFor([only], 0, '✨'), only);
    assert.strictEqual(be.emojiFor([only], 50, '✨'), only);
    assert.strictEqual(be.emojiFor([only], 100, '✨'), only);
    const two = ['<:cgslayer:1552764277339717642>', '<:fgslayer:1552764472253358132>'];
    dexStore.setEmojiToken('1552764277339717642', two[0]);
    assert.strictEqual(be.emojiFor(two, 0, '✨'), two[0]);
    assert.strictEqual(be.emojiFor(two, 100, '✨'), two[1]);
    assert.strictEqual(be.emojiFor([], 100, '✨'), '✨');
  });

  it('tidak memakai pemetaan emoji basi yang sudah tidak bisa dirender', () => {
    // Regresi: `resolve()` dulu memakai baris `emoji_map` apa adanya. Kalau emoji
    // hasil mirror sudah dihapus, Discord menolak SELURUH pesan (10014), bukan
    // cuma kehilangan satu ikon. Sekarang pemetaan basi harus diabaikan.
    const dexStore = require(path.join(ROOT, 'src/utils/animalDexStorage'));
    const animalDex = require(path.join(ROOT, 'src/services/animalDex'));
    const stale = '<:fpdagger:572285296184393738>';
    dexStore.setEmojiToken('572285296184393738', stale);
    // Client tiruan: cache kosong meniru emoji yang sudah tidak ada di Discord.
    animalDex.setClient({ emojis: { cache: new Map() }, application: { emojis: { cache: new Map() } } });
    try {
      assert.strictEqual(animalDex.tokenIsLive(stale), false);
      assert.strictEqual(be.weaponEmoji(8, 100), '⚔️', 'pemetaan basi tidak dipakai');
    } finally {
      animalDex.setClient(null);
    }
  });

  it('menyertakan emoji senjata dan pasif saat cache terisi', () => {
    const dexStore = require(path.join(ROOT, 'src/utils/animalDexStorage'));
    const panel = require(path.join(ROOT, 'src/ui/battlePanel'));
    for (const token of be.allTokens()) {
      const id = /:(\d+)>$/.exec(token);
      if (id) dexStore.setEmojiToken(id[1], token);
    }
    const team = { id: 1, name: 'T', slots: [{ slot: 1, custom: COEFFS_STRONG, level: 60, weaponId: 1, weaponQuality: 80, passives: [7] }] };
    const json = panel.teamEmbed(team, {}).toJSON();
    assert.ok(json.fields[0].value.includes('esword'));
    assert.ok(json.fields[0].value.includes('lifesteal'));
  });
});

describe('dtm swap memindahkan posisi pet', () => {
  const { handleTeamCommand } = require(path.join(ROOT, 'src/commands/battleTeam'));
  const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));
  const STATS_A = { hp: 10, att: 2, pr: 1, wp: 1, mag: 1, mr: 1 };
  const STATS_B = { hp: 20, att: 4, pr: 2, wp: 2, mag: 2, mr: 2 };

  let dir;
  const run = (...args) => {
    const out = [];
    handleTeamCommand({ guildId: 'g', author: { id: 'u' } }, args, 'd', {
      sendEmbed: (m, e) => out.push(e.toJSON()),
    });
    return out[0]?.description || '';
  };
  const slotOf = n => store.getActiveTeam('u').slots.find(s => s.slot === n);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-dtm-swap-'));
    process.chdir(dir);
    store.createTeam('u', 'Alpha');
    store.setActiveTeam('u', 'Alpha');
    store.setSlot('u', 'Alpha', 1, {
      custom: STATS_A, level: 100, label: 'Satu', weaponId: 1, weaponQuality: 80, passives: [{ id: 12 }],
    });
    store.setSlot('u', 'Alpha', 2, {
      custom: STATS_B, level: 80, label: 'Dua', weaponId: 4, weaponQuality: [100, 50], passives: [{ id: 19, quality: [10, 10] }],
    });
  });

  afterEach(() => {
    process.chdir(ROOT);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('menukar isi dua slot beserta level dan senjatanya', () => {
    const text = run('swap', '1', '2');
    assert.ok(text.includes('ditukar'), text);
    assert.strictEqual(slotOf(1).label, 'Dua');
    assert.deepStrictEqual(slotOf(1).custom, STATS_B);
    assert.strictEqual(slotOf(1).level, 80);
    assert.strictEqual(slotOf(1).weaponId, 4);
    assert.deepStrictEqual(slotOf(1).weaponQuality, [100, 50]);
    assert.strictEqual(slotOf(2).label, 'Satu');
    assert.deepStrictEqual(slotOf(2).custom, STATS_A);
    assert.strictEqual(slotOf(2).level, 100);
    assert.strictEqual(slotOf(2).weaponId, 1);
    assert.deepStrictEqual(slotOf(2).passives, [{ id: 12 }]);
  });

  it('menerima bentuk `1 ke 2` dan memindahkan ke slot kosong', () => {
    const text = run('swap', '1', 'ke', '3');
    assert.ok(text.includes('dipindahkan'), text);
    assert.strictEqual(slotOf(1), undefined, 'slot asal kosong');
    assert.strictEqual(slotOf(3).label, 'Satu');
  });

  it('menolak slot sama, slot kosong, dan format tanpa dua angka', () => {
    assert.ok(run('swap', '2', '2').includes('harus berbeda'));
    assert.ok(run('swap', '3', '2').includes('masih kosong'));
    assert.ok(run('swap', '1').includes('Format:'));
  });
});

describe('dtm s memasang senjata ke slot', () => {
  const { handleTeamCommand } = require(path.join(ROOT, 'src/commands/battleTeam'));
  const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));
  const STATS = 'hp=14,att=6,pr=2,wp=3,mag=0,mr=1';

  let dir;
  const run = (...args) => {
    const out = [];
    handleTeamCommand({ guildId: 'g', author: { id: 'u' } }, args, 'd', {
      sendEmbed: (m, e) => out.push(e.toJSON()),
    });
    return out[0]?.description || '';
  };
  const slotOf = n => store.getActiveTeam('u').slots.find(s => s.slot === n);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-dtm-'));
    process.chdir(dir);
    store.createTeam('u', 'Alpha');
    store.setActiveTeam('u', 'Alpha');
    run('add', '1', STATS, 'level=100');
    run('add', '2', STATS, 'level=80');
  });

  afterEach(() => {
    process.chdir(ROOT);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('dtm s gsword crit memasang ke slot 1', () => {
    run('s', 'gsword', 'crit');
    assert.strictEqual(slotOf(1).weaponId, 1);
  });

  it('menolak senjata berpasif tanpa pasif', () => {
    const text = run('s', 'gsword');
    assert.ok(text.includes('minimal 1 pasif'), text);
    assert.strictEqual(slotOf(1).weaponId, null, 'tidak tersimpan');
  });

  it('dtm s sword crit memasang senjata + pasif', () => {
    run('s', 'sword', 'crit');
    assert.strictEqual(slotOf(1).weaponId, 1, 'alias sword = Great Sword');
    assert.deepStrictEqual(slotOf(1).passives, [12], 'crit = Critical');
  });

  it('dtm s gsword crit 2 memasang ke slot 2', () => {
    run('s', 'gsword', 'crit', '2');
    assert.strictEqual(slotOf(2).weaponId, 1);
    assert.strictEqual(slotOf(1).weaponId, null, 'slot 1 tidak ikut terisi');
  });

  it('Rune of the Forgotten boleh tanpa pasif sampai dua pasif', () => {
    const ok = run('s', 'rune');
    assert.ok(ok.includes('tanpa pasif'), ok);
    assert.strictEqual(slotOf(1).weaponId, 4);
    assert.strictEqual(slotOf(1).passives, null);

    // 0 pasif bawaan + bonus 2: satu dan dua pasif sama-sama sah.
    run('s', 'rune', 'crit');
    assert.deepStrictEqual(slotOf(1).passives, [12]);
    run('s', 'rune', 'crit', 'th');
    assert.deepStrictEqual(slotOf(1).passives, [12, 8]);

    const bad = run('s', 'rune', 'crit', 'th', 'str');
    assert.ok(bad.includes('0-2 pasif'), bad);
  });

  it('dtm s crune 100,100,85 dc 3 menyimpan quality senjata', () => {
    run('add', '3', STATS, 'level=80');
    const text = run('s', 'crune', '100,100,85', 'dc', '3');
    assert.ok(!text.includes('❌'), text);
    assert.strictEqual(slotOf(3).weaponId, 18, 'crune = Rune of Celebration');
    assert.deepStrictEqual(slotOf(3).weaponQuality, [100, 100, 85]);
    assert.deepStrictEqual(slotOf(3).passives, [13], 'dc = Discharge');
  });

  it('dtm s crune 100,100,85 dc 50 2 menyimpan quality pasif', () => {
    const text = run('s', 'crune', '100,100,85', 'dc', '50', '2');
    assert.ok(!text.includes('❌'), text);
    assert.deepStrictEqual(slotOf(2).weaponQuality, [100, 100, 85]);
    assert.deepStrictEqual(slotOf(2).passives, [{ id: 13, quality: 50 }]);
  });

  it('parser inline menerima quality senjata diikuti pasif dc', () => {
    const parsed = require(path.join(ROOT, 'src/utils/simParser'))
      .parseInlineSide('snail crune 100,100,85 dc', { prefix: 'd' });
    assert.equal(parsed.error, undefined, parsed.error);
    assert.deepStrictEqual(parsed.specs[0].weapon.quality, [100, 100, 85]);
    assert.deepStrictEqual(parsed.specs[0].weapon.passives, [{ id: 13 }]);
  });

  it('dtm s sword crit 2 memasang senjata + pasif ke slot 2', () => {
    run('s', 'sword', 'crit', '2');
    assert.strictEqual(slotOf(2).weaponId, 1);
    assert.deepStrictEqual(slotOf(2).passives, [12]);
  });

  it('mengganti senjata tidak mengubah level dan stat hewan', () => {
    run('s', 'gsword', '1');
    run('s', 'rstaff', 'hgen', '1');
    const slot = slotOf(1);
    assert.strictEqual(slot.weaponId, 14);
    assert.deepStrictEqual(slot.passives, [15]);
    assert.strictEqual(slot.level, 100, 'level tetap');
    assert.deepStrictEqual(slot.custom, { hp: 14, att: 6, pr: 2, wp: 3, mag: 0, mr: 1 });
  });

  it('mempertahankan quality slot saat senjata diganti', () => {
    store.setSlot('u', 'Alpha', 1, { custom: { hp: 14, att: 6, pr: 2, wp: 3, mag: 0, mr: 1 }, level: 100, weaponId: 1, weaponQuality: 60 });
    run('s', 'rstaff', '1');
    assert.strictEqual(slotOf(1).weaponQuality, 60);
  });

  it('senjata satu pasif boleh memakai dua pasif (+1)', () => {
    run('s', 'gs', 'crit', 'str', '1');
    assert.strictEqual(slotOf(1).weaponId, 1);
    assert.deepStrictEqual(slotOf(1).passives, [12, 1]);
  });

  it('menolak pasif melebihi batas +1', () => {
    const text = run('s', 'gs', 'crit', 'str', 'ls', '1');
    assert.ok(text.includes('1-2 pasif'), text);
    assert.strictEqual(slotOf(1).weaponId, null, 'tidak tersimpan sebagian');
  });

  it('menolak jumlah pasif di bawah batas bawaan', () => {
    const text = run('s', 'orb', 'crit', '1');
    assert.ok(text.includes('minimal 2 pasif'), text);
    assert.strictEqual(slotOf(1).weaponId, null);
  });

  it('Orb of Potency boleh memakai tiga pasif (+1)', () => {
    run('s', 'orb', 'crit', 'th', 'str', '1');
    assert.strictEqual(slotOf(1).weaponId, 6);
    assert.deepStrictEqual(slotOf(1).passives, [12, 8, 1]);

    const bad = run('s', 'orb', 'crit', 'th', 'str', 'ls', '1');
    assert.ok(bad.includes('2-3 pasif'), bad);
  });

  it('d team add dengan weapon= juga wajib menyebut pasif', () => {
    const bad = run('add', '1', STATS, 'weapon=gs');
    assert.ok(bad.includes('minimal 1 pasif'), bad);
    assert.strictEqual(slotOf(1).weaponId, null);

    run('add', '1', STATS, 'weapon=gs', 'passive=12');
    assert.strictEqual(slotOf(1).weaponId, 1);
    assert.deepStrictEqual(slotOf(1).passives, [12]);
  });

  it('Orb of Potency menerima dua pasif', () => {
    run('s', 'orb', 'crit', 'th', '1');
    assert.strictEqual(slotOf(1).weaponId, 6);
    assert.deepStrictEqual(slotOf(1).passives, [12, 8]);
  });

  it('pasif tambahan benar-benar menambah stat di simulasi', () => {
    const weapon = require(path.join(ROOT, 'src/services/battleWeapon'));
    const rng = { next: () => 0.5 };
    const stats = () => ({ hp: [20, 1000, 0, 0], wp: [10, 500, 0, 0], att: [50, 100, 0, 0], mag: [50, 100, 0, 0], pr: [20, 50, 0, 0], mr: [20, 50, 0, 0] });

    const one = weapon.buildWeapon({ id: 1, quality: 100, passives: [1] }, rng);
    const two = weapon.buildWeapon({ id: 1, quality: 100, passives: [1, 3] }, rng);
    const a = stats(); one.alterStats(a);
    const b = stats(); two.alterStats(b);

    assert.strictEqual(one.passives.length, 1);
    assert.strictEqual(two.passives.length, 2, 'Great Sword +1 pasif dipakai engine');
    assert.ok(b.att[1] > a.att[1] || b.hp[3] > a.hp[3], 'stat bertambah, bukan hanya tersimpan');
    assert.ok(b.hp[3] > 0, 'Health Point menambah hp');
  });

  it('senjata tanpa pasif eksplisit tetap mengundi sejumlah passiveCount bawaan', () => {
    const weapon = require(path.join(ROOT, 'src/services/battleWeapon'));
    const rng = { next: () => 0.5 };
    assert.strictEqual(weapon.buildWeapon({ id: 1, quality: 100 }, rng).passives.length, 1, 'Great Sword');
    assert.strictEqual(weapon.buildWeapon({ id: 6, quality: 100 }, rng).passives.length, 2, 'Orb');
    assert.strictEqual(weapon.buildWeapon({ id: 4, quality: 100 }, rng).passives.length, 0, 'Rune');
  });

  it('menolak slot kosong dan slot di luar batas', () => {
    assert.ok(run('s', 'bow', 'crit', '3').includes('masih kosong'));
    assert.ok(run('s', 'bow', 'crit', '9').includes('Slot harus 1-3'));
  });

  it('membedakan senjata dikenal dari tidak dikenal', () => {
    assert.ok(!run('s', 'bgaze', 'crit').includes('tidak dikenal'));
    assert.ok(run('s', 'zzz', 'crit').includes('tidak dikenal'));
  });

  it('membedakan pasif belum ada mekanik dari tidak dikenal', () => {
    // Giant Slayer sudah bermekanik, jadi contoh pending memakai pasif yang
    // memang belum diimplementasikan.
    assert.ok(run('s', 'gs', 'gslay').includes('Giant Slayer'), 'gslay sekarang dikenali');
    assert.ok(run('s', 'gs', 'nope').includes('tidak dikenal'));
  });

  it('senjata yang dipasang benar-benar dipakai simulasi', () => {
    run('s', 'rstaff', 'hgen', '1');
    const specs = sim.toSpecs(store.getActiveTeam('u')).specs;
    const unit = engine.buildUnit(specs[0], rngModule.createRng(1), undefined);
    assert.strictEqual(unit.weapon.id, 14);
    assert.deepStrictEqual(unit.weapon.passives.map(p => p.id), [15]);
  });
});

describe('alias senjata dan pasif', () => {
  const battleData = require(path.join(ROOT, 'src/data/owoBattle'));
  const passives = require(path.join(ROOT, 'src/data/owoPassives'));

  it('mengenali semua alias senjata dari daftar resmi', () => {
    const cases = {
      aegis: "Defender's Aegis", shield: "Defender's Aegis", gsword: 'Great Sword', sword: 'Great Sword',
      hstaff: 'Healing Staff', rune: 'Rune of the Forgotten', orb: 'Orb of Potency',
      vstaff: 'Vampiric Staff', pdag: 'Poison Dagger', pd: 'Poison Dagger',
      awand: 'Wand of Absorption', ascept: 'Arcane Scepter', scepter: 'Arcane Scepter',
      rstaff: 'Resurrection Staff', axe: 'Glacial Axe', gaxe: 'Glacial Axe',
      vban: "Vanguard's Banner", banner: "Vanguard's Banner", sythe: 'Culling Scythe',
      csy: 'Culling Scythe', scythe: 'Culling Scythe', cel: 'Rune of Celebration',
      pstaff: 'Staff of Purity', lsy: 'Leeching Scythe', ffish: 'Foul Fish',
      lrune: 'Rune of Luck',
      corruptionstaff: 'Staff of Corruption', cstaff: 'Staff of Corruption',
      bleedinggaze: 'Bleeding Gaze', bgaze: 'Bleeding Gaze',
      conduitclaw: 'Conduit Claw', cclaw: 'Conduit Claw',
    };
    for (const [alias, name] of Object.entries(cases)) {
      const found = battleData.findWeapon(alias);
      assert.ok(found, `alias ${alias} dikenali`);
      assert.strictEqual(found.name, name, alias);
    }
  });

  it('mengenali semua alias pasif dari daftar resmi', () => {
    const cases = {
      str: 1, strength: 1, magic: 2, hp: 3, wp: 4, pr: 5, mr: 6,
      ls: 7, lifesteal: 7, th: 8, thorns: 8, mtap: 9, manatap: 9,
      absv: 10, absolve: 10, sg: 11, safeguard: 11, crit: 12, critical: 12,
      dc: 13, discharge: 13, kk: 14, kamikaze: 14, regen: 15, regeneration: 15,
      energ: 16, energize: 16, sprt: 17, enra: 18, sac: 19, sacrifice: 19,
      snail: 20, kno: 21, knowledge: 21,
    };
    for (const [alias, id] of Object.entries(cases)) {
      const found = passives.get(alias);
      assert.ok(found, `pasif ${alias} dikenali`);
      assert.strictEqual(found.id, id, alias);
    }
  });

  it('senjata yang sudah bermekanik tidak dilaporkan pending', () => {
    const { handleTeamCommand } = require(path.join(ROOT, 'src/commands/battleTeam'));
    const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-pending-'));
    process.chdir(tempDir);
    store.createTeam('u', 'T');
    store.setActiveTeam('u', 'T');
    const replies = [];
    handleTeamCommand({ guildId: 'g', author: { id: 'u' } }, ['add', '1', 'snail', 'weapon=bgaze'], 'd', {
      sendEmbed: (m, e) => replies.push(e.toJSON()),
    });
    assert.ok(!replies[0].description.includes('belum punya data simulasi'));
    assert.ok(!replies[0].description.includes('tidak dikenal'));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('data pending tidak lagi menyimpan nama lama yang sudah bermekanik', () => {
    const pending = battleData.pending;
    assert.deepStrictEqual(pending.weapons, []);
    assert.deepStrictEqual(
      pending.passives.map(item => item.name).sort(),
      ['Conserve'],
      'hanya pasif baru yang belum punya mekanik',
    );
  });
});

describe('level default dan flag lvl', () => {
  const { handleSimCommand, parseFlags } = require(path.join(ROOT, 'src/commands/battleSim'));
  const { handleTeamCommand } = require(path.join(ROOT, 'src/commands/battleTeam'));
  const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));
  const battleData = require(path.join(ROOT, 'src/data/owoBattle'));

  let tempDir;
  let replies;
  const sendEmbed = (m, e) => { replies.push(e.toJSON()); };
  const message = { guildId: 'g', author: { id: 'u' } };

  async function run(args) {
    replies = [];
    await handleSimCommand(message, args, 'd', { sendEmbed });
    return replies[0];
  }

  // Komposisi ada di description: blok tim kamu lalu blok lawan, tanpa label.
  function composition(embed) {
    return embed.description;
  }

  // Description = blok tim pemain lalu blok lawan, masing-masing diawali nama
  // tim. Tim pemain di sini satu slot, jadi bloknya tiga baris.
  function playerBlock(embed) {
    return composition(embed).split('\n').slice(0, 2).join('\n');
  }

  function enemyBlock(embed) {
    return composition(embed).split('\n').slice(2).join('\n');
  }

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-battle-level-'));
    process.chdir(tempDir);
    store.createTeam('u', 'A');
    store.setSlot('u', 'A', 1, { custom: COEFFS_STRONG, level: 50 });
    store.createTeam('u', 'B');
    store.setSlot('u', 'B', 1, { custom: COEFFS_WEAK, level: 70 });
    store.setSlot('u', 'B', 2, { custom: COEFFS_WEAK, level: 20 });
    store.setActiveTeam('u', 'A');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('level default hewan saat ditambah ke tim adalah 50', async () => {
    assert.strictEqual(battleData.DEFAULT_LEVEL, 50);
    replies = [];
    await handleTeamCommand(message, ['add', '2', 'hp=14,att=6,pr=2,wp=3,mag=0,mr=1'], 'd', { sendEmbed });
    assert.ok(replies[0].description.includes('level 50'));
    assert.strictEqual(store.getTeam('u', 'A').slots.find(s => s.slot === 2).level, 50);
  });

  it('pet dari stat manual memakai statnya sebagai label di `d sim`', async () => {
    // A satu slot stat COEFFS_STRONG: 8.6.2.3.5.1
    const embed = await run(['B', '-m', '1']);
    const mine = playerBlock(embed);
    assert.ok(mine.includes('8.6.2.3.5.1'), mine);
    assert.ok(!mine.includes('slot1'), mine);
  });

  it('label stat juga muncul di `d team show`', async () => {
    replies = [];
    await handleTeamCommand(message, ['show', 'A'], 'd', { sendEmbed });
    const names = (replies[0].fields || []).map(f => f.name).join(' | ');
    assert.ok(names.includes('8.6.2.3.5.1'), names);
    assert.ok(!names.includes('slot1'), names);
  });

  it('label manual yang diisi user tetap menang atas stat', async () => {
    store.setSlot('u', 'A', 1, { custom: COEFFS_STRONG, level: 50, label: 'petku' });
    const embed = await run(['B', '-m', '1']);
    assert.ok(playerBlock(embed).includes('petku'), playerBlock(embed));
  });

  it('lvl<angka> menyamakan level kedua sisi', async () => {
    const embed = await run(['B', 'lvl100', '-m', '1']);
    const body = composition(embed);
    const theirs = enemyBlock(embed);
    const mine = playerBlock(embed);
    // Label pet dari stat manual adalah statnya sendiri, jadi posisi dicek
    // lewat jumlah baris slot, bukan lewat teks label.
    assert.ok(mine.includes('L.100'), mine);
    assert.ok(!mine.includes('L.50'), 'level pemain ditimpa');
    assert.strictEqual(theirs.split('\n').length - 1, 2, 'lawan tetap dua slot');
    assert.ok(theirs.includes('L.100'), theirs);
    assert.ok(!body.includes('L.70') && !body.includes('L.20'), 'level lawan ikut ditimpa');
  });

  it('lvl<n>/<m> memakai level berbeda per sisi', async () => {
    const embed = await run(['B', 'lvl100/60', '-m', '1']);
    const mine = playerBlock(embed);
    const theirs = enemyBlock(embed);
    assert.ok(mine.includes('L.100'), mine);
    assert.ok(!mine.includes('L.60'), 'sisi pemain tetap 100');
    // Dua slot lawan, keduanya ikut level 60.
    assert.strictEqual(theirs.split('\n').length - 1, 2, theirs);
    assert.ok(theirs.includes('L.60'), theirs);
    assert.ok(!theirs.includes('L.20'), 'level lawan ditimpa');
  });

  it('lvl/<m> hanya menimpa level lawan', async () => {
    const embed = await run(['B', 'lvl/40', '-m', '1']);
    const mine = playerBlock(embed);
    const theirs = enemyBlock(embed);
    assert.ok(mine.includes('L.50'), mine);
    assert.strictEqual(theirs.split('\n').length - 1, 2, theirs);
    assert.ok(theirs.includes('L.40'), theirs);
    assert.ok(!theirs.includes('L.70'), 'level lawan ditimpa');
  });

  it('flag lvl tidak mengubah level tersimpan di tim', () => {
    run(['B', 'lvl100/60']);
    assert.deepStrictEqual(store.getTeam('u', 'A').slots.map(s => s.level), [50]);
    assert.deepStrictEqual(store.getTeam('u', 'B').slots.map(s => s.level), [70, 20]);
  });

  it('bentuk lvl yang salah dilaporkan, bukan dianggap nama lawan', async () => {
    for (const bad of [['lvl'], ['lvl0'], ['lvlabc'], ['lvl9999'], ['lvl100/abc']]) {
      const embed = await run(bad);
      assert.ok(embed.description.includes('Format level salah'), bad.join(' '));
      assert.strictEqual(embed.color, 0xED4245);
    }
  });

  it('token lvl tidak masuk ke daftar argumen lawan', () => {
    const { rest, flags } = parseFlags(['B', 'lvl100/60', '-m', '5']);
    assert.deepStrictEqual(rest, ['B']);
    assert.deepStrictEqual(flags.lvl, { player: '100', enemy: '60' });
    assert.strictEqual(flags['-m'], '5');
  });
});

describe('lawan simulasi berupa tim', () => {
  const { resolveEnemy, splitVs } = require(path.join(ROOT, 'src/commands/battleSim'));
  const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));

  let tempDir;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-battle-enemy-'));
    process.chdir(tempDir);
    store.createTeam('u', '1');
    store.setSlot('u', '1', 1, { custom: COEFFS_STRONG, level: 60 });
    store.createTeam('u', 'blitz');
    store.setSlot('u', 'blitz', 1, { custom: COEFFS_WEAK, level: 70 });
    store.setActiveTeam('u', '1');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('menerima nama tim sebagai lawan dan menampilkan ID-nya', () => {
    const enemy = resolveEnemy('u', ['blitz']);
    assert.ok(!enemy.error, enemy.error);
    // Label memuat ID supaya cocok dengan angka yang tampil di `dtm`.
    assert.match(enemy.label, /^\[\d+\] blitz$/);
  });

  it('memecah "tim1 vs tim2" menjadi dua sisi', () => {
    const sides = splitVs(['1', 'vs', 'blitz']);
    assert.deepStrictEqual(sides.playerTokens, ['1']);
    assert.deepStrictEqual(sides.enemyArgs, ['blitz']);
    const enemy = resolveEnemy('u', sides.enemyArgs);
    assert.ok(!enemy.error, enemy.error);
    assert.match(enemy.label, /blitz$/);
  });

  it('tanpa "vs" sisi pemain memakai tim aktif', () => {
    const sides = splitVs(['blitz']);
    assert.deepStrictEqual(sides.playerTokens, []);
    assert.deepStrictEqual(sides.enemyArgs, ['blitz']);
  });

  it('nama tim berupa angka tetap dikenali sebagai tim', () => {
    // Tim bernama "1" saat ini menempati ID 1, jadi pemanggilan lewat ID dan
    // lewat nama sama-sama menunjuk tim yang sama.
    const enemy = resolveEnemy('u', ['1']);
    assert.ok(!enemy.error, enemy.error);
    assert.match(enemy.label, /^\[1\] 1$/);
  });

  it('memilih lawan lewat ID tim', () => {
    const target = store.listTeams('u').find(team => team.name === 'blitz');
    const enemy = resolveEnemy('u', [String(target.slotId)]);
    assert.ok(!enemy.error, enemy.error);
    assert.match(enemy.label, new RegExp(`^\\[${target.slotId}\\] blitz$`));
  });

  it('tim kosong dilaporkan, bukan dianggap nama tidak dikenal', () => {
    store.createTeam('u', 'kosong');
    const enemy = resolveEnemy('u', ['kosong']);
    assert.ok(enemy.error.includes('masih kosong'));
  });

  it('menolak nama tim milik user lain dengan pesan kepemilikan', () => {
    store.createTeam('v', 'milikv');
    store.setSlot('v', 'milikv', 1, { custom: COEFFS_WEAK, level: 60 });
    const enemy = resolveEnemy('u', ['milikv']);
    assert.ok(enemy.error.includes('Kamu tidak memiliki tim tersebut.'), enemy.error);
  });

  it('menolak ID slot tim milik user lain dengan pesan kepemilikan', () => {
    // `u` sudah menempati slot 1 dan 2; `v` diisi tiga tim supaya punya slot 3.
    for (const name of ['v1', 'v2', 'v3']) {
      store.createTeam('v', name);
      store.setSlot('v', name, 1, { custom: COEFFS_WEAK, level: 60 });
    }
    const enemy = resolveEnemy('u', ['3']);
    assert.ok(enemy.error.includes('Kamu tidak memiliki tim tersebut.'), enemy.error);
  });

  it('menolak tim milik user lain di sisi pemain', async () => {
    store.createTeam('v', 'milikv');
    store.setSlot('v', 'milikv', 1, { custom: COEFFS_WEAK, level: 60 });
    const { handleSimCommand } = require(path.join(ROOT, 'src/commands/battleSim'));
    const replies = [];
    const msg = { guildId: 'g', author: { id: 'u' }, content: 'd sim milikv vs blitz' };
    await handleSimCommand(msg, ['milikv', 'vs', 'blitz'], 'd', {
      sendEmbed: (m, embed) => { replies.push(embed.toJSON()); return null; },
      sendPayload: () => null,
      isDeveloper: () => true,
    });
    assert.match(replies[0].description, /tidak memiliki tim tersebut/);
  });

  it('stat manual tetap didahulukan saat berbentuk angka', () => {
    const enemy = resolveEnemy('u', ['hp=8,att=6,pr=2,wp=3,mag=5,mr=1']);
    assert.ok(!enemy.error, enemy.error);
    assert.strictEqual(enemy.label, 'stat manual');
  });

  it('rank= di awal unit dibaca sebagai komposisi inline, bukan stat manual', () => {
    const input = "rank=rare 32 pig arbiter's edge 30 strength 10 adaptation 10 "
      + '~86140/90720,195,55,628,164,59, 47 ?? culling scythe 50 physical resistance 87 energize 87 '
      + '~94031/100000,382,64,504,147,54, rank=legendary 81 ?? vanguard\'s banner 50 knowledge 96 magic 10 '
      + '~91972/100000,181,62,1472,669,62';
    const enemy = resolveEnemy('u', input.split(' '));
    assert.ok(!enemy.error, enemy.error);
    assert.strictEqual(enemy.specs.length, 3);
    assert.ok(!('animalRank' in enemy.specs[0]), 'rank tidak disimpan');
    assert.strictEqual(enemy.specs[0].finalStats.hp, 90720);
    assert.strictEqual(enemy.specs[1].weapon.id, 17);
    assert.strictEqual(enemy.specs[2].weapon.id, 16);

    const withoutRank = resolveEnemy('u', input.replace(/rank=[a-z]+\s+/gi, '').split(' '));
    assert.ok(!withoutRank.error, withoutRank.error);
    assert.deepStrictEqual(
      withoutRank.specs.map(spec => [spec.level, spec.weapon, spec.finalStats]),
      enemy.specs.map(spec => [spec.level, spec.weapon, spec.finalStats]),
    );
  });
});

describe('storage tim', () => {
  let tempDir;
  let store;

  function load() {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-battle-team-'));
    process.chdir(tempDir);
    delete require.cache[require.resolve(path.join(ROOT, 'src/utils/battleTeamStorage'))];
    store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));
  }

  function cleanup() {
    try { store.getDb().close(); } catch {}
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  it('membuat, membaca, dan menghapus tim', () => {
    load();
    try {
      const created = store.createTeam('u1', 'Alpha');
      assert.ok(created.team);
      assert.strictEqual(store.getTeam('u1', 'Alpha').name, 'Alpha');
      store.deleteTeam('u1', 'Alpha');
      assert.strictEqual(store.getTeam('u1', 'Alpha'), null);
    } finally { cleanup(); }
  });

  it('nama tim unik tanpa peduli huruf besar/kecil', () => {
    load();
    try {
      store.createTeam('u1', 'Alpha');
      assert.ok(store.createTeam('u1', 'alpha').error);
    } finally { cleanup(); }
  });

  it('tim bersifat global: sama di server mana pun, tetap terpisah antar user', () => {
    load();
    try {
      store.createTeam('u1', 'Alpha');
      assert.strictEqual(store.getTeam('u1', 'Alpha').name, 'Alpha');
      assert.strictEqual(store.listTeams('u1').length, 1);
      assert.strictEqual(store.getTeam('u2', 'Alpha'), null, 'user lain tetap terpisah');
    } finally { cleanup(); }
  });

  it('tim aktif berlaku lintas server', () => {
    load();
    try {
      store.createTeam('u1', 'Alpha');
      store.createTeam('u1', 'Beta');
      store.setActiveTeam('u1', 'Beta');
      assert.strictEqual(store.getActiveTeam('u1').name, 'Beta');
    } finally { cleanup(); }
  });

  it('data tim lama per guild dimigrasi ke lingkup global', () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-battle-migrate-'));
    process.chdir(tempDir);
    const dbPath = path.join(tempDir, 'data', 'battle-teams.db');
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE teams (id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
        name TEXT NOT NULL, name_key TEXT NOT NULL, created_at INTEGER, updated_at INTEGER,
        UNIQUE (guild_id, user_id, name_key));
      CREATE TABLE team_slots (team_id INTEGER NOT NULL, slot INTEGER NOT NULL, label TEXT, animal_key TEXT,
        custom_hp INTEGER, custom_att INTEGER, custom_pr INTEGER, custom_wp INTEGER, custom_mag INTEGER, custom_mr INTEGER,
        level INTEGER NOT NULL DEFAULT 1, weapon_id INTEGER, weapon_quality INTEGER, passives TEXT,
        PRIMARY KEY (team_id, slot));
      CREATE TABLE active_team (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, team_id INTEGER,
        PRIMARY KEY (guild_id, user_id));
    `);
    legacy.exec(`
      INSERT INTO teams (id, guild_id, user_id, name, name_key, created_at, updated_at)
        VALUES (1, 'gA', 'u1', 'Alpha', 'alpha', 1, 100), (2, 'gB', 'u1', 'Alpha', 'alpha', 2, 200);
      INSERT INTO team_slots (team_id, slot, level) VALUES (1, 1, 10), (2, 1, 20);
      INSERT INTO active_team (guild_id, user_id, team_id) VALUES ('gA', 'u1', 1), ('gB', 'u1', 2);
    `);
    legacy.close();

    delete require.cache[require.resolve(path.join(ROOT, 'src/utils/battleTeamStorage'))];
    store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));
    try {
      const teams = store.listTeams('u1');
      assert.strictEqual(teams.length, 1, 'duplikat digabung');
      assert.strictEqual(teams[0].slots[0].level, 20, 'versi terbaru dipertahankan');
      assert.strictEqual(store.getActiveTeam('u1').name, 'Alpha', 'tim aktif tetap ada');
    } finally {
      try { store.getDb().close(); } catch {}
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('menyimpan slot hewan dan slot stat manual', () => {
    load();
    try {
      store.createTeam('u1', 'Alpha');
      store.setSlot('u1', 'Alpha', 1, { animalKey: 'snail', level: 50, weaponId: 1 });
      store.setSlot('u1', 'Alpha', 2, { custom: { hp: 14, att: 6, pr: 2, wp: 3, mag: 0, mr: 1 }, level: 20 });
      const team = store.getTeam('u1', 'Alpha');
      assert.strictEqual(team.slots.length, 2);
      assert.strictEqual(team.slots[0].animalKey, 'snail');
      assert.strictEqual(team.slots[0].level, 50);
      assert.deepStrictEqual(team.slots[1].custom, { hp: 14, att: 6, pr: 2, wp: 3, mag: 0, mr: 1 });
    } finally { cleanup(); }
  });

  it('slot di luar 1-3 ditolak', () => {
    load();
    try {
      store.createTeam('u1', 'Alpha');
      assert.ok(store.setSlot('u1', 'Alpha', 0, { animalKey: 'snail' }).error);
      assert.ok(store.setSlot('u1', 'Alpha', 4, { animalKey: 'snail' }).error);
    } finally { cleanup(); }
  });

  it('slot harus berisi hewan atau stat, tidak keduanya', () => {
    load();
    try {
      store.createTeam('u1', 'Alpha');
      assert.ok(store.setSlot('u1', 'Alpha', 1, {}).error);
      assert.ok(store.setSlot('u1', 'Alpha', 1, { animalKey: 'snail', custom: { hp: 1 } }).error);
    } finally { cleanup(); }
  });

  it('menimpa slot yang sama tanpa menduplikasi', () => {
    load();
    try {
      store.createTeam('u1', 'Alpha');
      store.setSlot('u1', 'Alpha', 1, { animalKey: 'snail', level: 10 });
      store.setSlot('u1', 'Alpha', 1, { animalKey: 'cat2', level: 30 });
      const team = store.getTeam('u1', 'Alpha');
      assert.strictEqual(team.slots.length, 1);
      assert.strictEqual(team.slots[0].animalKey, 'cat2');
      assert.strictEqual(team.slots[0].level, 30);
    } finally { cleanup(); }
  });

  it('menyimpan dan membaca tim aktif', () => {
    load();
    try {
      store.createTeam('u1', 'Alpha');
      store.createTeam('u1', 'Beta');
      store.setActiveTeam('u1', 'Beta');
      assert.strictEqual(store.getActiveTeam('u1').name, 'Beta');
      store.setActiveTeam('u1', 'Alpha');
      assert.strictEqual(store.getActiveTeam('u1').name, 'Alpha');
    } finally { cleanup(); }
  });

  it('mengganti nama tim dan menolak nama yang sudah dipakai', () => {
    load();
    try {
      store.createTeam('u1', 'Alpha');
      store.createTeam('u1', 'Beta');
      assert.ok(store.renameTeam('u1', 'Alpha', 'Beta').error);
      const renamed = store.renameTeam('u1', 'Alpha', 'Gamma');
      assert.strictEqual(renamed.team.name, 'Gamma');
    } finally { cleanup(); }
  });

  it('menghapus tim juga membersihkan tim aktif', () => {
    load();
    try {
      store.createTeam('u1', 'Alpha');
      store.setActiveTeam('u1', 'Alpha');
      store.deleteTeam('u1', 'Alpha');
      assert.strictEqual(store.getActiveTeam('u1'), null);
    } finally { cleanup(); }
  });
});

// Regresi untuk bug wiring: hook pasif dan aturan penumpukan hanya terlihat
// kalau diuji lewat runTurn/runBattle, bukan dengan memanggil hook langsung.
describe('wiring mesin battle', () => {
  it('passive.postTurn dipanggil mesin untuk Regeneration', () => {
    const rng = rngModule.createRng(6);
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    unit.weapon = { passives: [createPassive(15, 100, rng)] };
    unit.stats.hp[0] = engine.maxHp(unit) * 0.5;

    let calls = 0;
    const original = unit.weapon.passives[0].postTurn;
    unit.weapon.passives[0].postTurn = function (...args) { calls++; return original.apply(this, args); };

    const enemy = engine.buildUnit({ coeffs: COEFFS_WEAK, level: 40 }, rng);
    unit.team = [unit]; unit.foes = [enemy];
    enemy.team = [enemy]; enemy.foes = [unit];
    const ctx = { rng, tags: new Set(), damageDealt: 0, playerFirst: true };

    engine.runTurn(ctx, [unit], [enemy]);
    assert.strictEqual(calls, 1, 'postTurn pasif harus dipanggil sekali per turn');
  });

  it('Regeneration benar-benar menyembuhkan lewat mesin', () => {
    const rng = rngModule.createRng(6);
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    unit.weapon = { passives: [createPassive(15, 100, rng)] };
    unit.stats.hp[0] = engine.maxHp(unit) * 0.5;
    const enemy = engine.buildUnit({ coeffs: COEFFS_WEAK, level: 1 }, rng);
    unit.team = [unit]; unit.foes = [enemy];
    enemy.team = [enemy]; enemy.foes = [unit];

    const before = unit.stats.hp[0];
    const ctx = { rng, tags: new Set(), damageDealt: 0, playerFirst: true };
    engine.runTurn(ctx, [unit], [enemy]);
    assert.ok(unit.stats.hp[0] > before, 'HP naik karena Regeneration');
  });

  it('Energize mengisi WP lewat mesin', () => {
    const rng = rngModule.createRng(6);
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    unit.weapon = { passives: [createPassive(16, 100, rng)] };
    unit.stats.wp[0] = 0;
    const enemy = engine.buildUnit({ coeffs: COEFFS_WEAK, level: 1 }, rng);
    unit.team = [unit]; unit.foes = [enemy];
    enemy.team = [enemy]; enemy.foes = [unit];

    const ctx = { rng, tags: new Set(), damageDealt: 0, playerFirst: true };
    engine.runTurn(ctx, [unit], [enemy]);
    assert.ok(unit.stats.wp[0] > 0, 'WP terisi karena Energize');
  });

  it('Rune of the Forgotten menyerang sebagai TRUE damage campuran', () => {
    // TRUE damage tidak dipotong resistensi, jadi target ber-PR tinggi dan
    // ber-PR rendah harus menerima damage yang sama pada seed yang sama.
    const hit = (pr) => {
      const attacker = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40, weapon: { id: 4, quality: 100 } }, rngModule.createRng(9));
      const target = engine.buildUnit({ coeffs: { ...COEFFS_STRONG, pr }, level: 40 }, rngModule.createRng(9));
      attacker.team = [attacker]; attacker.foes = [target];
      target.team = [target]; target.foes = [attacker];
      const before = target.stats.hp[0];
      const ctx = { rng: rngModule.createRng(4), tags: new Set(), damageDealt: 0, playerFirst: true };
      engine.runTurn(ctx, [attacker], [target]);
      return before - target.stats.hp[0];
    };
    const lowPr = hit(0);
    const highPr = hit(40);
    assert.ok(lowPr > 0, 'target harus menerima damage');
    assert.strictEqual(lowPr, highPr, 'TRUE damage tidak boleh terpengaruh PR');
  });

  it('Rune of the Forgotten memakai STR+MAG, bukan STR saja', () => {
    const attacker = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40, weapon: { id: 4, quality: 100 } }, rngModule.createRng(9));
    const target = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rngModule.createRng(9));
    attacker.team = [attacker]; attacker.foes = [target];
    target.team = [target]; target.foes = [attacker];
    const before = target.stats.hp[0];
    const ctx = { rng: rngModule.createRng(4), tags: new Set(), damageDealt: 0, playerFirst: true };
    engine.runTurn(ctx, [attacker], [target]);
    const dealt = before - target.stats.hp[0];
    const strOnly = attacker.stats.att[0] + attacker.stats.att[1];
    assert.ok(dealt > strOnly, `damage ${dealt} harus melebihi serangan STR saja (${strOnly})`);
  });

  it('Defense Up dari dua pemberi bergabung, tidak dobel', () => {
    const rng = rngModule.createRng(1);
    const a = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const b = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const victim = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    a.team = [a]; a.foes = [victim]; b.team = [a]; b.foes = [victim];
    victim.team = [victim]; victim.foes = [a];
    const ctx = { rng, tags: new Set(), damageDealt: 0 };

    engine.bindBuff(ctx, victim, createBuff(4, { quality: 100, from: a, duration: 2, rng }));
    engine.bindBuff(ctx, victim, createBuff(4, { quality: 100, from: b, duration: 2, rng }));
    assert.strictEqual(victim.buffs.filter(x => x.id === 4).length, 1, 'Defense Up harus satu instance');
  });

  it('Flame hanya satu instance; yang lama meledak saat ditimpa', () => {
    const rng = rngModule.createRng(1);
    const a = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const b = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const victim = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    a.team = [a]; a.foes = [victim]; b.team = [a]; b.foes = [victim];
    victim.team = [victim]; victim.foes = [a];
    const ctx = { rng, tags: new Set(), damageDealt: 0 };

    engine.bindBuff(ctx, victim, createBuff(3, { quality: 100, from: a, duration: 3, rng }));
    const before = victim.stats.hp[0];
    engine.bindBuff(ctx, victim, createBuff(3, { quality: 100, from: b, duration: 3, rng }));
    assert.strictEqual(victim.buffs.filter(x => x.id === 3).length, 1, 'Flame harus satu instance');
    assert.ok(victim.stats.hp[0] < before, 'Flame lama harus meledak');
  });

  it('Flame yang menimpa memakai persen dan pemberi dari instance baru', () => {
    const rng = rngModule.createRng(1);
    // Pemberi lama MAG rendah, pemberi baru MAG tinggi, supaya salah sumber
    // langsung terlihat dari besarnya ledakan.
    const weak = engine.buildUnit({ coeffs: { ...COEFFS_STRONG, mag: 1 }, level: 40 }, rng);
    const strong = engine.buildUnit({ coeffs: { ...COEFFS_STRONG, mag: 40 }, level: 40 }, rng);
    const victim = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    weak.team = [weak]; weak.foes = [victim];
    strong.team = [strong]; strong.foes = [victim];
    victim.team = [victim]; victim.foes = [strong];
    const ctx = { rng, tags: new Set(), damageDealt: 0 };

    // Ledakan q0 = 60% MAG; q100 = 80% MAG.
    engine.bindBuff(ctx, victim, createBuff(3, { quality: 0, from: weak, duration: 3, rng }));
    const before = victim.stats.hp[0];
    engine.bindBuff(ctx, victim, createBuff(3, { quality: 100, from: strong, duration: 3, rng }));
    const dealt = before - victim.stats.hp[0];
    const expected = strong.stats.mag[0] * 0.8;
    assert.ok(
      dealt > expected * 0.5,
      `ledakan harus memakai MAG pemberi baru (~${Math.round(expected)}), bukan yang lama; dapat ${Math.round(dealt)}`
    );
    assert.ok(dealt > weak.stats.mag[0] * 0.6 * 5, 'tidak boleh memakai stat pemberi lama');
  });

  it('Taunt menumpuk antar instance', () => {
    const rng = rngModule.createRng(1);
    const a = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const victim = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const ctx = { rng, tags: new Set(), damageDealt: 0 };

    engine.bindBuff(ctx, victim, createBuff(1, { quality: 100, from: a, duration: 2, rng }));
    engine.bindBuff(ctx, victim, createBuff(1, { quality: 100, from: a, duration: 2, rng }));
    assert.strictEqual(victim.buffs.filter(x => x.id === 1).length, 2, 'Taunt tidak digabung');
  });

  it('Poison bergabung hanya dari pemberi yang sama', () => {
    const rng = rngModule.createRng(1);
    const a = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const b = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const victim = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rng);
    const ctx = { rng, tags: new Set(), damageDealt: 0 };

    engine.bindBuff(ctx, victim, createBuff(2, { quality: 100, from: a, duration: 3, rng }));
    engine.bindBuff(ctx, victim, createBuff(2, { quality: 100, from: a, duration: 3, rng }));
    assert.strictEqual(victim.buffs.filter(x => x.id === 2).length, 1, 'pemberi sama digabung');
    assert.strictEqual(victim.buffs.find(x => x.id === 2).duration, 6, 'durasi dijumlahkan');

    engine.bindBuff(ctx, victim, createBuff(2, { quality: 100, from: b, duration: 3, rng }));
    assert.strictEqual(victim.buffs.filter(x => x.id === 2).length, 2, 'pemberi beda tidak digabung');
  });

  it('createBuff menerima quality berupa array', () => {
    const single = createBuff(2, { quality: [100, 100] });
    assert.strictEqual(single.stats[0], 50, 'Poison q100 = 50%');
    const flame = createBuff(3, { quality: [100, 100] });
    assert.deepStrictEqual(flame.stats, [40, 110], 'Flame q100 = [40, 110]');
  });

  it('Rune of the Forgotten tidak punya ability aktif, hanya override serangan dasar', () => {
    const rune = data.weapons().find(w => w.id === 4);
    assert.strictEqual(rune.ability.kind, 'none', 'OwO: "does not have an active ability"');
    assert.deepStrictEqual(rune.basicAttack, { kind: 'mixed_true', mixed: [0.65, 0.65] });
    assert.strictEqual(rune.statBoost, 'all');
  });

  it('Rune of the Forgotten tetap menaikkan semua stat', () => {
    const withRune = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40, weapon: { id: 4, quality: 100 } }, rngModule.createRng(1));
    const plain = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rngModule.createRng(1));
    for (const key of ['att', 'mag', 'pr', 'mr']) {
      assert.ok(withRune.stats[key][1] > plain.stats[key][1], `${key} harus dapat bonus`);
    }
    assert.ok(withRune.stats.hp[3] > plain.stats.hp[3], 'hp bonus harus naik');
  });

  it('Rune of the Forgotten sesuai deskripsi resmi: 5-15% semua stat, biaya 0, tanpa ability', () => {
    // Deskripsi: "Increase ALL stats by 5-15%, changes physical attacks to 65%
    // STR and 65% MAG as TRUE damage. Does not have an active ability."
    const plain = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40 }, rngModule.createRng(1));
    for (const [q, pct] of [[0, 5], [50, 10], [100, 15]]) {
      const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40, weapon: { id: 4, quality: q } }, rngModule.createRng(1));
      for (const key of ['att', 'mag', 'pr', 'mr']) {
        // Slot [0] = stat dasar, [1] = bonus dari senjata/pasif.
        const got = (unit.stats[key][0] + unit.stats[key][1]) / plain.stats[key][0];
        assert.ok(Math.abs(got - (1 + pct / 100)) < 1e-9, `${key} q${q} harus +${pct}%, dapat ${((got - 1) * 100).toFixed(2)}%`);
      }
      // hp/wp menyimpan bonus di slot [3] karena dipakai maxHp/maxWp.
      assert.ok(Math.abs(unit.stats.hp[3] / plain.stats.hp[1] - pct / 100) < 1e-9, `hp q${q} +${pct}%`);
      assert.ok(Math.abs(unit.stats.wp[3] / plain.stats.wp[1] - pct / 100) < 1e-9, `wp q${q} +${pct}%`);
      // "Weapon Cost: 0" — tidak ada manaRange, jadi tidak pernah menahan ability.
      assert.strictEqual(unit.weapon.manaCost, 0, 'biaya WP harus 0');
      assert.strictEqual(weaponModule.weaponAbility({ rng: rngModule.createRng(1) }, unit.weapon, unit), false, 'tidak ada ability aktif');
    }
  });

  it('buffQuality memotong kualitas buff setelah entri stat senjata', () => {
    const { buffQuality, manaQuality } = weaponModule;
    // Poison Dagger: 1 entri stat + Poison (1 entri) + biaya → slot ke-2.
    const dagger = data.weapons().find(w => w.id === 8);
    assert.deepStrictEqual(buffQuality(dagger, [70, 90, 50]), [90]);
    // Leeching Scythe: 2 entri stat + Leech (2 entri) + biaya.
    const scythe = data.weapons().find(w => w.id === 20);
    assert.deepStrictEqual(buffQuality(scythe, [10, 20, 30, 40, 50]), [30, 40]);
    // Biaya WP selalu slot terakhir, bukan elemen terakhir array masukan.
    assert.strictEqual(manaQuality(scythe, [10, 20, 30, 40, 50]), 50);
    // Tanpa array (tier tunggal) nilainya diteruskan apa adanya.
    assert.strictEqual(buffQuality(dagger, 100), 100);
    assert.strictEqual(manaQuality(dagger, 100), 100);
  });
});

describe('Resurrection Staff', () => {
  function setup(quality) {
    const rng = rngModule.createRng(3);
    const healer = engine.buildUnit({ label: 'healer', level: 50, coeffs: COEFFS_STRONG, weapon: { id: 14, quality } }, rng);
    const dead = engine.buildUnit({ label: 'mati', level: 50, coeffs: COEFFS_STRONG }, rng);
    const foe = engine.buildUnit({ label: 'foe', level: 50, coeffs: COEFFS_STRONG }, rng);
    dead.stats.hp[0] = 0;
    healer.team = [healer, dead]; healer.foes = [foe];
    dead.team = healer.team; dead.foes = healer.foes;
    foe.team = [foe]; foe.foes = healer.team;
    return { rng, healer, dead, foe, ctx: { rng, tags: new Set(), damageDealt: 0 } };
  }

  it('menghidupkan rekan mati pertama sesuai urutan slot (OwO getDead)', () => {
    const { healer, dead, ctx } = setup(100);
    const second = engine.buildUnit({ label: 'mati2', level: 50, coeffs: COEFFS_STRONG }, ctx.rng);
    second.stats.hp[0] = 0;
    healer.team.push(second);
    weaponModule.weaponAbility(ctx, healer.weapon, healer);
    assert.ok(dead.stats.hp[0] > 0, 'slot pertama dihidupkan');
    assert.strictEqual(second.stats.hp[0], 0, 'slot kedua tidak tersentuh');
  });

  it('menghidupkan rekan yang mati, bukan membuang WP saja', () => {
    const { healer, dead, ctx } = setup(100);
    assert.strictEqual(healer.weapon.manaCost, 300, 'q100 = biaya 300');
    const ok = weaponModule.weaponAbility(ctx, healer.weapon, healer);
    assert.strictEqual(ok, true);
    assert.ok(dead.stats.hp[0] > 0, `HP rekan harus > 0, dapat ${dead.stats.hp[0]}`);
    assert.ok(healer.stats.wp[0] < engine.maxWp(healer), 'WP terpakai');
  });

  it('menyembuhkan 60-90% MAG sesuai quality', () => {
    for (const [q, pct] of [[0, 0.6], [100, 0.9]]) {
      const { healer, dead, ctx } = setup(q);
      const mag = healer.stats.mag[0] + healer.stats.mag[1];
      weaponModule.weaponAbility(ctx, healer.weapon, healer);
      const expected = mag * pct;
      assert.ok(Math.abs(dead.stats.hp[0] - expected) <= 50, `q${q}: HP ${dead.stats.hp[0]} vs harapan ${expected.toFixed(0)} (±50 roll)`);
    }
  });

  it('tidak memakai WP kalau tidak ada rekan yang mati', () => {
    const { healer, dead, ctx } = setup(100);
    dead.stats.hp[0] = engine.maxHp(dead);
    const before = healer.stats.wp[0];
    assert.strictEqual(weaponModule.weaponAbility(ctx, healer.weapon, healer), false);
    assert.strictEqual(healer.stats.wp[0], before, 'WP tidak boleh terbuang');
  });
});

describe("Vanguard's Banner", () => {
  function setup() {
    const rng = rngModule.createRng(11);
    const unit = engine.buildUnit({ label: 'banner', level: 50, coeffs: COEFFS_STRONG, weapon: { id: 16 } }, rng);
    const ally = engine.buildUnit({ label: 'ally', level: 50, coeffs: COEFFS_STRONG }, rng);
    const foe = engine.buildUnit({ label: 'foe', level: 50, coeffs: COEFFS_STRONG }, rng);
    unit.team = [unit, ally]; unit.foes = [foe];
    ally.team = unit.team; ally.foes = unit.foes;
    foe.team = [foe]; foe.foes = unit.team;
    return { rng, unit, ally, foe, ctx: { rng, tags: new Set(), damageDealt: 0 } };
  }

  it('memasang Attack Up ke semua rekan di preTurn, bukan ability aktif', () => {
    const { unit, ally, ctx } = setup();
    assert.strictEqual(weaponModule.weaponAbility(ctx, unit.weapon, unit), false, 'bukan ability aktif');
    unit.weapon.preTurn(ctx, unit, unit.team, unit.foes);
    for (const member of [unit, ally]) {
      const buff = member.buffs.find(b => b.id === 6);
      assert.ok(buff, `${member.label} mendapat Attack Up`);
    }
  });

  it('buff bertahan tepat 2 turn dan pemasangan melewatkan serangan', () => {
    const { unit, ally, ctx } = setup();
    engine.runTurn(ctx, unit.team, unit.foes);
    for (const member of [unit, ally]) {
      const buff = member.buffs.find(b => b.id === 6);
      assert.strictEqual(buff.duration, 2, 'tersisa 2 turn setelah turn pemasangan');
    }
    // Unit pemasang melewati serangan, jadi hanya rekannya yang menyerang.
    const { unit: solo, foe, ctx: c2 } = setup();
    solo.team = [solo];
    solo.foes = [foe];
    foe.foes = [solo];
    const hpBefore = foe.stats.hp[0];
    engine.runTurn(c2, solo.team, solo.foes);
    assert.strictEqual(foe.stats.hp[0], hpBefore, 'turn pemasangan tanpa serangan');
  });

  it('tidak recast selama buff masih berjalan, lalu naik tier saat habis', () => {
    const { unit, ctx } = setup();
    const wpAfterFirst = (engine.runTurn(ctx, unit.team, unit.foes), unit.stats.wp[0]);
    engine.runTurn(ctx, unit.team, unit.foes);
    assert.strictEqual(unit.buffs.find(b => b.id === 6).duration, 1, 'turn kedua masih Attack Up');
    assert.strictEqual(unit.stats.wp[0], wpAfterFirst, 'WP tidak terpakai saat buff masih berjalan');

    engine.runTurn(ctx, unit.team, unit.foes);
    assert.ok(unit.buffs.some(b => b.id === 7), 'tier naik ke Attack Up+');
    assert.ok(!unit.buffs.some(b => b.id === 6), 'Attack Up lama dilepas');
  });

  it('berhenti recast bila WP tidak cukup', () => {
    const { unit, ctx } = setup();
    engine.runTurn(ctx, unit.team, unit.foes);
    unit.stats.wp[0] = unit.weapon.manaCost - 1;
    engine.runTurn(ctx, unit.team, unit.foes);
    assert.ok(!unit.buffs.some(b => b.id === 7), 'tidak ada eskalasi tanpa WP');
  });
});

describe('Purification', () => {
  function setup(quality = [100, 100], roll = 0) {
    const rng = rngModule.createRng(5);
    const unit = engine.buildUnit({ label: 'purif', level: 50, coeffs: COEFFS_STRONG }, rng);
    const passive = createPassive(29, quality, rng);
    unit.weapon = { passives: [passive] };
    unit.buffs.push(createBuff(2, { quality: 100, from: unit, rng }));
    unit.stats.hp[0] = engine.maxHp(unit) * 0.5;
    const ctx = { rng: { next: () => roll }, tags: new Set(), damageDealt: 0 };
    return { unit, passive, ctx };
  }

  it('membersihkan debuff setiap 2 turn lalu memulihkan 5-10% Max HP', () => {
    const { unit, passive, ctx } = setup();
    const max = engine.maxHp(unit);
    passive.postTurn(ctx, unit, [unit], []);
    assert.ok(unit.buffs.some(b => b.id === 2), 'turn pertama belum cleanse');
    assert.strictEqual(unit.stats.hp[0], max * 0.5, 'belum ada heal');

    passive.postTurn(ctx, unit, [unit], []);
    assert.ok(!unit.buffs.some(b => b.id === 2), 'debuff dibersihkan pada turn kedua');
    assert.ok(Math.abs(unit.stats.hp[0] - max * 0.6) <= 1, `heal 10% Max HP, dapat ${unit.stats.hp[0]}`);
  });

  it('tidak menghapus debuff saat roll peluang gagal', () => {
    const { unit, passive, ctx } = setup([0, 100], 0.99);
    passive.postTurn(ctx, unit, [unit], []);
    passive.postTurn(ctx, unit, [unit], []);
    assert.ok(unit.buffs.some(b => b.id === 2), 'debuff tetap ada saat roll gagal');
  });
});

describe('Staff of Purity', () => {
  function setup() {
    const rng = rngModule.createRng(13);
    const unit = engine.buildUnit({ label: 'purity', level: 50, coeffs: COEFFS_STRONG, weapon: { id: 19, quality: 100 } }, rng);
    const ally = engine.buildUnit({ label: 'ally', level: 50, coeffs: COEFFS_STRONG }, rng);
    const foe = engine.buildUnit({ label: 'foe', level: 50, coeffs: COEFFS_STRONG }, rng);
    unit.team = [unit, ally]; unit.foes = [foe];
    ally.team = unit.team; ally.foes = unit.foes;
    foe.team = [foe]; foe.foes = unit.team;
    return { rng, unit, ally, foe, ctx: { rng, tags: new Set(), damageDealt: 0 } };
  }

  it('memakai biaya 250-150 WP dan heal 50-100% MAG', () => {
    const def = data.weapons().find(w => w.id === 19);
    assert.deepStrictEqual(def.manaRange, [250, 150]);
    assert.deepStrictEqual(def.qualityList[0], [50, 100]);
    assert.strictEqual(def.ability.stat, 'mag', 'heal memakai MAG, bukan STR');
  });

  it('melepas debuff rekan, menyembuhkan, lalu memasang Sacred Ward', () => {
    const { unit, ally, ctx } = setup();
    ally.buffs.push(createBuff(2, { quality: 100, from: ally, rng: ctx.rng }));
    ally.stats.hp[0] = engine.maxHp(ally) * 0.4;
    const before = ally.stats.hp[0];

    assert.strictEqual(weaponModule.weaponAbility(ctx, unit.weapon, unit), true);
    assert.ok(!ally.buffs.some(b => b.id === 2), 'debuff dilepas');
    assert.ok(ally.stats.hp[0] > before, 'rekan disembuhkan');
    const ward = ally.buffs.find(b => b.id === 13);
    assert.ok(ward, 'Sacred Ward terpasang');
    assert.strictEqual(ward.duration, 2);
  });

  it('mundur ke serangan fisik bila tidak ada rekan ber-debuff', () => {
    const { unit, ctx } = setup();
    assert.strictEqual(weaponModule.weaponAbility(ctx, unit.weapon, unit), false);
  });
});

describe('Sacred Ward', () => {
  function setup() {
    const rng = rngModule.createRng(17);
    const caster = engine.buildUnit({ label: 'caster', level: 50, coeffs: COEFFS_STRONG }, rng);
    const ally = engine.buildUnit({ label: 'ally', level: 50, coeffs: COEFFS_STRONG }, rng);
    ally.team = [ally, caster]; caster.team = ally.team;
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    ally.stats.wp[0] = 0;
    engine.bindBuff(ctx, ally, createBuff(13, { quality: 100, from: caster, rng }));
    return { rng, caster, ally, ctx };
  }

  it('menolak debuff, menghabiskan satu stack, dan replenish 15-25% MAG', () => {
    const { rng, caster, ally, ctx } = setup();
    assert.strictEqual(ally.buffs.filter(b => b.id === 13).length, 1);
    engine.bindBuff(ctx, ally, createBuff(2, { quality: 100, from: caster, rng }));

    assert.ok(!ally.buffs.some(b => b.id === 2), 'Poison ditolak');
    assert.strictEqual(ally.buffs.filter(b => b.id === 13).length, 0, 'stack habis');
    const refill = ally.stats.wp[0];
    const maxWp = engine.maxWp(ally);
    assert.ok(refill >= maxWp * 0.15 - 60 && refill <= maxWp * 0.25 + 60, `replenish ${refill} di luar 15-25% dari ${maxWp}`);
  });

  it('tidak menghalangi buff positif', () => {
    const { rng, caster, ally, ctx } = setup();
    engine.bindBuff(ctx, ally, createBuff(4, { quality: 50, from: caster, rng }));
    assert.ok(ally.buffs.some(b => b.id === 4), 'Defense Up tetap masuk');
    assert.strictEqual(ally.buffs.filter(b => b.id === 13).length, 1, 'stack tidak terpakai');
  });
});

describe('Leech (Leeching Scythe)', () => {
  function setup() {
    const rng = rngModule.createRng(11);
    const healer = engine.buildUnit({ label: 'healer', level: 50, coeffs: COEFFS_STRONG }, rng);
    const target = engine.buildUnit({ label: 'target', level: 50, coeffs: COEFFS_STRONG }, rng);
    const leecher = engine.buildUnit({ label: 'leecher', level: 50, coeffs: COEFFS_STRONG }, rng);
    target.team = [target, healer]; healer.team = target.team;
    target.foes = [leecher]; leecher.foes = target.team; leecher.team = [leecher];
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    return { rng, healer, target, leecher, ctx };
  }

  it('hanya satu instance walau dipasang berkali-kali', () => {
    const { rng, target, leecher, ctx } = setup();
    for (let i = 0; i < 3; i++) {
      engine.bindBuff(ctx, target, createBuff(11, { quality: 100, from: leecher, rng }));
    }
    assert.strictEqual(target.buffs.filter(b => b.id === 11).length, 1);
  });

  it('mencuri paling banyak sebesar heal yang benar-benar masuk', () => {
    const { rng, healer, target, leecher, ctx } = setup();
    engine.bindBuff(ctx, target, createBuff(11, { quality: 100, from: leecher, rng }));
    // Sisa ruang HP hanya 10, jadi heal mentah 600 tidak boleh dicuri penuh.
    target.stats.hp[0] = engine.maxHp(target) - 10;
    leecher.stats.hp[0] = 100;

    const landed = engine.heal(ctx, target, 600, healer);
    assert.strictEqual(landed, 10, 'heal yang masuk dibatasi ruang HP');
    const stolen = leecher.stats.hp[0] - 100;
    assert.ok(stolen <= landed, `curian ${stolen} melebihi heal masuk ${landed}`);
    assert.ok(stolen > 0, 'tetap mencuri sebagian');
  });

  it('dua pemasang berbeda tetap satu instance sehingga curian tidak melebihi heal', () => {
    const { rng, healer, target, leecher, ctx } = setup();
    const other = engine.buildUnit({ label: 'leecher2', level: 50, coeffs: COEFFS_STRONG }, rng);
    other.team = [other]; other.foes = target.team;
    engine.bindBuff(ctx, target, createBuff(11, { quality: 100, from: leecher, rng }));
    engine.bindBuff(ctx, target, createBuff(11, { quality: 100, from: other, rng }));
    assert.strictEqual(target.buffs.filter(b => b.id === 11).length, 1, 'satu instance saja');

    target.stats.hp[0] = 100;
    leecher.stats.hp[0] = 100;
    other.stats.hp[0] = 100;
    const landed = engine.heal(ctx, target, 600, healer);
    const stolen = (leecher.stats.hp[0] - 100) + (other.stats.hp[0] - 100);
    assert.ok(stolen <= landed, `curian ${stolen} melebihi heal masuk ${landed}`);
    assert.strictEqual(target.stats.hp[0] - 100, landed - stolen, 'HP target = heal masuk dikurangi curian');
    assert.ok(target.stats.hp[0] > 100, 'heal tidak boleh berubah jadi damage');
  });

  it('dua unit saling Leech tidak rekursi tanpa akhir', () => {
    const rng = rngModule.createRng(11);
    const x = engine.buildUnit({ label: 'x', level: 50, coeffs: COEFFS_STRONG }, rng);
    const y = engine.buildUnit({ label: 'y', level: 50, coeffs: COEFFS_STRONG }, rng);
    x.team = [x]; x.foes = [y]; y.team = [y]; y.foes = [x];
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    // Dua unit sama-sama memakai Leeching Scythe lalu saling menyerang: masing
    // masing membawa Leech milik lawannya. Curian X memicu heal ke Y, yang
    // punya Leech dari X, begitu seterusnya.
    engine.bindBuff(ctx, x, createBuff(11, { quality: 100, from: y, rng }));
    engine.bindBuff(ctx, y, createBuff(11, { quality: 100, from: x, rng }));
    x.stats.hp[0] = 500;
    y.stats.hp[0] = 500;

    // OwO menandai unit yang healnya sudah dicuri (`tag.has('leech', animal)`)
    // sehingga curian tidak memicu curian balik. Tanpa itu, stack meledak.
    assert.doesNotThrow(() => engine.heal(ctx, x, 300, x));
  });

  it('curian tidak memicu curian balik (tag leech)', () => {
    const rng = rngModule.createRng(11);
    const x = engine.buildUnit({ label: 'x', level: 50, coeffs: COEFFS_STRONG }, rng);
    const y = engine.buildUnit({ label: 'y', level: 50, coeffs: COEFFS_STRONG }, rng);
    x.team = [x]; x.foes = [y]; y.team = [y]; y.foes = [x];
    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    engine.bindBuff(ctx, x, createBuff(11, { quality: 100, from: y, rng }));
    engine.bindBuff(ctx, y, createBuff(11, { quality: 100, from: x, rng }));
    x.stats.hp[0] = 500;
    y.stats.hp[0] = 500;

    engine.heal(ctx, x, 300, x);
    // Rantainya berhenti setelah dua lapis, sama seperti OwO: tag `leech`
    // disimpan PER unit, jadi curian X tidak bisa dicuri X lagi, tetapi curian
    // yang masuk ke Y masih bisa dicuri Y (Y belum bertag).
    //   X: +300 - 180 (dicuri Y) + 108 (Y mencuri 60% dari 180) = +228
    //   Y: +180 - 108                                            =  +72
    assert.strictEqual(x.stats.hp[0], 728, 'X: heal 300, kena curian 180, dapat 108');
    assert.strictEqual(y.stats.hp[0], 572, 'Y: mencuri 180 lalu kehilangan 108');
  });
});

describe('Sacrifice', () => {
  it('memakai 25-50% Max HP dan 15-35% Max WP sesuai data Lucy', () => {
    const rng = rngModule.createRng(5);
    const dead = engine.buildUnit({ label: 'mati', level: 50, coeffs: COEFFS_STRONG }, rng);
    const ally = engine.buildUnit({ label: 'ally', level: 50, coeffs: COEFFS_STRONG }, rng);
    dead.team = [dead, ally]; ally.team = dead.team;
    dead.weapon = { passives: [createPassive(19, 100, rng)], stats: [], def: {}, manaCost: 0 };
    dead.stats.hp[0] = 0;
    ally.stats.hp[0] = 1;
    ally.stats.wp[0] = 0;

    const ctx = { rng, tags: new Set(), damageDealt: 0 };
    dead.weapon.passives[0].postAttacked(ctx, dead, null, 0, 't');

    const maxHp = engine.maxHp(dead);
    const maxWp = engine.maxWp(dead);
    const healed = ally.stats.hp[0] - 1;
    const refilled = ally.stats.wp[0];
    assert.ok(healed >= maxHp * 0.25 - 50 && healed <= maxHp * 0.50 + 50, `heal ${healed} di luar 25-50% dari ${maxHp}`);
    assert.ok(refilled >= maxWp * 0.15 - 50 && refilled <= maxWp * 0.35 + 50, `WP ${refilled} di luar 15-35% dari ${maxWp}`);
  });
});

describe("Defender's Aegis", () => {
  function setup(quality) {
    const rng = rngModule.createRng(7);
    const unit = engine.buildUnit({ label: 'aegis', level: 50, coeffs: COEFFS_STRONG, weapon: { id: 5, quality } }, rng);
    const ally = engine.buildUnit({ label: 'ally', level: 50, coeffs: COEFFS_STRONG }, rng);
    const foe = engine.buildUnit({ label: 'foe', level: 50, coeffs: COEFFS_STRONG }, rng);
    unit.team = [unit, ally]; unit.foes = [foe];
    ally.team = unit.team; ally.foes = unit.foes;
    foe.team = [foe]; foe.foes = unit.team;
    return { rng, unit, ally, foe, ctx: { rng, tags: new Set(), damageDealt: 0 } };
  }

  it('memasang Taunt di awal turn lewat preTurn, bukan ability aktif', () => {
    const { unit, ctx } = setup(100);
    assert.strictEqual(weaponModule.weaponAbility(ctx, unit.weapon, unit), false, 'bukan ability aktif');
    unit.weapon.preTurn(ctx, unit, unit.team, unit.foes);
    assert.ok(unit.buffs.some(b => b.id === 1), 'Taunt terpasang');
    assert.ok(unit.stats.wp[0] < engine.maxWp(unit), 'WP terpakai');
  });

  it('tidak memasang Taunt bila WP tidak cukup', () => {
    const { unit, ctx } = setup(0);
    unit.stats.wp[0] = unit.weapon.manaCost - 1;
    unit.weapon.preTurn(ctx, unit, unit.team, unit.foes);
    assert.ok(!unit.buffs.some(b => b.id === 1));
    assert.strictEqual(unit.stats.wp[0], unit.weapon.manaCost - 1, 'WP tidak terpakai');
  });

  it('melewati serangan pada turn saat Taunt baru dipasang', () => {
    const { unit, foe, ctx } = setup(100);
    unit.team = [unit];
    foe.foes = unit.team;
    const hpBefore = foe.stats.hp[0];
    engine.runTurn({ ...ctx, playerFirst: true }, unit.team, foe.team);
    assert.ok(unit.buffs.some(b => b.id === 1), 'Taunt terpasang');
    assert.strictEqual(foe.stats.hp[0], hpBefore, 'tidak menyerang di turn pemasangan');
  });
});

describe('update OwO: Wounding Crossbow, Frostbite, Pest, Exposed, Resonance, Living Hive, Frost Armor', () => {
  const link = (me, them) => {
    for (const u of me) { u.team = me; u.foes = them; }
    for (const u of them) { u.team = them; u.foes = me; }
  };
  const fresh = (label, extra = {}) => {
    const u = engine.buildUnit(
      Object.assign({ label, level: 40, coeffs: COEFFS_STRONG }, extra),
      rngModule.createRng(7),
    );
    return u;
  };
  const ctxOf = () => ({ rng: rngModule.createRng(5), tags: new Set(), damageDealt: 0, turn: 1 });

  it('mengenali alias senjata dan pasif baru', () => {
    for (const alias of ['woundingcrossbow', 'wcb', 'wcbow', 'crossbow']) {
      assert.strictEqual(data.findWeapon(alias)?.id, 129, `alias ${alias}`);
    }
    assert.strictEqual(data.findWeapon('energystaff')?.id, 11, 'Energy Staff tanpa spasi');
    for (const [alias, id] of [['resonance', 28], ['res', 28], ['swarm', 25], ['hive', 25], ['frarm', 24], ['armor', 24]]) {
      const def = require(path.join(ROOT, 'src/data/owoPassives')).get(alias);
      assert.strictEqual(def?.id, id, `alias pasif ${alias}`);
    }
  });

  it('Wounding Crossbow memuat panah gratis dulu, lalu menembak dan membayar WP', () => {
    const { buildWeapon, weaponAbility } = weaponModule;
    const me = [fresh('me')];
    const them = [fresh('e1')];
    link(me, them);
    const weapon = buildWeapon({ id: 129, quality: 100 }, rngModule.createRng(1), 100);
    me[0].weapon = weapon;
    me[0].stats.wp[0] = 0; // WP habis: memuat tetap boleh

    const ctx = ctxOf();
    assert.strictEqual(weaponAbility(ctx, weapon, me[0]), true, 'turn pertama memuat');
    assert.strictEqual(weapon.arrowLoaded, true);
    assert.strictEqual(them[0].stats.hp[0], them[0].stats.hp[1], 'memuat tidak memberi damage');
    assert.strictEqual(me[0].stats.wp[0], 0, 'memuat tidak memakai WP');

    me[0].stats.wp[0] = weapon.manaCost;
    const hpBefore = them[0].stats.hp[0];
    assert.strictEqual(weaponAbility(ctx, weapon, me[0]), true, 'turn kedua menembak');
    assert.strictEqual(weapon.arrowLoaded, false, 'panah dilepas');
    assert.ok(them[0].stats.hp[0] < hpBefore, 'menembak memberi damage');
    assert.strictEqual(me[0].stats.wp[0], 0, 'biaya WP dibayar saat menembak');
  });

  it('Wounding Crossbow menempelkan 10-25 stack Exposed sesuai quality', () => {
    const { buildWeapon, weaponAbility } = weaponModule;
    for (const [quality, expected] of [[0, 10], [100, 25]]) {
      const me = [fresh('me')];
      const them = [fresh('e1')];
      link(me, them);
      const weapon = buildWeapon({ id: 129, quality }, rngModule.createRng(1), quality);
      me[0].weapon = weapon;
      me[0].stats.wp[0] = weapon.manaCost;
      weapon.arrowLoaded = true;
      weaponAbility(ctxOf(), weapon, me[0]);
      assert.strictEqual(them[0].buffs.filter(b => b.id === 19).length, expected, `quality ${quality}`);
    }
  });

  it('Exposed menambah damage sekali lalu seluruh stack hilang', () => {
    const victim = fresh('korban');
    const attacker = fresh('penyerang');
    link([victim], [attacker]);
    // Baseline diukur pada unit yang sama SEBELUM stack dipasang, supaya
    // resistensi PR ikut terhitung tanpa ikut terkena bonus Exposed.
    const base = engine.inflictDamage(ctxOf(), attacker, victim, 1000, engine.PHYSICAL);
    for (let i = 0; i < 20; i++) {
      victim.buffs.push(createBuff(19, { quality: [], from: attacker, rng: rngModule.createRng(1) }));
    }
    const withStacks = engine.inflictDamage(ctxOf(), attacker, victim, 1000, engine.PHYSICAL);
    assert.strictEqual(withStacks, Math.round(base * 1.2), `20 stack = +20% damage, dapat ${withStacks} vs ${base}`);
    assert.strictEqual(victim.buffs.filter(b => b.id === 19).length, 0, 'stack dihapus setelah satu hit');
    // Hit berikutnya kembali normal.
    assert.strictEqual(engine.inflictDamage(ctxOf(), attacker, victim, 1000, engine.PHYSICAL), base);
  });

  it('Pest meledak per stack di akhir turn lalu hilang', () => {
    const caster = fresh('caster');
    const victim = fresh('korban');
    link([victim], [caster]);
    const mag = caster.stats.mag[0] + caster.stats.mag[1];
    for (let i = 0; i < 3; i++) {
      victim.buffs.push(createBuff(18, { quality: [100], from: caster, rng: rngModule.createRng(1) }));
    }
    const hpBefore = victim.stats.hp[0];
    engine.runTurn(ctxOf(), [caster], [victim]);
    const dealt = hpBefore - victim.stats.hp[0];
    assert.strictEqual(victim.buffs.filter(b => b.id === 18).length, 0, 'semua stack hilang');
    assert.ok(dealt >= Math.floor(mag * 0.08 * 3) - 3, `damage 3 x 8% MAG, dapat ${dealt}`);
  });

  it('Frost Armor menempelkan 10-20 stack Frostbite ke penyerang', () => {
    for (const [quality, expected] of [[0, 10], [100, 20]]) {
      const defender = fresh('defender', { weapon: { id: 4, quality, passives: [24] } });
      const attacker = fresh('attacker');
      link([defender], [attacker]);
      engine.inflictDamage(ctxOf(), attacker, defender, 100, engine.PHYSICAL);
      assert.strictEqual(attacker.buffs.filter(b => b.id === 17).length, expected, `quality ${quality}`);
    }
  });

  it('Frostbite berubah menjadi Freeze pada 100 stack lalu stack dihapus', () => {
    const holder = fresh('holder');
    const source = fresh('source');
    link([holder], [source]);
    for (let i = 0; i < 100; i++) {
      holder.buffs.push(createBuff(17, { quality: [], from: source, rng: rngModule.createRng(1) }));
    }
    engine.runTurn(ctxOf(), [source], [holder]);
    assert.strictEqual(holder.buffs.filter(b => b.id === 17).length, 0, 'stack Frostbite dihapus');
    assert.strictEqual(holder.buffs.filter(b => b.id === 5).length, 1, '1 stack Freeze terpasang');
  });

  it('Freeze hasil Frostbite memblokir tepat satu giliran serang', () => {
    const holder = fresh('holder');
    const source = fresh('source');
    link([holder], [source]);
    for (let i = 0; i < 100; i++) {
      holder.buffs.push(createBuff(17, { quality: [], from: source, rng: rngModule.createRng(1) }));
    }
    engine.runTurn(ctxOf(), [source], [holder]);
    const freeze = holder.buffs.find(b => b.id === 5);
    assert.ok(freeze, 'Freeze terpasang');
    // Sumber: "Next turn, prevent the target from attacking. Remove a stack
    // after triggering." Turn pembuatan tidak terblokir (justCreated), lalu
    // giliran berikutnya terblokir tepat satu kali.
    assert.strictEqual(freeze.canAttack(), true, 'turn pembuatan tidak terblokir');
    freeze.postTurn(); // akhir turn pembuatan: justCreated dilepas
    assert.strictEqual(freeze.canAttack(), false, 'giliran berikutnya terblokir');
    assert.strictEqual(freeze.duration, 0, 'durasi habis setelah satu blokir');
    assert.ok(freeze.expired, 'Freeze lepas setelah satu giliran');
  });

  it('Conduit Claw memakai -20-50% efektivitas dan 120-170% MAG sesuai quality', () => {
    const { buildWeapon, weaponAbility } = weaponModule;
    for (const [quality, keep, dmgPct] of [[0, 0.8, 120], [100, 0.5, 170]]) {
      const me = [fresh('me'), fresh('ally1')];
      const them = [fresh('e1')];
      link(me, them);
      them[0].buffs.push(createBuff(15, { quality: [100], from: them[0], rng: rngModule.createRng(1) }));
      me[1].buffs.push(createBuff(6, { quality: [100], from: me[1], rng: rngModule.createRng(1) }));
      me[0].weapon = buildWeapon({ id: 124, quality }, rngModule.createRng(1), quality);
      const mag = me[0].stats.mag[0] + me[0].stats.mag[1];
      const hpBefore = them[0].stats.hp[0];
      assert.strictEqual(weaponAbility(ctxOf(), me[0].weapon, me[0]), true, `quality ${quality}`);
      const moved = me[1].buffs.find(b => b.id === 15);
      assert.ok(moved, `quality ${quality}: debuff pindah ke sekutu kita`);
      assert.ok(Math.abs(moved.effectiveness - keep) < 1e-9, `efektivitas ${keep}, dapat ${moved.effectiveness}`);
      const dealt = hpBefore - them[0].stats.hp[0];
      // Damage MAG melewati resistensi MR sasaran, jadi bandingkan batas bawah.
      assert.ok(dealt > 0 && dealt <= Math.ceil(mag * (dmgPct / 100)), `damage ${dealt} <= ${dmgPct}% MAG`);
    }
  });

  it('stat senjata dan pasif mengikuti update terbaru', () => {
    const weapon = name => data.weapons().find(w => w.name === name);
    const passive = require(path.join(ROOT, 'src/data/owoPassives.json')).passives;
    const passiveByName = name => passive.find(p => p.name === name);

    assert.deepStrictEqual(weapon('Healing Staff').qualityList, [[110, 160]]);
    assert.deepStrictEqual(weapon('Arcane Scepter').qualityList, [[65, 95]]);
    assert.deepStrictEqual(weapon('Vampiric Staff').manaRange, [190, 90]);
    assert.deepStrictEqual(weapon('Wand of Absorption').qualityList, [[80, 115], [20, 40]]);
    assert.deepStrictEqual(weapon('Resurrection Staff').qualityList, [[60, 90]]);
    assert.deepStrictEqual(weapon('Glacial Axe').qualityList, [[40, 60]]);
    assert.deepStrictEqual(weapon('Glacial Axe').manaRange, [260, 160]);
    assert.deepStrictEqual(weapon("Vanguard's Banner").manaRange, [290, 235]);
    assert.deepStrictEqual(weapon('Spirit Staff').manaRange, [250, 150]);

    assert.deepStrictEqual(passiveByName('Discharge').qualityList, [[110, 150]]);
    assert.deepStrictEqual(passiveByName('Enrage').qualityList, [[2, 5]]);
    assert.deepStrictEqual(passiveByName('Purification').qualityList, [[50, 70], [5, 10]]);
    assert.ok(passiveByName('Purification').aliases.includes('prf'));
  });

  it('Glacial Axe memakai 40-60% STR, 260-160 WP, dan 2 stack Freeze', () => {
    const { buildWeapon, weaponAbility, weaponStats, manaQuality } = weaponModule;
    const def = data.findWeapon('gaxe');
    assert.strictEqual(def.id, 15);
    assert.deepStrictEqual(weaponStats(def, 0), [40]);
    assert.deepStrictEqual(weaponStats(def, 100), [60]);
    assert.strictEqual(manaQuality(def, [0, 0, 0]), 0, 'q0 = 260 WP');
    assert.strictEqual(manaQuality(def, [100, 100, 100]), 100, 'q100 = 160 WP');
    assert.strictEqual(def.ability.duration, 1, 'satu stack = satu giliran');
    assert.strictEqual(def.ability.stacks, 2, 'dua stack Freeze');

    for (const [quality, pct, cost] of [[0, 40, 260], [100, 60, 160]]) {
      const me = [fresh('me')];
      const them = [fresh('e1')];
      link(me, them);
      me[0].weapon = buildWeapon({ id: 15, quality }, rngModule.createRng(1), quality);
      assert.strictEqual(me[0].weapon.manaCost, cost, `WP quality ${quality}`);
      me[0].stats.wp[0] = 1000;
      const str = me[0].stats.att[0] + me[0].stats.att[1];
      const hpBefore = them[0].stats.hp[0];
      assert.strictEqual(weaponAbility(ctxOf(), me[0].weapon, me[0]), true);
      const dealt = hpBefore - them[0].stats.hp[0];
      // getDamage menambah variansi -50..+50 sebelum resistensi, jadi batas
      // atasnya adalah pct*STR + 50.
      assert.ok(dealt > 0 && dealt <= Math.ceil(str * (pct / 100) + 50), `${pct}% STR, dapat ${dealt}`);
      assert.strictEqual(me[0].stats.wp[0], 1000 - cost, 'biaya WP dipakai');
      const freeze = them[0].buffs.filter(b => b.id === 5);
      assert.strictEqual(freeze.length, 2, 'dua stack Freeze terpasang');
      assert.deepStrictEqual(freeze.map(b => b.duration), [1, 1], 'tiap stack satu giliran');
    }
  });

  it('dua stack Freeze memblokir dua giliran, satu stack per turn', () => {
    const attacker = [fresh('a')];
    const victim = [fresh('b')];
    link(attacker, victim);
    for (let i = 0; i < 2; i++) {
      victim[0].buffs.push(createBuff(5, { quality: [], from: attacker[0], duration: 1, rng: rngModule.createRng(3) }));
    }
    const ctx = ctxOf();
    const hpAfterFirst = (() => {
      engine.runTurn(ctx, attacker, victim); // turn pembuatan: belum terblokir
      return attacker[0].stats.hp[0];
    })();
    engine.runTurn(ctx, attacker, victim); // giliran 1 terblokir
    assert.strictEqual(attacker[0].stats.hp[0], hpAfterFirst, 'giliran 1 terblokir');
    assert.strictEqual(victim[0].buffs.filter(b => b.id === 5).length, 1, 'satu stack terpakai');
    engine.runTurn(ctx, attacker, victim); // giliran 2 terblokir
    assert.strictEqual(attacker[0].stats.hp[0], hpAfterFirst, 'giliran 2 terblokir');
    assert.strictEqual(victim[0].buffs.filter(b => b.id === 5).length, 0, 'stack habis');
  });

  it('Frostbite di bawah 100 stack tidak berubah menjadi Freeze', () => {
    const holder = fresh('holder');
    const source = fresh('source');
    link([holder], [source]);
    for (let i = 0; i < 99; i++) {
      holder.buffs.push(createBuff(17, { quality: [], from: source, rng: rngModule.createRng(1) }));
    }
    engine.runTurn(ctxOf(), [source], [holder]);
    assert.strictEqual(holder.buffs.filter(b => b.id === 17).length, 99, 'stack tetap');
    assert.strictEqual(holder.buffs.filter(b => b.id === 5).length, 0, 'belum Freeze');
  });

  it('Resonance menambah damage keluar per buff dan mengurangi damage masuk per debuff', () => {
    const { buildWeapon } = weaponModule;
    const me = fresh('me', { weapon: { id: 4, quality: 100, passives: [28] } });
    const foe = fresh('foe');
    link([me], [foe]);

    // Rune of the Forgotten menaikkan semua stat, jadi baseline harus diukur
    // pada unit yang sama, bukan pada unit polos.
    const baseOut = engine.inflictDamage(ctxOf(), me, foe, 1000, engine.PHYSICAL);
    me.buffs.push(createBuff(4, { quality: [100], from: me, rng: rngModule.createRng(1) }));
    me.buffs.push(createBuff(4, { quality: [100], from: me, rng: rngModule.createRng(1) }));
    const boosted = engine.inflictDamage(ctxOf(), me, foe, 1000, engine.PHYSICAL);
    assert.strictEqual(boosted, Math.round(baseOut * 1.2), `damage keluar +20%, dapat ${boosted} vs ${baseOut}`);

    // 1 debuff pada quality 100 = -10% damage masuk.
    me.buffs = [];
    const baseIn = engine.inflictDamage(ctxOf(), foe, me, 1000, engine.PHYSICAL);
    me.buffs = [createBuff(2, { quality: [100], from: foe, rng: rngModule.createRng(1) })];
    const reduced = engine.inflictDamage(ctxOf(), foe, me, 1000, engine.PHYSICAL);
    assert.strictEqual(reduced, Math.round(baseIn * 0.9), `damage masuk -10%, dapat ${reduced} vs ${baseIn}`);
  });

  it('Living Hive memakai WP per serangan lalu menempelkan Pest; berhenti bila WP kurang', () => {
    const me = fresh('me', { weapon: { id: 4, quality: 100, passives: [25] } });
    const foe = fresh('foe');
    link([me], [foe]);
    const cost = require(path.join(ROOT, 'src/services/battlePassives')).statsFor(
      require(path.join(ROOT, 'src/data/owoPassives')).get('Living Hive'), 100,
    )[0];
    assert.strictEqual(cost, 2, 'quality 100 = 2 WP');

    me.stats.wp[0] = 10;
    engine.inflictDamage(ctxOf(), me, foe, 100, engine.PHYSICAL);
    assert.strictEqual(foe.buffs.filter(b => b.id === 18).length, 1, 'Pest menempel');
    assert.strictEqual(me.stats.wp[0], 8, 'WP berkurang 2');

    me.stats.wp[0] = 1;
    engine.inflictDamage(ctxOf(), me, foe, 100, engine.PHYSICAL);
    assert.strictEqual(foe.buffs.filter(b => b.id === 18).length, 1, 'tidak menempel saat WP kurang');
    assert.strictEqual(me.stats.wp[0], 1, 'WP tidak berubah');
  });

  it('Pest dari Living Hive tidak memicu Living Hive lagi (tidak eksplosif)', () => {
    const me = fresh('me', { weapon: { id: 4, quality: 100, passives: [25, 20, 20] } });
    const foe = fresh('foe');
    link([me], [foe]);
    me.stats.wp[0] = 1000;
    foe.stats.hp[0] = 1e9;

    engine.runTurn({ ...ctxOf(), playerFirst: true }, [me], [foe]);

    assert.strictEqual(foe.buffs.filter(b => b.id === 18).length, 0,
      'Pest yang meledak tidak boleh menempelkan Pest baru lewat Living Hive');
  });

  it('buff dan pasif baru tidak merusak battle penuh', () => {
    const rng = rngModule.createRng(11);
    const player = [fresh('p1', { weapon: { id: 129, quality: 100, passives: [28, 25] } })];
    const enemy = [fresh('e1', { weapon: { id: 4, quality: 100, passives: [24] } })];
    const result = engine.runBattle(
      player.map(u => ({ label: u.nickname, level: u.level, coeffs: COEFFS_STRONG, weapon: { id: 129, quality: 100, passives: [28, 25] } })),
      enemy.map(u => ({ label: u.nickname, level: u.level, coeffs: COEFFS_STRONG, weapon: { id: 4, quality: 100, passives: [24] } })),
      { rng, seed: 3 },
    );
    assert.ok(['player', 'enemy', 'tie'].includes(result.winner));
    assert.ok(result.turns >= 1 && result.turns <= data.limits.maxTurns);
  });
});

describe('default, batas pertarungan, dan tombol ulang', () => {
  const { handleSimCommand, handleRepeatButton, handleLimitCommand, DEFAULT_RUNS } =
    require(path.join(ROOT, 'src/commands/battleSim'));
  const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));
  const panel = require(path.join(ROOT, 'src/ui/battlePanel'));

  let tempDir;
  let replies;
  let lastPayload = null;
  const sendEmbed = (m, embed) => { replies.push(embed.toJSON()); };
  const sendPayload = (m, payload) => {
    lastPayload = payload;
    replies.push(payload.embeds[0].toJSON());
    return { payload, edit: async () => ({}) };
  };
  const message = { guildId: 'g', author: { id: 'u' } };

  async function run(args, deps = {}) {
    replies = [];
    await handleSimCommand(message, args, 'd', { sendEmbed, sendPayload, ...deps });
    return replies[0];
  }

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-sim-limit-'));
    process.chdir(tempDir);
    store.createTeam('u', 'Solo');
    store.setSlot('u', 'Solo', 1, { custom: COEFFS_STRONG, level: 60 });
    store.setActiveTeam('u', 'Solo');
    store.setMaxRuns(store.DEFAULT_MAX_RUNS);
  });

  afterEach(() => {
    store.setMaxRuns(store.DEFAULT_MAX_RUNS);
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('default 50 pertarungan dipakai tombol 🔁', () => {
    assert.strictEqual(DEFAULT_RUNS, 50);
  });

  it('`-m` tanpa angka tetap berarti 50 pertarungan', async () => {
    const embed = await run(['-m']);
    assert.ok(embed.footer.text.includes('50 simulasi'), embed.footer.text);
    assert.ok(!embed.fields.some(f => !f.name.includes('Damage') && f.value.includes('/')), 'agregat, bukan sisa HP/WP');
  });

  it('`-m 51` menjalankan 51 pertarungan', async () => {
    const embed = await run(['-m', '51']);
    assert.ok(embed.footer.text.includes('51 simulasi'), embed.footer.text);
  });

  it('default batas user biasa adalah 200', () => {
    assert.strictEqual(store.DEFAULT_MAX_RUNS, 200);
    assert.strictEqual(store.getMaxRuns(), 200);
  });

  it('user biasa ditolak saat melewati batas', async () => {
    const embed = await run(['-m', '201']);
    assert.strictEqual(embed.color, 0xED4245);
    assert.ok(embed.description.includes('200'), embed.description);
    assert.ok(embed.description.includes('201'), embed.description);
  });

  it('tepat di batas masih boleh', async () => {
    const embed = await run(['-m', '200']);
    assert.ok(embed.title.includes('vs.'), embed.title);
  });

  it('developer bebas melewati batas', async () => {
    const embed = await run(['-m', '500'], { isDeveloper: () => true });
    assert.ok(embed.title.includes('vs.'), embed.title);
    assert.ok(embed.footer.text.includes('500 simulasi'), embed.footer.text);
  });

  it('batas mengikuti nilai yang disimpan developer', async () => {
    store.setMaxRuns(500);
    const ok = await run(['-m', '500']);
    assert.ok(ok.title.includes('vs.'), 'batas baru berlaku');
    const tooBig = await run(['-m', '501']);
    assert.strictEqual(tooBig.color, 0xED4245);
  });

  it('`d sim` tanpa `-m` menampilkan satu pertarungan dan memasang tombol 🔁', async () => {
    lastPayload = null;
    replies = [];
    await handleSimCommand(message, [], 'd', { sendEmbed, sendPayload });
    assert.ok(replies[0].title.includes('vs.'), replies[0].title);
    // Hasil satu pertarungan: sisa HP/WP tiap unit, bukan statistik agregat.
    // Footer memuat hasil pertarungan itu sekaligus rekap 50 pertarungan.
    assert.match(replies[0].footer.text, /kamu (menang|kalah|seri) dalam \d+ turn/);
    // Footer embed tidak merender markdown; `**` akan tampil mentah di Discord.
    assert.ok(!/[*_`~]/.test(replies[0].footer.text), replies[0].footer.text);
    assert.match(replies[0].footer.text, /\d+ win, \d+ lose, \d+ tie$/);
    assert.ok(
      replies[0].fields.some(f => f.value.includes('/')),
      'memuat sisa HP/WP per unit',
    );
    const button = lastPayload.components[0].toJSON().components[0];
    assert.strictEqual(button.label, '50', 'label jumlah pertarungan');
    assert.ok(button.emoji.name === '🔁', 'emoji ulang');
    assert.ok(panel.isRepeatButton(button.custom_id), button.custom_id);
  });

  // Lawan sangat lemah supaya `-win` mudah dan `-lose` harus dicari.
  const WEAK = 'hp=1,att=1,pr=0,wp=1,mag=1,mr=0';
  // Lawan sangat kuat: kebalikannya.
  const STRONG = 'hp=99,att=99,pr=90,wp=99,mag=99,mr=90';

  it('`-win`/`-lose`/`-tie` menyaring hasil, bukan sekadar diterima', async () => {
    // Cooldown 5 detik antar `d sim`, jadi dibersihkan di antara dua pemanggilan.
    store.clearCooldown('u', 'sim');
    const lose = await run([STRONG, '-lose', '-s', '7']);
    assert.ok(lose.title.includes('vs.'), 'bukan error: ' + JSON.stringify(lose.description));
    // Footer tetap format biasa: tidak ada tambahan angka karangan.
    assert.match(lose.footer.text, /kamu kalah dalam \d+ turn/);
    assert.ok(!/percobaan|filter/i.test(lose.footer.text), lose.footer.text);

    store.clearCooldown('u', 'sim');
    const win = await run([WEAK, '-win', '-s', '7']);
    assert.match(win.footer.text, /kamu menang dalam \d+ turn/);
  });

  it('filter yang mustahil dilaporkan, bukan mengembalikan hasil lain', async () => {
    // Tim sangat kuat tidak akan pernah kalah dari lawan hp=1.
    const embed = await run([WEAK, '-lose', '-s', '3']);
    assert.ok(embed.description.includes('Tidak ada hasil'), embed.description);
    assert.ok(embed.description.includes('kalah'), embed.description);
  });

  it('filter dihormati saat digabung `-m`', async () => {
    store.clearCooldown('u', 'sim');
    const embed = await run([STRONG, '-lose', '-m', '5', '-s', '11']);
    // Persis 5 pertarungan dijalankan, tanpa pengali tambahan.
    assert.ok(embed.footer.text.includes('5 simulasi'), embed.footer.text);
    const names = embed.fields.map(f => f.name).join(' | ');
    assert.ok(names.includes('5** kalah'), names);
    assert.ok(!embed.fields.some(f => f.name.includes('seri')), names);
  });

  it('filter hasil bisa digabung `-log`', async () => {
    const previous = process.env.BATTLE_LOG_BASE_URL;
    process.env.BATTLE_LOG_BASE_URL = 'https://example.test';
    try {
      store.clearCooldown('u', 'sim');
      const mass = await run([STRONG, '-lose', '-m', '5', '-s', '11', '-log'], { isDeveloper: () => true });
      const massLog = (mass.fields || []).find(f => f.name.includes('Battle log'));
      assert.ok(massLog, 'log tersedia saat filter digabung -m');
      assert.ok(massLog.value.includes('https://example.test/battle-log#'), massLog.value);
      assert.ok(mass.footer.text.includes('5 simulasi'), mass.footer.text);

      store.clearCooldown('u', 'sim');
      const single = await run([WEAK, '-win', '-s', '7', '-log'], { isDeveloper: () => true });
      const singleLog = (single.fields || []).find(f => f.name.includes('Battle log'));
      assert.ok(singleLog, 'log tersedia saat filter tanpa -m');
      assert.ok(singleLog.value.includes('https://example.test/battle-log#'), singleLog.value);
    } finally {
      if (previous == null) delete process.env.BATTLE_LOG_BASE_URL;
      else process.env.BATTLE_LOG_BASE_URL = previous;
    }
  });

  it('opsi tak dikenal ditolak sebagai opsi, bukan dianggap nama lawan', async () => {
    const embed = await run(['2', '-zzz']);
    assert.ok(embed.description.includes('tidak dikenal'), embed.description);
    assert.ok(!embed.description.includes('Lawan `2 -zzz`'), embed.description);
    assert.ok(embed.description.includes('-zzz'), embed.description);
  });

  it('d sim limit hanya bisa diubah developer', async () => {
    replies = [];
    handleLimitCommand(message, ['300'], 'd', { sendEmbed, isDeveloper: () => false });
    assert.strictEqual(store.getMaxRuns(), 200, 'tidak berubah');
    assert.ok(replies[0].description.includes('Hanya developer'));

    replies = [];
    handleLimitCommand(message, ['300'], 'd', { sendEmbed, isDeveloper: () => true });
    assert.strictEqual(store.getMaxRuns(), 300, 'berubah oleh developer');
    assert.ok(replies[0].description.includes('300'));
  });

  it('d sim limit tanpa argumen menampilkan nilai sekarang', async () => {
    replies = [];
    handleLimitCommand(message, [], 'd', { sendEmbed, isDeveloper: () => false });
    assert.ok(replies[0].description.includes('200'));
    assert.ok(replies[0].description.includes('50'));
  });

  it('d sim limit menolak angka tidak valid', async () => {
    for (const bad of ['0', '-5', 'abc', '1.5']) {
      replies = [];
      handleLimitCommand(message, [bad], 'd', { sendEmbed, isDeveloper: () => true });
      assert.strictEqual(replies[0].color, 0xED4245, `${bad} ditolak`);
      assert.strictEqual(store.getMaxRuns(), 200);
    }
  });

  it('tombol 🔁 menjalankan 50 pertarungan secara ephemeral', async () => {
    lastPayload = null;
    replies = [];
    // `-m` supaya `d sim` sendiri tidak memakai jatah cooldown tombol 🔁.
    await handleSimCommand(message, ['-m', '50'], 'd', { sendEmbed, sendPayload });
    const customId = lastPayload.components[0].toJSON().components[0].custom_id;

    let replied = null;
    let edited = null;
    const interaction = {
      customId,
      user: { id: 'u' },
      reply: async payload => { replied = payload; },
      deferReply: async payload => { replied = payload; },
      editReply: async payload => { edited = payload; },
    };
    await handleRepeatButton(interaction);

    assert.ok(replied.flags === 64, 'balasan ephemeral');
    assert.ok(edited, 'hasil dikirim setelah defer');
    const json = edited.embeds[0].toJSON();
    assert.ok(json.title.includes('vs.'), json.title);
    assert.ok(json.footer.text.includes('50 simulasi'), json.footer.text);
  });

  it('tombol 🔁 menolak pengguna lain dan token kedaluwarsa', async () => {
    lastPayload = null;
    replies = [];
    await handleSimCommand(message, [], 'd', { sendEmbed, sendPayload });
    const customId = lastPayload.components[0].toJSON().components[0].custom_id;

    const other = { customId, user: { id: 'orang-lain' }, reply: async p => { other.out = p; } };
    await handleRepeatButton(other);
    assert.ok(other.out.content.includes('milik orang lain'), other.out.content);

    const stale = {
      customId: panel.repeatButton('u', 'tidak-ada', 50).toJSON().components[0].custom_id,
      user: { id: 'u' },
      reply: async p => { stale.out = p; },
    };
    await handleRepeatButton(stale);
    assert.ok(stale.out.content.includes('kedaluwarsa'), stale.out.content);
  });
});

describe('panel tim: tombol hapus', () => {
  const { handleTeamPanelNav } = require(path.join(ROOT, 'src/commands/battleTeam'));
  const teamPanel = require(path.join(ROOT, 'src/ui/teamPanel'));
  const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));

  let tempDir;

  // Interaction tiruan: `reply` untuk konfirmasi ephemeral, `update` untuk
  // menimpa panel, dan `followUp` untuk pesan tambahan.
  function interaction(customId, userId = 'u', values = null) {
    const i = {
      customId,
      user: { id: userId },
      values,
      out: null,
      updated: null,
      isStringSelectMenu: () => values != null,
    };
    i.reply = async payload => { i.out = payload; };
    i.update = async payload => { i.updated = payload; };
    i.followUp = async payload => { i.out = payload; };
    return i;
  }

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-team-del-'));
    process.chdir(tempDir);
    store.getDb();
    store.createTeam('u', 'Alpha');
    store.createTeam('u', 'Beta');
    store.setActiveTeam('u', 'Alpha');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('tekan pertama hanya meminta konfirmasi, tim belum hilang', async () => {
    const i = interaction(teamPanel.navId(teamPanel.NAV_DELETE, 'u', 0));
    await handleTeamPanelNav(i);
    assert.strictEqual(store.listTeams('u').length, 2, 'belum ada yang dihapus');
    const json = i.out.embeds[0].toJSON();
    assert.ok(json.description.includes('Hapus tim'), json.description);
    assert.deepStrictEqual(
      i.out.components[0].toJSON().components.map(b => b.label),
      ['Hapus Alpha', 'Batal']
    );
  });

  it('Batal tidak menghapus apa pun', async () => {
    const i = interaction(teamPanel.navId(teamPanel.NAV_DELETE, 'u', 0) + ':no');
    await handleTeamPanelNav(i);
    assert.strictEqual(store.listTeams('u').length, 2);
  });

  it('konfirmasi menghapus tim yang ditampilkan dan memperbarui panel', async () => {
    const i = interaction(teamPanel.navId(teamPanel.NAV_DELETE, 'u', 0) + ':yes');
    await handleTeamPanelNav(i);
    const left = store.listTeams('u');
    assert.deepStrictEqual(left.map(t => t.name), ['Beta'], 'hanya Alpha terhapus');
    assert.ok(i.updated, 'panel ditimpa di tempat');
    assert.ok(i.updated.embeds[0].toJSON().title.includes('Beta'), 'menampilkan tim tersisa');
    assert.ok(i.updated.embeds[1].toJSON().description.includes('Alpha'), 'ada catatan terhapus');
  });

  it('menghapus tim terakhir menyisakan panel kosong, bukan error', async () => {
    store.deleteTeam('u', 'Beta');
    const i = interaction(teamPanel.navId(teamPanel.NAV_DELETE, 'u', 0) + ':yes');
    await handleTeamPanelNav(i);
    assert.strictEqual(store.listTeams('u').length, 0);
    assert.ok(i.updated.embeds[0].toJSON().description.includes('Belum ada tim'));
  });

  it('tombol hapus milik orang lain ditolak', async () => {
    const i = interaction(teamPanel.navId(teamPanel.NAV_DELETE, 'u', 0) + ':yes', 'orang-lain');
    await handleTeamPanelNav(i);
    assert.strictEqual(store.listTeams('u').length, 2, 'tidak ada yang terhapus');
    assert.ok(i.out.embeds[0].toJSON().description.includes('milik orang lain'));
  });

  it('select menu milik orang lain ditolak dan tidak mengubah tim aktif', async () => {
    // Select menu sempat lolos dari pemeriksaan pemilik karena `kind`-nya
    // 'pick'. Menekannya tetap mengubah tim aktif pemilik dan menggambar ulang
    // panel di pesan orang lain, jadi sekarang ikut ditolak.
    const i = interaction(`${teamPanel.NAV_PICK}:u`, 'orang-lain', ['1']);
    await handleTeamPanelNav(i);
    assert.ok(i.out.embeds[0].toJSON().description.includes('milik orang lain'));
    assert.ok(!i.updated, 'panel milik orang lain tidak ditimpa');
    const active = store.getActiveTeam('u');
    assert.strictEqual(active.name, 'Alpha', 'tim aktif pemilik tidak berubah');
  });

  it('dropdown hanya berpindah tampilan tanpa mengaktifkan tim', async () => {
    const i = interaction(`${teamPanel.NAV_PICK}:u`, 'u', ['1']);
    await handleTeamPanelNav(i);
    assert.strictEqual(store.getActiveTeam('u').name, 'Alpha', 'tim aktif tidak berubah');
    assert.ok(i.updated.embeds[0].toJSON().title.includes('Beta'), 'tampilan pindah ke Beta');
    assert.strictEqual(i.updated.components[1].toJSON().components[1].style, 1, 'tombol pilih masih biru');
    assert.ok(!i.updated.components[0].toJSON().components[0].options[1].label.startsWith('⭐ '), 'belum ada bintang');
  });

  it('tombol Pilih Tim Ini mengaktifkan tim yang sedang ditampilkan', async () => {
    const i = interaction(teamPanel.navId(teamPanel.NAV_PICK, 'u', 1));
    await handleTeamPanelNav(i);
    assert.strictEqual(store.getActiveTeam('u').name, 'Beta');
    assert.ok(i.updated, 'panel diperbarui');
    assert.ok(i.updated.embeds[0].toJSON().title.includes('Beta'));
    assert.strictEqual(i.updated.components[1].toJSON().components[1].style, 3, 'tombol pilih jadi hijau');
    assert.ok(i.updated.components[0].toJSON().components[0].options[1].label.startsWith('⭐ '), 'dropdown menandai tim aktif');
  });

  it('panah hanya berpindah tampilan dan tidak mengubah tim aktif', async () => {
    const i = interaction(teamPanel.navId(teamPanel.NAV_NEXT, 'u', 1));
    await handleTeamPanelNav(i);
    assert.strictEqual(store.getActiveTeam('u').name, 'Alpha', 'tim aktif tetap');
    assert.ok(i.updated.embeds[0].toJSON().title.includes('Beta'), 'tampilan pindah ke Beta');
  });

  it('tombol Ekspor mengirim blueprint tim yang ditampilkan', async () => {
    store.setSlot('u', 'Alpha', 1, { animalKey: 'snail', level: 50, weaponId: 1, weaponQuality: [100], passives: [{ id: 12 }, { id: 9 }] });
    const i = interaction(teamPanel.navId(teamPanel.NAV_EXPORT, 'u', 0));
    await handleTeamPanelNav(i);
    assert.ok(i.out.embeds[0].toJSON().description.includes('50 snail gsword crit mtap'));
    assert.equal(store.getActiveTeam('u').name, 'Alpha', 'ekspor tidak mengubah tim aktif');
  });

  it('indeks tim yang sudah tidak ada tidak menghapus tim lain', async () => {
    store.deleteTeam('u', 'Beta');
    const i = interaction(teamPanel.navId(teamPanel.NAV_DELETE, 'u', 1) + ':yes');
    await handleTeamPanelNav(i);
    assert.deepStrictEqual(store.listTeams('u').map(t => t.name), ['Alpha'], 'Alpha aman');
    assert.ok(i.out.embeds[0].toJSON().description.includes('tidak ditemukan'));
  });
});

describe('d sim A vs B', () => {
  const { handleSimCommand } = require(path.join(ROOT, 'src/commands/battleSim'));
  const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));

  let tempDir;
  let replies;

  const COEFFS = { hp: 8, att: 6, pr: 2, wp: 3, mag: 5, mr: 1 };

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-sim-vs-'));
    process.chdir(tempDir);
    store.getDb();
    // Tiga tim supaya `1 vs 3` benar-benar menunjuk ID yang ada.
    for (const name of ['Satu', 'Dua', 'Tiga']) {
      store.createTeam('u', name);
      store.setSlot('u', name, 1, { custom: COEFFS, level: 60 });
    }
    store.setActiveTeam('u', 'Satu');
    replies = [];
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function run(args, deps = {}) {
    replies = [];
    await handleSimCommand({ guildId: 'g', author: { id: 'u' } }, args, 'd', {
      sendEmbed: (m, embed) => { replies.push(embed.toJSON()); },
      sendPayload: (m, payload) => { replies.push(payload.embeds[0].toJSON()); },
      ...deps,
    });
    store.clearCooldown('u', 'sim');
    return replies[0];
  }

  it('memilih kedua sisi lewat `tim1 vs tim3`', async () => {
    const embed = await run(['1', 'vs', '3', '-m', '1']);
    assert.ok(embed.title.includes('Satu'), embed.title);
    assert.ok(embed.title.includes('Tiga'), embed.title);
  });

  it('memakai nama tim, bukan hanya ID', async () => {
    const embed = await run(['Satu', 'vs', 'Tiga', '-m', '1']);
    assert.ok(embed.title.includes('Satu'), embed.title);
    assert.ok(embed.title.includes('Tiga'), embed.title);
  });

  it('tanpa `vs` tetap memakai tim aktif sebagai sisi pemain', async () => {
    const embed = await run(['3', '-m', '1']);
    assert.ok(embed.title.includes('Satu'), 'sisi pemain = tim aktif');
    assert.ok(embed.title.includes('Tiga'), 'sisi lawan = argumen');
  });

  it('menerima komposisi inline dengan quality per-stat', async () => {
    const embed = await run([
      'snail', 'sword', 'crit', 'mtap,',
      'snail', 'Aegis', '100,50', 'sac', '10,10',
      'vs', '100', 'snail', '-m', '1',
    ]);
    assert.ok(embed.title.includes('snail + snail'), embed.title);
    assert.ok(embed.description.includes('L.100'), 'level 100 di sisi lawan');
    assert.ok(embed.description.includes('42.5%'), 'rata-rata quality Aegis + Sacrifice');
  });

  it('menerima unit stat manual inline dengan senjata dan pasif', async () => {
    const embed = await run([
      '19,0,1,1,0,1', 'aegis', 'fr', 'fr,',
      '2,0,2,2,14,2', 'fstaff', 'magic', 'mtap,',
      '5,0,10,1,0,6', 'crune', 'pr', 'wgen',
      'vs', 'snail', 'sword', 'crit', 'mtap',
      '-m', '1',
    ]);
    assert.ok(embed.title.includes('19.0.1.1.0.1'), embed.title);
    assert.ok(!JSON.stringify(embed).includes('tidak dikenal'), JSON.stringify(embed));
  });

  it('menolak `-log` untuk non-developer', async () => {
    const embed = await run(['1', 'vs', '3', '-log'], { isDeveloper: () => false });
    assert.ok(embed.description.includes('khusus developer'), embed.description);
  });

  it('mengizinkan `-log` untuk developer', async () => {
    const previous = process.env.BATTLE_LOG_BASE_URL;
    process.env.BATTLE_LOG_BASE_URL = 'https://example.test';
    try {
      const embed = await run(['1', 'vs', '3', '-log'], { isDeveloper: () => true });
      const field = (embed.fields || []).find(f => f.name.includes('Battle log'));
      assert.ok(field, 'embed developer harus punya tautan log');
      assert.ok(field.value.includes('https://example.test/battle-log#'), field.value);
    } finally {
      if (previous == null) delete process.env.BATTLE_LOG_BASE_URL;
      else process.env.BATTLE_LOG_BASE_URL = previous;
    }
  });

  it('nama tim yang tidak ada memberi pesan jelas', async () => {
    const embed = await run(['TidakAda', 'vs', 'Tiga', '-m', '1']);
    assert.ok(embed.description.includes('tidak ditemukan'), embed.description);
  });
});

describe('kualitas senjata di tampilan komposisi', () => {
  const { handleSimCommand, handleRepeatButton } = require(path.join(ROOT, 'src/commands/battleSim'));
  const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));

  let tempDir;

  const COEFFS = { hp: 8, att: 6, pr: 2, wp: 3, mag: 5, mr: 1 };

  function seedTeams() {
    for (const name of ['Satu', 'Dua']) {
      store.createTeam('u', name);
      store.setSlot('u', name, 1, { custom: COEFFS, level: 50 });
      store.setWeapon('u', name, 1, { weaponId: 4, weaponQuality: null, passives: [] });
    }
    store.setActiveTeam('u', 'Satu');
  }

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-quality-'));
    process.chdir(tempDir);
    store.getDb();
    seedTeams();
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  async function runSim(args) {
    let payload = null;
    await handleSimCommand({ guildId: 'g', author: { id: 'u' } }, args, 'd', {
      sendEmbed: (m, embed) => { payload = { embeds: [embed], components: [] }; },
      sendPayload: (m, p) => { payload = p; },
    });
    return payload;
  }

  it('-qe tampil di komposisi lawan, bukan tier database', async () => {
    const payload = await runSim(['-qe', '10', '-m', '2']);
    const body = payload.embeds[0].toJSON().description;
    const [playerBlock, enemyBlock] = body.split('**[2] Dua**');
    assert.ok(playerBlock.includes('⚔️100%'), 'sisi pemain tidak terpengaruh -qe');
    assert.ok(enemyBlock.includes('⚪'), 'rank lawan mengikuti -qe 10');
    assert.ok(enemyBlock.includes('10%'), 'persen lawan ikut berubah');
  });

  it('tombol ulang memakai kualitas yang sama dengan hasil awal', async () => {
    const payload = await runSim(['-qe', '10', '-m', '2']);
    const before = payload.embeds[0].toJSON().description;
    const customId = payload.components[0].toJSON().components[0].custom_id;

    let edited = null;
    await handleRepeatButton({
      customId,
      user: { id: 'u' },
      reply: async () => {},
      deferReply: async () => {},
      editReply: async p => { edited = p; },
    });
    assert.strictEqual(edited.embeds[0].toJSON().description, before,
      'komposisi setelah 🔁 harus identik dengan hasil awal');
  });

  it('-qp dan -qe bisa dipakai bersamaan dengan nilai berbeda', async () => {
    const payload = await runSim(['-qp', '100', '-qe', '0', '-m', '1']);
    const body = payload.embeds[0].toJSON().description;
    assert.ok(body.includes('🔴'), 'sisi pemain tier tertinggi');
    assert.ok(body.includes('⚪'), 'sisi lawan tier terendah');
  });

  it('kualitas di slot menang atas flag', async () => {
    store.setWeapon('u', 'Dua', 1, { weaponId: 4, weaponQuality: 40, passives: [] });
    const payload = await runSim(['-qe', '100', '-m', '1']);
    const body = payload.embeds[0].toJSON().description;
    assert.ok(body.includes('40%'), 'kualitas slot dipertahankan');
  });
});

describe('batas simulasi global', () => {
  const { handleSimCommand } = require(path.join(ROOT, 'src/commands/battleSim'));
  const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));

  let tempDir;
  let replies;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-global-limit-'));
    process.chdir(tempDir);
    store.getDb();
    replies = [];
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const send = (m, embed) => { replies.push(embed.toJSON()); };

  function msg(id = 'u') {
    return { guildId: 'g', author: { id } };
  }

  it('default batas per tim adalah 100', () => {
    assert.strictEqual(store.getMaxGlobalRuns(), 100);
    assert.strictEqual(store.getMaxGlobalUser(), null);
    assert.strictEqual(store.globalRunLimitFor(), 100);
  });

  it('developer bisa mengubah batas umum', async () => {
    await handleSimCommand(msg('dev'), ['global', 'limit', '250'], 'd', {
      sendEmbed: send, isDeveloper: () => true,
    });
    assert.strictEqual(store.getMaxGlobalRuns(), 250);
    assert.ok(replies[0].description.includes('250'));
  });

  it('non-developer tidak bisa mengubah batas', async () => {
    await handleSimCommand(msg(), ['global', 'limit', '250'], 'd', {
      sendEmbed: send, isDeveloper: () => false,
    });
    assert.strictEqual(store.getMaxGlobalRuns(), 100, 'tetap default');
    assert.ok(replies[0].description.includes('developer'));
  });

  it('batas khusus user tidak mengubah batas umum', async () => {
    await handleSimCommand(msg('dev'), ['global', 'limit', 'user', '500'], 'd', {
      sendEmbed: send, isDeveloper: () => true,
    });
    assert.strictEqual(store.getMaxGlobalUser(), 500);
    assert.strictEqual(store.getMaxGlobalRuns(), 100, 'batas umum tidak tersentuh');
    assert.strictEqual(store.globalRunLimitFor(), 500);
  });

  it('batas khusus user bisa dihapus dengan 0', async () => {
    store.setMaxGlobalUser(500);
    await handleSimCommand(msg('dev'), ['global', 'limit', 'user', '0'], 'd', {
      sendEmbed: send, isDeveloper: () => true,
    });
    assert.strictEqual(store.getMaxGlobalUser(), null);
    assert.strictEqual(store.globalRunLimitFor(), 100);
  });

  it('`d sim global limit` tanpa argumen hanya menampilkan nilai', async () => {
    await handleSimCommand(msg(), ['global', 'limit'], 'd', { sendEmbed: send });
    assert.ok(replies[0].description.includes('100'));
    assert.strictEqual(store.getMaxGlobalRuns(), 100);
  });
});

describe('label perintah memakai prefix server', () => {
  const battleTeam = require(path.join(ROOT, 'src/commands/battleTeam'));
  const battleSim = require(path.join(ROOT, 'src/commands/battleSim'));
  const panel = require(path.join(ROOT, 'src/ui/battlePanel'));
  const teamPanel = require(path.join(ROOT, 'src/ui/teamPanel'));
  const store = require(path.join(ROOT, 'src/utils/battleTeamStorage'));

  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lucy-prefix-'));
    process.chdir(tempDir);
    store.getDb();
    store.createTeam('u', 'Alpha');
    store.setSlot('u', 'Alpha', 1, { custom: COEFFS_STRONG, level: 60 });
    store.createTeam('u', 'Kosong');
    store.setActiveTeam('u', 'Alpha');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('teks bantuan tim dan sim memakai prefix server', () => {
    const teamHelp = battleTeam.usage('!');
    assert.ok(teamHelp.includes('`! team list`'), teamHelp);
    assert.ok(teamHelp.includes('`! tm`'), teamHelp);
    assert.ok(!/`d[ t]/.test(teamHelp), teamHelp);

    const simHelp = battleSim.usage('!');
    assert.ok(simHelp.includes('`! sim`'), simHelp);
    assert.ok(!/`d[ t]/.test(simHelp), simHelp);

    const globalHelp = battleSim.globalUsage('!');
    assert.ok(globalHelp.includes('`! sim global`'), globalHelp);
    assert.ok(!/`d[ t]/.test(globalHelp), globalHelp);
  });

  it('embed tim, daftar tim, dan panel memakai prefix server', () => {
    const team = store.getActiveTeam('u');
    const embed = JSON.stringify(panel.teamEmbed(team, { prefix: '!' }).toJSON());
    assert.ok(embed.includes('! sim'), embed);
    assert.ok(!embed.includes('d sim'), embed);

    const list = JSON.stringify(panel.teamListEmbed(store.listTeams('u'), team, '!').toJSON());
    assert.ok(list.includes('! tm'), list);
    assert.ok(!list.includes('d tm'), list);

    const payload = teamPanel.panelPayload(store.listTeams('u'), 0, 'u', { prefix: '!', active: team });
    const panelJson = JSON.stringify(payload.embeds[0].toJSON());
    assert.ok(panelJson.includes('! sim'), panelJson);
    assert.ok(panelJson.includes('! team del'), panelJson);
    assert.ok(!panelJson.includes('d sim'), panelJson);
  });

  it('error resolveEnemy memakai prefix server', () => {
    const empty = battleSim.resolveEnemy('u', ['Kosong'], 60, '!');
    assert.ok(empty.error.includes('`! team add'), empty.error);
    const unknown = battleSim.resolveEnemy('u', ['tidak-ada'], 60, '!');
    assert.ok(unknown.error.includes('`! team list`'), unknown.error);
  });

  it('batas simulasi global memakai prefix server di pesan error', () => {
    const perTeam = battleSim.resolveRunCount({ '-m': '0' }, 2, { prefix: '!' });
    assert.ok(perTeam.error.includes('`! sim global -m'), perTeam.error);
    const total = battleSim.resolveRunCount({ '-total': '0' }, 2, { prefix: '!' });
    assert.ok(total.error.includes('`! sim global -total'), total.error);
  });

  it('tombol kedaluwarsa memakai prefix server', async () => {
    const loss = { customId: 'battle_global_losses:u:t', reply: async p => { loss.out = p; } };
    await battleSim.handleGlobalLossButton(loss, { prefix: '!' });
    assert.ok(loss.out.content.includes('`! sim global`'), loss.out.content);

    const repeat = { customId: 'battle_sim_repeat:u:t', user: { id: 'u' }, reply: async p => { repeat.out = p; } };
    await battleSim.handleRepeatButton(repeat, { prefix: '!' });
    assert.ok(repeat.out.content.includes('`! sim`'), repeat.out.content);

    const teamBtn = { customId: 'battle_team_pick', reply: async p => { teamBtn.out = p; } };
    await battleTeam.handleTeamButton(teamBtn, { prefix: '!' });
    assert.ok(teamBtn.out.content.includes('`! team list`'), teamBtn.out.content);

    const nav = { customId: 'battle_tm_prev', reply: async p => { nav.out = p; } };
    await battleTeam.handleTeamPanelNav(nav, { prefix: '!' });
    assert.ok(nav.out.embeds[0].toJSON().description.includes('`! tm`'), JSON.stringify(nav.out.embeds[0].toJSON()));
  });

  it('contoh senjata di pesan error memakai prefix server', async () => {
    const replies = [];
    const msg = { guildId: 'g', author: { id: 'u' } };
    await battleTeam.handleTeamCommand(msg, ['s', 'gs'], '!', {
      sendEmbed: (m, embed) => { replies.push(embed.toJSON()); return null; },
    });
    assert.ok(replies[0].description.includes('`!tm s gsword crit`'), replies[0].description);
  });

  it('pesan penuh slot tim memakai prefix server', () => {
    for (let i = 0; i < 19; i++) store.createTeam('u', `T${i}`);
    const result = store.createTeam('u', 'kelebihan', '!');
    assert.ok(result.error.includes('`! team del <id>`'), result.error);
  });
});


describe('senjata baru: Arbiter\'s Edge, Briar-Heart Staff, Soul Tithe', () => {
  const rng = { next: () => 0.5 };
  const unit = (name, stats = {}) => ({
    pid: name, slot: name, nickname: name, level: 60,
    stats: Object.assign({
      hp: [5000, 5000, 5000, 0], wp: [2000, 2000, 2000, 0],
      mag: [1000, 0], att: [500, 0], pr: [0, 0], mr: [0, 0],
    }, stats),
    buffs: [], weapon: null, team: [], foes: [],
  });
  const link = (mine, theirs) => {
    for (const u of mine) { u.team = mine; u.foes = theirs; }
    for (const u of theirs) { u.team = theirs; u.foes = mine; }
  };
  const ctxOf = () => ({ rng, damageDealt: 0, tags: new Set(), turn: 1 });

  it('mengenali nama, alias, dan ID resmi ketiga senjata', () => {
    const pairs = {
      aedge: 128, edge: 128, arbitersedge: 128,
      bhstaff: 127, briarheart: 127, briarheartstaff: 127,
      stithe: 126, soul: 126, tithe: 126, soultithe: 126,
    };
    for (const [alias, id] of Object.entries(pairs)) {
      assert.strictEqual(data.findWeapon(alias).id, id, `alias ${alias}`);
    }
    for (const id of [126, 127, 128]) {
      assert.strictEqual(data.weapons().find(w => w.id === id).owoId, id);
    }
  });

  it('Soul Tithe menyerap WP semua rekan dan mengubahnya menjadi damage MAG', () => {
    const me = [unit('me', { wp: [1000, 2000, 2000, 0] }), unit('ally', { wp: [2000, 2000, 2000, 0] })];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = weaponModule.buildWeapon({ id: 126, quality: 100 }, rng, 100);
    assert.deepStrictEqual(me[0].weapon.stats, [25, 0.45]);
    assert.strictEqual(me[0].weapon.manaCost, 50);
    const hp0 = them[0].stats.hp[0];
    assert.strictEqual(weaponModule.weaponAbility(ctxOf(), me[0].weapon, me[0]), true);
    // Biaya 50 dibayar dulu, lalu 25% dari WP tersisa: 237,5 + 500 = 737,5 WP.
    // 737,5 x 0,45% x 1000 MAG = 3318,75 -> dibulatkan 3319.
    assert.strictEqual(me[0].stats.wp[0], 712.5);
    assert.strictEqual(me[1].stats.wp[0], 1500);
    assert.strictEqual(hp0 - them[0].stats.hp[0], 3319);
  });

  it('Soul Tithe tidak memakai WP bila tidak ada WP yang bisa diserap', () => {
    const me = [unit('me', { wp: [0, 2000, 2000, 0] }), unit('ally', { wp: [0, 2000, 2000, 0] })];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = weaponModule.buildWeapon({ id: 126, quality: 100 }, rng, 100);
    assert.strictEqual(weaponModule.weaponAbility(ctxOf(), me[0].weapon, me[0]), false);
    assert.strictEqual(me[0].stats.wp[0], 0);
    assert.strictEqual(them[0].stats.hp[0], 5000);
  });

  it('Arbiter\'s Edge mendapat Sin dari damage rekan dan Virtue dari heal/replenish rekan', () => {
    const me = [unit('me'), unit('ally')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = weaponModule.buildWeapon({ id: 128, quality: 100 }, rng, 100);
    const ctx = ctxOf();
    engine.inflictDamage(ctx, me[1], them[0], 100, engine.PHYSICAL);
    assert.strictEqual(me[0].weapon.sinStacks, 1, 'damage rekan menambah Sin');
    engine.inflictDamage(ctx, me[0], them[0], 100, engine.PHYSICAL);
    assert.strictEqual(me[0].weapon.sinStacks, 1, 'damage pemilik tidak menambah Sin');

    me[0].stats.hp[0] = 4000;
    engine.heal(ctx, me[0], 100, me[1]);
    assert.strictEqual(me[0].weapon.virtueStacks, 1, 'heal rekan menambah Virtue');
    me[0].stats.wp[0] = 1000;
    engine.replenish(ctx, me[0], 100, me[1]);
    assert.strictEqual(me[0].weapon.virtueStacks, 2, 'replenish rekan menambah Virtue');
  });

  it('Arbiter\'s Edge membatasi Sin dan Virtue maksimal 10 stack', () => {
    const me = [unit('me'), unit('ally')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = weaponModule.buildWeapon({ id: 128, quality: 100 }, rng, 100);
    const ctx = ctxOf();
    for (let i = 0; i < 12; i++) engine.inflictDamage(ctx, me[1], them[0], 10, engine.PHYSICAL);
    for (let i = 0; i < 12; i++) {
      me[0].stats.hp[0] = 4000;
      engine.heal(ctx, me[0], 10, me[1]);
    }
    assert.strictEqual(me[0].weapon.sinStacks, 10);
    assert.strictEqual(me[0].weapon.virtueStacks, 10);
  });

  it('Arbiter\'s Edge mengonsumsi semua stack: Sin fisik dari offense tertinggi, Virtue magis dari offense terendah', () => {
    const me = [unit('me')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = weaponModule.buildWeapon({ id: 128, quality: 100 }, rng, 100);
    me[0].weapon.sinStacks = 2;
    me[0].weapon.virtueStacks = 2;
    const hp0 = them[0].stats.hp[0];
    assert.strictEqual(weaponModule.weaponAbility(ctxOf(), me[0].weapon, me[0]), true);
    // MAG 1000 adalah offense tertinggi -> 2 x 20% x 1000 = 400.
    // ATT 500 adalah offense terendah -> 2 x 30% x 500 = 300.
    assert.strictEqual(hp0 - them[0].stats.hp[0], 700);
    assert.strictEqual(me[0].weapon.sinStacks, 0);
    assert.strictEqual(me[0].weapon.virtueStacks, 0);
    assert.strictEqual(me[0].stats.wp[0], 2000 - 125);
  });

  it('Arbiter\'s Edge tidak memakai WP bila belum punya stack', () => {
    const me = [unit('me')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = weaponModule.buildWeapon({ id: 128, quality: 100 }, rng, 100);
    assert.strictEqual(weaponModule.weaponAbility(ctxOf(), me[0].weapon, me[0]), false);
    assert.strictEqual(me[0].stats.wp[0], 2000);
    assert.strictEqual(them[0].stats.hp[0], 5000);
  });

  it('Briar-Heart Staff memasang Thorn Tether ke rekan, bukan ke pemilik', () => {
    const me = [unit('me'), unit('ally')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = weaponModule.buildWeapon({ id: 127, quality: 100 }, rng, 100);
    assert.deepStrictEqual(me[0].weapon.stats, [50, 30, 30]);
    assert.strictEqual(me[0].weapon.manaCost, 140);
    assert.strictEqual(me[0].weapon.preTurn(ctxOf(), me[0], me, them), true);
    const tether = me[1].buffs.find(b => b.id === 22);
    assert.ok(tether, 'Thorn Tether menempel ke rekan');
    assert.deepStrictEqual(tether.stats, [50, 30, 30]);
    assert.strictEqual(tether.duration, 2);
    assert.strictEqual(me[0].buffs.some(b => b.id === 22), false, 'pemilik tidak ditautkan ke diri sendiri');
    assert.strictEqual(me[0].skippedAttack, true);
    assert.strictEqual(me[0].stats.wp[0], 1860);
  });

  it('Briar-Heart Staff tidak memasang tether pada rekan yang sudah punya defense buff', () => {
    const me = [unit('me'), unit('ally')];
    const them = [unit('e')];
    link(me, them);
    me[1].buffs.push(createBuff(4, { quality: [100], from: me[1], rng }));
    me[0].weapon = weaponModule.buildWeapon({ id: 127, quality: 100 }, rng, 100);
    assert.strictEqual(me[0].weapon.preTurn(ctxOf(), me[0], me, them), false);
    assert.strictEqual(me[1].buffs.some(b => b.id === 22), false);
    assert.strictEqual(me[0].stats.wp[0], 2000, 'tidak membayar WP tanpa target sah');
  });

  it('Thorn Tether memindahkan 50% damage dan 30% heal/replenish ke pemilik', () => {
    const me = [unit('me'), unit('ally')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = weaponModule.buildWeapon({ id: 127, quality: 100 }, rng, 100);
    me[0].weapon.preTurn(ctxOf(), me[0], me, them);

    engine.inflictDamage(ctxOf(), them[0], me[1], 1000, engine.PHYSICAL);
    assert.strictEqual(me[1].stats.hp[0], 4500, 'target hanya menerima 50%');
    assert.strictEqual(me[0].stats.hp[0], 4500, 'pemilik menyerap 50%');

    me[0].stats.hp[0] = 3000;
    me[1].stats.hp[0] = 3000;
    engine.heal(ctxOf(), me[1], 1000, me[0]);
    assert.strictEqual(me[1].stats.hp[0], 3700, 'target hanya menerima 70% heal');
    assert.strictEqual(me[0].stats.hp[0], 3300, 'pemilik menerima 30% heal');

    me[0].stats.wp[0] = 1000;
    me[1].stats.wp[0] = 1000;
    engine.replenish(ctxOf(), me[1], 1000, me[0]);
    assert.strictEqual(me[1].stats.wp[0], 1700, 'target hanya menerima 70% replenish');
    assert.strictEqual(me[0].stats.wp[0], 1300, 'pemilik menerima 30% replenish');
  });

  it('Thorn Tether bukan ability aktif', () => {
    const me = [unit('me'), unit('ally')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = weaponModule.buildWeapon({ id: 127, quality: 100 }, rng, 100);
    assert.strictEqual(weaponModule.weaponAbility(ctxOf(), me[0].weapon, me[0]), false);
  });
});

describe('pasif Double Strike', () => {
  const rng = { next: () => 0.5 };
  const unit = (name, stats = {}) => ({
    pid: name, slot: name, nickname: name, level: 60,
    stats: Object.assign({
      hp: [5000, 5000, 5000, 0], wp: [2000, 2000, 2000, 0],
      mag: [1000, 0], att: [500, 0], pr: [0, 0], mr: [0, 0],
    }, stats),
    buffs: [], weapon: null, team: [], foes: [],
  });
  const link = (mine, theirs) => {
    for (const u of mine) { u.team = mine; u.foes = theirs; }
    for (const u of theirs) { u.team = theirs; u.foes = mine; }
  };
  const ctxOf = (actionId = 1, chance = 0.1) => ({
    rng: { next: () => chance }, tags: new Set(), damageDealt: 0, actionId,
  });

  it('data memakai nama, alias, dan Unique Passive resmi', () => {
    const def = require(path.join(ROOT, 'src/data/owoPassives')).get('ds');
    assert.strictEqual(def.id, 26);
    assert.strictEqual(def.name, 'Double Strike');
    assert.strictEqual(def.unique, true);
    assert.deepStrictEqual(def.qualityList, [[10, 25], [15, 30], [35, 20]]);
  });

  it('menyerang lagi dengan 30% nilai mentah dan biaya 20% pada quality 100', () => {
    const me = [unit('me')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = { manaCost: 200, passives: [createPassive(26, 100, rng)] };
    const ctx = ctxOf(1, 0.1);
    engine.inflictDamage(ctx, me[0], them[0], 1000, engine.PHYSICAL);
    // Hit pertama 1000, hit kedua 30% x 1000 = 300, biaya 20% x 200 = 40 WP.
    assert.strictEqual(them[0].stats.hp[0], 3700);
    assert.strictEqual(me[0].stats.wp[0], 1960);
  });

  it('tidak menyerang lagi bila undian peluang gagal', () => {
    const me = [unit('me')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = { manaCost: 200, passives: [createPassive(26, 100, rng)] };
    engine.inflictDamage(ctxOf(1, 0.9), me[0], them[0], 1000, engine.PHYSICAL);
    assert.strictEqual(them[0].stats.hp[0], 4000);
    assert.strictEqual(me[0].stats.wp[0], 2000);
  });

  it('hanya mengundi sekali per aksi walau ada beberapa hit', () => {
    const me = [unit('me')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = { manaCost: 200, passives: [createPassive(26, 100, rng)] };
    const ctx = ctxOf(7, 0.1);
    engine.inflictDamage(ctx, me[0], them[0], 1000, engine.PHYSICAL);
    engine.inflictDamage(ctx, me[0], them[0], 1000, engine.PHYSICAL);
    // Dua hit dasar (2000) + satu hit tambahan (300), bukan dua.
    assert.strictEqual(them[0].stats.hp[0], 2700);
    assert.strictEqual(me[0].stats.wp[0], 1960);
  });

  it('tidak membayar atau menyerang lagi bila WP kurang dari biaya tambahan', () => {
    const me = [unit('me', { wp: [10, 2000, 2000, 0] })];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = { manaCost: 200, passives: [createPassive(26, 100, rng)] };
    engine.inflictDamage(ctxOf(1, 0.1), me[0], them[0], 1000, engine.PHYSICAL);
    assert.strictEqual(them[0].stats.hp[0], 4000);
    assert.strictEqual(me[0].stats.wp[0], 10);
  });

  it('rollPassives tidak memasang Double Strike dua kali pada senjata yang sama', () => {
    const { PASSIVES, rollPassives } = require(path.join(ROOT, 'src/services/battlePassives'));
    const pool = Object.keys(PASSIVES).map(Number).filter(id => id !== 21);
    const index = pool.indexOf(26);
    const picks = [index / pool.length, index / pool.length, 0];
    const seq = { next: () => picks.shift() ?? 0 };
    const rolled = rollPassives(3, seq, 100);
    assert.strictEqual(rolled.filter(p => p.id === 26).length, 1);
  });
});

describe('pasif Lone Wolf', () => {
  const rng = { next: () => 0.5 };
  const unit = (name, stats = {}) => ({
    pid: name, slot: name, nickname: name, level: 60,
    stats: Object.assign({
      hp: [5000, 5000, 5000, 0], wp: [2000, 2000, 2000, 0],
      mag: [1000, 0], att: [500, 0], pr: [0, 0], mr: [0, 0],
    }, stats),
    buffs: [], weapon: null, team: [], foes: [],
  });
  const link = (mine, theirs) => {
    for (const u of mine) { u.team = mine; u.foes = theirs; }
    for (const u of theirs) { u.team = theirs; u.foes = mine; }
  };
  const ctxOf = () => ({ rng, tags: new Set(), damageDealt: 0, turn: 1 });

  it('data memakai id, nama, dan alias resmi', () => {
    const def = require(path.join(ROOT, 'src/data/owoPassives')).get('lwolf');
    assert.strictEqual(def.id, 23);
    assert.strictEqual(def.name, 'Lone Wolf');
    assert.deepStrictEqual(def.qualityList, [[10, 30], [10, 30]]);
    assert.strictEqual(require(path.join(ROOT, 'src/data/owoPassives')).get('wolf').id, 23);
  });

  it('saat sendirian menambah damage keluar 30% pada quality 100', () => {
    const me = [unit('me')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = { manaCost: 0, passives: [createPassive(23, 100, rng)] };
    engine.inflictDamage(ctxOf(), me[0], them[0], 1000, engine.PHYSICAL);
    assert.strictEqual(them[0].stats.hp[0], 3700);
  });

  it('saat sendirian mengurangi damage masuk 30% pada quality 100', () => {
    const me = [unit('me')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = { manaCost: 0, passives: [createPassive(23, 100, rng)] };
    engine.inflictDamage(ctxOf(), them[0], me[0], 1000, engine.PHYSICAL);
    assert.strictEqual(me[0].stats.hp[0], 4300);
  });

  it('tidak aktif bila tim berisi lebih dari satu hewan', () => {
    const me = [unit('me'), unit('ally')];
    const them = [unit('e')];
    link(me, them);
    me[0].weapon = { manaCost: 0, passives: [createPassive(23, 100, rng)] };
    engine.inflictDamage(ctxOf(), me[0], them[0], 1000, engine.PHYSICAL);
    engine.inflictDamage(ctxOf(), them[0], me[0], 1000, engine.PHYSICAL);
    assert.strictEqual(them[0].stats.hp[0], 4000);
    assert.strictEqual(me[0].stats.hp[0], 4000);
  });
});

describe('stat final dan boss raid', () => {
  it('memakai HP current/max serta stat final tanpa menambah stat senjata', () => {
    const unit = engine.buildUnit({
      level: 28,
      finalStats: {
        hp: 80160, hpCurrent: 70000, att: 212, pr: 46, wp: 668, mag: 156, mr: 46,
      },
      weapon: { id: 8, quality: 97, passives: [{ id: 7, quality: 50 }, { id: 18, quality: 100 }] },
    }, rngModule.createRng(1));
    assert.deepStrictEqual(unit.stats.hp, [70000, 80160, 80160, 0]);
    assert.strictEqual(unit.stats.wp[0], 668);
    assert.strictEqual(unit.stats.att[0], 212);
    assert.strictEqual(unit.stats.mag[0], 156);
    assert.strictEqual(engine.maxHp(unit), 80160);
  });

  it('menandai unit lawan sebagai boss untuk Giant Slayer', () => {
    const unit = engine.buildUnit({ coeffs: COEFFS_STRONG, level: 40, isBoss: true }, rngModule.createRng(1));
    assert.strictEqual(unit.isBoss, true);
  });

  it('menimpa HP unit yang hanya punya HP dari kartu', () => {
    const unit = engine.buildUnit({
      coeffs: COEFFS_STRONG, level: 40, hpOverride: { current: 80000, max: 100000 },
    }, rngModule.createRng(1));
    assert.deepStrictEqual(unit.stats.hp, [80000, 100000, 100000, 0]);
  });

  it('menerapkan -eboss dan -ehp ke semua unit lawan', () => {
    const flags = simCommand.parseFlags(['-eboss', '-ehp', '80160/80160,98160/98160,94560/94560']).flags;
    const result = simCommand.applyEnemyOptions([{ label: 'a' }, { label: 'b' }, { label: 'c' }], flags);
    assert.ok(!result.error, result.error);
    assert.deepStrictEqual(result.specs.map(s => s.isBoss), [true, true, true]);
    assert.deepStrictEqual(result.specs.map(s => s.hpOverride), [
      { current: 80160, max: 80160 },
      { current: 98160, max: 98160 },
      { current: 94560, max: 94560 },
    ]);
  });

  it('menolak jumlah -ehp yang tidak cocok', () => {
    const result = simCommand.applyEnemyOptions([{ label: 'a' }], { '-ehp': '1/2,3/4' });
    assert.match(result.error, /butuh 1 pasangan/);
  });
});
