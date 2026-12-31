// 📂 src/comandos/mundo_subcomandos/dungeon.js
const { salvarJogadores } = require('../../engine/jogadores');
const { ganharXp } = require('../../engine/progressao');
const { DUNGEON_DATA, MOBS } = require('../../dados/constantes');

// 🗺️ Pool de mobs por dungeon (sem o boss)
const DUNGEON_MOBS = {
    'facil':     ['slime', 'lobo', 'goblin'],
    'normal':    ['morcego', 'esqueleto', 'troll'],
    'dificil':   ['elemental', 'golem', 'dragao_bebe'],
    'insana':    ['demonio', 'sombra'],
    'infernal':  ['demonio', 'sombra', 'rei_lich'],
    'impossivel':['rei_lich', 'deus_caido']
};

// O id da masmorra é a dificuldade da entrada. Restaura saves anteriores ao campo
// dificuldade sem inventar uma nova dificuldade a partir do monstro.
function normalizarDificuldadeDungeon(estado) {
    if (!estado) return null;
    const id = Object.hasOwn(DUNGEON_DATA, estado.id) ? estado.id
        : Object.hasOwn(DUNGEON_DATA, estado.dificuldade) ? estado.dificuldade : null;
    if (id) {
        estado.id = id;
        estado.dificuldade = id;
    }
    return id;
}

// Inicia o combate para a sala atual
async function iniciarSala(sock, from, p, db, playersPath, entrada) {
    const estado = p.dungeon_estado;
    estado.salaConcluida = false;
    const isBoss = estado.sala >= estado.maxSalas;

    let mobName;
    let isEvento = false;
    let tipoEvento = null;

    if (isBoss) {
        mobName = estado.boss;
    } else if (estado.inimigoPendente) {
        mobName = estado.inimigoPendente;
    } else {
        let roll = Math.random();
        if (roll < 0.20) {
            isEvento = true;
            tipoEvento = 'bau';
            mobName = 'bau';
        } else if (roll < 0.30) {
            isEvento = true;
            tipoEvento = 'armadilha';
            mobName = 'armadilha';
        } else {
            const pool = DUNGEON_MOBS[estado.id] || ['slime'];
            mobName = pool[Math.floor(Math.random() * pool.length)];
        }
    }

    const salaLabel = isBoss
        ? `💀 *BOSS — SALA ${estado.sala}/${estado.maxSalas}*`
        : `🚪 *SALA ${estado.sala}/${estado.maxSalas}*`;

    // ===== RESOLUÇÃO DE EVENTOS =====
    if (isEvento) {
        let msgEvento = "";
        if (tipoEvento === 'bau') {
            let goldGanho = 200 + (estado.sala * 50);
            let xpGanho = 100 + (estado.sala * 25);
            p.moedas += goldGanho;
            const xp = ganharXp(p, xpGanho);
            msgEvento = `🎁 *Você encontrou um Baú Mágico!*\n\n💰 +${goldGanho} Ouro\n✨ +${xp.ganho} XP${xp.niveis ? ` (Nvl ${p.nivel})` : ''}\n\n👉 *O caminho está livre.* Digite *.dungeon* para a próxima sala.`;
        } else if (tipoEvento === 'armadilha') {
            let { calcularStatus } = require('../../engine/sistemas');
            let statusPlayer = calcularStatus(p);
            let dano = Math.floor(statusPlayer.maxHp * 0.15); // Tira 15% do HP
            p.hp -= dano;
            if (p.hp < 1) p.hp = 1;
            msgEvento = `🪤 *Você pisou em uma Armadilha!*\n\n💔 Sofreu *${dano}* de dano!\nSua vida agora: ${p.hp}\n\n👉 *O caminho está livre.* Digite *.dungeon* para a próxima sala.`;
        }
        
        estado.salaConcluida = true;
        salvarJogadores(playersPath, db);
        if (entrada) await sock.sendMessage(from, { text: entrada });

        try {
            const { renderizarBatalha } = require('../../engine/sistemas');
            // Manda com hp do player pra renderizar certo
            const buffer = await renderizarBatalha(p, mobName, 100, 100, 'dungeon', 'ensolarado');
            if (!buffer) throw new Error("Imagem indisponível");
            await sock.sendMessage(from, {
                image: buffer,
                caption: `🏰 ${salaLabel}\n\n${msgEvento}`
            });
        } catch (e) {
            await sock.sendMessage(from, {
                text: `🏰 ${salaLabel}\n\n${msgEvento}`
            });
        }
        return true;
    }

    // ===== RESOLUÇÃO DE COMBATE =====
    const baseMob = MOBS[mobName];
    if (!baseMob) {
        delete p.dungeon_estado;
        salvarJogadores(playersPath, db);
        return sock.sendMessage(from, { text: `❌ Erro interno na dungeon. Estado resetado.` });
    }

    estado.inimigoPendente = mobName;
    p.combate = {
        ativo: true,
        inimigo: mobName,
        hpInimigo: baseMob.hp,
        maxHpInimigo: baseMob.hp,
        atkInimigo: baseMob.atk,
        xp: baseMob.xp,
        gold: baseMob.gold,
        drop: baseMob.drop,
        isDungeonMob: !isBoss,
        isDungeonBoss: isBoss,
        dropCaixa: isBoss ? estado.dropCaixa : null
    };

    salvarJogadores(playersPath, db);
    if (entrada) await sock.sendMessage(from, { text: entrada });

    const bossAviso = isBoss ? `\n⚠️ *BOSS FINAL! Fuga impossível.*` : '';
    const { rotuloLuta } = require('../../engine/sistemas');

    try {
        const { renderizarBatalha } = require('../../engine/sistemas');
        const buffer = await renderizarBatalha(p, mobName, baseMob.hp, baseMob.hp, 'dungeon', 'ensolarado');
        if (!buffer) throw new Error("Imagem indisponível");
        await sock.sendMessage(from, {
            image: buffer,
            caption: `${rotuloLuta(p)}\n🏰 ${salaLabel}\n\n👹 *${mobName.toUpperCase()}*\n❤️ HP: ${baseMob.hp} | ⚔️ ATK: ${baseMob.atk}${bossAviso}\n\n👇 .atacar | .skill | .fugir`
        });
    } catch (e) {
        await sock.sendMessage(from, {
            text: `${rotuloLuta(p)}\n🏰 ${salaLabel}\n\n👹 *${mobName.toUpperCase()}*\n❤️ HP: ${baseMob.hp} | ⚔️ ATK: ${baseMob.atk}${bossAviso}\n\n👇 .atacar | .skill | .fugir`
        });
    }
    return true;
}

