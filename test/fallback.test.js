const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const CONFIG = require('../src/config');
const path = require('node:path');
const axios = require('axios');
const { respostaDesconhecido, responderErro } = require('../src/engine/respostas');
const { renderizarBatalha, renderizarDungeon } = require('../src/engine/sistemas');
const { comandosMundo } = require('../src/comandos/mundo');
const { comandosGerais } = require('../src/comandos/geral');
const { comandosAventura } = require('../src/comandos/aventura');
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
function fixture(t) {
    const donor = CONFIG.NUMERO_DONO, lid = CONFIG.LID_DONO;
    CONFIG.NUMERO_DONO = '1000@s.whatsapp.net'; CONFIG.LID_DONO = '';
    t.after(()=>{ CONFIG.NUMERO_DONO = donor; CONFIG.LID_DONO = lid; });
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'monarcas-mb032-'));
    t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
    const arquivo = path.join(pasta, 'jogadores.json');
    const db = { a: { nome:'Herói fictício', classe:'guerreiro', nivel:10, xp:0, moedas:100, pontos:0,
        hp:60, mp:30, str:5, int:5, dex:5, vit:5, local:'floresta', equip:{}, materiais:{} } };
    fs.writeFileSync(arquivo, JSON.stringify(db));
    const mensagens = [];
    const sock = { sendMessage: async (destino, corpo) => {
        assert.equal(destino, 'grupo-ficticio'); mensagens.push(corpo); return { key:{ id:'ficticio' } };
    }, profilePictureUrl: async () => { throw Error('sem foto de fixture'); } };
    const rodar = (fn, comando, args=[], id='a') => fn(sock, 'grupo-ficticio', {key:{remoteJid:'grupo-ficticio@g.us',participant:CONFIG.NUMERO_DONO},message:{}}, db, id, comando, args, 'normal', arquivo);
    return {db, arquivo, mensagens, sock, rodar};
}

test('MB-032: sugestões válidas, inventario é alias executável e jogador novo recebe onboarding', async t => {
    const {rodar, mensagens} = fixture(t);
    for (const nome of ['perfil','atacar','explorar','dungeon','depositar','apostar','viajar','ranking','inventario','rebirth']) {
        assert.match(respostaDesconhecido(nome+'z', true), new RegExp('\\.'+nome+'\\?'));
    }
    assert.equal(await rodar(comandosMundo,'inventario'), true);
    assert.match(mensagens.at(-1).text, /MOCHILA/i);
    await rodar(comandosMundo,'mochila',[],'sem-conta');
    assert.match(mensagens.at(-1).text, /\.classe/);
    for (const nome of ['equipar','treinar','minerar','mochila','quests','boss']) {
        assert.match(respostaDesconhecido(nome, false), /\.classe/);
    }
    assert.match(respostaDesconhecido('perfli',false), /\.classe/);
    assert.match(respostaDesconhecido('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzz',true), /\.menu/);
});

test('MB-032: resposta de erro curta, registra tipo sem copiar conteúdo sensível', async t => {
    const {sock,mensagens} = fixture(t);
    const log=t.mock.method(console,'error',()=>{});
    const erro=Object.assign(new TypeError('MARCADOR_PRIVADO_FIXTURE'),{code:'E_TESTE'});
    await responderErro(sock,'grupo-ficticio',erro);
    assert.equal(mensagens.length,1);
    assert.match(mensagens[0].text,/Tente novamente/);
    assert.doesNotMatch(mensagens[0].text,/MARCADOR_PRIVADO_FIXTURE/);
    assert.equal(log.mock.callCount(),1);
    const registrado=require('node:util').inspect(log.mock.calls[0].arguments);
    assert.match(registrado,/TypeError|E_TESTE/);
    assert.doesNotMatch(registrado,/MARCADOR_PRIVADO_FIXTURE/);
});

test('MB-032: renderers recusam HTML em HTTP 200, aplicam timeout e preservam PNG', async t => {
    const {db}=fixture(t); const chamadas=[];
    let data=Buffer.from('<html>temporariamente indisponível</html>');
    t.mock.method(console,'error',()=>{});
    t.mock.method(axios,'get',async (_,config)=>{chamadas.push(config);return {data};});
    assert.equal(await renderizarBatalha(db.a,'slime',35,50,'floresta','normal'),null);
    assert.equal(await renderizarDungeon(db.a,'bau',1),null);
    assert.equal(chamadas.length,2);
    assert.ok(chamadas.every(c=>c.timeout>0&&c.timeout<=15000));
    const sharp = require('sharp');
    data=await sharp({create:{width:600,height:400,channels:4,background:'#123456'}}).png().toBuffer();
    const batalha=await renderizarBatalha(db.a,'slime',35,50,'floresta','normal');
    const dungeon=await renderizarDungeon(db.a,'bau',1);
    for(const render of [batalha,dungeon]){ assert.equal((await sharp(render).metadata()).format,'png');assert.notDeepEqual(render,data); }
    assert.deepEqual(chamadas[2].params,{arte:'1',classe:'guerreiro',monstro:'slime',local:'floresta'});
    assert.deepEqual(chamadas[3].params,{arte:'1',classe:'guerreiro',monstro:'bau',local:'dungeon'});
});

test('MB-032: falha de envio de imagem mantém combate persistido e mostra ações/HP', async t => {
    const {rodar,db,arquivo,mensagens,sock}=fixture(t);
    t.mock.method(axios,'get',async()=>({data:png}));
    const original=sock.sendMessage;
    t.mock.method(sock,'sendMessage',async (destino,corpo)=>{
        if(corpo.image)throw Error('falha fictícia da mídia');
        return original(destino,corpo);
    });
    t.mock.method(console,'error',()=>{});
    t.mock.method(Math,'random',()=>0.5);
    assert.equal(await rodar(comandosAventura,'explorar'),true);
    assert.ok(db.a.combate?.ativo);
    const salvo=JSON.parse(fs.readFileSync(arquivo,'utf8'));
    assert.deepEqual(salvo.a.combate,db.a.combate);
    const texto=mensagens.at(-1).text;
    assert.match(texto,/HP|VIDA/i);
    assert.match(texto,/\.atacar/);assert.match(texto,/\.skill/);assert.match(texto,/\.fugir/);
    assert.ok(texto.includes(db.a.combate.inimigo.toUpperCase()));
});

test('MB-032: prévias de perfil e batalha respondem em texto na indisponibilidade', async t => {
    const {rodar,mensagens,sock}=fixture(t);
    const original=sock.sendMessage;
    t.mock.method(sock,'sendMessage',async(destino,corpo)=>{if(corpo.image)throw Error('API fora');return original(destino,corpo);});
    assert.equal(await rodar(comandosGerais,'testeclasse',['mago']),true);
    assert.match(mensagens.at(-1).text,/MAGO/);assert.match(mensagens.at(-1).text,/indisponível/i);
    assert.equal(await rodar(comandosGerais,'batalhateste'),true);
    assert.match(mensagens.at(-1).text,/SLIME/);assert.match(mensagens.at(-1).text,/HP/i);
});
