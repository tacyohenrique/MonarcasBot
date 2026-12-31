const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { prepararJogadores, lerJogadores, salvarJogadores } = require('../src/engine/jogadores');
const { comandosEconomia } = require('../src/comandos/economia');
const { pvp } = require('../src/comandos/mundo_subcomandos/pvp');

function ambiente(t, sqlite = false) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moedas-duelos-ficticios-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const arquivo = path.join(dir, sqlite ? 'ficticios.sqlite' : 'ficticios.json');
    if (sqlite) prepararJogadores(arquivo);
    const db = sqlite ? lerJogadores(arquivo) : {};
    for (const [id, nome] of [['a','Alfa'],['b','Beta'],['c','Gama']]) db[id] = {
        nome, classe:'guerreiro', nivel:5, xp:0, pontos:0, moedas:1000, hp:100, mp:50,
        str:5, dex:5, int:5, vit:5, equip:{}, materiais:{}, local:'floresta'
    };
    salvarJogadores(arquivo,db);
    const ler = () => lerJogadores(arquivo);
    const msg = (id, ts = 100) => ({ key:{id}, messageTimestamp:ts, message:{} });
    const apostar = (sock, m, args) => comandosEconomia(sock,'sala-a',m,ler(),'a','apostar',args,arquivo);
    return { arquivo, ler, apostar, msg };
}

for (const sqlite of [false,true]) test('saldo e recibo sobrevivem a envio suspenso, reinício e retry sem ressorteio: '+(sqlite?'SQLite':'JSON'), async t => {
    const { arquivo, ler, apostar, msg } = ambiente(t,sqlite);
    const m = msg('id-estavel'), args = ['dados','100','alto'];
    let falhar;
    const suspenso = new Promise((_,reject) => { falhar = reject; });
    let envios = 0;
    const rng = t.mock.method(Math,'random',()=>0.99);
    const primeira = apostar({sendMessage() { if (++envios === 1) return suspenso; return Promise.reject(Error('socket encerrado')); }}, m,args);
    assert.equal(ler().a.moedas,1100);
    assert.equal(ler().a.apostasLiquidadas.recibos.length,1);
    // Outro processo carrega o banco, sem memória de deduplicação anterior.
    const child = spawnSync(process.execPath, ['-e', `const {liquidarAposta}=require('./src/engine/apostas'); Math.random=()=>{throw Error('não ressorteie')};console.log(liquidarAposta('sala-a',JSON.parse(process.argv[2]),'a',['dados','100','alto'],process.argv[1]).texto)`, arquivo, JSON.stringify(m)],
        { cwd:path.resolve(__dirname,'..'),encoding:'utf8' });
    assert.equal(child.status,0,child.stderr);
    assert.match(child.stdout,/VITÓRIA/);
    falhar(Error('desconectado'));
    assert.equal(await primeira, true);
    assert.equal(ler().a.moedas,1100);
    assert.equal(rng.mock.callCount(),2);
});

test('dois avisos de transporte permanentemente pendurados não prendem o comando',async t=>{
    const { ler, apostar, msg }=ambiente(t);
    t.mock.timers.enable({apis:['setTimeout']});
    t.mock.method(Math,'random',()=>0.1);
    let envios=0;
    const trabalho=apostar({sendMessage(){envios++;return new Promise(()=>{});}},msg('timeout'),['dados','100','baixo']);
    assert.equal(ler().a.moedas,1100);
    for (let i=0;i<2;i++) {
        t.mock.timers.tick(8001);
        await new Promise(resolve=>setImmediate(resolve));
    }
    assert.equal(await trabalho,true);assert.equal(envios,2);
    assert.equal(ler().a.apostasLiquidadas.recibos.length,1);
});

test('perda não é cobrada novamente; apostas distintas, limites e IDs expirados',async t=>{
    const { ler, apostar, msg }=ambiente(t);
    let texto; const sock={sendMessage:async(_,corpo)=>{texto=corpo.text;return true;}};
    t.mock.method(Math,'random',()=>0.1);
    await apostar(sock,msg('perde'),['moeda','100','coroa']);
    await apostar(sock,msg('perde'),['moeda','100','cara']);
    assert.match(texto,/perdeu/i);assert.equal(ler().a.moedas,900);
    await apostar(sock,{},['moeda','100','cara']); assert.match(texto,/identificar/);
    assert.equal(ler().a.moedas,900);
    for(let i=0;i<128;i++) await apostar(sock,msg('nova-'+i,101+i),['moeda','50','cara']);
    const atual=ler();assert.equal(atual.a.apostasLiquidadas.recibos.length,128);
    await apostar(sock,msg('perde'),['moeda','100','coroa']);
    assert.match(texto,/antiga/);assert.deepEqual(ler(),atual);
});

test('convites são isolados por grupo e destinatário; recusa e aceite legítimos continuam funcionando', async t => {
    const {arquivo,ler}=ambiente(t);
    t.mock.method(require('axios'),'get',async()=>{throw Error('imagem de teste offline');});
    const mensagens=[];
    const sock={sendMessage:async(g,c)=>{mensagens.push(c.text || c.caption);return true;}};
    const rodar=(grupo,user,...args)=>pvp(sock,grupo,{message:{}},ler(),user,args,'ensolarado',arquivo);
    await rodar('sala-A','a','Beta');
    for(const [grupo,user,acao] of [['sala-B','b','recusar'],['sala-B','b','aceitar'],['sala-A','c','recusar'],['sala-A','c','aceitar']]){
        await rodar(grupo,user,acao);
        const resposta=mensagens.at(-1);
        assert.match(resposta,/convite.*pendente/i);assert.doesNotMatch(resposta,/Alfa|Beta|Gama/);
    }
    await rodar('sala-B','c','Beta'); assert.match(mensagens.at(-1),/DESAFIO/);
    await rodar('sala-B','b','recusar'); assert.match(mensagens.at(-1),/recusou.*Gama/);
    assert.equal(ler()._VARS_,undefined);
    await rodar('sala-A','b','aceitar'); assert.match(mensagens.at(-1),/VENCEDOR/);
    const salvo=ler();assert.equal(salvo._VARS_.duelos.duplas.length,1);
    await rodar('sala-A','b','aceitar'); assert.match(mensagens.at(-1),/convite.*pendente/i);
    assert.deepEqual(ler(),salvo);
});

test('CLI não imprime trechos do JSON inválido nem o caminho de origem', t => {
    const {arquivo}=ambiente(t);
    const segredo='ZZPRIV';
    fs.writeFileSync(arquivo,segredo);
    const destino=arquivo+'.sqlite';
    const r=spawnSync(process.execPath,[path.resolve(__dirname,'../scripts/jogadores-db.js'),'migrate',arquivo,destino],{encoding:'utf8'});
    assert.equal(r.status,1);
    assert.equal(r.stdout,'');
    assert.match(r.stderr,/Operação não concluída/);
    assert.equal(r.stderr.includes(segredo),false);
    assert.equal(r.stderr.includes(arquivo),false);
    assert.equal(fs.existsSync(destino),false);
});
