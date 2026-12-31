const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ganharXp, bonusRebirthAcumulado } = require('../src/engine/progressao');
const { normalizarBusca, buscarItem, buscarItemQuantidade, lerQuantidade } = require('../src/engine/busca');
const { calcularStatus } = require('../src/engine/sistemas');
const { POCOES, GIFTS, DUNGEON_DATA } = require('../src/dados/constantes');
const { comandosAventura } = require('../src/comandos/aventura');
const { comandosGerais } = require('../src/comandos/geral');
const { comandosEconomia } = require('../src/comandos/economia');
const { comandosPersonagem } = require('../src/comandos/personagem');
const { comandosTrabalho } = require('../src/comandos/trabalho');
const { comandosMundo } = require('../src/comandos/mundo');

function fixture(t, extra = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-backlog-sintetico-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const arquivo = path.join(dir, 'jogadores.json');
    const iniciar = {
        nome: 'Herói fictício', classe: 'guerreiro', nivel: 10, rebirth: 0,
        xp: 0, pontos: 5, moedas: 1000000, banco: 0, hp: 100, mp: 100,
        str: 20, int: 20, dex: 20, vit: 20, local: 'floresta', materiais: {}, equip: { nome: 'Mãos Nuas' }
    };
    fs.writeFileSync(arquivo, JSON.stringify({ a: { ...iniciar, ...extra } }));
    // PNG mínimo com assinatura válida: simula renderização, nenhuma chamada HTTP real.
    t.mock.method(require('axios'), 'get', async () => ({ data: Buffer.from('89504e470d0a1a0a00', 'hex') }));
    const mensagens = [];
    const sock = { sendMessage: async (destino, corpo) => {
        assert.equal(destino, 'grupo-ficticio');
        mensagens.push(corpo.text ?? corpo.caption);
        return true;
    }};
    const db = () => JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    const ler = () => db().a;
    const gravar = mudar => { const d = db(); mudar(d.a, d); fs.writeFileSync(arquivo, JSON.stringify(d)); };
    const rodar = (modulo, comando, args = [], clima = 'ensolarado') => {
        const parametros = [sock, 'grupo-ficticio', { message: {} }, db(), 'a', comando, args];
        if (![comandosEconomia, comandosTrabalho].includes(modulo)) parametros.push(clima);
        return modulo(...parametros, arquivo);
    };
    return { arquivo, ler, gravar, rodar, mensagens, db };
}

test('MB-044: progresso único atravessa vários níveis, respeita teto e não cura HP/MP', () => {
    const p = { nivel: 1, rebirth: 0, xp: 490, pontos: 2, hp: 1, mp: 0 };
    assert.deepEqual(ganharXp(p, 1510), { niveis: 2, limiteAtingido: false, ganho: 1510 });
    assert.deepEqual(p, { nivel: 3, rebirth: 0, xp: 500, pontos: 12, hp: 1, mp: 0 });
    Object.assign(p, { nivel: 50, xp: 24999 });
    assert.deepEqual(ganharXp(p, 400), { niveis: 0, limiteAtingido: true, ganho: 0 });
    assert.equal(p.xp, 24999);
    p.rebirth = 1;
    assert.equal(ganharXp(p, 1).niveis, 1);
    assert.equal(p.nivel, 51);
    assert.equal(p.hp, 1);
    assert.equal(p.mp, 0);
    const antigo = { nivel: 1, xp: 499.5, pontos: 0 };
    ganharXp(antigo, 1);
    assert.equal(antigo.nivel, 2);
    assert.equal(antigo.xp, 0.5);
});

