// 📂 src/comandos/mundo_subcomandos/pvp.js
const { diaAtual, salvarJogadores } = require('../../engine/jogadores');
const { ganharXp } = require('../../engine/progressao');
const { normalizarBusca } = require('../../engine/busca');
const { membrosPvP, linhaMembro } = require('../../engine/membros-pvp');
const { normalizarJid } = require('../../engine/dono');
const { calcularStatus, renderizarBatalha } = require('../../engine/sistemas');

// Convites pendentes (em memória — reseta com o bot)
const convitesPendentes = new Map(); // [chat, desafiado] -> { desafianteId, timestamp }
const CONVITE_EXPIRACAO = 2 * 60 * 1000; // 2 minutos
const PVP_ATK_CAP = 500; // Cap de ATK no PvP (evita abuso de god mode)
const PVP_DEF_CAP = 300; // Cap de DEF no PvP

// O limite independe da direção do convite ou do nickname dos jogadores.
function chaveDupla(a,b) {
    return JSON.stringify([a,b].sort());
}

function jaDuelaramHoje(db,a,b,hoje) {
    const limite = db._VARS_?.duelos;
    return limite?.dia === hoje && limite.duplas.includes(chaveDupla(a,b));
}

// Busca jogador por nickname (exato ou parcial)
function buscarPorNick(db, nick) {
    const consulta = normalizarBusca(nick);
    if (!consulta) return null;
    const contas = Object.entries(db).filter(([, p]) => p && typeof p.nome === 'string' && p.classe);
    const exatos = contas.filter(([, p]) => normalizarBusca(p.nome) === consulta);
    if (exatos.length) return exatos.length === 1 ? exatos[0][0] : null;
    const parciais = contas.filter(([, p]) => normalizarBusca(p.nome).includes(consulta));
    return parciais.length === 1 ? parciais[0][0] : null;
}

// Engine de batalha PvP com cap de stats
function batalharPvP(p1, p2, nome1, nome2, climaGlobal) {
    let s1 = calcularStatus(p1, climaGlobal);
    let s2 = calcularStatus(p2, climaGlobal);

    // Aplicar cap para equilibrar
    let atk1 = Math.min(s1.atkTotal, PVP_ATK_CAP);
    let atk2 = Math.min(s2.atkTotal, PVP_ATK_CAP);
    let def1 = Math.min(s1.defTotal, PVP_DEF_CAP);
    let def2 = Math.min(s2.defTotal, PVP_DEF_CAP);

    let hp1 = p1.hp;
    let hp2 = p2.hp;
    let log = '';
    let turno = 1;
    let vencedor = null;

    while (hp1 > 0 && hp2 > 0 && turno <= 15) {
        const esquivou1 = s2.evasao > 0 && Math.random() < s2.evasao;
        let dano1 = esquivou1 ? 0 : Math.max(1, Math.floor(atk1 * (0.8 + Math.random() * 0.4) - def2 / 2));
        let crit1 = !esquivou1 && Math.random() < s1.crit;
        if (crit1) dano1 = Math.floor(dano1 * 1.5);
        hp2 -= dano1;
        log += `⚔️ *${nome1}* causou *${dano1}*${esquivou1 ? ' 💨' : ''}${crit1 ? ' 💥' : ''} em ${nome2} (❤️ ${Math.max(0, hp2)})\n`;
        if (hp2 <= 0) { vencedor = 'A'; break; }

        const esquivou2 = s1.evasao > 0 && Math.random() < s1.evasao;
        let dano2 = esquivou2 ? 0 : Math.max(1, Math.floor(atk2 * (0.8 + Math.random() * 0.4) - def1 / 2));
        let crit2 = !esquivou2 && Math.random() < s2.crit;
        if (crit2) dano2 = Math.floor(dano2 * 1.5);
        hp1 -= dano2;
        log += `⚔️ *${nome2}* causou *${dano2}*${esquivou2 ? ' 💨' : ''}${crit2 ? ' 💥' : ''} em ${nome1} (❤️ ${Math.max(0, hp1)})\n`;
        if (hp1 <= 0) { vencedor = 'B'; break; }

        turno++;
    }

    if (!vencedor) vencedor = hp1 >= hp2 ? 'A' : 'B';
    return { log, vencedor };
}

