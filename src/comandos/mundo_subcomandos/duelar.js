// 📂 src/comandos/mundo_subcomandos/duelar.js
const { salvarJogadores } = require('../../engine/jogadores');
const { normalizarJid } = require('../../engine/dono');
const { membrosPvP, linhaMembro } = require('../../engine/membros-pvp');
const { engineBatalha } = require("../../engine/sistemas");

async function duelo(sock, from, message, db, user, args, climaGlobal, playersPath) {
    let p = db[user];
    if (!p) return false; // O comando principal já deve ter verificado isso, mas é bom ter aqui.

    const contexto = message.message?.extendedTextMessage?.contextInfo;
    let oponente = normalizarJid(contexto?.participant);
    const membros = await membrosPvP(sock, from);
    const origem = linhaMembro(membros, user);
    const destino = linhaMembro(membros, oponente);
    if (!origem || !destino || (contexto?.remoteJid && contexto.remoteJid !== from)) {
        return sock.sendMessage(from, { text: '❌ Jogador indisponível neste grupo.' });
    }
    const contas = destino.filter(id => Object.hasOwn(db,id));
    if (contas.length === 1) oponente = contas[0];
    else oponente = null;
    if (!oponente || !db[oponente]) {
        return sock.sendMessage(from, { text: "❌ Marque um usuário válido para duelar." });
    }
    
    let p1 = db[user];
    let p2 = db[oponente];

    if (origem === destino || p1 === p2) {
        return sock.sendMessage(from, { text: "❌ Você não pode lutar contra si mesmo." });
    }

    // Lógica de batalha
    let res = engineBatalha(p1, p2, p1.nome, p2.nome, climaGlobal);
    // A engine já modificou as fichas; persiste antes de qualquer espera de rede.
    salvarJogadores(playersPath, db);
    await sock.sendMessage(from, { text: res.log + `\n🏆 VENCEDOR: ${res.vencedor === 'A' ? p1.nome : res.vencedor === 'B' ? p2.nome : 'Empate'}` });

    return true;
}

module.exports = { duelo };
