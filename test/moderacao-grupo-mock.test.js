const test=require('node:test');const assert=require('node:assert/strict');
const {modGrupo}=require('../src/engine/moderacao-grupo');
const admin='100@s.whatsapp.net',bot='200@s.whatsapp.net',alvo='300@s.whatsapp.net',other='400@s.whatsapp.net',grupo='fixture@g.us';
const config={NUMERO_DONO:admin,LID_DONO:''};const mensagem=(autor,men=[alvo])=>({key:{remoteJid:grupo,participant:autor},message:{extendedTextMessage:{contextInfo:{mentionedJid:men}}}});
function fake(){const sent=[],updates=[];const participants=[{id:admin,admin:'admin'},{id:bot,admin:'admin'},{id:alvo,admin:null},{id:other,admin:'superadmin'}];return {participants,sent,updates,sock:{user:{id:bot},sendMessage:async(j,v)=>sent.push(v.text),groupMetadata:async()=>({participants,owner:other}),groupParticipantsUpdate:async(j,ids,acao)=>{updates.push({j,ids,acao});return [{status:'200'}];}}};}
test('promoção/rebaixamento exigem dono, dois admins, alvo e confirmação sem efeito prévio',async()=>{
 const f=fake();const run=(m,cmd,args=[])=>modGrupo(f.sock,grupo,m,m.key.participant,cmd,args,config);
 await run(mensagem(other),'promote');assert.equal(f.updates.length,0);
 await run(mensagem(admin,[other]),'promote');assert.equal(f.updates.length,0);
 await run(mensagem(admin),'promote');assert.equal(f.updates.length,0);assert.match(f.sent.at(-1),/Confirmar/);
 await run(mensagem(other,[]),'promote',['sim']);assert.equal(f.updates.length,0);
 await run(mensagem(admin,[]),'promote',['sim']);assert.equal(f.updates.length,1);assert.deepEqual(f.updates[0],{j:grupo,ids:[alvo],acao:'promote'});
 await run(mensagem(admin,[]),'promote',['sim']);assert.equal(f.updates.length,1);
 f.participants[2].admin='admin';await run(mensagem(admin),'demote');f.participants[0].admin=null;await run(mensagem(admin,[]),'demote',['sim']);assert.equal(f.updates.length,1);
});