async function pvp(sock, from, message, db, user, args, climaGlobal, playersPath) {
    if (!from.endsWith('@g.us')) return sock.sendMessage(from, { text: '❌ Os convites PvP só funcionam em grupos.' });
    user = normalizarJid(user);
    const p = db[user];
    if (!p) return sock.sendMessage(from, { text: '❌ Crie sua conta com .classe primeiro.' });

    if (p.combate?.ativo) {
        return sock.sendMessage(from, { text: '⚔️ Você está em combate! Termine antes de duelar.' });
    }

    const acao = args[0]?.toLowerCase();
    const chaveConvite = alvo => JSON.stringify([from, alvo]);
    const minhaChave = chaveConvite(user);

    // ─────────────────────────────
    // ✅ ACEITAR CONVITE
    // ─────────────────────────────
    if (acao === 'aceitar') {
        const convite = convitesPendentes.get(minhaChave);
        if (!convite) return sock.sendMessage(from, { text: '❌ Você não tem convite de duelo pendente.' });

        if (Date.now() - convite.timestamp >= CONVITE_EXPIRACAO) {
            convitesPendentes.delete(minhaChave);
            return sock.sendMessage(from, { text: '⌛ O convite expirou! Peça para desafiar novamente.' });
        }

        const membros = await membrosPvP(sock, from);
        const origem = linhaMembro(membros, convite.desafianteId);
        const destino = linhaMembro(membros, user);
        // Outra resposta pode ter removido o convite durante a consulta dos membros.
        if (!origem || !destino || origem === destino || Date.now() - convite.timestamp >= CONVITE_EXPIRACAO || convitesPendentes.get(minhaChave) !== convite) {
            return sock.sendMessage(from, { text: '❌ Convite indisponível neste grupo.' });
        }
        const desafiante = db[convite.desafianteId];
        if (!desafiante) {
            convitesPendentes.delete(minhaChave);
            return sock.sendMessage(from, { text: '❌ O desafiante não tem mais conta.' });
        }
        if (desafiante.combate?.ativo) {
            convitesPendentes.delete(minhaChave);
            return sock.sendMessage(from, { text: '❌ O desafiante entrou em combate. Duelo cancelado.' });
        }

        convitesPendentes.delete(minhaChave);

        const hoje = diaAtual();
        if (jaDuelaramHoje(db,user,convite.desafianteId,hoje)) {
            return sock.sendMessage(from, { text: "Esta dupla já duelou hoje. Voltem amanhã." });
        }
        db._VARS_ ??= {};
        if (db._VARS_.duelos?.dia !== hoje) db._VARS_.duelos = { dia: hoje, duplas: [] };
        db._VARS_.duelos.duplas.push(chaveDupla(user,convite.desafianteId));

        const resultado = batalharPvP(desafiante, p, desafiante.nome, p.nome, climaGlobal);
        const nomeVenc = resultado.vencedor === 'A' ? desafiante.nome : p.nome;
        const nomePerd = resultado.vencedor === 'A' ? p.nome : desafiante.nome;
        const vencedorDados = resultado.vencedor === 'A' ? desafiante : p;
        const perdedorDados = resultado.vencedor === 'A' ? p : desafiante;

        // Prêmios: XP baseado no nível médio, ouro = 5% do bolso do perdedor
        const xpPremio = Math.max(30, Math.floor(((desafiante.nivel || 1) + (p.nivel || 1)) / 2 * 15));
        const saldo = Math.max(0, perdedorDados.moedas || 0);
        const ouroPremio = Math.min(saldo, Math.max(10, Math.floor(saldo * 0.05)));

        const xp = ganharXp(vencedorDados, xpPremio);
        vencedorDados.moedas = (vencedorDados.moedas || 0) + ouroPremio;
        perdedorDados.moedas = Math.max(0, (perdedorDados.moedas || 0) - ouroPremio);

        salvarJogadores(playersPath, db);

        let msg = `━━━━━━━━━━━━━━━━\n${resultado.log}━━━━━━━━━━━━━━━━\n\n`;
        msg += `🏆 *VENCEDOR: ${nomeVenc}!*\n`;
        msg += `💀 *${nomePerd}* foi derrotado!\n\n`;
        msg += `🎁 Prêmio: *+${ouroPremio}g* e *+${xp.ganho} XP* para ${nomeVenc}`;

        // Tenta imagem de batalha
        try {
            const buffer = await renderizarBatalha(
                vencedorDados, perdedorDados.classe,
                0, 100,
                vencedorDados.local || 'floresta', climaGlobal
            );
            if (buffer) {
                await sock.sendMessage(from, { image: buffer, caption: msg });
                return true;
            }
        } catch (e) {}

        await sock.sendMessage(from, { text: msg });
        return true;
    }

    // ─────────────────────────────
    // 🚫 RECUSAR CONVITE
    // ─────────────────────────────
    if (acao === 'recusar') {
        if (!convitesPendentes.has(minhaChave)) return sock.sendMessage(from, { text: '❌ Nenhum convite pendente.' });
        const convite = convitesPendentes.get(minhaChave);
        if (Date.now() - convite.timestamp >= CONVITE_EXPIRACAO) {
            convitesPendentes.delete(minhaChave);
            return sock.sendMessage(from, { text: '⌛ O convite expirou.' });
        }
        const membros = await membrosPvP(sock, from);
        const origem = linhaMembro(membros, convite.desafianteId);
        const destino = linhaMembro(membros, user);
        if (!origem || !destino || origem === destino || Date.now() - convite.timestamp >= CONVITE_EXPIRACAO || convitesPendentes.get(minhaChave) !== convite) {
            return sock.sendMessage(from, { text: '❌ Convite indisponível neste grupo.' });
        }
        convitesPendentes.delete(minhaChave);
        const desafiante = db[convite.desafianteId];
        await sock.sendMessage(from, {
            text: `🚫 *${p.nome}* recusou o duelo${desafiante ? ` de *${desafiante.nome}*` : ''}.`
        });
        return true;
    }

    // ─────────────────────────────
    // 📨 ENVIAR CONVITE
    // ─────────────────────────────
    // Tenta resolver o alvo por: @menção → número → nickname
    const mencoes = message.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const membros = await membrosPvP(sock, from);
    const origem = linhaMembro(membros, user);
    if (!origem) return sock.sendMessage(from, { text: '❌ Jogador indisponível neste grupo.' });
    const contasDoGrupo = Object.fromEntries(Object.entries(db).filter(([id]) => Boolean(linhaMembro(membros,id))));
    let alvoId = mencoes.length === 1 ? normalizarJid(mencoes[0]) : null;
    if (!mencoes.length && args[0]) {
        const consulta = args.join(' ').trim();
        if (/^\+?[0-9]{8,15}$/.test(consulta)) {
            // Um número de telefone identifica somente um JID explícito ou
            // a conta de um alias confiavelmente associado pela metadata.
            alvoId = consulta.replace(/^\+/,'') + '@s.whatsapp.net';
        } else {
            alvoId = buscarPorNick(contasDoGrupo, consulta);
        }
    }
    const alvoMembro = linhaMembro(membros, alvoId);
    if (alvoMembro) {
        const contas = alvoMembro.filter(id => Object.hasOwn(contasDoGrupo,id));
        alvoId = contas.length === 1 ? contas[0] : null;
    } else alvoId = null;
    if (alvoMembro && alvoMembro === origem) return sock.sendMessage(from, { text: '❌ Você não pode duelar consigo mesmo.' });
    if (!alvoId && (mencoes.length || args.length)) return sock.sendMessage(from, { text: '❌ Jogador indisponível neste grupo.' });

    if (!alvoId) {
        return sock.sendMessage(from, {
            text: `⚔️ *SISTEMA DE DUELOS PvP*\n\n` +
                  `*Como desafiar:*\n` +
                  `👉 .pvp @alguem — menção (grupo)\n` +
                  `👉 .pvp 5511999999999 — número\n` +
                  `👉 .pvp Apollo — nickname\n\n` +
                  `*Como responder:*\n` +
                  `👉 .pvp aceitar\n` +
                  `👉 .pvp recusar\n\n` +
                  `📊 Stats são limitados para duelos justos (ATK cap: ${PVP_ATK_CAP})`
        });
    }

    if (alvoId === user) return sock.sendMessage(from, { text: '❌ Você não pode duelar consigo mesmo.' });

    const alvoDados = db[alvoId];
    if (!alvoDados) return sock.sendMessage(from, { text: '❌ Jogador não encontrado ou sem conta no RPG.' });
    if (alvoDados.combate?.ativo) return sock.sendMessage(from, { text: `❌ *${alvoDados.nome}* está em combate agora.` });
    if (jaDuelaramHoje(db,user,alvoId,diaAtual())) {
        return sock.sendMessage(from, { text: "Esta dupla já duelou hoje. Voltem amanhã." });
    }

    // Verifica se já tem convite pendente para esse alvo
    const agora = Date.now();
    for (const [chave, pendente] of convitesPendentes) {
        if (agora - pendente.timestamp >= CONVITE_EXPIRACAO) convitesPendentes.delete(chave);
    }
    const destino = chaveConvite(alvoId);
    if (convitesPendentes.has(destino)) {
        return sock.sendMessage(from, { text: `⏳ *${alvoDados.nome}* já tem um convite de duelo pendente.` });
    }

    convitesPendentes.set(destino, { desafianteId: user, timestamp: agora });

    return sock.sendMessage(from, {
        text: `⚔️ *DESAFIO DE DUELO!*\n\n` +
              `🔴 *${p.nome}* desafiou *${alvoDados.nome}* para um duelo!\n\n` +
              `*${alvoDados.nome}*, responda:\n` +
              `👉 *.pvp aceitar* — Aceitar o desafio ✅\n` +
              `👉 *.pvp recusar* — Recusar 🚫\n\n` +
              `⌛ Expira em *2 minutos*.`,
        mentions: [alvoId]
    });
}

module.exports = { pvp };
