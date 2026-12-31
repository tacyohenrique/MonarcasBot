const {normalizarJid,idsDono,ehDonoDaMensagem}=require('./dono');
const {pedirConfirmacao,consumirConfirmacao}=require('./confirmacoes');
const id=(p)=>normalizarJid(typeof p==='string'?p:p?.id);
const isAdmin=p=>p?.admin==='admin'||p?.admin==='superadmin';
function membro(meta,ids){const encontrados=(meta?.participants||[]).filter(p=>ids.includes(id(p)));return encontrados.length===1?encontrados[0]:null;}
async function modGrupo(sock,grupo,msg,autor,command,args,config){
 const acao=['promote','promover'].includes(command)?'promote':'demote';
 const responder=text=>sock.sendMessage(grupo,{text});
 if(!ehDonoDaMensagem(sock,msg,config)||grupo!==msg?.key?.remoteJid||!grupo.endsWith('@g.us'))return responder('🚫 Apenas o dono autorizado, dentro de um grupo.');
 const chave=JSON.stringify(['grupo',grupo,autor,acao]);
 const confirma=args[0]?.toLowerCase()==='sim';
 if(!confirma)consumirConfirmacao(chave);
 if(typeof sock.groupMetadata!=='function'||typeof sock.groupParticipantsUpdate!=='function')return responder('Recursos do grupo indisponíveis.');
 let meta;
 try{meta=await sock.groupMetadata(grupo);}catch{return responder('Não consegui verificar os administradores. Tente depois.');}
 if(meta?.id && meta.id!==grupo)return responder('Não consegui verificar o grupo.');
 const bot=membro(meta,[normalizarJid(sock.user?.id),normalizarJid(sock.user?.lid)].filter(Boolean));
 const dono=membro(meta,idsDono(config));
 if(!bot||!dono||!isAdmin(bot)||!isAdmin(dono))return responder('O bot e o dono precisam ser administradores do grupo. Nada foi alterado.');
 let alvo;
 if(confirma){alvo=consumirConfirmacao(chave);if(!alvo)return responder('Confirmação expirada. Marque um membro novamente.');}
 else{
  const mencoes=msg?.message?.extendedTextMessage?.contextInfo?.mentionedJid||[];
  if(mencoes.length!==1){consumirConfirmacao(chave);return responder('Marque exatamente um membro com @menção.');}
  alvo=normalizarJid(mencoes[0]);
 }
 const alvoM=membro(meta,[alvo]);
 if(!alvoM||!alvo||id(bot)===alvo||id(dono)===alvo||alvoM.admin==='superadmin'||normalizarJid(meta?.owner)===alvo)return responder('Alvo indisponível ou protegido. Nada foi alterado.');
 if(acao==='promote'&&isAdmin(alvoM)||acao==='demote'&&!isAdmin(alvoM))return responder('O membro já está na condição solicitada.');
 if(!confirma){pedirConfirmacao(chave,alvo);return responder('Confirmar alteração de cargo do membro marcado? Digite .'+(acao==='promote'?'promote':'demote')+' sim em até 90 segundos.');}
 try{
  const retorno=await sock.groupParticipantsUpdate(grupo,[alvo],acao);
  if(!Array.isArray(retorno)||retorno.length!==1||String(retorno[0]?.status)!=='200'||(retorno[0]?.jid&&normalizarJid(retorno[0].jid)!==alvo))return responder('A alteração não foi confirmada pelo serviço.');
  return responder('Cargo atualizado com sucesso.');
 }catch{return responder('Não foi possível confirmar a alteração; consulte os cargos do grupo antes de repetir.');}
}
module.exports={modGrupo};
