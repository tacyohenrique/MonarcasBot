const test=require('node:test'), assert=require('node:assert/strict');
const {comandosMidia}=require('../src/comandos/midia');
const sharp=require('sharp');
const A='10000111@s.whatsapp.net',B='10000222@s.whatsapp.net',L='20000111@lid',G='1000111@g.us',H='1000222@g.us';
function fixture(t) {
 const outputs=[];let externo=0;
 const semRede=async()=>{externo++;throw Error('rede proibida');};
 t.mock.method(require('axios'),'get',semRede);t.mock.method(globalThis,'fetch',semRede);
 const membros=[{id:L,phoneNumber:A},{id:B}];
 const sock={profilePictureUrl:semRede,groupMetadata:async id=>({id,participants:membros}),sendMessage:async(id,body)=>{outputs.push({id,...body});return true;}};
 t.after(()=>assert.equal(externo,0));
 const quotedMessage={conversation:'Texto fictício de teste <x>& fim'};
 async function rodar({from=G,user=A,participant=A,quote=quotedMessage,remote=from,args=[],cmd='quote',id='m-1',origem=from}={}) {
  const msg={key:{remoteJid:origem,participant:user},message:{extendedTextMessage:{contextInfo:{participant,quotedMessage:quote,remoteJid:remote,stanzaId:id}}}};
  await comandosMidia(sock,from,msg,{[A]:{nome:'Nome pessoal de A'},[B]:{nome:'Nome pessoal de B'}},user,cmd,args,'text',null,null);
  return outputs.at(-1);
 }
 return {rodar,membros,outputs};
}
test('produção local de PNG para citações próprias; aliases e nomes customizados não alteram atribuição',async t=>{
 const {rodar}=fixture(t);
 const original=await rodar();
 assert.equal(original.id,G);assert.ok(Buffer.isBuffer(original.image));assert.equal((await sharp(original.image).metadata()).format,'png');
 const alias=await rodar({user:L,participant:A,cmd:'citacao',args:['Terceiro','inventado']});
 assert.deepEqual(alias.image,original.image);
 const outro=await rodar({user:B,participant:B,cmd:'frase',args:['Nome','inventado']});
 assert.deepEqual(outro.image,original.image);
});
test('nega terceiro, outro chat, origem incoerente, ID ausente e conteúdo protegido',async t=>{
 const {rodar,membros}=fixture(t);
 const casos=[{participant:B},{participant:'10000333@s.whatsapp.net'},{remote:H},{origem:H},{id:''},{quote:{viewOnceMessageV2:{message:{imageMessage:{caption:'segredo fictício'}}}}},{quote:{imageMessage:{viewOnce:true,caption:'segredo fictício'}}},{quote:{protocolMessage:{},conversation:'segredo fictício'}}];
 for(const c of casos) {
  const m=await rodar(c);
  assert.equal(m.image,undefined);assert.match(m.text,/enviada pela sua conta/);
 }
 membros.push({id:L,phoneNumber:B});
 const ambiguo=await rodar({user:L,participant:A});
 assert.equal(ambiguo.image,undefined);
});
test('chat privado aceita identidade exata do solicitante, não contato citado',async t=>{
 const {rodar}=fixture(t);
 assert.ok((await rodar({from:A})).image);
 assert.equal((await rodar({from:A,participant:B})).image,undefined);
});

test('texto vazio após normalizar controles não gera PNG',async t=>{
 const {rodar}=fixture(t);
 for(const texto of ['\u0007', ' \u0007\n\t ', '\u200b\u200d']) {
  const resposta=await rodar({quote:{conversation:texto}});
  assert.equal(resposta.image,undefined);assert.match(resposta.text,/enviada pela sua conta/);
 }
});
