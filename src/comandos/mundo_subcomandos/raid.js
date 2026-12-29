// 📂 src/comandos/mundo_subcomandos/raid.js
const { salvarJogadores } = require("../../engine/jogadores");
const INTERVALO_RAID = 24 * 60 * 60 * 1000;
const PREMIO_MAXIMO = 5000;
const { calcularStatus } = require("../../engine/sistemas");

async function raid(sock, from, message, db, user, args, playersPath, climaGlobal) {
    if (args[0] === "ajuda") {
        return sock.sendMessage(from, { text: ".raid invocar abre uma luta a cada 24 h. Use .raid atacar para participar e .raid para ver a vida do chefe. O prêmio depende do dano causado." });
    }
    if (!db["_WORLD_BOSS_"] || !db["_WORLD_BOSS_"].ativo) {
        const volta = db["_WORLD_BOSS_"]?.proximaInvocacao || 0;
        if (volta > Date.now()) {
            const horario = new Date(volta).toLocaleString("pt-BR", { timeZone: "America/Recife" });
            return sock.sendMessage(from, { text: `O Titã volta em ${horario} (Recife).` });
        }
        if (args[0] === "invocar") {
            if (!db[user]) return sock.sendMessage(from, { text: "Crie sua conta com .classe primeiro." });
            db["_WORLD_BOSS_"] = {
                ativo: true,
                nome: "👹 TITÃ COLOSSAL",
                hp: 1000000,
                maxHp: 1000000,
                atk: 500,
                participantes: {},
                proximaInvocacao: Date.now() + INTERVALO_RAID,
                porIdentificador: true
            };
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: "🚨 *ALERTA GLOBAL!* 🚨\n\nO 👹 *TITÃ COLOSSAL* APARECEU!\nHP: 1.000.000\n\nReúnam-se e digitem: *.raid atacar*" });
        }
        return sock.sendMessage(from, { text: "💤 O mundo está em paz. (Use .raid invocar)" });
    }

    let boss = db["_WORLD_BOSS_"];
    // Apelidos antigos são ambíguos e não podem identificar o dono da recompensa.
    if (!boss.porIdentificador) {
        boss.participantes = {};
        boss.porIdentificador = true;
        boss.proximaInvocacao = Date.now() + INTERVALO_RAID;
    }

    if (!args[0]) {
        let porcentagem = Math.floor((boss.hp / boss.maxHp) * 100);
        let barra = "🟥".repeat(Math.floor(porcentagem / 10)) + "⬜".repeat(10 - Math.floor(porcentagem / 10));
        let ranking = Object.entries(boss.participantes).sort((a, b) => b[1] - a[1]).slice(0, 3);
        let topText = ranking.map((r, i) => `${i + 1}º ${db[r[0]]?.nome || "Participante"} (${r[1]})`).join("\n");
        return sock.sendMessage(from, { text: `👹 *RAID GLOBAL*\n\nVida: ${barra} [${boss.hp}]\n\n🏆 *Destaques:*\n${topText || "Ninguém atacou ainda."}\n\n👉 Use: *.raid atacar*` });
    }

    if (args[0] === "atacar") {
        if (!db[user]) return sock.sendMessage(from, { text: "❌ Crie conta." });
        let p = db[user];
        if (p.hp <= 0) return sock.sendMessage(from, { text: "💀 Você está morto! Use `.curar` ou poções antes de tentar peitar o Titã." });

        // Cooldown de 5 segundos
        const agora = Date.now();
        const cdRaid = 5 * 1000;
        if (p.cd_raid && agora - p.cd_raid < cdRaid) {
            let rest = Math.ceil((cdRaid - (agora - p.cd_raid)) / 1000);
            return sock.sendMessage(from, { text: `⏳ Recarregando energias... aguarde ${rest}s` });
        }
        p.cd_raid = agora;

        let stats = calcularStatus(p, climaGlobal);
        
        // 1. O Boss revida primeiro!
        let danoBoss = Math.floor(boss.atk * (0.8 + Math.random() * 0.4));
        let danoRealBoss = Math.max(10, danoBoss - Math.floor(stats.defTotal / 2));
        
        if (!boss.participantes[user]) danoRealBoss = Math.min(danoRealBoss, Math.max(0, p.hp - 1));
        p.hp -= danoRealBoss;
        if (p.hp <= 0) {
            p.hp = 0;
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: `💀 *VOCÊ FOI ESMAGADO PELO TITÃ!*\nEle te causou ${danoRealBoss} de dano e você morreu. Use .curar para voltar à luta.` });
        }

        // 2. O jogador ataca
        let dano = Math.floor(stats.atkTotal * (0.8 + Math.random() * 0.4));
        let isCrit = Math.random() < (stats.crit || 0.1);
        if (isCrit) dano = Math.floor(dano * 1.5);

        dano = Math.min(boss.hp, dano);
        boss.hp -= dano;
        boss.participantes[user] = (boss.participantes[user] || 0) + dano;

        if (boss.hp <= 0) {
            boss.ativo = false;
            let msgFim = `💀 *O TITÃ CAIU!* 💀\n\n🏆 *RECOMPENSAS ENVIADAS:*\n`;
            const total = Object.values(boss.participantes).reduce((soma, valor) => soma + valor, 0);
            for (const [id, danoCausado] of Object.entries(boss.participantes)) {
                const jogador = db[id];
                if (!jogador || danoCausado <= 0) continue;
                const premio = Math.floor(PREMIO_MAXIMO * danoCausado / total);
                jogador.moedas += premio;
                jogador.xp += premio;
                msgFim += `${jogador.nome}: ${premio} ouro e ${premio} XP\n`;
            }
            db["_WORLD_BOSS_"] = { ativo: false, proximaInvocacao: boss.proximaInvocacao };
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: msgFim });
        } else {
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: `⚔️ *BATE-VOLTA COLOSSAL* ⚔️\n\n👹 O Titã te deu *${danoRealBoss}* de dano! (Seu HP: ${p.hp}/${stats.maxHp})\n🗡️ Você atacou e deu *${dano}*${isCrit ? " 💥" : ""}!\n\n❤️ HP do Boss: ${boss.hp} restantes.` });
        }
    }
    return sock.sendMessage(from, { text: "Use .raid ajuda para ver os comandos." });
}

module.exports = { raid };
