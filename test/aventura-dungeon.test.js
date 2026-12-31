const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { comandosAventura } = require('../src/comandos/aventura');
const { comandosMundo } = require('../src/comandos/mundo');
const { comandosPersonagem } = require('../src/comandos/personagem');
const { DUNGEON_DATA, MOBS } = require('../src/dados/constantes');

function ambiente(t, extra = {}) {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-aventura-'));
    t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
    const arquivo = path.join(pasta, 'jogadores.json');
    const inicial = {
        nome: 'Jogador sintético', classe: 'guerreiro', nivel: 50,
        xp: 0, moedas: 200000, str: 1000, dex: 100, int: 5, vit: 50,
        hp: 300, mp: 50, pontos: 5, equip: {}, materiais: {}, local: 'floresta',
        ...extra
    };
    fs.writeFileSync(arquivo, JSON.stringify({ ficticio: inicial }));
    const mensagens = [];
    const sock = {
        sendMessage: async (destino, corpo) => {
            assert.equal(destino, 'grupo-ficticio');
            mensagens.push(corpo.text ?? corpo.caption);
            return { key: { id: 'mensagem-ficticia' } };
        }
    };
    // Nunca solicita renderização real nem inicia o cliente WhatsApp.
    t.mock.method(require('axios'), 'get', async () => ({ data: Buffer.from('imagem-sintetica') }));
    function ler() { return JSON.parse(fs.readFileSync(arquivo, 'utf8')); }
    function gravar(mudar) {
        const db = ler();
        mudar(db.ficticio);
        fs.writeFileSync(arquivo, JSON.stringify(db));
    }
    function executar(modulo, comando, args = [], db = ler()) {
        return modulo(sock, 'grupo-ficticio', { message: {} }, db, 'ficticio', comando, args, 'neutro', arquivo);
    }
    return { ler, gravar, executar, mensagens, sock, arquivo };
}

const combateComum = { ativo: true, inimigo: 'slime', hpInimigo: 100, maxHpInimigo: 100, atkInimigo: 5, xp: 10, gold: 10 };

test('MB-029: pedidos inválidos e óleo fora de combate não alteram memória nem disco', async t => {
    const { ler, executar, arquivo } = ambiente(t, {
        materiais: { oleo_esquiva: 2, elixir_forca: 2, pocao_forca: 1, pocao_mana: 1 },
        buffs: { atk: 500, def: 0 }
    });
    for (const args of [
        [], ['constructor'], ['pocao_inexistente'], ['oleo_esquiva'], ['pocao_forca'],
        ['pocao_cura_menor'], ['pocao_mana', '2'],
        ['elixir_forca'], ['elixir_forca', '0'], ['elixir_forca', '-1'], ['elixir_forca', '1.5'],
        ['elixir_forca', 'Infinity'], ['elixir_forca', '9007199254740992']
    ]) {
        const db = ler();
        const antes = structuredClone(db);
        const disco = fs.readFileSync(arquivo, 'utf8');
        await executar(comandosAventura, 'usar', args, db);
        assert.deepEqual(db, antes, args.join(' '));
        assert.equal(fs.readFileSync(arquivo, 'utf8'), disco, args.join(' '));
    }
});

test('MB-029: elixir parcial respeita teto, consumo e outro atributo após recarregar', async t => {
    const { ler, executar, mensagens } = ambiente(t, {
        buffs: { atk: 475, def: 400 },
        materiais: { elixir_forca: 3, elixir_defesa: 2 }
    });
    await executar(comandosAventura, 'usar', ['elixir_forca', '99']);
    let p = ler().ficticio;
    assert.deepEqual(p.buffs, { atk: 500, def: 400 });
    assert.equal(p.materiais.elixir_forca, 2);
    assert.match(mensagens.at(-1), /Usou 1x.*500\/500.*Ainda pode usar 0/i);
    const limite = structuredClone(p);
    await executar(comandosAventura, 'usar', ['elixir_forca', '2']);
    assert.deepEqual(ler().ficticio, limite);
    await executar(comandosAventura, 'usar', ['elixir_defesa', '10']);
    p = ler().ficticio;
    assert.deepEqual(p.buffs, { atk: 500, def: 500 });
    assert.equal(p.materiais.elixir_defesa, undefined);
    assert.equal(p.materiais.elixir_forca, 2);
});

