const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const CONFIG = require('../src/config');
const { comandosGerais } = require('../src/comandos/geral');
const { prepararJogadores, lerJogadores, salvarJogadores } = require('../src/engine/jogadores');
const A = '100001@s.whatsapp.net', B = '100002@s.whatsapp.net', L = '200002@lid', C = '100003@s.whatsapp.net';
const G = '10001@g.us', H = '10002@g.us';

function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perfil-seguro-'));
    t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
    const arquivo = path.join(dir, 'jogadores.sqlite'); prepararJogadores(arquivo);
    const db = lerJogadores(arquivo);
    const jogador = nome => ({ nome, classe:'mago', nivel:7, xp:0.5, moedas:321, hp:40, mp:21, vit:2, int:3, str:2, dex:3, local:'neblina', guilda:'Lua' });
    db[A] = jogador('Ayla'); db[B] = jogador('Bela'); db[C] = jogador('Belamar'); salvarJogadores(arquivo, db);
    const saidas = [], meta = [{id:A}, {id:L,phoneNumber:B}, {id:C}];
    let rede = 0;
    const fora = async () => { rede++; throw Error('Rede proibida na fixture'); };
    t.mock.method(require('axios'), 'get', fora);
    t.mock.method(globalThis, 'fetch', fora);
    const sock = { groupMetadata:async id => ({id,participants:meta}), profilePictureUrl:fora,
        sendMessage:async (id,c) => { saidas.push({id,...c}); } };
    t.after(() => assert.equal(rede,0));
    const rodar = async (user,from,args=[],men=[],cmd='perfil') => {
        const msg = {key:{remoteJid:from,participant:from.endsWith('@g.us') ? user : undefined},
            message:{extendedTextMessage:{contextInfo:{mentionedJid:men}}}};
        await comandosGerais(sock,from,msg,lerJogadores(arquivo),user,cmd,args,'neutro',arquivo);
        return saidas.at(-1);
    };
    return { arquivo, saidas, meta, sock, rodar };
}

test('perfil pessoal: cartão PNG local, privado e XP inteiro apenas para exibição', async t => {
    const {arquivo,rodar,saidas} = fixture(t);
    const m = await rodar(A,G); assert.equal(m.id,A);
    assert.equal(m.image.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.match(m.caption,/XP: 0\/3500/); assert.match(m.caption,/Ouro: 321/);
    assert.equal(lerJogadores(arquivo)[A].xp,0.5);
    assert.equal(saidas.length,1);
});

test('perfil alheio invisível por padrão, inclusive em DM, menção, nome parcial e inexistente', async t => {
    const { rodar, sock } = fixture(t);
    let metadados=0; sock.groupMetadata=() => { metadados++; throw Error(); };
    const respostas = [];
    for (const [from,args,men] of [[G,[],[B]],[G,['Bel'],[]],[G,['inexistente'],[]],[A,[],[B]],[A,['Bela'],[]],[G,[],[B,C]]]) {
        const m=await rodar(A,from,args,men); assert.equal(m.id,A); respostas.push(m.text);
    }
    assert.equal(new Set(respostas).size,1); assert.equal(metadados,0);
    assert.doesNotMatch((await rodar('111119@lid',G,[],[B])).text,/Bela|321|Nível/);
});

test('consentimento em SQLite: outro grupo e DM negados, escopo mínimo e revogação por alias', async t => {
    const { rodar }=fixture(t);
    await rodar(B,G,['compartilhar']);
    for (const [args,men] of [[[],[B]],[[],[L]],[['Bela'],[]],[['Bel'],[]]]) {
        const m=await rodar(A,G,args,men);
        assert.equal(m.id,A); assert.equal(m.text,'Personagem: Bela | Classe: mago | Nível: 7');
        assert.ok(!m.image); assert.doesNotMatch(m.text,/321|HP|XP|neblina|Lua/);
    }
    for (const from of [H,A]) assert.match((await rodar(A,from,[],[B])).text,/indisponível/);
    await rodar(B,H,['compartilhar']); await rodar(L,G,['revogar']);
    assert.match((await rodar(A,G,['Bela'])).text,/indisponível/);
    assert.match((await rodar(A,H,['Bela'])).text,/Personagem: Bela/);
    await rodar(L,L,['revogar']);
    assert.match((await rodar(A,H,[],[B])).text,/indisponível/);
});

test('associação atual ao grupo obrigatória; metadados incorretos também falham fechados', async t => {
    const { rodar, sock, meta }=fixture(t); await rodar(B,G,['compartilhar']);
    meta.splice(1,1);
    assert.match((await rodar(A,G,[],[B])).text,/indisponível/);
    meta.push({id:B}); meta.shift();
    assert.match((await rodar(A,G,['Bela'])).text,/indisponível/);
    sock.groupMetadata=async()=>({id:H,participants:[{id:A},{id:B}]});
    assert.match((await rodar(A,G,[],[B])).text,/indisponível/);
});

test('busca ambígua nunca retorna outro perfil; falha no privado nunca publica no grupo', async t => {
    const { rodar,sock }=fixture(t); await rodar(B,G,['compartilhar']); await rodar(C,G,['compartilhar']);
    assert.match((await rodar(A,G,['Bel'])).text,/indisponível/);
    assert.match((await rodar(A,G,['Bela'])).text,/Personagem: Bela \|/);
    const destinos=[]; sock.sendMessage=async id=>{destinos.push(id);throw Error('privado indisponível');};
    await assert.rejects(rodar(A,G));
    await assert.rejects(rodar(A,G,[],[B]));
    assert.deepEqual(destinos,[A,A,A]);
});

test('consentimento revogado durante a consulta não é divulgado', async t => {
    const {rodar,sock,meta}=fixture(t); await rodar(B,G,['compartilhar']);
    sock.groupMetadata=async id=>{ await rodar(B,B,['revogar']); return {id,participants:meta}; };
    assert.match((await rodar(A,G,['Bela'])).text,/indisponível/);
});

test('debug nunca envia ficha crua, nem ao dono; usuário comum não recebe saída', async t => {
    const {rodar,saidas}=fixture(t), antigo=CONFIG.NUMERO_DONO, lid=CONFIG.LID_DONO;
    CONFIG.NUMERO_DONO=A;CONFIG.LID_DONO=''; t.after(()=>{CONFIG.NUMERO_DONO=antigo; CONFIG.LID_DONO=lid;});
    await rodar(B,G,[],[],'debug'); assert.equal(saidas.length,0);
    const m=await rodar(A,G,[],[],'debug'); assert.equal(m.id,A); assert.equal(m.text,'Diagnóstico: ficha presente.');
});

test('rota antecipada aceita só revogação própria e preserva a retirada mesmo se o privado falhar', async t => {
    const {receberRevogacao}=require('../src/engine/perfil-privado');
    const {arquivo,rodar,sock}=fixture(t);
    await rodar(B,G,['compartilhar']);
    assert.equal(await receberRevogacao(sock,G,A,'.perfil revogar '+B,arquivo),false);
    assert.equal(await receberRevogacao(sock,G,A,'.perfil compartilhar',arquivo),false);
    assert.match((await rodar(A,G,[ 'Bela' ])).text,/Personagem: Bela/);
    const destinos=[];
    const semDM={sendMessage:async jid=>{destinos.push(jid);throw Error('fixture');}};
    assert.equal(await receberRevogacao(semDM,G,L,'.PERFIL   REVOGAR',arquivo),true);
    assert.deepEqual(destinos,[L]);
    assert.match((await rodar(A,G,[],[B])).text,/indisponível/);
});
