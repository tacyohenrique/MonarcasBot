const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const {
    lerJogadores, salvarJogadores, migrarJogadores, prepararJogadores,
    conferirBanco, backupDiario, restaurarJogadores
} = require('../src/engine/jogadores');

function ambiente(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-sqlite-fixture-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return { dir, json: path.join(dir,'legado.json'), db: path.join(dir,'players.sqlite'), backups: path.join(dir,'backups') };
}

function ficha(i) {
    return {
        nome: 'Jogador fictício ' + i, classe: 'guerreiro', nivel: i + 1, xp: i * 50,
        moedas: i * 300, banco: i * 20, pontos: 5, str: 5, int: 7, dex: 9, vit: 10,
        hp: 100, mp: 0, rebirth: 0, local: 'floresta', materiais: { madeira: i, runa: 1 },
        equip: { id: 'espada', nome: 'Espada', atk: 10, def: 2 }, pet: null,
        guilda: 'fixture', missao: { id: 'teste', qtd: 4, qtdOriginal: 5 },
        combate: { ativo: i % 2 === 0, hpInimigo: 20 }, dungeon_estado: { sala: 1, dificuldade: 'normal' },
        personalizado: { vazio: null, valores: [false,0,'', 'ç🚀', { extra: true }] }
    };
}

test('MB-043: migra 50 fichas + estado global, preserva campos exatos e origem byte a byte', t => {
    const { json, db } = ambiente(t);
    const esperado = Object.fromEntries(Array.from({length:50},(_,i)=>['fixture-'+i,ficha(i)]));
    esperado.guildas = { fixture: { membros: ['fixture-0'], cofre: 200 } };
    esperado._VARS_ = { duelos: { dia: '2026-12-30', duplas: ['teste'] }, gifts: {} };
    esperado._WORLD_BOSS_ = { ativo: false, participantes: {} };
    Object.defineProperty(esperado,'__proto__',{value:{registro:'chave JSON literal'},enumerable:true});
    const bytes = Buffer.from(JSON.stringify(esperado,null,2));
    fs.writeFileSync(json,bytes);
    assert.throws(()=>prepararJogadores(db,json),/migração offline/);
    assert.equal(fs.existsSync(db),false);
    assert.deepEqual(migrarJogadores(json,db),{registros:54});
    assert.deepEqual(lerJogadores(db),esperado);
    assert.deepEqual(fs.readFileSync(json),bytes);
    assert.deepEqual(conferirBanco(db),{registros:54});
    assert.throws(()=>migrarJogadores(json,db),/Destino já existe/);
    assert.deepEqual(lerJogadores(db),esperado);
    if(process.platform!=='win32')assert.equal(fs.statSync(db).mode&0o777,0o600);
});

test('MB-043: inicializa sem legado, grava linhas, conserva concorrência independente e rejeita conflito', t => {
    const { db } = ambiente(t);
    assert.deepEqual(prepararJogadores(db),{registros:0});
    const inicial=lerJogadores(db);
    inicial.a=ficha(1); inicial.b=ficha(2);
    salvarJogadores(db,inicial);
    const um=lerJogadores(db),dois=lerJogadores(db);
    um.a.moedas+=30; dois.b.banco+=50;
    salvarJogadores(db,um); salvarJogadores(db,dois);
    assert.equal(lerJogadores(db).a.moedas,ficha(1).moedas+30);
    assert.equal(lerJogadores(db).b.banco,ficha(2).banco+50);
    um.a.moedas+=10; salvarJogadores(db,um); // mesmo snapshot depois do commit
    const x=lerJogadores(db),y=lerJogadores(db);
    x.a.moedas+=100; y.a.moedas+=1; y.b.banco+=500;
    salvarJogadores(db,x);
    assert.throws(()=>salvarJogadores(db,y),/Conflito de gravação/);
    const salvo=lerJogadores(db);
    assert.equal(salvo.a.moedas,ficha(1).moedas+140);
    assert.equal(salvo.b.banco,ficha(2).banco+50); // nenhuma gravação parcial
    delete salvo.b; salvo.c=ficha(3);salvarJogadores(db,salvo);
    assert.deepEqual(Object.keys(lerJogadores(db)).sort(),['a','c']);
    assert.throws(()=>salvarJogadores(db,{a:ficha(1)}),/exige um snapshot/);
});

test('MB-043: backup consistente diário retém 7 datas, restaura completo sem sobrescrever', t => {
    const { db, backups, dir } = ambiente(t);
    prepararJogadores(db);
    let dados=lerJogadores(db);dados.a=ficha(9);dados._VARS_={estado:'inicial'};salvarJogadores(db,dados);
    fs.mkdirSync(backups);fs.writeFileSync(path.join(backups,'arquivo-privado-fixture.txt'),'não tocar');
    for(let i=1;i<=8;i++){
        dados=lerJogadores(db);dados.a.moedas=i*100;salvarJogadores(db,dados);
        assert.equal(backupDiario(db,backups,new Date(Date.UTC(2026,11,i,1))).criado,true);
    }
    assert.equal(backupDiario(db,backups,new Date(Date.UTC(2026,11,8,23))).criado,false);
    assert.deepEqual(fs.readdirSync(backups).filter(n=>n.endsWith('.sqlite')).sort(),Array.from({length:7},(_,i)=>'players-2026-12-0'+(i+2)+'.sqlite'));
    assert.equal(fs.readFileSync(path.join(backups,'arquivo-privado-fixture.txt'),'utf8'),'não tocar');
    const maisRecente=path.join(backups,'players-2026-12-08.sqlite'),novo=path.join(dir,'restaurado.sqlite');
    assert.deepEqual(restaurarJogadores(maisRecente,novo),{registros:2});
    assert.deepEqual(lerJogadores(novo),lerJogadores(db));
    assert.throws(()=>restaurarJogadores(maisRecente,db),/Destino já existe/);
    if(process.platform!=='win32'){
        assert.equal(fs.statSync(backups).mode&0o777,0o700);
        assert.equal(fs.statSync(maisRecente).mode&0o777,0o600);
    }
});