test('MB-029: óleo usa uma unidade só e só depois de validar batalha', async t => {
    const { ler, executar } = ambiente(t, { materiais: { oleo_esquiva: 3 }, combate: { ...combateComum } });
    await executar(comandosAventura, 'usar', ['oleo_esquiva', '20']);
    const p = ler().ficticio;
    assert.equal(p.combate, undefined);
    assert.equal(p.materiais.oleo_esquiva, 2);
    assert.equal(p.xp, 0);
    assert.equal(p.moedas, 200000);
});


test('MB-029: estoque insuficiente ou bônus legado inválido não gasta nem corrige ficha por conta própria', async t => {
    const { ler, gravar, executar, arquivo } = ambiente(t, {
        buffs: { atk: 400 }, materiais: { elixir_forca: 1 }
    });
    for (const mudar of [() => {}, p => { p.buffs.atk = '450'; }, p => { p.buffs.atk = 550; }]) {
        gravar(mudar);
        const db = ler();
        const antes = structuredClone(db);
        const disco = fs.readFileSync(arquivo, 'utf8');
        await executar(comandosAventura, 'usar', ['elixir_forca', '9'], db);
        assert.deepEqual(db, antes);
        assert.equal(fs.readFileSync(arquivo, 'utf8'), disco);
    }
});

test('MB-029: consumo é gravado antes da resposta, mesmo com falha na entrega', async t => {
    const { ler, executar, sock } = ambiente(t, {
        buffs: { atk: 450 }, materiais: { elixir_forca: 1 }
    });
    t.mock.method(sock, 'sendMessage', async () => {
        const p = ler().ficticio;
        assert.equal(p.buffs.atk, 500);
        assert.equal(p.materiais.elixir_forca, undefined);
        throw Error('Falha sintética de entrega');
    });
    await assert.rejects(executar(comandosAventura, 'usar', ['elixir_forca']), /Falha sintética de entrega/);
    assert.equal(ler().ficticio.buffs.atk, 500);
    assert.equal(ler().ficticio.materiais.elixir_forca, undefined);
});

test('MB-031: fuga normal e óleo recuperam adversário de gravação antiga sem saltar sala', async t => {
    const { ler, gravar, executar } = ambiente(t, { materiais: { chave_normal: 1, chave_facil: 1, oleo_esquiva: 3 } });
    const sorte = t.mock.method(Math, 'random', () => 0.9);
    await executar(comandosMundo, 'dungeon', ['normal']);
    let p = ler().ficticio;
    const inimigo = p.combate.inimigo;
    assert.equal(p.materiais.chave_normal, undefined);
    // Uma gravação antiga pode não ter inimigoPendente nem dificuldade.
    gravar(p => {
        delete p.dungeon_estado.inimigoPendente;
        delete p.dungeon_estado.dificuldade;
        p.dungeon_estado.salaConcluida = true;
    });
    sorte.mock.mockImplementation(() => 0);
    await executar(comandosAventura, 'fugir');
    p = ler().ficticio;
    assert.equal(p.combate, undefined);
    assert.equal(p.dungeon_estado.sala, 1);
    assert.equal(p.dungeon_estado.salaConcluida, false);
    assert.equal(p.dungeon_estado.inimigoPendente, inimigo);
    assert.equal(p.dungeon_estado.dificuldade, 'normal');
    await executar(comandosMundo, 'dungeon', ['facil']);
    p = ler().ficticio;
    assert.equal(p.dungeon_estado.sala, 1);
    assert.equal(p.dungeon_estado.dificuldade, 'normal');
    assert.equal(p.combate.inimigo, inimigo);
    assert.equal(p.materiais.chave_facil, 1);
    await executar(comandosAventura, 'usar', ['oleo_esquiva', '19']);
    p = ler().ficticio;
    assert.equal(p.combate, undefined);
    assert.equal(p.dungeon_estado.salaConcluida, false);
    assert.equal(p.dungeon_estado.inimigoPendente, inimigo);
    assert.equal(p.materiais.oleo_esquiva, 2);
    assert.equal(p.xp, 0);
    assert.equal(p.moedas, 200000);
    await executar(comandosMundo, 'dungeon');
    assert.equal(ler().ficticio.combate.inimigo, inimigo);
    assert.equal(ler().ficticio.dungeon_estado.sala, 1);
});

