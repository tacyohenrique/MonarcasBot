const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs-extra');
const path = require('node:path');
const os = require('node:os');
const { POCOES } = require('../src/dados/constantes');
const { respostaDesconhecido, responderErro } = require('../src/engine/respostas');
const { comandosAventura } = require('../src/comandos/aventura');
const { comandosEconomia } = require('../src/comandos/economia');
const { comandosGerais } = require('../src/comandos/geral');
const { comandosMundo } = require('../src/comandos/mundo');
const { comandosPersonagem } = require('../src/comandos/personagem');

function jogador(nome) {
    return {
        nome, classe: 'guerreiro', nivel: 10, xp: 0, moedas: 5000, pontos: 5,
        local: 'floresta', str: 5, int: 5, dex: 5, vit: 5, hp: 100, mp: 50,
        materiais: {}, equip: { atk: 0, def: 0 }
    };
}

function ambiente(t) {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'monarcas-'));
    t.after(() => fs.removeSync(pasta));
    const arquivo = path.join(pasta, 'jogadores.json');
    const db = { a: jogador('A'), b: jogador('B'), c: jogador('C') };
    fs.writeJsonSync(arquivo, db);
    const mensagens = [];
    const sock = {
        sendMessage: async (_, corpo) => {
            if (corpo.image) throw new Error('Imagem indisponível');
            mensagens.push(corpo.text);
        },
        profilePictureUrl: async () => { throw new Error('Sem foto'); }
    };
    t.mock.method(require('axios'), 'get', async () => { throw new Error('Offline'); });
    let seq = 0;
    function executar(modulo, comando, args = [], id = 'a', dados = db) {
        const params = [sock, comando === 'pvp' ? '10001@g.us' : 'grupo', { key: { id: String(++seq) }, messageTimestamp: 1, message: {} }, dados, id, comando, args];
        if (modulo !== comandosEconomia) params.push('normal');
        return modulo(...params, arquivo);
    }
    return { db, executar, arquivo, mensagens, sock };
}

test('MB-028: depósito concorrente durante a aposta em dados', async t => {
    const { executar, arquivo, mensagens } = ambiente(t);
    t.mock.method(Math, 'random', () => 0.9);
    const aposta = executar(comandosEconomia, 'apostar', ['dados', '100', 'alto']);
    assert.match(mensagens[0], /1º Dado/);
    const atual = fs.readJsonSync(arquivo);
    await executar(comandosEconomia, 'depositar', ['4000'], 'b', atual);
    await aposta;
    const salvo = fs.readJsonSync(arquivo);
    assert.equal(salvo.a.moedas, 5100);
    assert.equal(salvo.b.moedas, 1000);
    assert.equal(salvo.b.banco, 4000);
});

test('MB-029: todas as poções, óleo unitário e teto dos elixires', async t => {
    const { db, executar } = ambiente(t);
    for (const item of Object.keys(POCOES)) {
        const p = db.a = jogador('A');
        p.buffs = { atk: 450, def: 450 };
        p.combate = { ativo: true, inimigo: 'slime', hpInimigo: 1000, atkInimigo: 1 };
        p.materiais[item] = 2;
        const limitado = item.startsWith('elixir') || item === 'oleo_esquiva';
        await executar(comandosAventura, 'usar', [item, limitado ? '10' : '2']);
        assert.equal(p.materiais[item] || 0, limitado ? 1 : 0, item);
        if (item.startsWith('elixir')) {
            assert.equal(Math.max(p.buffs.atk, p.buffs.def), 500);
            await executar(comandosAventura, 'usar', [item]);
            assert.equal(p.materiais[item], 1);
        }
    }
});

test('MB-030: três contas, troca de apelido, prêmio e espera', async t => {
    const { db, executar } = ambiente(t);
    const raid = (acao, id) => executar(comandosMundo, 'raid', [acao], id);
    await raid('invocar');
    await raid('atacar');
    assert.ok(db.a.hp > 0);
    db.a.nome = db.c.nome;
    db._WORLD_BOSS_.hp = 1;
    await raid('atacar', 'b');
    const xpGanho = p => p.xp + 250 * ((p.nivel - 1) * p.nivel - 90);
    assert.ok(xpGanho(db.a) > xpGanho(db.b) && xpGanho(db.b) > 0);
    assert.ok(xpGanho(db.a) + xpGanho(db.b) <= 5000);
    assert.equal(db.c.xp, 0);
    await raid('invocar');
    assert.equal(db._WORLD_BOSS_.ativo, false);
});

test('MB-031: fuga conserva sala e adversário, bloqueia atalhos', async t => {
    const { db, executar } = ambiente(t);
    const p = db.a;
    p.materiais.chave_facil = 1;
    const sorte = t.mock.method(Math, 'random', () => 0.9);
    await executar(comandosMundo, 'dungeon', ['facil']);
    const inimigo = p.combate.inimigo;
    for (const comando of ['torre', 'viajar', 'rebirth']) {
        await executar(comando === 'rebirth' ? comandosPersonagem : comandosMundo, comando, ['vulcao']);
        assert.equal(p.combate.inimigo, inimigo);
    }
    sorte.mock.mockImplementation(() => 0);
    await executar(comandosAventura, 'fugir');
    assert.ok(!p.combate?.ativo);
    await executar(comandosMundo, 'dungeon');
    assert.equal(p.dungeon_estado.sala, 1);
    assert.equal(p.dungeon_estado.dificuldade, 'facil');
    assert.equal(p.combate.inimigo, inimigo);
});

