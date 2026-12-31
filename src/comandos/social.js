// 📂 src/comandos/social.js
const { salvarJogadores } = require('../engine/jogadores');
const { CLASSES, CLASS_SKILLS, MOBS } = require('../dados/constantes');
const { randomUUID } = require('node:crypto');
const { classeVisivel, classeBasePublica, podeTrocarCedo, NIVEL_TROCA_GRATIS } = require('../engine/classes');
const { pedirConfirmacao, consumirConfirmacao } = require('../engine/confirmacoes');
const { normalizarBusca } = require('../engine/busca');
const { limparMissaoGuilda } = require('../engine/missoes-guilda');
const { calcularStatus } = require('../engine/sistemas');

// 👇 CONFIGURAÇÃO DAS GUILDAS (ADICIONADO AQUI PARA CORRIGIR O ERRO)
const GUILDA_CONFIG = {
    custoCriacao: 10000,
    xpLimits: { 
        1: 100, 2: 200, 3: 350, 4: 500, 5: 750, 
        10: 1500, 20: 3000, 50: 10000 
    }
};

function nomeOcupado(db, nome, user) {
    const chave = normalizarBusca(nome);
    return Object.entries(db).some(([id, conta]) => id !== user && conta?.classe && typeof conta.nome === 'string' &&
        normalizarBusca(conta.nome) === chave);
}
function nomeGuilda(texto) { return texto.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR'); }
function localizarGuilda(db, texto) {
    const matches = Object.keys(db.guildas || {}).filter(k => nomeGuilda(k) === nomeGuilda(texto));
    return matches.length === 1 ? matches[0] : null;
}
function alvoGuilda(db, g, message, texto, universo) {
    const mencao = message.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
    if (mencao) return universo.includes(mencao) && db[mencao]?.classe ? mencao : null;
    const chave = normalizarBusca(texto);
    if (!chave) return null;
    const matches = universo.filter(id => db[id]?.classe && normalizarBusca(db[id].nome || '') === chave);
    return matches.length === 1 ? matches[0] : null;
}
function removerPedidos(db, id) {
    for (const g of Object.values(db.guildas || {})) if (Array.isArray(g?.pedidos)) g.pedidos = g.pedidos.filter(u => u !== id);
}
async function comandosSocial(sock, from, message, db, user, command, args, climaGlobal, playersPath) {
    let p = db[user];
    
    // Pega o nome do Zap para usar na criação de conta
    const pushName = message.pushName || "Viajante"; 

    // Classe: uma escolha explícita, seguida de confirmação separada.
    if (command === 'classe') {
        const responder = texto => sock.sendMessage(from, { text: texto });
        const entrada = args[0]?.toLowerCase();
        const chave = `classe:${from}:${user}`;
        const detalhes = id => {
            const c = CLASSES[id];
            return `*${id.toUpperCase()}* [${c.tipo.toUpperCase()}]\n❤️ HP: ${c.hp} | 🔷 MP: ${c.mp} | ⚔️ ATK: ${c.atk} | 🛡️ DEF: ${c.def}\n${c.desc}`;
        };
        if (!entrada) {
            const base = Object.keys(CLASSES).filter(classeBasePublica).map(detalhes).join('\n\n');
            const evolucoes = p ? Object.keys(CLASSES).filter(id => classeVisivel(id) && CLASSES[id].req_rebirth &&
                (p.rebirth || 0) >= CLASSES[id].req_rebirth && CLASSES[id].base === p.classe).map(detalhes) : [];
            let menu = `🛡️ CLASSES & STATUS BASE\n\n${base}`;
            if (p) menu += `\n\nSua classe: ${p.classe.toUpperCase()}.${podeTrocarCedo(p) ? ` Uma troca grátis até o nível ${NIVEL_TROCA_GRATIS}.` : ''}`;
            if (evolucoes.length) menu += '\n\n🌟 EVOLUÇÕES DISPONÍVEIS\n' + evolucoes.join('\n\n');
            return responder(menu + '\n\nUse .classe [nome], depois .classe sim.');
        }
        if (entrada === 'nao' || entrada === 'não' || entrada === 'cancelar') {
            consumirConfirmacao(chave);
            return responder('Escolha cancelada.');
        }
        if (entrada === 'sim' || entrada === 'confirmar') {
            const pendente = consumirConfirmacao(chave);
            if (!pendente) return responder('Escolha uma classe primeiro com .classe [nome].');
            const { escolha, tipo, anterior } = pendente;
            if (!classeVisivel(escolha)) return responder('Classe indisponível.');
            if (tipo === 'criar' && !p && classeBasePublica(escolha)) {
                const nomeInicial = pushName.trim() || 'Viajante';
                let nome = nomeInicial.slice(0,25);
                for (let i=2; nomeOcupado(db, nome, user); i++) nome = nomeInicial.slice(0,19) + ' #' + i;
                db[user] = {
                    nome, classe: escolha, rebirth: 0, nivel: 1, xp: 0, moedas: 100, pontos: 5,
                    local: 'floresta', str: 5, int: 5, dex: 5, vit: 5, hp: 100, mp: 50,
                    materiais: {}, missao: null, equip: { nome: 'Mãos Nuas', atk: 0, def: 0 },
                    guilda: null, pet: null, skills_aprendidas: [...(CLASS_SKILLS[escolha] || [])]
                };
                const stats = calcularStatus(db[user], climaGlobal || 'ensolarado');
                db[user].hp = stats.maxHp; db[user].mp = stats.maxMp;
                salvarJogadores(playersPath, db);
                return responder(`✅ CONTA CRIADA! Bem-vindo, ${nome}! Você é ${escolha.toUpperCase()}. Use .explorar.`);
            }
            if (!p || p.classe !== anterior || p.combate?.ativo || p.dungeon_estado) return responder('Seu estado mudou. Escolha novamente fora de combate.');
            if (tipo === 'troca') {
                if (!podeTrocarCedo(p) || !classeBasePublica(escolha)) return responder('A troca gratuita não está mais disponível.');
                if (p.equip && p.equip.nome !== 'Mãos Nuas') {
                    if (!p.equip.id) return responder('Equipamento antigo sem identificação. Peça revisão do dono antes da troca.');
                    p.materiais ||= {};
                    const qtd = p.materiais[p.equip.id] || 0;
                    if (!Number.isSafeInteger(qtd + 1)) return responder('Mochila inválida; troca cancelada.');
                    p.materiais[p.equip.id] = qtd + 1;
                    p.equip = { nome: 'Mãos Nuas', atk: 0, def: 0 };
                }
                p.trocaClasseGratisUsada = true;
            } else if (tipo === 'evoluir') {
                const c = CLASSES[escolha];
                if (!(c.req_rebirth && (p.rebirth || 0) >= c.req_rebirth && c.base === p.classe)) return responder('Evolução não disponível.');
            } else return responder('Escolha inválida.');
            p.classe = escolha;
            p.skills_aprendidas = [...new Set([...(p.skills_aprendidas || []), ...(CLASS_SKILLS[escolha] || [])])];
            const stats = calcularStatus(p, climaGlobal || 'ensolarado');
            p.hp = Math.min(p.hp, stats.maxHp); p.mp = Math.min(p.mp, stats.maxMp);
            salvarJogadores(playersPath, db);
            return responder(`✅ ${tipo === 'troca' ? 'Troca grátis concluída' : 'Evolução alcançada'}: ${escolha.toUpperCase()}.`);
        }
        if (!classeVisivel(entrada)) {
            consumirConfirmacao(chave);
            return responder('Classe inválida ou indisponível. Consulte .classe.');
        }
        let tipo;
        if (!p && classeBasePublica(entrada)) tipo = 'criar';
        else if (p && entrada !== p.classe && classeBasePublica(entrada) && podeTrocarCedo(p)) tipo = 'troca';
        else if (p && CLASSES[entrada].req_rebirth && (p.rebirth || 0) >= CLASSES[entrada].req_rebirth &&
            CLASSES[entrada].base === p.classe && !p.combate?.ativo && !p.dungeon_estado) tipo = 'evoluir';
        if (!tipo) {
            consumirConfirmacao(chave);
            return responder('Escolha indisponível no seu estado atual. Consulte .classe. Uma troca grátis até o nível 5; evoluções após rebirth.');
        }
        pedirConfirmacao(chave, { escolha: entrada, tipo, anterior: p?.classe });
        return responder(`${detalhes(entrada)}\n\n${tipo === 'troca' ? 'Troca grátis única; arma identificada volta à mochila e atributos pessoais são preservados. ' : ''}Confirma? Digite .classe sim (90 s) ou .classe não.`);
    }

    // 🏷️ .SETNICK (Mudar Nome)
    if (command === 'setnick') {
        if (!db[user]) return sock.sendMessage(from, { text: "❌ Crie sua conta primeiro com .classe" });
        
        if (!args[0]) {
            return sock.sendMessage(from, { text: "✍️ Use: *.setnick [Novo Nome]*\nEx: .setnick Rei dos Magos" });
        }

        let novoNome = args.join(' ').trim();
        if (!normalizarBusca(novoNome)) return sock.sendMessage(from, { text: '❌ Nome inválido.' });
        if (nomeOcupado(db, novoNome, user)) return sock.sendMessage(from, { text: '❌ Esse apelido já está em uso.' });
        if (novoNome.length > 25) return sock.sendMessage(from, { text: "❌ Nome muito longo! Máximo 25 letras." });

        db[user].nome = novoNome;
        salvarJogadores(playersPath, db);
        
        return sock.sendMessage(from, { text: `✅ Identidade atualizada!\nAgora você é: *${novoNome}*` });
    }
    
    // 🏆 --- RANKING (TOP 10) ---
    if (command === 'ranking' || command === 'top') {
        let lista = Object.values(db);
        lista = lista.filter(p => p.nivel && p.nome); // Filtra contas válidas

        // Ordena: Maior Poder > Maior Nível
        lista.sort((a, b) => {
            let poderA = (a.str || 0) + (a.int || 0);
            let poderB = (b.str || 0) + (b.int || 0);
            if (poderB !== poderA) return poderB - poderA;
            if (b.nivel !== a.nivel) return b.nivel - a.nivel;
            return (b.xp || 0) - (a.xp || 0);
        });

        let top10 = lista.slice(0, 10);
        let text = `🏆 *RANKING DOS MONARCAS* 🏆\n_Os mais poderosos do reino_\n\n`;

        top10.forEach((p, i) => {
            let medalha = '▫️';
            if (i === 0) medalha = '🥇';
            if (i === 1) medalha = '🥈';
            if (i === 2) medalha = '🥉';
            
            // Tratamento de erro pra str/int indefinido
            let poder = (p.str || 0) + (p.int || 0); 
            text += `${medalha} ${i+1}º *${p.nome}*\n`;
            text += `   🏅 ${(p.classe || 'Sem classe').toUpperCase()} | Nvl ${p.nivel} | ⚔️ Poder: ${poder}\n`;
        });

        if (db[user]) {
            let minhaPosicao = lista.findIndex(p => p === db[user]) + 1;
            text += `\n👤 *Sua Posição:* ${minhaPosicao}º Lugar`;
        }

        return sock.sendMessage(from, { text: text });
    }

    // 🛡️ --- COMANDOS DE GUILDA (GERAL) ---
    if (command === 'guilda') {
        if (!db[user]) return sock.sendMessage(from, { text: "❌ Crie conta." });
        let p = db[user];

        if (!db.guildas) db.guildas = {};

        let acao = args[0]?.toLowerCase();

        // 1. MENU DA GUILDA
        if (!acao) {
            if (!p.guilda) {
                return sock.sendMessage(from, { text: `🛡️ *SISTEMA DE GUILDAS*\n\nVocê não tem clã.\n👉 .guilda criar [nome] (Custa ${GUILDA_CONFIG.custoCriacao}g)\n👉 .guilda entrar [nome]\n👉 .guilda lista (Ver todas)` });
            } else {
                let g = db.guildas[p.guilda];
                if (!g) { limparMissaoGuilda(p,p.guilda); p.guilda = null; salvarJogadores(playersPath,db); return sock.sendMessage(from, { text: "❌ Sua guilda foi deletada." }); }
                
                let capacidadeMax = g.capacidade || 5;
                let menu = `🛡️ *${g.nome.toUpperCase()}* 🛡️\n`;
                menu += `👑 Líder: ${db[g.liderId]?.nome || g.liderNome}\n`;
                menu += `👥 Membros: ${g.membros.length}/${capacidadeMax}\n`;
                menu += `💰 Cofre: ${g.cofre}g\n`;
                menu += `📜 Quests Ativas: ${g.quests ? g.quests.length : 0}\n\n`;
                menu += `🌟 *BUFFS ATIVOS*\n`;
                menu += `📈 XP Bônus: +${g.buff_xp || 0}%\n`;
                menu += `💵 Ouro Bônus: +${g.buff_dinheiro || 0}%\n\n`;
                menu += `👉 .guilda sair\n👉 .guilda depositar [valor]\n`;
                menu += `👉 .guilda quests (Ver missões)\n`;
                menu += `👉 .guilda buffs (Evoluir a Guilda)\n`;
                
                if (user === g.liderId || (g.viceLideres && g.viceLideres.includes(user))) {
                    menu += `\n👮 *MENU DE GESTÃO*\n👉 .guilda pedidos | aceitar [nome/@menção] | recusar [nome/@menção]\n👉 .guilda expulsar [nome/@menção]\n👉 .guilda nova_quest [mob] [qtd] [xp] [ouro] [nível]\n👉 .guilda upar [capacidade/xp/dinheiro]\n`;
                    if (user === g.liderId) menu += `👉 .guilda vice [nome/@menção] | tirarvice [nome/@menção] | transferir [nome/@menção]`;
                }
                return sock.sendMessage(from, { text: menu });
            }
        }

        // 2. CRIAR GUILDA
        if (acao === 'criar') {
            if (p.guilda) return sock.sendMessage(from, { text: "❌ Saia da sua guilda atual primeiro." });
            let nomeGuilda = args.slice(1).join(' ').trim().replace(/\s+/g,' ');
            if (!nomeGuilda || nomeGuilda.length > 40 || ['__proto__','constructor','prototype'].includes(nomeGuilda.toLowerCase())) return sock.sendMessage(from, { text: "⚠️ Escolha um nome. Ex: .guilda criar Dragões" });
            
            if (Object.keys(db.guildas).some(k => k.normalize('NFC').toLocaleLowerCase('pt-BR') === nomeGuilda.normalize('NFC').toLocaleLowerCase('pt-BR'))) return sock.sendMessage(from, { text: "❌ Já existe uma guilda com esse nome." });
            if (p.moedas < GUILDA_CONFIG.custoCriacao) return sock.sendMessage(from, { text: `❌ Falta Ouro. Custa ${GUILDA_CONFIG.custoCriacao}g.` });

            p.moedas -= GUILDA_CONFIG.custoCriacao;
            removerPedidos(db,user);
            p.guilda = nomeGuilda;
            
            db.guildas[nomeGuilda] = {
                nome: nomeGuilda,
                liderId: user,
                liderNome: p.nome,
                viceLideres: [],
                membros: [user],
                pedidos: [],
                cofre: 0,
                quests: [],
                nivel: 1,
                buff_xp: 0,
                buff_dinheiro: 0,
                capacidade: 5
            };
            
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: `🛡️ *GUILDA FUNDADA!* \nBem-vindo à liderança da *${nomeGuilda}*!` });
        }

        // 3. PEDIR ENTRADA e gerenciar membros.
        if (acao === 'entrar') {
            if (p.guilda) return sock.sendMessage(from, { text: '❌ Você já tem guilda.' });
            const chave = localizarGuilda(db, args.slice(1).join(' '));
            const g = chave && db.guildas[chave];
            if (!g) return sock.sendMessage(from, { text: '❌ Guilda não encontrada ou nome ambíguo.' });
            if (!Array.isArray(g.membros) || g.membros.length >= (g.capacidade || 5)) return sock.sendMessage(from, { text: '❌ Guilda lotada ou indisponível.' });
            g.pedidos ||= [];
            if (g.pedidos.includes(user)) return sock.sendMessage(from, { text: '⏳ Pedido de entrada já pendente.' });
            g.pedidos.push(user);
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: `🛡️ Pedido enviado à guilda *${g.nome}*. Aguarde aprovação.` });
        }

        if (['pedidos','aceitar','recusar','expulsar','vice','tirarvice','transferir'].includes(acao)) {
            const g = p.guilda && db.guildas[p.guilda];
            if (!g || !Array.isArray(g.membros) || !g.membros.includes(user)) return sock.sendMessage(from, { text: '❌ Você não está em uma guilda.' });
            const lider = user === g.liderId;
            const vice = Array.isArray(g.viceLideres) && g.viceLideres.includes(user);
            if (!lider && !vice) return sock.sendMessage(from, { text: '🚫 Apenas líder ou vice pode gerenciar membros.' });
            if (['vice','tirarvice','transferir'].includes(acao) && !lider) return sock.sendMessage(from, { text: '🚫 Apenas o líder pode alterar cargos.' });
            g.pedidos ||= []; g.viceLideres ||= [];
            if (acao === 'pedidos') {
                const nomes=g.pedidos.map(id => db[id]?.nome).filter(Boolean);
                return sock.sendMessage(from, { text: '📋 Pedidos de entrada: ' + (nomes.join(', ') || 'nenhum') });
            }
            const universo = ['aceitar','recusar'].includes(acao) ? g.pedidos : g.membros;
            const alvo=alvoGuilda(db,g,message,args.slice(1).join(' '),universo);
            if (!alvo || alvo===user) return sock.sendMessage(from, { text: '❌ Alvo não encontrado ou ambíguo. Use nome completo ou menção.' });
            const outro=db[alvo];
            if (acao === 'recusar') {
                g.pedidos=g.pedidos.filter(id=>id!==alvo);
            } else if (acao === 'aceitar') {
                if (outro.guilda || g.membros.includes(alvo) || g.membros.length >= (g.capacidade || 5)) return sock.sendMessage(from, { text: '❌ Jogador já pertence a uma guilda ou a guilda está lotada.' });
                g.membros.push(alvo); outro.guilda=p.guilda; removerPedidos(db,alvo);
            } else {
                if (outro.guilda!==p.guilda || alvo===g.liderId) return sock.sendMessage(from, { text: '❌ Alvo inválido para esta ação.' });
                if (acao === 'expulsar') {
                    if (!lider && g.viceLideres.includes(alvo)) return sock.sendMessage(from, { text: '🚫 Apenas o líder pode expulsar outro vice.' });
                    g.membros=g.membros.filter(id=>id!==alvo); g.viceLideres=g.viceLideres.filter(id=>id!==alvo);
                    limparMissaoGuilda(outro,p.guilda); outro.guilda=null;
                } else if (acao === 'vice') {
                    if (!g.viceLideres.includes(alvo)) g.viceLideres.push(alvo);
                } else if (acao === 'tirarvice') g.viceLideres=g.viceLideres.filter(id=>id!==alvo);
                else if (acao === 'transferir') {
                    g.liderId=alvo; g.liderNome=outro.nome; g.viceLideres=g.viceLideres.filter(id=>id!==alvo);
                }
            }
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: `✅ Gestão de guilda concluída: ${acao} ${outro.nome || 'membro'}.` });
        }

        // 4. DEPOSITAR NO COFRE
        if (acao === 'depositar') {
            if (!p.guilda) return sock.sendMessage(from, { text: "❌ Você não está em uma guilda." });
            let valor = args[1] === undefined ? NaN : Number(args[1]);
            if (!Number.isSafeInteger(valor) || valor <= 0) return sock.sendMessage(from, { text: "⚠️ Digite um valor inteiro maior que zero." });
            if (p.moedas < valor) return sock.sendMessage(from, { text: "❌ Ouro insuficiente." });

            const guilda = db.guildas[p.guilda];
            if (!guilda) {
                p.guilda = null;
                salvarJogadores(playersPath, db);
                return sock.sendMessage(from, { text: "❌ Sua guilda não existe mais. Seu vínculo foi removido." });
            }
            if (!Number.isSafeInteger(guilda.cofre || 0) || !Number.isSafeInteger((guilda.cofre || 0) + valor)) return sock.sendMessage(from,{text:'❌ Cofre inválido ou acima do limite seguro.'});
            p.moedas -= valor;
            guilda.cofre = (guilda.cofre || 0) + valor;
            
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: `✅ Doou ${valor}g para o cofre da guilda.` });
        }

        // 5. LISTA DE GUILDAS
        if (acao === 'lista') {
            let lista = Object.keys(db.guildas).join('\n🔹 ');
            return sock.sendMessage(from, { text: `🛡️ *GUILDAS DO SERVIDOR*\n\n🔹 ${lista || "Nenhuma..."}` });
        }
        
        // 6. SAIR: sucessão do líder ou confirmação explícita do último membro.
        if (acao === 'sair') {
            if (!p.guilda) return sock.sendMessage(from, { text: '❌ Você não está em uma guilda.' });
            const idGuilda=p.guilda;
            const g=db.guildas[idGuilda];
            if (!g) { limparMissaoGuilda(p,idGuilda);p.guilda=null;salvarJogadores(playersPath,db);return sock.sendMessage(from,{text:'Vínculo antigo removido.'}); }
            if (!Array.isArray(g.membros) || !g.membros.includes(user)) return sock.sendMessage(from,{text:'❌ O vínculo da guilda precisa de revisão.'});
            const restantes=g.membros.filter(id=>id!==user);
            if (restantes.length===0) {
                if(g.liderId!==user) return sock.sendMessage(from,{text:'❌ Liderança inconsistente; peça revisão do dono.'});
                const chave=`dissolver:${from}:${user}`;
                const cofre=g.cofre || 0;
                if (!Number.isSafeInteger(cofre) || cofre<0 || !Number.isSafeInteger(p.moedas+cofre)) return sock.sendMessage(from,{text:'❌ Cofre ou saldo precisa de revisão.'});
                if (args[1]?.toLowerCase()!=='sim') {
                    pedirConfirmacao(chave,{idGuilda,cofre});
                    return sock.sendMessage(from,{text:`Você é o último membro. Dissolver ${g.nome}? O cofre de ${cofre}g será devolvido ao seu personagem. Digite .guilda sair sim (90 s).`});
                }
                const confirma=consumirConfirmacao(chave);
                if (!confirma || confirma.idGuilda!==idGuilda || confirma.cofre!==cofre) return sock.sendMessage(from,{text:'❌ Confirmação ausente ou cofre mudou. Use .guilda sair novamente.'});
                p.moedas+=cofre;
                limparMissaoGuilda(p,idGuilda);p.guilda=null;
                delete db.guildas[idGuilda];
                salvarJogadores(playersPath,db);
                return sock.sendMessage(from,{text:`🛡️ Guilda dissolvida; ${cofre}g retornaram ao último membro.`});
            }
            let sucessor=null;
            if (g.liderId===user) {
                if (restantes.some(id=>!db[id]?.classe || db[id].guilda!==idGuilda)) return sock.sendMessage(from,{text:'❌ Membros inconsistentes; peça revisão antes de sair.'});
                sucessor=(g.viceLideres || []).find(id=>restantes.includes(id)) || restantes[0];
                g.liderId=sucessor; g.liderNome=db[sucessor].nome;
            }
            g.membros=restantes;
            g.viceLideres=(g.viceLideres || []).filter(id=>id!==user && id!==sucessor);
            limparMissaoGuilda(p,idGuilda);p.guilda=null;
            salvarJogadores(playersPath,db);
            return sock.sendMessage(from,{text:sucessor ? `🛡️ Você saiu. ${db[sucessor].nome} é o novo líder; a guilda permanece ativa.` : '🛡️ Você saiu da guilda.'});
        }

        // 7. CRIAR QUEST (Apenas Líder)
        if (acao === 'nova_quest' || acao === 'quest_criar') {
            if (!p.guilda) return sock.sendMessage(from, { text: "❌ Você não está em uma guilda." });
            let g = db.guildas[p.guilda];
            if (!g) { p.guilda = null; salvarJogadores(playersPath, db); return sock.sendMessage(from, { text: "❌ Sua guilda não existe mais." }); }
            if (user !== g.liderId) return sock.sendMessage(from, { text: "🚫 Apenas o Líder pode criar missões." });

            // Sintaxe: .guilda nova_quest slime 10 100 200 1
            let mobAlvo = args[1]?.toLowerCase();
            let qtdAlvo = args[2] === undefined ? NaN : Number(args[2]);
            let xpPremio = args[3] === undefined ? NaN : Number(args[3]);
            let ouroPremio = args[4] === undefined ? NaN : Number(args[4]);
            let nivelReq = args[5] === undefined ? NaN : Number(args[5]);

            if (!mobAlvo || !Object.hasOwn(MOBS,mobAlvo) || ![qtdAlvo, xpPremio, ouroPremio, nivelReq].every(Number.isSafeInteger) || qtdAlvo <= 0 || xpPremio <= 0 || ouroPremio <= 0 || nivelReq <= 0) {
                return sock.sendMessage(from, { text: `⚠️ *CRIAR QUEST CUSTOMIZADA*\n\nUse: .guilda nova_quest [mob] [qtd] [xp] [ouro] [nivel]\n\nEx: .guilda nova_quest slime 10 50 100 1` });
            }

            let limiteXP = GUILDA_CONFIG.xpLimits[nivelReq] || (nivelReq * 100); 
            if (xpPremio > limiteXP) {
                 return sock.sendMessage(from, { text: `🚫 *XP ILEGAL!* Máximo para Nvl ${nivelReq} é ${limiteXP} XP.` });
            }

            if (g.cofre < ouroPremio) {
                return sock.sendMessage(from, { text: `❌ *FALÊNCIA!* O cofre tem ${g.cofre}g. Você precisa de ${ouroPremio}g.` });
            }

            if (!g.quests) g.quests = [];
            g.quests.push({
                id: randomUUID(),
                alvo: mobAlvo,
                qtd: qtdAlvo,
                xp: xpPremio,
                ouro: ouroPremio,
                nivel: nivelReq,
                desc: `O Líder ordenou: Matem ${qtdAlvo}x ${mobAlvo}!`
            });

            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: `📜 *QUEST PUBLICADA!*\nAlvo: ${mobAlvo}\nPrêmio: ${ouroPremio}g | ${xpPremio} XP` });
        }

        // 8. LISTAR E ACEITAR QUESTS
        if (acao === 'quests') {
            if (!p.guilda) return sock.sendMessage(from, { text: "❌ Você não está em uma guilda." });
            let g = db.guildas[p.guilda];
            if (!g) { p.guilda = null; salvarJogadores(playersPath, db); return sock.sendMessage(from, { text: "❌ Sua guilda não existe mais." }); }

            if (!args[1]) {
                if (!g.quests || g.quests.length === 0) return sock.sendMessage(from, { text: "💤 Nenhuma missão ativa." });
                
                let t = `📜 *QUADRO DE AVISOS: ${g.nome}*\n\n`;
                g.quests.forEach((q, i) => {
                    t += `🔸 [ID: ${i}] *Caçada ao ${q.alvo.toUpperCase()}*\n`;
                    t += `   🎯 Matar: ${q.qtd}\n`;
                    t += `   💰 ${q.ouro}g | ✨ ${q.xp} XP | 📊 Nvl ${q.nivel}\n`;
                    t += `   👉 .guilda quests aceitar ${i}\n\n`;
                });
                return sock.sendMessage(from, { text: t });
            }

            if (args[1] === 'aceitar') {
                let idIndex = args[2] === undefined ? NaN : Number(args[2]);
                if (!Number.isSafeInteger(idIndex) || idIndex < 0) return sock.sendMessage(from, { text: "❌ Informe o número de uma missão listado em .guilda quests." });
                if (!g.quests) return sock.sendMessage(from, { text: "❌ Esta guilda não tem missões ativas." });
                let q = g.quests[idIndex];
                
                if (!q) return sock.sendMessage(from, { text: "❌ Quest não existe." });
                if (p.missao) return sock.sendMessage(from, { text: "⚠️ Você já tem uma missão ativa." });
                if (!Object.hasOwn(MOBS,q.alvo) || !q.id || ![q.qtd,q.xp,q.ouro,q.nivel].every(n=>Number.isSafeInteger(n)&&n>0) || p.nivel<q.nivel) return sock.sendMessage(from,{text:"❌ Missão inválida ou nível insuficiente."});
                
                p.missao = { 
                    questId: q.id,
                    alvo: q.alvo, 
                    qtd: q.qtd,
                    qtdOriginal: q.qtd,
                    premio: q.ouro, 
                    xp: q.xp,
                    isGuilda: true,
                    guildaNome: p.guilda
                };
                
                salvarJogadores(playersPath, db);
                return sock.sendMessage(from, { text: `✅ Missão da Guilda aceita!\nHonre o clã ${g.nome}!` });
            }
        }

        // 9. VER BUFFS E CAPACIDADE
        if (acao === 'buffs') {
            if (!p.guilda) return sock.sendMessage(from, { text: "❌ Você não está em uma guilda." });
            let g = db.guildas[p.guilda];
            if (!g) { p.guilda = null; salvarJogadores(playersPath, db); return sock.sendMessage(from, { text: "❌ Sua guilda não existe mais." }); }
            
            let capAtual = g.capacidade || 5;
            let xpAtual = g.buff_xp || 0;
            let dinAtual = g.buff_dinheiro || 0;
            
            let custoCap = (capAtual - 4) * 50000;
            let custoXp = (xpAtual === 100) ? 'MÁX' : ((Math.floor(xpAtual / 5) + 1) * 20000) + 'g';
            let custoDin = (dinAtual === 100) ? 'MÁX' : ((Math.floor(dinAtual / 5) + 1) * 20000) + 'g';

            let msg = `🌟 *ÁRVORE DE HABILIDADES DA GUILDA* 🌟\n\n`;
            msg += `📈 *Bônus de XP:* +${xpAtual}%\n`;
            msg += `   ↳ Próximo nível: ${custoXp}\n\n`;
            msg += `💵 *Bônus de Ouro:* +${dinAtual}%\n`;
            msg += `   ↳ Próximo nível: ${custoDin}\n\n`;
            msg += `👥 *Capacidade de Membros:* ${capAtual}\n`;
            msg += `   ↳ Próximo nível (+1 slot): ${custoCap}g\n\n`;
            msg += `_Use .guilda upar [xp/dinheiro/capacidade] (Apenas Líder/Vice)_`;
            
            return sock.sendMessage(from, { text: msg });
        }

        // 10. UPAR BUFFS/CAPACIDADE (Líder ou Vice)
        if (acao === 'upar') {
            if (!p.guilda) return sock.sendMessage(from, { text: "❌ Você não está em uma guilda." });
            let g = db.guildas[p.guilda];
            if (!g) { p.guilda = null; salvarJogadores(playersPath, db); return sock.sendMessage(from, { text: "❌ Sua guilda não existe mais." }); }
            
            if (user !== g.liderId && (!g.viceLideres || !g.viceLideres.includes(user))) {
                return sock.sendMessage(from, { text: "🚫 Apenas o Líder ou Vice-Líder podem usar o cofre para upar a guilda." });
            }

            let tipo = args[1]?.toLowerCase();
            if (!['xp', 'dinheiro', 'capacidade'].includes(tipo)) {
                return sock.sendMessage(from, { text: "⚠️ Escolha o que upar: xp, dinheiro ou capacidade.\nEx: .guilda upar xp" });
            }

            if (tipo === 'capacidade') {
                g.capacidade = g.capacidade || 5;
                let custo = (g.capacidade - 4) * 50000;
                
                if (g.cofre < custo) return sock.sendMessage(from, { text: `❌ Cofre insuficiente! Custa ${custo}g.` });
                
                g.cofre -= custo;
                g.capacidade += 1;
                salvarJogadores(playersPath, db);
                return sock.sendMessage(from, { text: `✅ *CAPACIDADE AUMENTADA!* \nA guilda agora suporta ${g.capacidade} membros.` });
            }

            if (tipo === 'xp') {
                g.buff_xp = g.buff_xp || 0;
                if (g.buff_xp >= 100) return sock.sendMessage(from, { text: "❌ O Bônus de XP já está no MÁXIMO (100%)." });
                
                let custo = (Math.floor(g.buff_xp / 5) + 1) * 20000;
                if (g.cofre < custo) return sock.sendMessage(from, { text: `❌ Cofre insuficiente! Custa ${custo}g.` });
                
                g.cofre -= custo;
                g.buff_xp += 5;
                salvarJogadores(playersPath, db);
                return sock.sendMessage(from, { text: `✅ *BUFF DE XP EVOLUÍDO!* \nBônus atual: +${g.buff_xp}% em todas as fontes.` });
            }

            if (tipo === 'dinheiro') {
                g.buff_dinheiro = g.buff_dinheiro || 0;
                if (g.buff_dinheiro >= 100) return sock.sendMessage(from, { text: "❌ O Bônus de Dinheiro já está no MÁXIMO (100%)." });
                
                let custo = (Math.floor(g.buff_dinheiro / 5) + 1) * 20000;
                if (g.cofre < custo) return sock.sendMessage(from, { text: `❌ Cofre insuficiente! Custa ${custo}g.` });
                
                g.cofre -= custo;
                g.buff_dinheiro += 5;
                salvarJogadores(playersPath, db);
                return sock.sendMessage(from, { text: `✅ *BUFF DE OURO EVOLUÍDO!* \nBônus atual: +${g.buff_dinheiro}% em todas as fontes.` });
            }
        }
    }

    return false;
}

module.exports = { comandosSocial };