async function dungeon(sock, from, message, db, user, args, playersPath) {
    const p = db[user];
    if (!p) return false;

    // Em combate
    if (p.combate && p.combate.ativo) {
        return sock.sendMessage(from, { text: `⚔️ Você está em combate!\n\n👇 .atacar | .skill | .fugir` });
    }

    // ─── JÁ DENTRO DE UMA DUNGEON: avança sala ───
    if (p.dungeon_estado) {
        const estado = p.dungeon_estado;
        normalizarDificuldadeDungeon(estado);
        if (estado.salaConcluida === true) {
            estado.sala++;
            estado.salaConcluida = false;
            delete estado.inimigoPendente;
        }

        if (estado.sala > estado.maxSalas) {
            delete p.dungeon_estado;
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: `✅ Essa dungeon já foi concluída!\nUse *.dungeon* para entrar em outra.` });
        }
        return await iniciarSala(sock, from, p, db, playersPath);
    }

    // ─── MENU ───
    if (!args[0]) {
        let menu = `🏰 *MASMORRAS DO REINO*\n_Salas de monstros + Boss final = recompensas épicas!_\n\n`;
        const mats = p.materiais || {};

        for (const id in DUNGEON_DATA) {
            const dg = DUNGEON_DATA[id];
            const temChave = (mats[dg.chave] || 0) > 0;
            const podeEntrar = p.nivel >= dg.nivel;
            const icon = !podeEntrar ? `🔒` : (temChave ? `✅` : `❌`);
            const status = !podeEntrar ? `Nvl ${dg.nivel}+` : (temChave ? `Tem chave` : `Sem chave`);

            menu += `${icon} *${id.toUpperCase()}* — ${dg.desc}\n`;
            menu += `   🚪 ${dg.salas} salas | 👹 Boss: ${dg.boss.toUpperCase()}\n`;
            menu += `   🗝️ Chave: ${dg.chave} | ${status}\n`;
            menu += `   👉 .dungeon ${id}\n\n`;
        }
        menu += `💡 Forje chaves com *.forjar* usando materiais coletados!`;
        return sock.sendMessage(from, { text: menu });
    }

    // ─── ENTRAR ───
    const id = args[0].toLowerCase();
    const dg = DUNGEON_DATA[id];

    if (!dg) {
        return sock.sendMessage(from, { text: `❌ Dungeon *"${id}"* não existe.\n\nUse *.dungeon* para ver a lista.` });
    }
    if (p.nivel < dg.nivel) {
        return sock.sendMessage(from, { text: `🔒 Nível insuficiente!\n\n*${id.toUpperCase()}* requer Nvl *${dg.nivel}*.\nSeu nível: ${p.nivel}` });
    }

    const mats = p.materiais || {};
    if (!mats[dg.chave] || mats[dg.chave] <= 0) {
        return sock.sendMessage(from, {
            text: `🗝️ Você precisa de *1x ${dg.chave}* para entrar!\n\n💡 Forje com *.forjar* ou colete de monstros.`
        });
    }

    // Consome chave
    mats[dg.chave]--;
    if (mats[dg.chave] <= 0) delete mats[dg.chave];

    p.dungeon_estado = {
        id,
        dificuldade: id,
        sala: 1,
        maxSalas: dg.salas,
        boss: dg.boss,
        dropCaixa: dg.drop
    };

    return iniciarSala(sock, from, p, db, playersPath, `🏰 *ENTRANDO NA MASMORRA: ${id.toUpperCase()}*\n\n🗝️ Chave consumida!\n🚪 Salas: ${dg.salas}\n👹 Boss: ${dg.boss.toUpperCase()}\n💰 Recompensa: ${dg.drop.toUpperCase()}\n\n⚔️ Iniciando sala 1...`);

}

module.exports = { dungeon, normalizarDificuldadeDungeon };
