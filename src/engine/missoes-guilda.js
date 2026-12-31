const { MOBS } = require('../dados/constantes');
const { ganharXp } = require('./progressao');

function limparMissaoGuilda(p, guilda, questId) {
    if (!p?.missao?.isGuilda || p.missao.guildaNome !== guilda) return;
    if (questId !== undefined && p.missao.questId !== questId) return;
    p.missao = null;
}

function finalizarMissaoGuilda(db, user) {
    const p = db[user];
    const m = p?.missao;
    const semPremio = mensagem => ({ mensagem: '\n' + mensagem, niveis: 0, limiteAtingido: false });
    if (!m?.isGuilda || m.qtd !== 0) return semPremio('⚠️ Missão da guilda não concluída.');
    const guilda = m.guildaNome;
    const g = db.guildas?.[guilda];
    const quest = m.questId !== undefined && Array.isArray(g?.quests) && g.quests.find(q => q.id === m.questId);
    if (!g || p.guilda !== guilda || !g.membros?.includes(user) || !quest ||
        !Object.hasOwn(MOBS, quest.alvo) || quest.alvo !== m.alvo || quest.xp !== m.xp || quest.ouro !== m.premio || p.nivel < quest.nivel ||
        ![quest.xp, quest.ouro].every(valor => Number.isSafeInteger(valor) && valor > 0)) {
        p.missao = null;
        return semPremio('⚠️ Missão da guilda encerrada ou não verificável. Nenhum prêmio foi pago.');
    }

    const progresso = ganharXp(p, quest.xp);
    let ouro = 0;
    if (Number.isSafeInteger(g.cofre) && g.cofre >= quest.ouro && Number.isSafeInteger(p.moedas + quest.ouro)) {
        g.cofre -= quest.ouro;
        p.moedas += quest.ouro;
        ouro = quest.ouro;
    }
    // A publicação possui um prêmio único, não é uma fonte repetível de XP.
    g.quests = g.quests.filter(q => q.id !== quest.id);
    for (const membro of Object.values(db)) limparMissaoGuilda(membro, guilda, quest.id);
    return { ...progresso, mensagem: ouro
        ? `\n✅ MISSÃO DA GUILDA CUMPRIDA! (+${ouro}g, +${progresso.ganho} XP)`
        : `\n⚠️ GUILDA SEM FUNDOS! (Recebeu apenas ${progresso.ganho} XP)` };
}

module.exports = { limparMissaoGuilda, finalizarMissaoGuilda };
