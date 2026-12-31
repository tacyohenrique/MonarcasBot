const crypto=require('node:crypto');
const {categorias,catalogo,encontrar,norm}=require('./catalogo');
const TTL=10*60_000, LIMITE=500, POR_PAGINA=8;
const sessoes=new Map();
const chave=(jid,autor)=>JSON.stringify([jid,autor]);
function extrairSelecaoMenu(message){
 const native=message?.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;
 let id=message?.buttonsResponseMessage?.selectedButtonId;
 if(!id&&typeof native==='string'&&native.length<=512){try{id=JSON.parse(native).id;}catch{return '';}}
 return typeof id==='string'&&/^\.menu nav [a-f0-9]{24} (?:inicio|cat-[1-9][0-9]?)(?:-[1-9][0-9]?)?$/.test(id)?id:'';
}
function nova(jid,autor,agora){const k=chave(jid,autor);for(const [id,s] of sessoes){if(agora-s.tempo>=TTL)sessoes.delete(id);}if(!sessoes.has(k)&&sessoes.size>=LIMITE)sessoes.delete(sessoes.keys().next().value);const s={token:crypto.randomBytes(12).toString('hex'),tempo:agora,acoes:new Set()};sessoes.set(k,s);return s;}
function inicio(dono,pagina=1){const cats=categorias.map((c,i)=>({i:i+1,c})).filter(({c})=>!c[2]||dono);const total=Math.ceil(cats.length/POR_PAGINA);pagina=Math.max(1,Math.min(total,pagina));const atuais=cats.slice((pagina-1)*POR_PAGINA,pagina*POR_PAGINA);let texto='👑 *MonarcasBot* — escolha uma categoria\n'+cats.map(({i,c})=>i+'. '+c[1]).join('\n')+'\n\nDigite *.menu número* ou *.menu busca palavra*.';
 const botoes=atuais.map(({i,c})=>({acao:'cat-'+i,texto:i+'. '+c[1]}));if(pagina<total)botoes.push({acao:'inicio-'+(pagina+1),texto:'Mais categorias'});if(pagina>1)botoes.push({acao:'inicio-'+(pagina-1),texto:'Voltar'});return {texto,botoes};}
function categoria(n,dono,pagina=1){const cat=categorias[n-1];if(!cat||cat[2]&&!dono)return {texto:'Categoria não disponível. Use .menu para voltar.',botoes:[]};const items=catalogo(dono).filter(x=>x.categoria===cat[0]);const total=Math.max(1,Math.ceil(items.length/POR_PAGINA));if(!Number.isSafeInteger(pagina)||pagina<1||pagina>total)return {texto:'Página indisponível. Use .menu '+n+' ou .menu para voltar.',botoes:[]};const parte=items.slice((pagina-1)*POR_PAGINA,pagina*POR_PAGINA);const texto='*'+cat[1]+'* ('+pagina+'/'+total+')\n'+parte.map(x=>'• '+x.sintaxe+' — '+x.descricao+(x.nomes.length>1?' [aliases: '+x.nomes.slice(1).map(a=>'.'+a).join(', ')+']':'')).join('\n')+'\n\n.menu voltar | .menu busca termo'+(pagina<total?' | .menu '+n+' '+(pagina+1):'');const botoes=[{acao:'inicio',texto:'Voltar ao início'}];if(pagina<total)botoes.push({acao:'cat-'+n+'-'+(pagina+1),texto:'Mais'});if(pagina>1)botoes.push({acao:'cat-'+n+'-'+(pagina-1),texto:'Anterior'});return {texto,botoes};}
async function enviar(sock,jid,texto,botoes,token,{interativo=true}={}){
 if(interativo&&botoes.length&&typeof sock.relayMessage==='function'&&sock.user?.id){
  try{
   const {proto,generateWAMessageFromContent}=require('@whiskeysockets/baileys');
   if(typeof generateWAMessageFromContent!=='function')throw Error('unsupported');
   const flow=proto.Message.InteractiveMessage.create({body:proto.Message.InteractiveMessage.Body.create({text:texto}),nativeFlowMessage:proto.Message.InteractiveMessage.NativeFlowMessage.create({buttons:botoes.slice(0,10).map(b=>({name:'quick_reply',buttonParamsJson:JSON.stringify({display_text:b.texto.slice(0,24),id:'.menu nav '+token+' '+b.acao})}))})});
   const msg=generateWAMessageFromContent(jid,{interactiveMessage:flow},{userJid:sock.user.id});
   await sock.relayMessage(jid,msg.message,{messageId:msg.key.id});
   return true;
  }catch{/* o texto de fallback contém toda a navegação */}
 }
 await sock.sendMessage(jid,{text:texto});return true;
}
async function menu(sock,jid,autor,args=[],dono=false,{agora=Date.now(),interativo=process.env.MONARCAS_MENU_INTERATIVO!=='false'}={}){
 let a=norm(args[0]),tela;
 if(a==='nav'){
  const s=sessoes.get(chave(jid,autor));const acao=String(args[2]||'');
  if(!s||agora-s.tempo>=TTL||s.token!==args[1]||!s.acoes.has(acao))return enviar(sock,jid,'Menu expirado ou seleção inválida. Digite .menu para abrir novamente.',[],null,{interativo:false});
  if(acao.startsWith('inicio'))tela=inicio(dono,Number(acao.split('-')[1]||1));
  else {const [,n,p]=acao.split('-');tela=categoria(Number(n),dono,Number(p||1));}
 }else if(!a||['voltar','inicio','0'].includes(a)){tela=inicio(dono);}
 else if(['busca','buscar','ajuda'].includes(a)){
  const termo=args.slice(1).join(' ').slice(0,80);const matches=encontrar(termo,dono).slice(0,8);tela={texto:matches.length?'*Resultados*\n'+matches.map(x=>'• '+x.sintaxe+' — '+x.descricao).join('\n')+'\n.menu voltar':'Sem resultado. Digite .menu ou .menu busca palavra.',botoes:[{acao:'inicio',texto:'Voltar'}]};
 }else if(/^\d+$/.test(a))tela=categoria(Number(a),dono,args[1]===undefined?1:Number(args[1]));
 else tela={texto:'Opção inválida. Digite .menu ou .menu busca palavra.',botoes:[]};
 const s=nova(jid,autor,agora);for(const b of tela.botoes)s.acoes.add(b.acao);
 return enviar(sock,jid,tela.texto,tela.botoes,s.token,{interativo});
}
module.exports={menu,extrairSelecaoMenu,TTL};
