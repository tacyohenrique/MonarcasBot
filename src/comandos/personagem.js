// 📂 src/comandos/personagem.js
const { salvarJogadores } = require('../engine/jogadores');
const { PETS_DATA, CLASSES } = require('../dados/constantes');
const { ganharXp, bonusRebirthAcumulado } = require('../engine/progressao');
const { buscarItem } = require('../engine/busca');
const { EQUIPAMENTOS, podeEquipar, trocarEquipamento } = require('../engine/equipamentos');
const { calcularStatus } = require('../engine/sistemas');

async function comandosPersonagem(sock, from, message, db, user, command, args, climaGlobal, playersPath) {
    let p = db[user];
    if (!p) return false; // Se não tem conta, o index ou social avisa

    // 🐾 --- SISTEMA DE PETS ---
    if (command === 'pet' || command === 'pets') {
        if (!p.pet) {
            return sock.sendMessage(from, { text: "🐾 Você não tem um companheiro.\nVá na loja comprar um ovo: .loja" });
        }
        let id = p.pet;
        let dados = PETS_DATA[id];
        
        // Segurança caso o pet não exista nos dados
        if (!dados) return sock.sendMessage(from, { text: "🐛 Erro: Pet desconhecido." });

        return sock.sendMessage(from, { text: `🐾 *SEU COMPANHEIRO*\n\n🐶 *${dados.nome}*\n✨ Bônus: ${dados.desc}\n\n_Ele te ajuda em todas as batalhas!_` });
    }

    // ⚔️ --- EQUIPAR ---
    if (command === 'equipar') {
        const nome = args.join(' ');
        if (!nome) {
            return sock.sendMessage(from, { text: "⚔️ *USO DO EQUIPAR*\nUse: `.equipar nome_do_item`\nExemplo: `.equipar espada de aço`\n\n_(Veja as armas que você possui no `.inv` aba Equipamentos)_" });
        }
        const id = buscarItem(EQUIPAMENTOS, nome);
        if (!id || !p.materiais?.[id]) return sock.sendMessage(from, { text: `❌ Você não possui o equipamento "${nome}" na mochila.` });
        const dados = EQUIPAMENTOS[id];
        if (!podeEquipar(p, dados)) return sock.sendMessage(from, { text: "❌ Sua classe não pode equipar esse equipamento." });
        const antigoNome = p.equip?.nome;
        const troca = trocarEquipamento(p, id);
        if (!troca.ok) {
            if (troca.motivo === 'equipamento_legado') return sock.sendMessage(from, { text: "⚠️ Seu equipamento antigo precisa ser identificado antes da troca. Ele não foi perdido." });
            return sock.sendMessage(from, { text: "❌ Não foi possível trocar o equipamento; a mochila não foi alterada." });
        }
        if (troca.mesmo) return sock.sendMessage(from, { text: "Você já está usando esse equipamento." });
        const status = calcularStatus(p, climaGlobal);
        if (Number.isFinite(p.hp)) p.hp = Math.min(p.hp, status.maxHp);
        if (Number.isFinite(p.mp)) p.mp = Math.min(p.mp, status.maxMp);
        salvarJogadores(playersPath, db);
        return sock.sendMessage(from, { text: `⚔️ *ARMAMENTO ALTERADO!*\n${troca.antigo ? `📥 A arma antiga (${antigoNome || troca.antigo}) voltou à mochila.\n` : ''}🗡️ Você agora empunha: *${dados.nome}*!` });
    }


    // 💪 --- UPAR (Distribuir Pontos) ---
    if (command === 'upar') {
        if (args.length === 0) return sock.sendMessage(from, { text: `✨ *PONTOS DISPONÍVEIS: ${p.pontos || 0}*\n\n👉 Use: .upar [str/int/dex/vit] [qtd]\nEx: .upar str 5` });
        let attr = args[0]?.toLowerCase();
        let qtd = args[1] === undefined ? NaN : Number(args[1]);
        
        const validos = ['str','int','dex','vit','for'];
        if (!validos.includes(attr) || !Number.isSafeInteger(qtd) || qtd <= 0) {
            return sock.sendMessage(from, {text:`✨ *PONTOS DISPONÍVEIS: ${p.pontos || 0}*\n\n👉 Use: .upar [str/int/dex/vit] [qtd]\nEx: .upar str 5`});
        }
        
        if (attr === 'for') attr = 'str'; // Alias para força
        if ((p.pontos || 0) < qtd) return sock.sendMessage(from, {text:`❌ Sem pontos suficientes. Você tem ${p.pontos || 0}.`});
        
        p[attr] = (p[attr] || 0) + qtd;
        p.pontos -= qtd;
        
        // Recalcula Status pra atualizar HP/MP Max na hora
        let s = calcularStatus(p, climaGlobal);
        if (!p.combate?.ativo) {
            p.hp = s.maxHp;
            p.mp = s.maxMp;
        }

        salvarJogadores(playersPath, db);
        await sock.sendMessage(from, {text:`💪 *TREINO PESADO!* +${qtd} em ${attr.toUpperCase()}`});
        return true;
    }
    

	// 🏋️ --- TREINAR & APRENDER (SISTEMA FINAL) ---
    if (command === 'treinar' || command === 'aprender') {
        if (!args[0]) {
            return sock.sendMessage(from, { text: `🏋️ *CAMPO DE TREINAMENTO*\n\n💪 *.treinar xp* (500g)\n   _Ganha 250 XP (Treino físico)_\n\n🧠 *.treinar ponto [qtd]* (1000g inicial + 500g por compra)\n   _Ganha Pontos de Status (Ex: .treinar ponto 2)_` });
        }

        // Treino de XP
        if (args[0] === 'xp') {
            let qtd = args[1] === undefined ? 1 : Number(args[1]);
            if (!Number.isSafeInteger(qtd) || qtd <= 0) return sock.sendMessage(from, { text: "❌ Informe uma quantidade inteira maior que zero." });
            if (!Number.isSafeInteger(500 * qtd) || !Number.isSafeInteger(250 * qtd)) return sock.sendMessage(from, { text: "❌ Quantidade acima do limite seguro." });
            const previa = ganharXp({ ...p }, 250 * qtd);
            if (!previa.ganho) return sock.sendMessage(from, { text: "❌ Não há XP a receber neste nível ou a ficha requer revisão. Nenhum ouro cobrado." });
            qtd = Math.min(qtd, Math.ceil(previa.ganho / 250));
            let custoTotal = 500 * qtd;
            let xpGanha = 250 * qtd;

            if (p.moedas < custoTotal) return sock.sendMessage(from, {text:`❌ Falta Ouro!\n\nTreinar ${qtd}x custa *${custoTotal}g*.\n(Seu ouro: ${p.moedas})`});
            
            p.moedas -= custoTotal;
            const xp = ganharXp(p, xpGanha);
            const upou = xp.niveis;
            // Contrato anterior: treino pago fora de combate recupera HP/MP ao
            // subir. Nenhuma cura se há combate ou masmorra ativa.
            if (upou > 0 && !p.combate?.ativo && !p.dungeon_estado) {
                const status = calcularStatus(p, climaGlobal);
                p.hp = status.maxHp;
                p.mp = status.maxMp;
            }
            salvarJogadores(playersPath, db);
            let msg = `💪 Você suou a camisa! +${xp.ganho} XP. (Pagou ${custoTotal}g)`;
            if (upou > 0) msg += `\n🎉 LEVEL UP! Você subiu ${upou} nível(is)! (Nvl ${p.nivel})`;
            return sock.sendMessage(from, {text: msg});
        }

        // Treino de Status (Balanceado com Progressão Aritmética)
        if (args[0] === 'ponto') {
            let qtd = args[1] === undefined ? 1 : Number(args[1]);
            if (!Number.isSafeInteger(qtd) || qtd <= 0) return sock.sendMessage(from, { text: "❌ Informe uma quantidade inteira maior que zero." });

            // Inicializa pontos comprados caso não exista
            let comprados = p.pontos_comprados || 0;
            
            // Fórmula da Progressão Aritmética para o Custo
            // Custo base de 1 ponto = 1000
            // A cada ponto comprado, o preço sobe em +500
            // Soma da PA = n * (a1 + an) / 2
            let a1 = 1000 + (comprados * 500);
            let an = 1000 + ((comprados + qtd - 1) * 500);
            let custoTotal = (qtd * (a1 + an)) / 2;

            if (!Number.isSafeInteger(a1) || !Number.isSafeInteger(an) || !Number.isSafeInteger(custoTotal)) return sock.sendMessage(from, { text: "❌ Quantidade acima do limite seguro." });

            if (p.moedas < custoTotal) {
                return sock.sendMessage(from, {text:`❌ Falta Ouro!\n\nComprar ${qtd} ponto(s) custará *${custoTotal}g*.\n(Seu ouro: ${p.moedas})\n\n💡 _Dica: O preço aumenta a cada ponto comprado!_`});
            }

            p.moedas -= custoTotal;
            p.pontos += qtd;
            p.pontos_comprados = comprados + qtd; // Salva o novo total
            
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, {text:`🧠 Sua mente expandiu!\n\nVocê pagou *${custoTotal}g* por *+${qtd} Ponto(s)* Livre(s).\nVocê agora tem ${p.pontos} pontos para distribuir!`});
        }

        // 📚 MESTRE DE SKILLS FOI SUBSTITUÍDO PELO COMANDO .SKILLS
        if (args[0] === 'skill' || args[0] === 'skills') {
            return sock.sendMessage(from, { text: "📚 O treinamento de habilidades mudou!\nAgora as habilidades são desbloqueadas automaticamente quando você atinge o Nível necessário.\n\n👉 Use o comando *.skills* ou *.grimorio* para ver suas magias disponíveis." });
        }
    }

    // 📚 --- COMANDO DE SKILLS (GRIMÓRIO) ---
    if (command === 'skills' || command === 'grimorio' || command === 'magias' || command === 'skill') {
        const { SKILL_TREE, SKILLS, CLASS_SKILLS } = require('../dados/constantes');
        let classe = (p.classe || 'campones').toLowerCase();
        let arvore = SKILL_TREE[classe];

        if (!arvore) return sock.sendMessage(from, { text: "❌ Sua classe não possui um grimório de habilidades." });

        let texto = `📚 *GRIMÓRIO: ${classe.toUpperCase()}*\n🛡️ Seu Nível: ${p.nivel}\n\n_As habilidades são desbloqueadas automaticamente ao atingir o nível necessário!_\n\n`;

        arvore.forEach(s => {
            let nomeBonito = SKILLS[s.nome] ? SKILLS[s.nome].nome : s.nome;
            let temNivel = p.nivel >= s.nivel;
            let icone = temNivel ? "🔓" : "🔒";
            let descricao = SKILLS[s.nome] ? SKILLS[s.nome].desc : "";
            let atalho = nomeBonito.replace(/[^a-zA-ZáéíóúãõçÁÉÍÓÚÃÕÇ ]/g, '').trim().split(' ')[0].toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            
            texto += `${icone} *${nomeBonito}* [Atalho: ${atalho}] (Lvl ${s.nivel})\n   📖 ${descricao}\n\n`;
        });
        
        texto += `👉 *Como usar:* Em batalha digite \`.skill [atalho]\``;
        return sock.sendMessage(from, { text: texto });
    }

    
    // 🔄 --- REBIRTH (RENASCIMENTO) ---
    if (command === 'rebirth' || command === 'renascer') {
        if (p.combate?.ativo || p.dungeon_estado) return sock.sendMessage(from, { text: "Finalize a luta ou a masmorra antes de renascer." });
        // Títulos por Rebirth
        const TITULOS_REBIRTH = {
            0: "Viajante",
            1: "Lendário",
            2: "Semideus",
            3: "Deus",
            4: "Deus Supremo",
            5: "Entidade Cósmica"
        };

        const rebirthAtual = p.rebirth ?? 0;
        if (!Number.isSafeInteger(rebirthAtual) || rebirthAtual < 0) return sock.sendMessage(from, { text: "⚠️ Renascimento da ficha precisa de revisão." });

        // Regras de Requisito
        let reqNivel = 50;
        if (rebirthAtual >= 1) reqNivel = 150;
        if (rebirthAtual >= 2) reqNivel = 200;

        // Custo escalonado
        let custoOuro = 100000 + (rebirthAtual * 50000);

        const bonusAnterior = bonusRebirthAcumulado(rebirthAtual);
        const bonusTotal = bonusRebirthAcumulado(rebirthAtual + 1);
        const bonusStats = bonusTotal - bonusAnterior;
        let novoTitulo = TITULOS_REBIRTH[rebirthAtual + 1] || "???";
        let nivelMaxNovo = 50 + ((rebirthAtual + 1) * 100);

        // Descobrir quais classes vão liberar se for classe base
        let classesDesbloqueadas = Object.keys(CLASSES).filter(key => CLASSES[key].base === p.classe && CLASSES[key].req_rebirth <= (rebirthAtual + 1));
        let textoClasse = "";
        if (classesDesbloqueadas.length > 0) {
            textoClasse = `\n🔓 *Novas Classes Despertas no menu .classe:*\n` + classesDesbloqueadas.map(c => `   ✨ ${c.toUpperCase()} - ${CLASSES[c].desc}`).join('\n');
        }

        // MODO PREVIEW: Se não passou "confirmar", mostra o que vai acontecer
        if (!args[0] || args[0].toLowerCase() !== 'confirmar') {
            let podeRenascer = (p.nivel >= reqNivel && p.moedas >= custoOuro);
            let statusMsg = podeRenascer ? "✅ Você pode renascer!" : "🔒 Requisitos não atingidos.";

            return sock.sendMessage(from, { text: 
`🔄 *RITUAL DE RENASCIMENTO*

📊 *SEU STATUS ATUAL:*
🔁 Rebirth: ${rebirthAtual}
📈 Nível: ${p.nivel}/${reqNivel}
💰 Ouro: ${p.moedas}/${custoOuro}

🎁 *O QUE VOCÊ GANHA:*
💪 +${bonusStats} STR, INT, DEX, VIT (permanente; total acumulado +${bonusTotal})
🌟 Passivas Globais: +${(rebirthAtual + 1) * 20}% XP e +${(rebirthAtual + 1) * 10}% Ouro
🏷️ Título: *${novoTitulo}*
📈 Nível Máximo: ${nivelMaxNovo}
🧠 Custo do Treinar Ponto reseta!${textoClasse}

⚠️ *O QUE ACONTECE:*
📉 Nível volta pra 1
🗺️ Local volta pra Floresta
📜 Missão ativa é cancelada
💰 Perde ${custoOuro} de Ouro

${statusMsg}

${podeRenascer ? "👉 Digite *.rebirth confirmar* pra executar!" : ""}` });
        }

        // EXECUÇÃO DO REBIRTH
        if (p.nivel < reqNivel) {
            return sock.sendMessage(from, { text: `🚫 Você precisa estar no Nível ${reqNivel} para renascer.\nNível atual: ${p.nivel}` });
        }

        if (p.moedas < custoOuro) { 
            return sock.sendMessage(from, { text: `🚫 O ritual custa ${custoOuro} de Ouro.\nSeu ouro: ${p.moedas}` });
        }

        // Executa o Rebirth
        p.rebirth = rebirthAtual + 1;
        p.nivel = 1;
        p.xp = 0;
        p.str = 5 + bonusTotal;
        p.int = 5 + bonusTotal;
        p.dex = 5 + bonusTotal;
        p.vit = 5 + bonusTotal;
        p.pontos = 5;
        p.moedas -= custoOuro;
        
        // Reseta local para floresta
        p.local = 'floresta';

        // Reseta missão ativa (não faz sentido manter missão do abismo na floresta)
        p.missao = null;

        // Reseta pontos comprados (incentivo gigante pro rebirth!)
        p.pontos_comprados = 0;

        // IMPORTANTE: Reseta HP/MP para os valores do Nível 1
        let s = calcularStatus(p, climaGlobal);
        p.hp = s.maxHp;
        p.mp = s.maxMp;

        salvarJogadores(playersPath, db);
        
        return sock.sendMessage(from, { text: 
`✨🌀 *RENASCIMENTO CONCLUÍDO!* 🌀✨

🔁 Rebirth: *${p.rebirth}*
🏷️ Novo Título: *${novoTitulo}*
💪 +${bonusStats} em todos os atributos! (Total acumulado: +${bonusTotal})
📈 Nível Máximo: ${nivelMaxNovo}
🧠 Custo do Treinar Ponto resetado!

_Sua jornada recomeça... mas agora você é mais forte._` });
    }
    
    return false;
}

module.exports = { comandosPersonagem };
