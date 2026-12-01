const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crate = require('../src/services/crateReact');

const LUCY = '1438615298012872817';

const CRATE = [
  '<:blank:1522595651571941560> **| 777.xyz** membuka 20 Weapon Crate',
  '<a:open_crate:1521955036710568077> **|** dan menemukan: ' + [
    '<:perstaff:1541882644504256572>', '<:erstaff:1541882411082850494>', '<:ecclaw:1550496947981394042>',
    '<:elsyth:1541876587065249832>', '<:estithe:1550633816928821299>', '<:peshield:1541886329430867968>',
    '<:prawand:1541849433271181443>', '<:rascept:1541851186620141579>', '<:rlsyth:1541876545730252872>',
    '<:raedge:1552763041748361336>', '<:rawand:1541848463598161962>', '<:ufstaff:1541870020156457092>',
    '<:uwstaff:1571815643253317712>', '<:uaedge:1552763018218184754>', '<:ubgaze:1550294757874606131>',
    '<:uffish:1541870691664793630>',
  ].join(''),
].join('\n');

function msg(content, authorId = LUCY) {
  return { id: '1', author: { id: authorId, bot: true }, content };
}

const battleEmoji = require('../src/services/battleEmoji');

describe('crateReact rank detection', () => {
  it('contoh crate dengan rank tertinggi epic → 👎 (bukan emoji epic)', () => {
    assert.equal(crate.highestRank(msg(CRATE)), 3);
    assert.equal(crate.reactionFor(3), '👎');
    assert.notEqual(crate.reactionFor(3), battleEmoji.rankEmoji(70));
  });

  it('fabled memakai emoji fabled', () => {
    const text = 'membuka 1 Weapon Crate\ndan menemukan: <:fpdagger:1541880906220830810>';
    assert.equal(crate.highestRank(msg(text)), 6);
    assert.equal(crate.reactionFor(6), battleEmoji.rankEmoji(99.5));
    assert.notEqual(crate.reactionFor(6), '👎');
  });

  it('legendary/mythic memakai emoji rank masing-masing', () => {
    assert.equal(
      crate.reactionFor(crate.highestRank(msg('membuka Weapon Crate\ndan menemukan: <:lpdagger:1541880874210041997>'))),
      battleEmoji.rankEmoji(96.5),
    );
    assert.equal(
      crate.reactionFor(crate.highestRank(msg('membuka Weapon Crate\ndan menemukan: <:mpdagger:1541880834108301482>'))),
      battleEmoji.rankEmoji(87),
    );
  });

  it('mengabaikan pesan yang bukan crate atau bukan Lucy', () => {
    assert.equal(crate.highestRank(msg('halo <:erstaff:1541882411082850494>')), null);
    assert.equal(crate.highestRank(msg(CRATE, '123')), null);
    const hunt = '**🌱 | Spicyboy.**, hunt diperkuat oleh <a:fgem3:1>`[880/1000]`\n**<:blank:9> |** Kamu menemukan: :bee: :bug:';
    assert.equal(crate.highestRank(msg(hunt)), null, 'pesan hunt bukan crate');
    const boss = '<:blank:1> **| Spicyboy.** membuka 2 Boss Crate <:bcrate:2> **|** dan menemukan: <:rgaxe:1541871469745938536>';
    assert.equal(crate.highestRank(msg(boss)), null, 'Boss Crate bukan Weapon Crate');
  });
});
