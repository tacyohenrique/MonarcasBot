const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { lerJogadores, salvarJogadores, diaAtual } = require('../src/engine/jogadores');
const { comandosEconomia } = require('../src/comandos/economia');
const { comandosGerais } = require('../src/comandos/geral');
const { comandosPersonagem } = require('../src/comandos/personagem');
const { comandosSocial } = require('../src/comandos/social');
const { comandosMundo } = require('../src/comandos/mundo');
const { duelo } = require('../src/comandos/mundo_subcomandos/duelar');
const { calcularStatus } = require('../src/engine/sistemas');

function ficha(nome) {
    return {
        nome, classe: 'guerreiro', nivel: 10, xp: 0, moedas: 1000, banco: 0,
        pontos: 5, hp: 100, mp: 50, str: 5, int: 5, dex: 5, vit: 5,
        equip: {}, materiais: {}, local: 'floresta'
    };
}

function ambiente(t) {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'monarcas-crit-'));
    t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
    const arquivo = path.join(pasta, 'players.json');
    salvarJogadores(arquivo, { a: ficha('Alpha'), b: ficha('Beta'), c: ficha('Gamma') });
    const mensagens = [];
    const sock = {
        sendMessage: async (_, corpo) => {
            mensagens.push(corpo.text || corpo.caption || '');
            return true;
        }
    };
    // Exercícios inteiramente sintéticos: a imagem remota é sempre indisponível.
    t.mock.method(require('axios'), 'get', async () => { throw new Error('Offline de teste'); });
    let seq = 0;
    const rodar = (modulo, comando, args=[], user='a', from='grupo-a') => {
        const db = lerJogadores(arquivo);
        const params = [sock, from, { key: { id: String(++seq) }, messageTimestamp: 1, message: {} }, db, user, comando, args];
        if (modulo !== comandosEconomia) params.push('ensolarado');
        return modulo(...params, arquivo);
    };
    return { arquivo, mensagens, sock, rodar, ler: () => lerJogadores(arquivo) };
}

test('MB-028: duas apostas simultâneas, depósito e troca de nome persistem sem perder ouro, saldo ou inventário', async t => {
    const { arquivo, rodar, ler } = ambiente(t);
    t.mock.method(Math, 'random', () => 0.9); // dois seis em cada aposta
    const a = rodar(comandosEconomia, 'apostar', ['dados','100','alto'], 'a');
    const b = rodar(comandosEconomia, 'apostar', ['dados','200','alto'], 'b');
    // A animação já não suspende a liquidação de nenhuma das duas apostas.
    assert.equal(ler().a.moedas, 1100);
    assert.equal(ler().b.moedas, 1200);
    await rodar(comandosEconomia, 'depositar', ['300'], 'b');
    await rodar(comandosSocial, 'setnick', ['Gamma revisado'], 'c');
    const atualizado = ler();
    atualizado.a.materiais.gosma = 4;
    salvarJogadores(arquivo, atualizado);
    await Promise.all([a,b]);
    const salvo = ler();
    assert.equal(salvo.a.moedas, 1100);
    assert.equal(salvo.b.moedas, 900);
    assert.equal(salvo.b.banco, 300);
    assert.equal(salvo.c.nome, 'Gamma revisado');
    assert.equal(salvo.c.moedas, 1000);
    assert.equal(salvo.a.materiais.gosma, 4);
    assert.deepEqual(fs.readdirSync(path.dirname(arquivo)), ['players.json']);
});

test('MB-028: falha da animação não abandona o débito, liquida vitória uma única vez', async t => {
    const { sock, rodar, ler, mensagens } = ambiente(t);
    t.mock.method(Math, 'random', () => 0.9);
    const original = sock.sendMessage;
    t.mock.method(sock,'sendMessage',async (...params) => {
        if (params[1].text.includes('A SORTE FOI LANÇADA')) throw new Error('Rede indisponível');
        return original(...params);
    });
    await rodar(comandosEconomia, 'apostar', ['dados','100','alto']);
    assert.equal(ler().a.moedas,1100);
    assert.equal(mensagens.length,1);
    assert.match(mensagens[0],/RESULTADO FINAL.*VITÓRIA/s);
});