test('MB-031: cinco salas reais, sem sobrescrever combate, boss sem fuga e chaves da dificuldade certa', async t => {
    const { ler, gravar, executar, arquivo } = ambiente(t, { materiais: { chave_facil: 1, oleo_esquiva: 2 } });
    const sorte = t.mock.method(Math, 'random', () => 0.9); // Sem baús/armadilhas, acertos determinísticos.
    await executar(comandosMundo, 'dungeon', ['facil']);
    for (let sala = 1; sala <= 5; sala++) {
        const p = ler().ficticio;
        assert.equal(p.dungeon_estado.sala, sala);
        assert.equal(p.dungeon_estado.dificuldade, 'facil');
        assert.equal(p.combate.isDungeonBoss, sala === 5);
        const antes = fs.readFileSync(arquivo, 'utf8');
        for (const [modulo, comando, args] of [
            [comandosMundo, 'torre', []],
            [comandosMundo, 'viajar', ['vulcao']],
            [comandosPersonagem, 'rebirth', ['confirmar']],
            [comandosMundo, 'dungeon', ['normal']],
            [comandosAventura, 'explorar', []]
        ]) {
            await executar(modulo, comando, args);
            assert.equal(fs.readFileSync(arquivo, 'utf8'), antes, comando);
        }
        if (sala === 5) {
            for (const [comando, args] of [['fugir', []], ['usar', ['oleo_esquiva', '10']]]) {
                const db = ler();
                const original = structuredClone(db);
                await executar(comandosAventura, comando, args, db);
                assert.deepEqual(db, original);
            }
            assert.equal(fs.readFileSync(arquivo, 'utf8'), antes, 'boss não permite fugir');
            // Um boss salvo antes da migração precisa devolver as chaves pelo id da dungeon.
            gravar(p => { delete p.dungeon_estado.dificuldade; });
            sorte.mock.mockImplementation(() => 0);
        }
        await executar(comandosAventura, 'atacar');
        const ganho = ler().ficticio;
        assert.equal(ganho.combate, undefined, 'somente vitória encerra o combate');
        assert.ok(ganho.moedas > p.moedas);
        if (sala < 5) {
            assert.equal(ganho.dungeon_estado.sala, sala);
            assert.equal(ganho.dungeon_estado.salaConcluida, true);
            assert.equal(ganho.dungeon_estado.inimigoPendente, undefined);
            const salvo = fs.readFileSync(arquivo, 'utf8');
            // Nem entre salas é possível iniciar outra atividade de movimento/renascimento.
            for (const [modulo, comando, args] of [
                [comandosMundo, 'torre', []],
                [comandosMundo, 'viajar', ['vulcao']],
                [comandosPersonagem, 'rebirth', ['confirmar']],
                [comandosAventura, 'explorar', []],
                [comandosAventura, 'atacar', []]
            ]) {
                await executar(modulo, comando, args);
                assert.equal(fs.readFileSync(arquivo, 'utf8'), salvo, comando);
            }
            await executar(comandosMundo, 'dungeon');
        } else {
            assert.equal(ganho.dungeon_estado, undefined);
            assert.equal(ganho.materiais.chave_facil, 1);
            assert.equal(ganho.materiais.chave_normal, 1);
            assert.equal(ganho.materiais.oleo_esquiva, 2);
            assert.equal(ganho.materiais.caixa_incomum, 1);
            const salvo = fs.readFileSync(arquivo, 'utf8');
            await executar(comandosAventura, 'atacar');
            assert.equal(fs.readFileSync(arquivo, 'utf8'), salvo, 'não duplica prêmio');
        }
    }
});

