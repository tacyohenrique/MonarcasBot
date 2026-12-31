const test=require('node:test');
const assert=require('node:assert/strict');
const {prepararMensagem}=require('../src/engine/mensagens');
const {criarComandosMedia,rota,fontesNormais}=require('../src/comandos/media-recuperada');
const {modGrupo}=require('../src/engine/moderacao-grupo');
const {catalogo}=require('../src/engine/catalogo');
const jid='fixture-integracao@g.us',A='100001@s.whatsapp.net',B='100002@s.whatsapp.net';

test('catálogo inclui todos os aliases recuperados que a rota executa',()=>{
 const grupos={
  tomp3:['tomp3','toaudio','mp3','extrairaudio'],
  ss:['ss','somfig','figsom','figurinhacomsom'],
  sm:['sm','musicafig','figmusica','stickermusica'],
  tts:['tts','voz'],totext:['totext','transcrever'],
  busca:['yts','ytsearch','buscaryt','procurar','ytm','buscarmusica','procurarmusica','musicas','scs','soundcloudsearch','buscarsc']
 };
 const aliases=new Set(catalogo(false).flatMap(item=>item.nomes));
 for(const [destino,nomes] of Object.entries(grupos)){
  for(const alias of nomes)assert.equal(rota(alias,[]),destino);
  assert.deepEqual(nomes.filter(alias=>!aliases.has(alias)),[],destino);
 }
 assert.equal(rota('fig',['áudio']),'ss');
 assert.equal(aliases.has('fig'),true);
 for(const alias of ['rvo','ytmp3','ytmp4','play'])assert.equal(aliases.has(alias),false);
});

test('nenhum envelope misto conhecido chega a normalização de mídia, direto ou citado',async()=>{
 const prot={viewOnceMessageV2:{message:{imageMessage:{caption:'fixture-protected',viewOnce:true}}}};
 const raw=message=>({key:{remoteJid:jid,participant:A,id:'fixture'},messageTimestamp:100,message});
 const wrappers=['documentWithCaptionMessage','editedMessage','associatedChildMessage','groupStatusMessage','groupStatusMessageV2'];
 let downloads=0;
 const recovered=criarComandosMedia({baixar:async()=>{downloads++;throw Error('download fixture bloqueado');}});
 const sock={sendMessage:async()=>true};
 for(const w of wrappers){
  const mixed={imageMessage:{caption:'.fig'},[w]:{message:prot}};
  assert.equal(prepararMensagem(raw(mixed),100),null,w+' direto');
  assert.equal(prepararMensagem(raw({extendedTextMessage:{text:'.fig',contextInfo:{quotedMessage:mixed}}}),100),null,w+' citado');
  const audioMixed={audioMessage:{seconds:1},[w]:{message:prot}};
  const direto=raw(audioMixed), citado=raw({extendedTextMessage:{text:'.tomp3',contextInfo:{stanzaId:'fixture-citado',participant:B,quotedMessage:audioMixed}}});
  assert.deepEqual(fontesNormais(direto,jid),[],w+' direto');
  assert.deepEqual(fontesNormais(citado,jid),[],w+' citado');
  await recovered(sock,jid,direto,'tomp3');
  await recovered(sock,jid,citado,'tomp3');
 }
 assert.equal(downloads,0);
});

test('novo alvo protegido invalida confirmação antiga; cargos ainda são verificados no sim',async()=>{
 const bot='100003@s.whatsapp.net',protegido='100004@s.whatsapp.net';
 const cfg={NUMERO_DONO:A,LID_DONO:''};
 const participants=[{id:A,admin:'admin'},{id:bot,admin:'admin'},{id:B,admin:null},{id:protegido,admin:'superadmin'}];
 const updates=[],respostas=[];
 const sock={user:{id:bot},sendMessage:async(_j,c)=>respostas.push(c.text),groupMetadata:async()=>({participants,owner:protegido}),
  groupParticipantsUpdate:async(j,ids,acao)=>{updates.push({j,ids,acao});return [{jid:ids[0],status:'200'}];}};
 const msg=men=>({key:{remoteJid:jid,participant:A},message:{extendedTextMessage:{contextInfo:{mentionedJid:men}}}});
 await modGrupo(sock,jid,msg([B]),A,'promote',[],cfg);assert.match(respostas.at(-1),/Confirmar/);
 await modGrupo(sock,jid,msg([protegido]),A,'promote',[],cfg);assert.match(respostas.at(-1),/protegido/);
 await modGrupo(sock,jid,msg([]),A,'promote',['sim'],cfg);assert.equal(updates.length,0);
 await modGrupo(sock,jid,msg([B]),A,'promote',[],cfg);participants[0].admin=null;
 await modGrupo(sock,jid,msg([]),A,'promote',['sim'],cfg);assert.equal(updates.length,0);
});