test('MB-043: formato inválido ou banco corrompido não cria destino e não altera origem', t => {
    const { json, db, dir } = ambiente(t);
    for(const texto of ['{incompleto','[]','null']){
        fs.writeFileSync(json,texto);
        assert.throws(()=>migrarJogadores(json,db));
        assert.equal(fs.existsSync(db),false);
        assert.equal(fs.readFileSync(json,'utf8'),texto);
    }
    fs.writeFileSync(db,'não é sqlite');
    assert.throws(()=>conferirBanco(db));
    assert.throws(()=>restaurarJogadores(db,path.join(dir,'copia.sqlite')));
    assert.equal(fs.existsSync(path.join(dir,'copia.sqlite')),false);
});

test('MB-043: falha SQL no meio da transação conserva íntegros todos os registros', t => {
    const { db }=ambiente(t);prepararJogadores(db);
    const dados=lerJogadores(db);dados.a=ficha(1);dados.b=ficha(2);salvarJogadores(db,dados);
    const conn=new DatabaseSync(db);
    try {
        conn.exec("CREATE TRIGGER falha_fixture BEFORE UPDATE ON jogadores WHEN NEW.chave='b' BEGIN SELECT RAISE(ABORT,'fixture rollback'); END;");
        const atual=lerJogadores(db);atual.a.moedas+=15;atual.b.moedas+=15;
        assert.throws(()=>salvarJogadores(db,atual),/fixture rollback/);
        assert.deepEqual(lerJogadores(db),dados);
    } finally {conn.close();}
});

test('MB-043: ferramentas CLI migram, verificam, fazem backup e restauram arquivos sintéticos', t => {
    const { db, json, backups, dir }=ambiente(t);
    const esperado={a:ficha(1)};
    fs.writeFileSync(json,JSON.stringify(esperado));
    const script=path.resolve(__dirname,'../scripts/jogadores-db.js');
    const run=(...args)=>JSON.parse(execFileSync(process.execPath,[script,...args],{encoding:'utf8'}));
    assert.deepEqual(run('migrate',json,db),{ok:true,registros:1});
    assert.deepEqual(run('verify',db),{ok:true,registros:1});
    const resultado=run('backup',db,backups);
    assert.equal(resultado.criado,true);
    const restored=path.join(dir,'restored.sqlite');
    assert.deepEqual(run('restore',path.join(backups,'players-'+resultado.dia+'.sqlite'),restored),{ok:true,registros:1});
    assert.deepEqual(lerJogadores(restored),esperado);
});

test('MB-043: economia executa comandos e suspense no SQLite sem perder outro jogador',async t=>{
    const { comandosEconomia }=require('../src/comandos/economia');
    const { db }=ambiente(t);prepararJogadores(db);
    const jogadores=lerJogadores(db);jogadores.a=ficha(1);jogadores.b=ficha(2);
    salvarJogadores(db,jogadores);
    const sock={ sendMessage:async()=>true };
    t.mock.method(Math,'random',()=>0.9);
    let seq = 0;
    const executar=(user,command,args)=>comandosEconomia(sock,'grupo-fixture',{key:{id:String(++seq)},messageTimestamp:1},lerJogadores(db),user,command,args,db);
    const aposta=executar('a','apostar',['dados','100','alto']);
    await executar('b','depositar',['200']);
    await aposta;
    assert.equal(lerJogadores(db).a.moedas,400);
    assert.equal(lerJogadores(db).b.moedas,400);
    assert.equal(lerJogadores(db).b.banco,240);
});

test('MB-043.1: depositar após aviso pendente usa snapshot SQLite recarregado', async t => {
    const { comandosEconomia } = require('../src/comandos/economia');
    const { db } = ambiente(t); prepararJogadores(db);
    const jogador = ficha(1); jogador.moedas = 1000; jogador.banco = 0;
    const inicial = lerJogadores(db); inicial.a = jogador; salvarJogadores(db, inicial);
    Math.random = t.mock.method(Math, 'random', () => 0.1);
    const command = (cmd, args, sock) => comandosEconomia(sock, 'sala-a', { key: { id: cmd }, messageTimestamp: 100, message: {} }, lerJogadores(db), 'a', cmd, args, db);
    await command('apostar', ['moeda', '100', 'cara'], { sendMessage: async () => { throw Error('offline'); } });
    assert.equal(lerJogadores(db).a.moedas, 1100);
    await command('depositar', ['50'], { sendMessage: async () => true });
    assert.equal(lerJogadores(db).a.moedas, 1050);
    assert.equal(lerJogadores(db).a.banco, 50);
    assert.equal(lerJogadores(db).a.apostasLiquidadas.pendentes.length, 0);
});