test('MB-028: falha de rename conserva arquivo anterior e limpa temporários', t => {
    const { arquivo } = ambiente(t);
    const antes = fs.readFileSync(arquivo);
    const tentativa = lerJogadores(arquivo);
    tentativa.a.moedas = 999;
    const rename = t.mock.method(fs, 'renameSync', () => { throw new Error('falha simulada'); });
    assert.throws(() => salvarJogadores(arquivo, tentativa), /falha simulada/);
    rename.mock.restore();
    assert.deepEqual(fs.readFileSync(arquivo), antes);
    assert.deepEqual(fs.readdirSync(path.dirname(arquivo)), ['players.json']);
    salvarJogadores(arquivo, tentativa);
    assert.equal(lerJogadores(arquivo).a.moedas,999);
    if (process.platform !== 'win32') assert.equal(fs.statSync(arquivo).mode & 0o777,0o600);
});

test('MB-028: duelo legado persiste antes de rede, não repõe o saldo de outro jogador', async t => {
    const { arquivo, sock, rodar, ler } = ambiente(t);
    let resolver;
    const aguardando = new Promise(r => { resolver = r; });
    const A='100001@s.whatsapp.net',B='100002@s.whatsapp.net',G='10001@g.us';
    const dados=ler();dados[A]=dados.a;dados[B]=dados.b;delete dados.a;delete dados.b;salvarJogadores(arquivo,dados);
    const sockDuelo = { groupMetadata:async id=>({id,participants:[{id:A},{id:B}]}),sendMessage: async () => { await aguardando; return true; } };
    t.mock.method(Math, 'random', () => 0.9);
    const dueloPendente = duelo(sockDuelo,G,{message:{extendedTextMessage:{contextInfo:{participant:B}}}},ler(),A,[],'ensolarado',arquivo);
    await new Promise(r=>setImmediate(r)); // metadata é verificada antes de tocar saldo/HP
    assert.ok(ler()[A].hp < 100 || ler()[B].hp < 100);
    await rodar(comandosEconomia, 'depositar', ['200'], 'c');
    resolver();
    await dueloPendente;
    assert.equal(ler().c.banco,200);
    assert.equal(ler().c.moedas,800);
    assert.ok(sock.sendMessage);
});

test('MB-034: abraço jogador-bot uma vez por dia entre grupos; outros pares e novo dia são independentes', async t => {
    const { rodar, ler, mensagens } = ambiente(t);
    t.mock.timers.enable({apis:['Date'], now:new Date('2026-12-30T02:59:59Z')});
    assert.equal(diaAtual(),'2026-12-29');
    const abraçar = async (user,grupo) => {
        await rodar(comandosGerais,'abraçar',['pitó'],user,grupo);
        await rodar(comandosGerais,'aceitar',[],user,grupo);
    };
    await abraçar('a','grupo-a');
    await abraçar('a','grupo-b');
    assert.equal(ler().a.xp,100);
    assert.match(mensagens.at(-1),/já ganhou XP/);
    await abraçar('b','grupo-b');
    assert.equal(ler().b.xp,100);
    t.mock.timers.tick(2000);
    assert.equal(diaAtual(),'2026-12-30');
    await abraçar('a','grupo-b');
    assert.equal(ler().a.xp,200);
});

