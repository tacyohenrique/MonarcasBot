// Raid global: participações econômicas pertencem à chave do jogador, nunca ao apelido.
const { salvarJogadores } = require("../../engine/jogadores");
const { calcularStatus } = require("../../engine/sistemas");
const { ganharXp } = require("../../engine/progressao");
const INTERVALO_RAID = 24 * 60 * 60 * 1000;
const INTERVALO_ATAQUE = 5000;
const PREMIO_MAXIMO = 5000;

function jogadorPorId(db, id) {
    return typeof id === "string" && Object.hasOwn(db, id) && id !== "_WORLD_BOSS_" && id !== "_VARS_" &&
        db[id] && typeof db[id] === "object" ? db[id] : null;
}

function horaRecife(tempo) {
    return new Date(tempo).toLocaleString("pt-BR", { timeZone: "America/Recife" });
}

function danoValido(valor) {
    return Number.isSafeInteger(valor) && valor > 0;
}

function creditado(valor, premio) {
    return Math.min(Number.MAX_SAFE_INTEGER, valor + premio);
}

async function raid(sock, from, message, db, user, args, playersPath, climaGlobal) {
    const acao = (args[0] || "").toLowerCase();
    const responder = text => sock.sendMessage(from, { text });
    const agora = Date.now();

    if (acao === "ajuda") {
        return responder(".raid invocar abre uma luta global: só um Titã ativo e 24 h entre invocações. Use .raid atacar (5 s entre golpes) e .raid para consultar o chefe. O primeiro confronto não mata; o prêmio total é de até 5.000 ouro e 5.000 XP, proporcional ao dano real.");
    }

    let boss = db["_WORLD_BOSS_"];
    if (!boss?.ativo) {
        if (boss && (!Number.isSafeInteger(boss.proximaInvocacao) || boss.proximaInvocacao <= 0)) {
            boss.proximaInvocacao = agora + INTERVALO_RAID;
            salvarJogadores(playersPath, db);
        }
        const volta = boss?.proximaInvocacao || 0;
        if (volta > agora) return responder(`⏳ O Titã volta em ${horaRecife(volta)} (Recife).`);
        if (acao !== "invocar") return responder("💤 O mundo está em paz. Use .raid invocar ou .raid ajuda.");
        if (!jogadorPorId(db, user)) return responder("Crie sua conta com .classe primeiro.");
        db["_WORLD_BOSS_"] = {
            ativo: true, nome: "👹 TITÃ COLOSSAL", hp: 1000000, maxHp: 1000000, atk: 500,
            participantes: {}, proximaInvocacao: agora + INTERVALO_RAID,
            porIdentificador: true
        };
        salvarJogadores(playersPath, db);
        return responder("🚨 *ALERTA GLOBAL!* 🚨\n\nO 👹 *TITÃ COLOSSAL* APARECEU!\nHP: 1.000.000\n\nReúnam-se e digitem: *.raid atacar*");
    }

    if (!danoValido(boss.hp) || !danoValido(boss.maxHp) || boss.hp > boss.maxHp || !danoValido(boss.atk)) {
        return responder("⚠️ Os dados do Titã precisam ser conferidos. Nenhum golpe ou prêmio foi registrado.");
    }
    // Nunca atribuir danos de um estado antigo, indexado por apelidos ambíguos.
    if (boss.porIdentificador !== true || !boss.participantes || typeof boss.participantes !== "object" ||
        Array.isArray(boss.participantes)) {
        boss.participantes = {};
        boss.porIdentificador = true;
        boss.proximaInvocacao = Math.max(Number.isSafeInteger(boss.proximaInvocacao) ? boss.proximaInvocacao : 0, agora + INTERVALO_RAID);
        salvarJogadores(playersPath, db);
    }

    if (!Number.isSafeInteger(boss.proximaInvocacao) || boss.proximaInvocacao <= 0) {
        boss.proximaInvocacao = agora + INTERVALO_RAID;
        salvarJogadores(playersPath, db);
    }

    if (acao === "invocar") {
        const espera = boss.proximaInvocacao > agora
            ? ` Próximo possível a partir de ${horaRecife(boss.proximaInvocacao)} (Recife), depois deste combate.`
            : " O próximo só pode ser invocado depois deste combate.";
        return responder("👹 Já existe um Titã ativo." + espera);
    }

    if (!acao || acao === "status") {
        const porcentagem = Math.max(0, Math.min(100, Math.floor((boss.hp / boss.maxHp) * 100)));
        const barra = "🟥".repeat(Math.floor(porcentagem / 10)) + "⬜".repeat(10 - Math.floor(porcentagem / 10));
        const ranking = Object.entries(boss.participantes).filter(([, dano]) => danoValido(dano))
            .sort((a, b) => b[1] - a[1]).slice(0, 3);
        const topText = ranking.map(([id, dano], i) => `${i + 1}º ${jogadorPorId(db, id)?.nome || "Participante"} (${dano})`).join("\n");
        return responder(`👹 *RAID GLOBAL*\n\nVida: ${barra} [${boss.hp}]\n\n🏆 *Destaques:*\n${topText || "Ninguém atacou ainda."}\n\n👉 Use: *.raid atacar*`);
    }

    if (acao !== "atacar") return responder("Use .raid ajuda para ver os comandos.");
    const p = jogadorPorId(db, user);
    if (!p) return responder("❌ Crie sua conta com .classe.");
    if (!Number.isFinite(p.hp) || p.hp <= 0) return responder("💀 Você está sem HP! Use .curar ou poções antes de enfrentar o Titã.");
    if (Number.isFinite(p.cd_raid) && agora - p.cd_raid < INTERVALO_ATAQUE) {
        return responder(`⏳ Recarregando energias... aguarde ${Math.ceil((INTERVALO_ATAQUE - (agora - p.cd_raid)) / 1000)}s`);
    }

    const stats = calcularStatus(p, climaGlobal);
    if (![stats.atkTotal, stats.defTotal, stats.maxHp].every(Number.isFinite)) {
        return responder("⚠️ Os atributos do personagem precisam ser conferidos. Nenhum golpe foi registrado.");
    }
    p.cd_raid = agora;
    const primeira = !Object.hasOwn(boss.participantes, user) || !danoValido(boss.participantes[user]);
    const revida = Math.floor(boss.atk * (0.8 + Math.random() * 0.4));
    let danoRecebido = Math.max(10, revida - Math.floor(stats.defTotal / 2));
    if (stats.evasao > 0 && Math.random() < stats.evasao) danoRecebido = 0;
    // O primeiro confronto sempre permite participar sem morrer instantaneamente.
    if (primeira) danoRecebido = Math.min(danoRecebido, Math.floor(p.hp / 2));
    p.hp = Math.max(0, p.hp - danoRecebido);
    if (p.hp <= 0) {
        salvarJogadores(playersPath, db);
        return responder(`💀 *VOCÊ FOI ESMAGADO PELO TITÃ!*\nEle te causou ${danoRecebido} de dano e você morreu. Use .curar para voltar à luta.`);
    }

    let dano = Math.max(1, Math.floor(stats.atkTotal * (0.8 + Math.random() * 0.4)));
    const critico = Math.random() < stats.crit;
    if (critico) dano = Math.floor(dano * 1.5);
    dano = Math.min(boss.hp, dano); // somente HP perdido, sem prêmio por overkill
    boss.hp -= dano;
    const anterior = primeira ? 0 : boss.participantes[user];
    Object.defineProperty(boss.participantes, user, {
        value: Math.min(Number.MAX_SAFE_INTEGER, anterior + dano), enumerable: true, writable: true, configurable: true
    });

    if (boss.hp === 0) {
        const contas = Object.entries(boss.participantes).filter(([, valor]) => danoValido(valor));
        const total = contas.reduce((soma, [, valor]) => soma + BigInt(valor), 0n);
        let msgFim = "💀 *O TITÃ CAIU!* 💀\n\n🏆 *RECOMPENSAS ENVIADAS:*\n";
        for (const [id, contribuicao] of contas) {
            const jogador = jogadorPorId(db, id);
            if (!jogador) continue;
            // Não sobrescrever um saldo legado inválido ou não verificável.
            if (!Number.isSafeInteger(jogador.moedas) || jogador.moedas < 0 || !Number.isFinite(jogador.xp) || jogador.xp < 0 || jogador.xp > Number.MAX_SAFE_INTEGER) {
                msgFim += `${jogador.nome || "Participante"}: saldo requer conferência; prêmio não aplicado.
`;
                continue;
            }
            const premio = Number(BigInt(PREMIO_MAXIMO) * BigInt(contribuicao) / total);
            jogador.moedas = creditado(jogador.moedas, premio);
            const xp = ganharXp(jogador, premio);
            msgFim += `${jogador.nome || "Participante"}: ${premio} ouro e ${xp.ganho} XP${xp.niveis ? ` (Nvl ${jogador.nivel})` : ''}\n`;
        }
        db["_WORLD_BOSS_"] = { ativo: false, proximaInvocacao: boss.proximaInvocacao };
        salvarJogadores(playersPath, db);
        return responder(msgFim);
    }

    salvarJogadores(playersPath, db);
    return responder(`⚔️ *BATE-VOLTA COLOSSAL* ⚔️\n\n👹 O Titã te deu *${danoRecebido}* de dano! (Seu HP: ${p.hp}/${stats.maxHp})\n🗡️ Você atacou e deu *${dano}*${critico ? " 💥" : ""}!\n\n❤️ HP do Boss: ${boss.hp} restantes.`);
}

module.exports = { raid };
