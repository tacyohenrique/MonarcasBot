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
    const ids = [];
    const primeira = apostar({sendMessage(from, body, options) { ids.push(options?.messageId); if (++envios === 1) return suspenso; return Promise.reject(Error('socket encerrado')); }}, m,args);
    assert.equal(ler().a.moedas,1100);
    assert.equal(ler().a.apostasLiquidadas.recibos.length,1);
    assert.equal(ler().a.apostasLiquidadas.pendentes.length,1);
    // Outro processo carrega o banco, sem memória de deduplicação anterior.
    const child = spawnSync(process.execPath, ['-e', `const {liquidarAposta}=require('./src/engine/apostas'); Math.random=()=>{throw Error('não ressorteie')};console.log(liquidarAposta('sala-a',JSON.parse(process.argv[2]),'a',['dados','100','alto'],process.argv[1]).texto)`, arquivo, JSON.stringify(m)],
        { cwd:path.resolve(__dirname,'..'),encoding:'utf8' });
    assert.equal(child.status,0,child.stderr);
    assert.match(child.stdout,/VITÓRIA/);
    falhar(Error('desconectado'));
    assert.equal(await primeira, true);
    assert.equal(ids.shift(), undefined);
    await apostar({sendMessage:async(from, body, options)=>{ ids.push(options?.messageId); return true; }},msg('outra',101),['moeda','50','cara']);
    assert.ok(ids[0]);
    assert.equal(ids[1], ids[0]);
    assert.notEqual(ids[2], ids[0]);
    assert.equal(ler().a.apostasLiquidadas.pendentes.length,0);
    assert.equal(ler().a.moedas,1050);
    assert.equal(rng.mock.callCount(),3);
    let enviosReplay=0;
    await apostar({sendMessage:async()=>{enviosReplay++;return true;}},m,args);
    assert.equal(enviosReplay,0);
    assert.equal(ler().a.moedas,1050);
    assert.equal(rng.mock.callCount(),3);
});

for (const sqlite of [false,true]) test('replay concorrente não envia duas vezes o mesmo resultado: '+(sqlite?'SQLite':'JSON'), async t => {
    const { ler, apostar, msg } = ambiente(t,sqlite);
    let concluir;
    const transporte = new Promise(resolve => { concluir = resolve; });
    let envios = 0;
    t.mock.method(Math,'random',()=>0.1);
    const sock = { sendMessage() { envios++; return transporte; } };
    const mensagem = msg('mesma-aposta');
    const args = ['moeda','100','cara'];

    const original = apostar(sock,mensagem,args);
    assert.equal(ler().a.apostasLiquidadas.pendentes.length,1);
    const replay = apostar(sock,mensagem,args);
    await replay;
    assert.equal(envios,1);
    assert.equal(ler().a.moedas,1100);
    concluir(true);
    await original;
    assert.equal(ler().a.apostasLiquidadas.pendentes.length,0);
    assert.equal(ler().a.moedas,1100);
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
    const A='100001@s.whatsapp.net', B='100002@s.whatsapp.net', C='100003@s.whatsapp.net', G='10001@g.us', H='10002@g.us';
    const db=ler(); for(const [k,jid] of [['a',A],['b',B],['c',C]]) {db[jid]=db[k];delete db[k];} salvarJogadores(arquivo,db);
    const canais=new Map([[G,[{id:A},{id:B},{id:C}]],[H,[{id:A},{id:B},{id:C}]]]);
    const sock={groupMetadata:async id=>({id,participants:canais.get(id)}),sendMessage:async(g,c)=>{mensagens.push(c.text || c.caption);return true;}};
    const rodar=(grupo,user,...args)=>pvp(sock,grupo,{message:{}},ler(),user,args,'ensolarado',arquivo);

    canais.set(H,[{id:A},{id:C}]);
    await rodar(H,A,'Beta'); assert.match(mensagens.at(-1),/indisponível/); assert.doesNotMatch(mensagens.at(-1),/Beta/);
    const mencao={message:{extendedTextMessage:{contextInfo:{mentionedJid:[B]}}}};
    await pvp(sock,H,mencao,ler(),A,[],'ensolarado',arquivo);
    assert.match(mensagens.at(-1),/indisponível/);
    canais.set(H,[{id:A},{id:B},{id:C}]);
    await rodar(G,A,'Beta');
    for(const [grupo,user,acao] of [[H,B,'recusar'],[H,B,'aceitar'],[G,C,'recusar'],[G,C,'aceitar']]){
        await rodar(grupo,user,acao);
        const resposta=mensagens.at(-1);
        assert.match(resposta,/convite.*pendente/i);assert.doesNotMatch(resposta,/Alfa|Beta|Gama/);
    }
    await rodar(H,C,'Beta'); assert.match(mensagens.at(-1),/DESAFIO/);
    await rodar(H,B,'recusar'); assert.match(mensagens.at(-1),/recusou.*Gama/);
    assert.equal(ler()._VARS_,undefined);

    canais.set(G,[{id:B},{id:C}]);
    for(const acao of ['aceitar','recusar']) {
        await rodar(G,B,acao);
        assert.match(mensagens.at(-1),/indisponível/); assert.doesNotMatch(mensagens.at(-1),/Alfa/);
        assert.equal(ler()._VARS_,undefined);
    }
    canais.set(G,[{id:A},{id:B},{id:C}]);
    await rodar(G,B,'aceitar'); assert.match(mensagens.at(-1),/VENCEDOR/);
    const salvo=ler();assert.equal(salvo._VARS_.duelos.duplas.length,1);
    await rodar(G,B,'aceitar'); assert.match(mensagens.at(-1),/convite.*pendente/i);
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