test('MB-034: PvP usa IDs canônicos mesmo com novo apelido, limita par e transfere apenas saldo disponível', async t => {
    const { arquivo, rodar, ler, mensagens, sock } = ambiente(t);
    t.mock.timers.enable({apis:['Date'], now:new Date('2026-12-30T02:59:59Z')});
    t.mock.method(Math, 'random', () => 0.9);
    const A='100001@s.whatsapp.net', B='100002@s.whatsapp.net', C='100003@s.whatsapp.net', G='10001@g.us';
    sock.groupMetadata=async id=>({id,participants:[{id:A},{id:B},{id:C}]});
    const db = ler();
    for(const [k,id] of [['a',A],['b',B],['c',C]]) {db[id]=db[k];delete db[k];}
    db[A].moedas = 0; db[B].moedas = 3; db[A].hp = 200; db[B].hp = 1;
    salvarJogadores(arquivo,db);
    await rodar(comandosMundo,'pvp',['Beta'],A,G);
    await rodar(comandosMundo,'pvp',['aceitar'],B,G);
    assert.equal(ler()[A].moedas,3);
    assert.equal(ler()[B].moedas,0);
    assert.ok(ler()[A].xp>0);
    const xp = ler()[A].xp;
    await rodar(comandosSocial,'setnick',['Alpha novo'],A,G);
    await rodar(comandosMundo,'pvp',['Alpha novo'],B,G);
    assert.match(mensagens.at(-1),/já duelou hoje/);
    await rodar(comandosMundo,'pvp',['aceitar'],A,G);
    assert.equal(ler()[A].xp,xp);
    assert.equal(ler()[B].xp,0);
    // Mesmo dia, par diferente.
    await rodar(comandosMundo,'pvp',['Gamma'],A,G);
    await rodar(comandosMundo,'pvp',['aceitar'],C,G);
    assert.equal(ler()._VARS_.duelos.duplas.length,2);
    const totalXp = ler()[A].xp + ler()[B].xp;
    t.mock.timers.tick(2000);
    await rodar(comandosMundo,'pvp',['Beta'],A,G);
    await rodar(comandosMundo,'pvp',['aceitar'],B,G);
    assert.equal(ler()._VARS_.duelos.duplas.length,1);
    assert.ok(ler()[A].xp + ler()[B].xp > totalXp);
    assert.equal(ler()[A].moedas + ler()[B].moedas + ler()[C].moedas,1003);
});

test('MB-034: vitalidade em combate conserva HP/MP atuais e fora do combate mantém progressão', async t => {
    const { arquivo, rodar, ler } = ambiente(t);
    const db = ler();
    Object.assign(db.a,{hp:10,mp:0,combate:{ativo:true}});
    salvarJogadores(arquivo,db);
    await rodar(comandosPersonagem,'upar',['vit','2']);
    let salvo = ler();
    assert.equal(salvo.a.vit,7);
    assert.equal(salvo.a.pontos,3);
    assert.equal(salvo.a.hp,10);
    assert.equal(salvo.a.mp,0);
    delete salvo.a.combate;
    salvarJogadores(arquivo,salvo);
    await rodar(comandosPersonagem,'upar',['vit','1']);
    salvo = ler();
    const status = calcularStatus(salvo.a,'ensolarado');
    assert.equal(salvo.a.vit,8);
    assert.equal(salvo.a.hp,status.maxHp);
    assert.equal(salvo.a.mp,status.maxMp);
});


test('MB-034: level-up ao comprar XP não reabastece HP/MP durante luta, mas fora dela mantém a cura', async t => {
    const { arquivo, rodar, ler } = ambiente(t);
    const db = ler();
    Object.assign(db.a, { nivel: 10, xp: 4750, hp: 1, mp: 0, combate: { ativo:true, inimigo:'slime' } });
    salvarJogadores(arquivo,db);
    await rodar(comandosPersonagem,'treinar',['xp','1']);
    let salvo = ler().a;
    assert.equal(salvo.nivel,11);
    assert.equal(salvo.xp,0);
    assert.equal(salvo.moedas,500);
    assert.equal(salvo.pontos,10);
    assert.equal(salvo.combate.ativo,true);
    assert.equal(salvo.hp,1);
    assert.equal(salvo.mp,0);
    const recarregado = ler();
    delete recarregado.a.combate;
    recarregado.a.xp = 5250;
    salvarJogadores(arquivo,recarregado);
    await rodar(comandosPersonagem,'treinar',['xp','1']);
    salvo = ler().a;
    const status = calcularStatus(salvo,'ensolarado');
    assert.equal(salvo.nivel,12);
    assert.equal(salvo.xp,0);
    assert.equal(salvo.moedas,0);
    assert.equal(salvo.pontos,15);
    assert.equal(salvo.hp,status.maxHp);
    assert.equal(salvo.mp,status.maxMp);
});
