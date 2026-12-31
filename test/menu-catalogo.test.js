const {test}=require('node:test');
const assert=require('node:assert/strict');
const {menu,extrairSelecaoMenu,TTL}=require('../src/engine/menu');
const {comandos,catalogo,encontrar,categorias}=require('../src/engine/catalogo');
const {criarFluxoMensagens}=require('../src/engine/mensagens');
const jid='teste@g.us',p1='fixture1@s.whatsapp.net',p2='fixture2@s.whatsapp.net';
function fake(relay=false,fail=false){const sent=[],relayed=[];let sock={sendMessage:async(j,v)=>sent.push({j,v})};if(relay){sock.user={id:'bot@s.whatsapp.net'};sock.relayMessage=async(j,m,o)=>{if(fail)throw Error('offline');relayed.push({j,m,o});};}return {sock,sent,relayed};}
const ids=(msg)=>msg?.interactiveMessage?.nativeFlowMessage?.buttons?.map(b=>JSON.parse(b.buttonParamsJson).id)||[];
test('aliases únicos e admin oculto',()=>{
 const aliases=comandos.flatMap(c=>c.nomes);assert.equal(new Set(aliases).size,aliases.length);
 assert.equal(categorias.filter(c=>!c[2]).length,10);assert.equal(catalogo(false).some(c=>c.dono),false);
 assert(encontrar('figurinha').some(c=>c.nomes.includes('fig')));assert.equal(encontrar('debug',false).length,0);assert(encontrar('debug',true).length);
});
test('menu texto, categoria paginada, busca, opções inválidas e dono',async()=>{
 const {sock,sent}=fake();
 await menu(sock,jid,p1,[],false,{interativo:false});assert.match(sent.at(-1).v.text,/10\. Utilidades/);assert.doesNotMatch(sent.at(-1).v.text,/Administração/);
 await menu(sock,jid,p1,['8'],false,{interativo:false});assert.match(sent.at(-1).v.text,/Áudio e voz/);assert.match(sent.at(-1).v.text,/\.menu 8 2/);
 await menu(sock,jid,p1,['8','2'],false,{interativo:false});assert.match(sent.at(-1).v.text,/\.demonio/);
 await menu(sock,jid,p1,['busca','figurinha'],false,{interativo:false});assert.match(sent.at(-1).v.text,/\.fig/);
 await menu(sock,jid,p1,['11'],false,{interativo:false});assert.match(sent.at(-1).v.text,/não disponível/);
 await menu(sock,jid,p1,['11'],true,{interativo:false});assert.match(sent.at(-1).v.text,/Administração/);
 await menu(sock,jid,p1,['8','99'],false,{interativo:false});assert.match(sent.at(-1).v.text,/Página indisponível/);
});
test('botões só de navegação, token ligado ao autor e chat, expira',async()=>{
 const {sock,sent,relayed}=fake(true);
 const now=1_000_000;await menu(sock,jid,p1,[],false,{agora:now,interativo:true});
 assert.equal(relayed.length,1);const id=ids(relayed[0].m)[0];assert.match(id,/^\.menu nav [a-f0-9]{24} cat-1$/);
 const params=id.slice(1).split(' ').slice(1);
 await menu(sock,jid,p2,params,false,{agora:now+1,interativo:true});assert.match(sent.at(-1).v.text,/inválida/);
 await menu(sock,'outro@g.us',p1,params,false,{agora:now+1,interativo:true});assert.match(sent.at(-1).v.text,/inválida/);
 await menu(sock,jid,p1,params,false,{agora:now+TTL,interativo:true});assert.match(sent.at(-1).v.text,/expirado/);
 await menu(sock,jid,p1,[],false,{agora:now+TTL+1,interativo:true});
 const uid=ids(relayed.at(-1).m)[0];await menu(sock,jid,p1,uid.slice(1).split(' ').slice(1),false,{agora:now+TTL+2,interativo:true});assert.match(relayed.at(-1).m.interactiveMessage.body.text,/Início e ajuda/);
 assert.equal(extrairSelecaoMenu({interactiveResponseMessage:{nativeFlowResponseMessage:{paramsJson:JSON.stringify({id:uid})}}}),uid);
 assert.equal(extrairSelecaoMenu({buttonsResponseMessage:{selectedButtonId:'.gold 100'}}),'');
});
test('falha do envio interativo preserva menu numerado',async()=>{
 const {sock,sent}=fake(true,true);await menu(sock,jid,p1,[],false,{interativo:true});assert.match(sent[0].v.text,/\.menu número/);
});
test('fila aceita seleção do menu mas ignora ações arbitrárias de botão',async()=>{
 const got=[];const fluxo=criarFluxoMensagens({agora:()=>1234000,processar:async m=>got.push(m.key.id)});fluxo.abriu();
 const raw=(id,value)=>({key:{remoteJid:jid,participant:p1,id},messageTimestamp:1234,message:{buttonsResponseMessage:{selectedButtonId:value}}});
 await fluxo.receber({type:'notify',messages:[raw('ok','.menu nav '+'a'.repeat(24)+' cat-3'),raw('bad','.matar'),raw('invalid','foo')]});assert.deepEqual(got,['ok']);
});
test('cada gatilho está catalogado ou intencionalmente oculto, sem menus inventados',()=>{
 const fs=require('node:fs');const path=require('node:path');const raiz=path.join(__dirname,'..');
 const known=new Set(comandos.flatMap(x=>x.nomes));const source=new Set();
 const files=['index.js',...fs.readdirSync(path.join(raiz,'src/comandos')).filter(x=>x.endsWith('.js')).map(x=>'src/comandos/'+x)];
 for(const f of files){
  const t=fs.readFileSync(path.join(raiz,f),'utf8');
  for(const m of t.matchAll(/\bcommand\s*===\s*["']([^"']+)["']/g))source.add(m[1]);
  for(const m of t.matchAll(/(\[[^\[\]\n]+\])\.includes\(command\)/g))for(const a of m[1].matchAll(/["']([^"']+)["']/g))source.add(a[1]);
  if(f.endsWith('mundo.js'))for(const m of t.matchAll(/case\s+["']([^"']+)["']\s*:/g))source.add(m[1]);
  if(f.endsWith('media-recuperada.js')){
    const grupos=t.match(/const grupos = \{([\s\S]*?)\};/);
    if(grupos)for(const a of grupos[1].matchAll(/["']([^"']+)["']/g))source.add(a[1]);
    const busca=t.match(/const aliasesBusca = \{([\s\S]*?)\};/);
    if(busca)for(const a of busca[1].matchAll(/\b(\w+)\s*:/g))source.add(a[1]);
  }
  if(f.endsWith('audio.js')){const m=t.match(/const AUDIO_COMMANDS = (\[[^\]]+\])/);if(m)for(const a of m[1].matchAll(/["']([^"']+)["']/g))source.add(a[1]);}
 }
 // Legado inapropriado: não anunciar no menu. A decisão de retirada
 // definitiva é tratada separadamente, sem reintroduzir conteúdo.
 const ocultos=new Set(['cum','gozar']);
 assert.deepEqual([...source].filter(x=>!known.has(x)&&!ocultos.has(x)).sort(),[]);
 assert.deepEqual([...known].filter(x=>!source.has(x)).sort(),[]);
});
test('aliases legados inapropriados não enviam conteúdo adulto',async()=>{
 const {comandosGerais}=require('../src/comandos/geral');
 const {sock,sent}=fake();
 for(const alias of ['cum','gozar']){await comandosGerais(sock,jid,{}, {},p1,alias,[],{});assert.match(sent.at(-1).v.text,/desativado/);}
});
test('seleção interativa com citação protegida não passa pela fila',async()=>{
 const got=[];const fluxo=criarFluxoMensagens({agora:()=>1234000,processar:async m=>got.push(m.key.id)});fluxo.abriu();
 const id='.menu nav '+'a'.repeat(24)+' cat-3',contextInfo={quotedMessage:{viewOnceMessageV2:{message:{imageMessage:{viewOnce:true}}}}};
 const raw=(key,message)=>({key:{remoteJid:jid,participant:p1,id:key},messageTimestamp:1234,message});
 await fluxo.receber({type:'notify',messages:[raw('n',{interactiveResponseMessage:{nativeFlowResponseMessage:{paramsJson:JSON.stringify({id})},contextInfo}}),raw('b',{buttonsResponseMessage:{selectedButtonId:id,contextInfo}})]});assert.deepEqual(got,[]);
});
test('envelopes mistos não chegam a normalizador externo',()=>{
 const {prepararMensagem}=require('../src/engine/mensagens');
 const media={imageMessage:{caption:'.fig'},documentWithCaptionMessage:{message:{viewOnceMessageV2:{message:{imageMessage:{caption:'fixture-protected'}}}}}};
 const raw=message=>({key:{remoteJid:jid,participant:p1,id:'fixture'},messageTimestamp:1234,message});
 assert.equal(prepararMensagem(raw(media),1234),null);
 assert.equal(prepararMensagem(raw({extendedTextMessage:{text:'.fig',contextInfo:{quotedMessage:media}}}),1234),null);
});
