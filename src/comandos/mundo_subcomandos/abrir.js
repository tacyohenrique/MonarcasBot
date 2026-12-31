// 📂 src/comandos/mundo_subcomandos/abrir.js
const { salvarJogadores } = require('../../engine/jogadores');
const { LOOT_ITEMS, CLASSES } = require("../../dados/constantes");
const { buscarItem } = require("../../engine/busca");

async function abrirCaixa(sock, from, message, db, user, args, playersPath) {
    let p = db[user];
    if (!p) return sock.sendMessage(from, { text: "❌ Crie conta." });

    const caixas = Object.fromEntries(['comum', 'incomum', 'rara', 'epica', 'lendaria', 'mitica', 'secreta'].map(tipo =>
        [`caixa_${tipo}`, { nome: `Caixa ${tipo}`, aliases: tipo === 'rara' ? [tipo, 'raro', 'caixa raro'] : [tipo] }]));
    if (!args.length || !args.join(' ').trim()) {
        const lista = Object.entries(caixas).filter(([id]) => Number.isSafeInteger(p.materiais?.[id]) && p.materiais[id] > 0)
            .map(([id, info]) => `${p.materiais[id]}x ${info.nome} — .abrir ${id}`);
        return sock.sendMessage(from, { text: `📦 *INVENTÁRIO DE CAIXAS*\n\n${lista.length ? lista.join('\n') : 'Nenhuma caixa na mochila.'}\n\nUse .abrir [tipo ou código].` });
    }
    const itemKey = buscarItem(caixas, args.join(' '));
    if (!itemKey) return sock.sendMessage(from, { text: "❌ Caixa desconhecida. Use .abrir para listar suas caixas." });
    const tipoCaixa = itemKey.slice('caixa_'.length);
    if (!Number.isSafeInteger(p.materiais?.[itemKey]) || p.materiais[itemKey] <= 0) {
        return sock.sendMessage(from, { text: `❌ Você não tem nenhuma *Caixa ${tipoCaixa.toUpperCase()}*!` });
    }

    let classData = CLASSES[p.classe || 'campones'];
    let baseClass = classData ? (classData.base || p.classe) : 'campones';

    let tipoLoot = tipoCaixa === "rara" ? "raro" : tipoCaixa; // No LOOT_ITEMS o tipo está como 'raro'

    let dropsPossiveis = Object.entries(LOOT_ITEMS).filter(([key, item]) => {
        if (item.tipo !== tipoLoot) return false;
        if (item.classe && item.classe !== p.classe && item.classe !== baseClass) return false;
        return true;
    });

    if (dropsPossiveis.length === 0) {
        return sock.sendMessage(from, { text: "❌ Não há itens configurados para este tipo de caixa." });
    }

    // Só consome depois de garantir uma recompensa compatível.
    p.materiais[itemKey]--;
    if (p.materiais[itemKey] === 0) delete p.materiais[itemKey];
    let dropAleatorio = dropsPossiveis[Math.floor(Math.random() * dropsPossiveis.length)];
    let dropKey = dropAleatorio[0];
    let itemData = dropAleatorio[1];

    if (!p.materiais) p.materiais = {};
    
    // Adiciona o item ganho na mochila
    p.materiais[dropKey] = (p.materiais[dropKey] || 0) + 1;

    // --- NOVOS BÔNUS DA CAIXA ---
    let pontosGanhos = Math.floor(Math.random() * 5) + 3; // 3 a 7 pontos
    p.pontos = (p.pontos || 0) + pontosGanhos;

    let ouroGanho = Math.floor(Math.random() * 50000) + 10000; // 10k a 60k
    p.moedas += ouroGanho;

    let diamanteGanho = Math.floor(Math.random() * 3) + 1; // 1 a 3 diamantes
    p.materiais['diamante'] = (p.materiais['diamante'] || 0) + diamanteGanho;

    salvarJogadores(playersPath, db);
    
    let adjetivoRaridade = tipoCaixa.charAt(0).toUpperCase() + tipoCaixa.slice(1);
    
    let msgFinal = `🎉 *CAIXA ${tipoCaixa.toUpperCase()} ABERTA!*\n\n`;
    msgFinal += `Você encontrou um equipamento de raridade ${adjetivoRaridade}!\n`;
    msgFinal += `⚔️ *${itemData.nome}*\n`;
    msgFinal += `📊 ATK: ${itemData.atk || 0} | DEF: ${itemData.def || 0}\n`;
    msgFinal += `_(Adicionado à mochila)_\n\n`;
    msgFinal += `🎁 *BÔNUS DA CAIXA:*\n`;
    msgFinal += `✨ +${pontosGanhos} Pontos de Atributo Livre\n`;
    msgFinal += `💰 +${ouroGanho} Moedas de Ouro\n`;
    msgFinal += `💎 +${diamanteGanho} Diamante(s)\n`;

    return sock.sendMessage(from, { text: msgFinal });
    
    return true;
}

module.exports = { abrirCaixa };