test('MB-044: gift, drop, abraço, trabalho e baú de masmorra aplicam o mesmo limiar sem cura', async t => {
    const { ler, gravar, rodar } = fixture(t, { nivel: 1, xp: 0, hp: 12, mp: 3 });
    const comXp = Object.entries(GIFTS).find(([, gift]) => gift.xp === 5000);
    assert.ok(comXp);
    await rodar(comandosGerais, 'gift', [comXp[0]]);
    assert.equal(ler().nivel, 5);
    assert.equal(ler().xp, 0);
    assert.equal(ler().pontos, 5 + 20 + (comXp[1].pontos || 0));
    assert.equal(ler().hp, 12);
    assert.equal(ler().mp, 3);

    gravar((p, d) => { p.xp = 2490; d._VARS_.drops = { 'grupo-ficticio': { ouro: 10, xp: 40 } }; });
    await rodar(comandosGerais, 'resgatar');
    assert.equal(ler().nivel, 6);
    assert.equal(ler().xp, 30);

    gravar(p => { p.xp = 2950; });
    await rodar(comandosGerais, 'abraçar', ['pitó']);
    await rodar(comandosGerais, 'aceitar');
    assert.equal(ler().nivel, 7);
    assert.equal(ler().xp, 50);

    const sorte = t.mock.method(Math, 'random', () => 0.5);
    for (const comando of ['minerar', 'lenhar', 'pescar', 'coletar', 'alquimia']) {
        const nivel = ler().nivel;
        gravar(p => {
            p.xp = nivel * 500 - 1;
            if (comando === 'alquimia') Object.assign(p.materiais, { flor_fogo: 10, erva_vida: 2, frasco: 1 });
        });
        await rodar(comandosTrabalho, comando, comando === 'alquimia' ? ['Elixir da Fúria'] : []);
        assert.equal(ler().nivel, nivel + 1, comando);
        assert.equal(ler().hp, 12);
        assert.equal(ler().mp, 3);
    }

    const nivel = ler().nivel;
    gravar(p => { p.xp = nivel * 500 - 1; p.materiais.chave_facil = 1; });
    sorte.mock.mockImplementation(() => 0);
    await rodar(comandosMundo, 'dungeon', ['facil']);
    assert.equal(ler().nivel, nivel + 1);
    assert.equal(ler().dungeon_estado.salaConcluida, true);
    assert.equal(ler().hp, 12);
});

test('MB-044: cura e dano da mesma habilidade, crítico DEX, clima e esquiva com RNG fixo', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 30, 12) });
    const { ler, gravar, rodar, mensagens } = fixture(t, {
        classe: 'lorde_ossos', nivel: 25, hp: 30, mp: 200,
        combate: { ativo: true, inimigo: 'slime', hpInimigo: 10000, maxHpInimigo: 10000, atkInimigo: 1, xp: 10, gold: 5 }
    });
    const sorte = t.mock.method(Math, 'random', () => 0.5);
    await rodar(comandosAventura, 'skill', ['Exército', 'de', 'Ossos']);
    assert.ok(ler().hp > 30);
    assert.ok(ler().combate.hpInimigo < 10000);
    assert.match(mensagens.at(-1), /Curou/);
    assert.match(mensagens.at(-1), /CAUSOU/);
    const base = { ...ler(), classe: 'mago' };
    const normal = calcularStatus(structuredClone(base), 'ensolarado');
    assert.equal(calcularStatus(structuredClone(base), 'chuva').atkTotal, normal.atkTotal + Math.floor(normal.atkTotal * 0.20));
    const fisico = { ...base, classe: 'guerreiro', dex: 20 };
    const st = calcularStatus(structuredClone(fisico), 'ensolarado');
    assert.ok(Math.abs(st.crit - 0.3) < 1e-9);
    assert.equal(calcularStatus(structuredClone(fisico), 'calor').atkTotal, st.atkTotal + Math.floor(st.atkTotal * 0.15));
    assert.equal(calcularStatus(structuredClone(fisico), 'neblina').evasao, 0.20);
    assert.equal(calcularStatus({ ...fisico, classe: 'princesa' }, 'neblina').evasao, 0.40);
    gravar(p => { Object.assign(p, fisico); p.hp = 100; p.combate = { ativo: true, inimigo: 'slime', hpInimigo: 10000, maxHpInimigo: 10000, atkInimigo: 100, xp: 10, gold: 5 }; });
    const rng = [0.1, 0.2, 0.1]; // acerto, crítico por DEX, esquiva da neblina
    sorte.mock.mockImplementation(() => rng.shift() ?? 0.5);
    await rodar(comandosAventura, 'atacar', [], 'neblina');
    assert.match(mensagens.at(-1), /💥/);
    assert.match(mensagens.at(-1), /esquivou/i);
    assert.equal(ler().hp, 100);
});