test('MB-032: dez sugestões, conta ausente, combate e erros', async t => {
    const { executar, mensagens, sock, db } = ambiente(t);
    for (const nome of ['perfil', 'atacar', 'explorar', 'dungeon', 'depositar', 'apostar', 'viajar', 'ranking', 'inventario', 'rebirth']) {
        assert.ok(respostaDesconhecido(nome + 'z', true).includes('.' + nome));
    }
    await executar(comandosMundo, 'inv', [], 'd');
    assert.match(mensagens.at(-1), /classe/);
    await executar(comandosAventura, 'skills');
    assert.match(mensagens.at(-1), /combate|batalha/i);
    const idPerfil = '100010@s.whatsapp.net';
    await comandosGerais(sock, idPerfil, { message:{} }, { [idPerfil]: db.a }, idPerfil, 'perfil', [], 'neutro');
    assert.match(mensagens.at(-1), /HP/i);
    db.a.combate = { ativo: true, inimigo: 'slime', hpInimigo: 1000, maxHpInimigo: 1000, atkInimigo: 1 };
    await executar(comandosAventura, 'atacar');
    assert.match(mensagens.at(-1), /HP|❤️/);
    const log = t.mock.method(console, 'error', () => {});
    await responderErro(sock, 'grupo', new Error('teste'));
    assert.equal(log.mock.callCount(), 1);
    assert.match(mensagens.at(-1), /Tente novamente/);
});

test('MB-034: abraço diário, PvP sem criar ouro e treino em combate', async t => {
    const { db, executar, sock } = ambiente(t);
    for (let i = 0; i < 2; i++) {
        await executar(comandosGerais, 'abraçar', ['pitó']);
        await executar(comandosGerais, 'aceitar');
    }
    assert.equal(db.a.xp, 100);
    const A='100001@s.whatsapp.net', B='100002@s.whatsapp.net';
    sock.groupMetadata=async id=>({id,participants:[{id:A},{id:B}]});
    db[A]=db.a;db[B]=db.b;delete db.a;delete db.b;
    db[A].moedas = db[B].moedas = 0;
    await executar(comandosMundo, 'pvp', ['B'], A);
    await executar(comandosMundo, 'pvp', ['aceitar'], B);
    assert.equal(db[A].moedas + db[B].moedas, 0);
    const xp = db[A].xp + db[B].xp;
    assert.ok(xp > 100);
    await executar(comandosMundo, 'pvp', ['A'], B);
    await executar(comandosMundo, 'pvp', ['aceitar'], A);
    assert.equal(db[A].xp + db[B].xp, xp);
    Object.assign(db[A], { hp: 10, mp: 0, combate: { ativo: true } });
    await executar(comandosPersonagem, 'upar', ['vit', '1'], A);
    assert.equal(db[A].hp, 10);
    assert.equal(db[A].mp, 0);
});

test('MB-031: vitória libera uma sala e o chefe devolve chaves da dificuldade correta', async t => {
    const { db, executar } = ambiente(t);
    const p = db.a;
    p.dex = 20;
    p.materiais.chave_facil = 1;
    const sorte = t.mock.method(Math, 'random', () => 0.9);
    await executar(comandosMundo, 'dungeon', ['facil']);
    p.combate.hpInimigo = 1;
    await executar(comandosAventura, 'atacar');
    assert.equal(p.dungeon_estado.salaConcluida, true);
    await executar(comandosMundo, 'dungeon');
    assert.equal(p.dungeon_estado.sala, 2);
    p.dungeon_estado.sala = p.dungeon_estado.maxSalas - 1;
    p.combate.hpInimigo = 1;
    await executar(comandosAventura, 'atacar');
    await executar(comandosMundo, 'dungeon');
    assert.equal(p.combate.isDungeonBoss, true);
    p.combate.hpInimigo = 1;
    sorte.mock.mockImplementation(() => 0);
    await executar(comandosAventura, 'atacar');
    assert.equal(p.dungeon_estado, undefined);
    assert.equal(p.materiais.chave_facil, 1);
    assert.equal(p.materiais.chave_normal, 1);
});

test('MB-034: duelo transfere somente o ouro existente', async t => {
    const { db, executar, sock } = ambiente(t);
    const A='100001@s.whatsapp.net', B='100002@s.whatsapp.net';
    sock.groupMetadata=async id=>({id,participants:[{id:A},{id:B}]});
    db[A]=db.a;db[B]=db.b;delete db.a;delete db.b;
    db[A].moedas = db[B].moedas = 3;
    await executar(comandosMundo, 'pvp', ['B'], A);
    await executar(comandosMundo, 'pvp', ['aceitar'], B);
    assert.deepEqual([db[A].moedas, db[B].moedas].sort(), [0, 6]);
});
