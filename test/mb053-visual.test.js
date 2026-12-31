const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const axios=require('axios');const {torre}=require('../src/comandos/mundo_subcomandos/torre');const{renderizarBatalha,rotuloLuta}=require('../src/engine/sistemas');
const sharp=require('sharp');
const ficha=andar=>({nome:'Herói_da_Fênix',classe:'paladino',nivel:15,torre:andar,hp:120,mp:32,xp:0,moedas:50,str:5,vit:5,dex:5,int:5,local:'floresta',materiais:{},equip:{}});
test('MB053: torre envia guardião próprio, boss por id e HP/MP, legenda identifica jogador, fallback preserva estado',async t=>{
 const pasta=fs.mkdtempSync(path.join(os.tmpdir(),'mb053-'));t.after(()=>fs.rmSync(pasta,{recursive:true,force:true}));const arquivo=path.join(pasta,'jogadores.json');const chamadas=[],saidas=[];
 const png=await sharp({create:{width:600,height:400,channels:4,background:'#223344'}}).png().toBuffer();
 let falha=false;t.mock.method(axios,'get',async(_url,{params})=>{chamadas.push(params);if(falha)throw Error('fixture sem API');return{data:png}});t.mock.method(console,'error',()=>{});
 const sock={sendMessage:async(_destino,corpo)=>{saidas.push(corpo);return{key:{id:'ficticio'}}}};
 for(const[andar,esperado]of [[1,'guardiao_torre'],[10,'rei_goblin']]){
  const p=ficha(andar),db={a:p};fs.writeFileSync(arquivo,JSON.stringify(db));assert.equal(await torre(sock,'grupo-fixture',{},db,'a',arquivo),true);const q=chamadas.at(-1);assert.equal(q.local,'torre');assert.equal(q.monstro,esperado);assert.deepEqual(Object.keys(q).sort(),['arte','classe','local','monstro']);assert.equal(q.arte,'1');assert.notDeepEqual(saidas.at(-1).image,png);assert.match(saidas.at(-1).caption,/Luta de \*Herói da Fênix\*/);assert.ok(JSON.parse(fs.readFileSync(arquivo,'utf8')).a.combate.isTorre);
  await renderizarBatalha(p,p.combate.inimigo,p.combate.hpInimigo,p.combate.maxHpInimigo,'floresta','neutro');assert.equal(chamadas.at(-1).local,'torre');assert.equal(chamadas.at(-1).monstro,esperado);
 }
 falha=true;const db={a:ficha(2)};fs.writeFileSync(arquivo,JSON.stringify(db));await torre(sock,'grupo-fixture',{},db,'a',arquivo);assert.match(saidas.at(-1).text,/Luta de \*Herói da Fênix\*/);assert.match(saidas.at(-1).text,/Imagem indisponível/);assert.ok(db.a.combate.ativo);assert.doesNotMatch(rotuloLuta(db.a),/_/);
});
