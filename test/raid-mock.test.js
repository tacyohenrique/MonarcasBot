const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { raid } = require('../src/comandos/mundo_subcomandos/raid');
const xpTotal = p => p.xp + 250 * (p.nivel - 1) * p.nivel; // XP restante + limiares consumidos

function ambiente(t) {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'monarcas-raid-'));
    t.after(() => fs.rmSync(pasta, { recursive:true, force:true }));
    const players = path.join(pasta, 'jogadores.json');
    const ficha = nome => ({ nome, classe:'guerreiro', nivel:1, hp:20, str:5, int:5, dex:5, vit:5, equip:{}, moedas:100, xp:0 });
    const db = { contaA:ficha('Mesmo nome'), contaB:ficha('Mesmo nome'), contaC:ficha('Outro nome') };
    fs.writeFileSync(players,JSON.stringify(db));
    let now = 1800000000000;
    t.mock.method(Date,'now',()=>now);
    t.mock.method(Math,'random',()=>0.5);
    const replies=[];
    const sock={sendMessage:async (destino,body)=>{assert.equal(destino,'grupo-ficticio');replies.push(body.text);return true;}};
    const rodar=(id,args)=>raid(sock,'grupo-ficticio',{},db,id,args,players,'neutro');
    return {db,players,replies,rodar,advance:ms=>{now+=ms;},now:()=>now};
}

test('raid ajuda, invocação única, cooldown persistente, dois jogadores homônimos e prêmio com limite global',async t=>{
    const {db,players,replies,rodar,advance,now}=ambiente(t);
    await rodar('sem-conta',['ajuda']);
    assert.match(replies.at(-1),/24 h.*5 s.*5\.000/);
    await rodar('sem-conta',['invocar']);
    assert.equal(db._WORLD_BOSS_,undefined);
    await rodar('contaA',['invocar']);
    const boss=db._WORLD_BOSS_;
    assert.equal(boss.proximaInvocacao,now()+86400000);
    await rodar('contaB',['invocar']);
    assert.equal(db._WORLD_BOSS_,boss);
    assert.match(replies.at(-1),/já existe.*próximo possível/i);

    await rodar('contaA',['atacar']);
    assert.ok(db.contaA.hp>=10);
    const a=boss.participantes.contaA;
    assert.ok(a>0);
    await rodar('contaA',['atacar']);
    assert.match(replies.at(-1),/aguarde 5s/);
    assert.equal(boss.participantes.contaA,a);
    db.contaA.nome='Renomeado';
    await rodar('contaB',['atacar']);
    assert.ok(db.contaB.hp>=10);
    const b=boss.participantes.contaB;
    assert.ok(b>0);
    assert.deepEqual(Object.keys(boss.participantes).sort(),['contaA','contaB']);
    // A etapa final usa HP pequeno para verificar overkill sem centenas de turnos.
    boss.hp=1;
    await rodar('contaC',['atacar']);
    assert.equal(db._WORLD_BOSS_.ativo,false);
    assert.equal(db._WORLD_BOSS_.proximaInvocacao,boss.proximaInvocacao);
    const total=a+b+1;
    assert.equal(db.contaA.moedas,100+Math.floor(5000*a/total));
    assert.equal(db.contaB.moedas,100+Math.floor(5000*b/total));
    assert.equal(db.contaC.moedas,100+Math.floor(5000/total));
    assert.equal(xpTotal(db.contaA)+xpTotal(db.contaB)+xpTotal(db.contaC),db.contaA.moedas+db.contaB.moedas+db.contaC.moedas-300);
    assert.ok(xpTotal(db.contaA)+xpTotal(db.contaB)+xpTotal(db.contaC)<=5000);
    assert.deepEqual(JSON.parse(fs.readFileSync(players)),db);
    await rodar('contaB',['invocar']);
    assert.match(replies.at(-1),/Titã volta em/);
    advance(86400000);
    await rodar('contaB',['invocar']);
    assert.equal(db._WORLD_BOSS_.ativo,true);
});

test('estado legado por apelido não credita homônimo e migra uma vez persistentemente',async t=>{
    const {db,players,rodar,replies}=ambiente(t);
    db._WORLD_BOSS_={ativo:true,hp:1,maxHp:1000000,atk:500,participantes:{'Mesmo nome':999999},porIdentificador:false};
    await rodar('contaA',[]);
    assert.deepEqual(db._WORLD_BOSS_.participantes,{});
    assert.equal(JSON.parse(fs.readFileSync(players))._WORLD_BOSS_.porIdentificador,true);
    assert.match(replies.at(-1),/Ninguém atacou/);
    await rodar('contaB',['atacar']);
    assert.equal(db.contaA.moedas,100);
    assert.equal(db.contaB.moedas,5100);
    assert.equal(db.contaC.moedas,100);
});