test('MB-044: segundo renascimento soma 10+15 e não apaga o primeiro', async t => {
    const { ler, gravar, rodar } = fixture(t, { nivel: 50 });
    assert.equal(bonusRebirthAcumulado(2), 25);
    assert.equal(bonusRebirthAcumulado(5), 100);
    await rodar(comandosPersonagem, 'rebirth', ['confirmar']);
    assert.equal(ler().rebirth, 1);
    assert.equal(ler().str, 15);
    gravar(p => { p.nivel = 150; });
    await rodar(comandosPersonagem, 'rebirth', ['confirmar']);
    const p = ler();
    assert.equal(p.rebirth, 2);
    assert.equal(p.nivel, 1);
    for (const attr of ['str', 'int', 'dex', 'vit']) assert.equal(p[attr], 30);
    assert.equal(p.pontos, 5);
});

test('MB-046: pesca lendária troca sem perder arma, permite reequipar e código de presente funciona', async t => {
    const { ler, rodar } = fixture(t, { equip: { id: 'espada_aco', nome: 'Espada de Aço', atk: 30, def: 0, hp: 0 } });
    t.mock.method(Math, 'random', () => 0);
    await rodar(comandosTrabalho, 'pescar');
    assert.equal(ler().equip.id, 'tridente_poseidon');
    assert.equal(ler().equip.atk, 500);
    assert.equal(ler().materiais.espada_aco, 1);
    assert.ok(ler().cd_pescar);
    await rodar(comandosPersonagem, 'equipar', ['Espada', 'de', 'Aço']);
    assert.equal(ler().equip.id, 'espada_aco');
    assert.equal(ler().materiais.tridente_poseidon, 1);
    const codigo = Object.keys(GIFTS).find(id => GIFTS[id].item === 'espada_lendaria');
    await rodar(comandosGerais, 'gift', [codigo]);
    await rodar(comandosPersonagem, 'equipar', ['espada_lendaria']);
    assert.equal(ler().equip.id, 'espada_lendaria');
    assert.equal(ler().materiais.espada_lendaria, undefined);
    assert.equal(ler().materiais.espada_aco, 1);
    assert.equal(ler().materiais.tridente_poseidon, 1);
});

test('MB-046: legado conhecido é devolvido, desconhecido é preservado; troca de pet exige confirmação', async t => {
    const { ler, gravar, rodar, mensagens } = fixture(t, {
        equip: { nome: 'Tridente de Poseidon (LENDÁRIA)', atk: 500, def: 100, hp: 500 },
        materiais: { espada_aco: 1 }, pet: 'slime_pet'
    });
    await rodar(comandosPersonagem, 'equipar', ['espada_aco']);
    assert.equal(ler().materiais.tridente_poseidon, 1);
    gravar(p => { p.equip = { nome: 'Desconhecida', atk: 123 }; p.materiais.espada_aco = 1; });
    await rodar(comandosPersonagem, 'equipar', ['espada_aco']);
    assert.equal(ler().equip.nome, 'Desconhecida');
    assert.equal(ler().materiais.espada_aco, 1);
    const ouro = ler().moedas;
    t.mock.method(Math, 'random', () => 0.9);
    await rodar(comandosEconomia, 'loja', ['Ovo', 'Raro']);
    assert.equal(ler().moedas, ouro);
    assert.equal(ler().pet, 'slime_pet');
    assert.match(mensagens.at(-1), /confirmar/);
    await rodar(comandosEconomia, 'loja', ['raro', 'confirmar']);
    assert.equal(ler().moedas, ouro - 5000);
    assert.equal(ler().pet, 'fenix_bebe');
    assert.equal(ler().petCompraPendente, undefined);
});

test('MB-048: tabela de busca código/acento/espaço, quantidade e operações de banco', async t => {
    const { ler, rodar } = fixture(t, { moedas: 101 });
    for (const input of ['pocao_forca', 'Poção de Força', 'POCAO DE FORCA', ' poção  de força ']) {
        assert.equal(buscarItem(POCOES, input), 'pocao_forca', input);
    }
    assert.equal(buscarItem(POCOES, 'constructor'), null);
    assert.equal(normalizarBusca('Júlio César'), normalizarBusca('julio cesar'));
    assert.deepEqual(buscarItemQuantidade(POCOES, ['Poção','de','Força','2']), { id: 'pocao_forca', quantidade: '2' });
    assert.equal(lerQuantidade('metade', 5, true), 2);
    assert.equal(lerQuantidade('tudo', 5, true), 5);
    assert.ok(Number.isNaN(lerQuantidade('1.5')));
    await rodar(comandosEconomia, 'depositar', ['metade']);
    assert.deepEqual([ler().moedas, ler().banco], [51, 50]);
    await rodar(comandosEconomia, 'depositar', ['tudo']);
    assert.deepEqual([ler().moedas, ler().banco], [0, 101]);
    await rodar(comandosEconomia, 'sacar', ['metade']);
    assert.deepEqual([ler().moedas, ler().banco], [50, 51]);
    await rodar(comandosEconomia, 'sacar', ['tudo']);
    assert.deepEqual([ler().moedas, ler().banco], [101, 0]);
    await rodar(comandosEconomia, 'depositar', ['-1']);
    assert.deepEqual([ler().moedas, ler().banco], [101, 0]);
});