test('MB-031: fuga da torre conserva andar e recompensa só vem ao vencer', async t => {
    const { ler, executar, arquivo } = ambiente(t, { torre: 10, materiais: { oleo_esquiva: 2, chave_facil: 1 } });
    t.mock.method(Math, 'random', () => 0);
    await executar(comandosMundo, 'torre');
    const inimigo = ler().ficticio.combate.inimigo;
    let salvo = fs.readFileSync(arquivo, 'utf8');
    for (const [modulo, comando, args] of [
        [comandosMundo, 'torre', []],
        [comandosMundo, 'dungeon', ['facil']],
        [comandosMundo, 'viajar', ['vulcao']],
        [comandosPersonagem, 'rebirth', ['confirmar']]
    ]) {
        await executar(modulo, comando, args);
        assert.equal(fs.readFileSync(arquivo, 'utf8'), salvo, comando);
    }
    await executar(comandosAventura, 'fugir');
    let p = ler().ficticio;
    assert.equal(p.torre, 10);
    assert.equal(p.combate, undefined);
    assert.equal(p.xp, 0);
    assert.equal(p.moedas, 200000);
    assert.equal(p.materiais.chave_facil, 1);
    await executar(comandosMundo, 'torre');
    assert.equal(ler().ficticio.combate.inimigo, inimigo);
    await executar(comandosAventura, 'usar', ['oleo_esquiva', '4']);
    p = ler().ficticio;
    assert.equal(p.torre, 10);
    assert.equal(p.materiais.oleo_esquiva, 1);
    await executar(comandosMundo, 'torre');
    await executar(comandosAventura, 'atacar');
    p = ler().ficticio;
    assert.equal(p.torre, 11);
    assert.equal(p.combate, undefined);
    assert.equal(p.materiais.chave_facil, 2);
    assert.equal(p.materiais.caixa_incomum, 1);
    salvo = fs.readFileSync(arquivo, 'utf8');
    await executar(comandosAventura, 'atacar');
    assert.equal(fs.readFileSync(arquivo, 'utf8'), salvo);
});

test('MB-031: todas as seis dificuldades preservam as chaves corretas mesmo em bosses de saves antigos', async t => {
    const { ler, gravar, executar } = ambiente(t);
    t.mock.method(Math, 'random', () => 0);
    const ids = Object.keys(DUNGEON_DATA);
    for (const [i, id] of ids.entries()) {
        const dg = DUNGEON_DATA[id];
        const boss = MOBS[dg.boss];
        // Fixture representa um chefe já ferido, salvo antes de dificuldade ser persistida.
        gravar(p => {
            p.nivel = Math.max(dg.nivel, 50);
            p.str = 10000;
            p.xp = 0;
            p.moedas = 200000;
            p.materiais = {};
            p.dungeon_estado = { id, sala: dg.salas, maxSalas: dg.salas, boss: dg.boss, dropCaixa: dg.drop };
            // Uma dificuldade antiga divergente não deve prevalecer sobre o id de entrada.
            if (i > 0) p.dungeon_estado.dificuldade = ids[i - 1];
            p.combate = { ativo: true, inimigo: dg.boss, hpInimigo: 1, maxHpInimigo: boss.hp,
                atkInimigo: boss.atk, xp: boss.xp, gold: boss.gold, isDungeonBoss: true, dropCaixa: dg.drop };
        });
        await executar(comandosAventura, 'atacar');
        const p = ler().ficticio;
        assert.equal(p.dungeon_estado, undefined, id);
        assert.equal(p.combate, undefined, id);
        assert.equal(p.materiais[dg.chave], 1, id);
        assert.equal(p.materiais[dg.drop], 1, id);
        const superior = DUNGEON_DATA[ids[i + 1]]?.chave;
        if (superior) assert.equal(p.materiais[superior], 1, id);
        assert.deepEqual(Object.keys(p.materiais).filter(k => k.startsWith('chave_')).sort(),
            [dg.chave, superior].filter(Boolean).sort(), id);
    }
});