test('MB-048: venda global exige prévia atual, não vende equipamentos, e item tudo/metade funciona', async t => {
    const { ler, gravar, rodar, mensagens } = fixture(t, { moedas: 100, materiais: { gosma: 5, adaga_quebrada: 5, espada_lendaria: 1 } });
    await rodar(comandosEconomia, 'vender', ['tudo']);
    assert.equal(ler().moedas, 100);
    assert.equal(ler().materiais.gosma, 5);
    assert.match(mensagens.at(-1), /PRÉVIA/);
    assert.match(mensagens.at(-1), /Total: 100g/);
    gravar(p => { p.materiais.gosma++; });
    await rodar(comandosEconomia, 'vender', ['tudo','confirmar']);
    assert.equal(ler().moedas, 100);
    assert.match(mensagens.at(-1), /PRÉVIA/);
    await rodar(comandosEconomia, 'vender', ['tudo','confirmar']);
    assert.equal(ler().moedas, 205);
    assert.deepEqual(ler().materiais, { espada_lendaria: 1 });
    gravar(p => { p.materiais.adaga_quebrada = 5; p.materiais.gosma = 5; });
    await rodar(comandosEconomia, 'vender', ['Adaga','Quebrada','metade']);
    assert.equal(ler().materiais.adaga_quebrada, 3);
    await rodar(comandosEconomia, 'vender', ['gosma','tudo']);
    assert.equal(ler().materiais.gosma, undefined);
    assert.equal(ler().moedas, 260);
});

test('MB-048: abrir sem nome lista caixas reais e nome acentuado/código abrem corretamente', async t => {
    const { ler, rodar, mensagens } = fixture(t, { materiais: { caixa_epica: 2, caixa_rara: 1, gosma: 4 } });
    const inicial = ler().materiais;
    await rodar(comandosMundo, 'abrir');
    assert.deepEqual(ler().materiais, inicial);
    assert.match(mensagens.at(-1), /2x Caixa epica/);
    assert.match(mensagens.at(-1), /1x Caixa rara/);
    t.mock.method(Math, 'random', () => 0);
    await rodar(comandosMundo, 'abrir', ['caixa','épica']);
    assert.equal(ler().materiais.caixa_epica, 1);
    await rodar(comandosMundo, 'abrir', ['caixa_rara']);
    assert.equal(ler().materiais.caixa_rara, undefined);
    assert.equal(ler().materiais.gosma, 4);
});


test('MB-048: loja, usar e forja compartilham busca de nome acentuado e código', async t => {
    const { ler, gravar, rodar } = fixture(t, { materiais: { ferro: 10, pele: 5 } });
    await rodar(comandosEconomia, 'loja', ['Poção','de','Força','2']);
    assert.equal(ler().materiais.pocao_forca, 2);
    gravar(p => { p.combate = { ativo: true, inimigo: 'slime', hpInimigo: 1000, maxHpInimigo:1000, atkInimigo: 1 }; });
    await rodar(comandosAventura, 'usar', ['Poção','de','Força','2']);
    assert.equal(ler().materiais.pocao_forca, undefined);
    assert.equal(ler().combate.buff_atk, 0.4);
    gravar(p => { delete p.combate; });
    await rodar(comandosTrabalho, 'forjar', ['Espada','de','Aço']);
    assert.equal(ler().materiais.espada_aco, 1);
    assert.equal(ler().materiais.ferro, undefined);
});

test('MB-044: treino sem espaço no teto não cobra por XP descartado', async t => {
    const { ler, rodar, mensagens } = fixture(t, { nivel: 50, xp: 24999 });
    const antes = ler();
    await rodar(comandosPersonagem, 'treinar', ['xp', '10']);
    assert.deepEqual(ler(), antes);
    assert.match(mensagens.at(-1), /Nenhum ouro cobrado/);
});
