const axios = require("axios");
const { API_BASE_URL } = require("../config");
const { SPRITES, CLASSES, PETS_DATA } = require("../dados/constantes");

// 🧠 FUNÇÃO 0: VERIFICAR INTEGRIDADE
function verificarIntegridade(p) {
    if (!p.str) p.str = 5; if (!p.int) p.int = 5; if (!p.dex) p.dex = 5; if (!p.vit) p.vit = 5;
    if (!p.moedas) p.moedas = 0; if (!p.xp) p.xp = 0; if (!p.materiais) p.materiais = {};
    if (p.mp == null) p.mp = 10;
    return p;
}

// 🧠 FUNÇÃO 1: CALCULAR STATUS TOTAL
function calcularStatus(p, climaAtual) {
    p = verificarIntegridade(p);
    const base = CLASSES[p.classe] || CLASSES["campones"] || { hp:100, mp:10, atk:5, def:0, tipo:"fisico" };

    let maxHp = base.hp + (p.vit * 12) + (p.equip?.hp || 0);
    let maxMp = base.mp + (p.int * 5);
    let defTotal = base.def + Math.floor(p.vit * 1.5) + (p.equip?.def || 0);
    let atkTotal = 0;
    let atributoPrincipal = "STR";

    if (base.tipo === "magico") {
        atkTotal = base.atk + (p.int * 2.5) + (p.equip?.atk || 0);
        atributoPrincipal = "INT";
    } else if (base.tipo === "destreza") {
        // Ladino/Assassino usa Destreza primariamente, e Força secundariamente
        atkTotal = base.atk + (p.dex * 2.0) + (p.str * 1.0) + (p.equip?.atk || 0);
        atributoPrincipal = "DEX";
    } else {
        atkTotal = base.atk + (p.str * 2.5) + (p.equip?.atk || 0);
        atributoPrincipal = "STR";
    }

    // PETS
    if (p.pet && PETS_DATA[p.pet]) {
        let dados = PETS_DATA[p.pet];
        if (dados.tipo === "hp") maxHp += dados.bonus;
        if (dados.tipo === "mp") maxMp += dados.bonus;
        if (dados.tipo === "atk") atkTotal += dados.bonus;
        if (dados.tipo === "def") defTotal += dados.bonus;
    }

    // CLIMA E HORÁRIO
    let hora = new Date().getHours();
    let isNoite = (hora >= 18 || hora < 6);
    // DEX influencia a chance de crítico
    const passivas = base.passiva_combate || {};
    const critChance = (base.crit ?? 0.1) + (p.dex || 0) * 0.01 +
        (isNoite ? 0.10 : 0) + (passivas.chance_critica || 0);
    p.bonusCritico = Math.max(0, Math.min(1, critChance));
    const evasao = Math.max(0, Math.min(1, (passivas.evasao || 0) + (climaAtual === "neblina" ? 0.20 : 0)));
    
    if (!isNoite) defTotal += Math.floor(defTotal * 0.10);
    if (climaAtual === "chuva" && base.tipo === "magico") atkTotal += Math.floor(atkTotal * 0.20);
    if (climaAtual === "calor" && base.tipo === "fisico") atkTotal += Math.floor(atkTotal * 0.15);

    // BUFFS
    if (p.buffs) {
        atkTotal += (p.buffs.atk || 0);
        defTotal += (p.buffs.def || 0);
    }

    // BUFF MULTIPLICADOR TEMPORÁRIO (Ex: MVP do Titã)
    if (p.buff_status_multi && p.buff_status_ate) {
        if (Date.now() <= p.buff_status_ate) {
            atkTotal = Math.floor(atkTotal * p.buff_status_multi);
            defTotal = Math.floor(defTotal * p.buff_status_multi);
            maxHp = Math.floor(maxHp * p.buff_status_multi);
            maxMp = Math.floor(maxMp * p.buff_status_multi);
        } else {
            // Expirou
            delete p.buff_status_multi;
            delete p.buff_status_ate;
        }
    }

    return { maxHp, maxMp, atkTotal, defTotal, atributoPrincipal, crit: p.bonusCritico, evasao, dex: p.dex };
}

// Timeout e validação compartilhados: uma página HTML 200 não é uma imagem de batalha.
const ASSINATURA_PNG = Buffer.from('89504e470d0a1a0a', 'hex');
async function baixarImagemBatalha(url, params) {
    const resposta = await axios.get(url, { params, responseType: 'arraybuffer', timeout: 15000, maxContentLength: 10 * 1024 * 1024 });
    const imagem = Buffer.from(resposta.data);
    if (imagem.length <= ASSINATURA_PNG.length || !imagem.subarray(0, ASSINATURA_PNG.length).equals(ASSINATURA_PNG)) throw Error('Resposta da API não é PNG');
    return imagem;
}

function nomeVisual(nome) {
    const limpo=String(nome || '').normalize('NFC').replace(/[_\u0000-\u001f\u007f-\u009f]/gu,' ').replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]/gu,'').trim();
    return [...limpo].slice(0,80).join('') || 'Sem nome';
}
function rotuloLuta(player) { return `⚔️ Luta de *${nomeVisual(player?.nome).replace(/[*_~`]/g,'')}*`; }

// 🎨 FUNÇÃO 2: RENDERIZAR BATALHA (VISUAL NOVO VIA API) 🖼️✨
async function renderizarBatalha(player, mobName, mobHpAtual, mobHpMax, local, climaAtual) {
    try {
        let s = calcularStatus(player, climaAtual);
        // 👇 LINK DA SUA API NA VERCEL
        const apiUrl = `${API_BASE_URL}/api/batalha`;
        
        const emTorre=Boolean(player.combate?.isTorre);
        const idMob=emTorre?(player.combate.idOriginal||'guardiao_torre'):mobName;
        const params = {
            nome: nomeVisual(player.nome),
            classe: player.classe === 'lorde_ossos' ? 'lordedosossos' : (player.classe || "campones"),
            monstro: idMob,
            hp: player.hp,
            maxhp: s.maxHp,
            mp: player.mp ?? 0,
            maxmp: s.maxMp,
            hpmonstro: mobHpAtual,
            maxhpmonstro: mobHpMax,
            local: emTorre ? 'torre' : (local || "floresta"),
            ...(emTorre?{nomeinimigo:nomeVisual(mobName)}:{})
        };

        return await baixarImagemBatalha(apiUrl, params);

    } catch (e) {
        console.error("❌ Erro API Batalha:", e.message);
        return null;
    }
}

// 🎨 FUNÇÃO 3: RENDERIZAR DUNGEON (NOVA FUNÇÃO!) 🏰
// Usa a mesma API, mas passa o "tipoEvento" como monstro para desenhar Bau/Armadilha
async function renderizarDungeon(player, tipoEvento, salaNum) {
    try {
        let s = calcularStatus(player, "neutro");
        const apiUrl = `${API_BASE_URL}/api/batalha`;
        
        // Mapeamento: se tipoEvento for "bau", a API busca "bau.png" em assets
        const params = {
            nome: nomeVisual(player.nome),
            classe: player.classe || "campones",
            monstro: tipoEvento, // "bau", "armadilha", "corredor", "entrada"
            hp: player.hp,
            maxhp: s.maxHp,
            mp: player.mp ?? 0,
            maxmp: s.maxMp,
            hpmonstro: salaNum, // Hack: Passamos o nº da sala aqui
            maxhpmonstro: 10,   // Valor dummy
            local: "dungeon"    // Define o background de dungeon
        };

        return await baixarImagemBatalha(apiUrl, params);
    } catch (e) {
        console.error("❌ Erro API Dungeon:", e.message);
        return null;
    }
}

// ⚔️ FUNÇÃO 4: ENGINE DE BATALHA (PvP e PvE)
function engineBatalha(p1, p2, nome1, nome2, climaAtual) {
    let log = "";
    let turno = 1;
    let vencedor = null;

    let stats1 = calcularStatus(p1, climaAtual);
    let stats2 = calcularStatus(p2, climaAtual);

    let hp1 = p1.hp; // Usar HP atual do jogador
    let hp2 = p2.hp; // Usar HP atual do oponente

    log += `⚔️ *INÍCIO DO DUELO:* ${nome1} vs ${nome2}\n\n`;

    while (hp1 > 0 && hp2 > 0 && turno < 20) { // Limite de turnos para evitar loop infinito
        log += `*--- TURNO ${turno} ---*\n`;

        // Ataque do Jogador 1
        const esquivou1 = stats2.evasao > 0 && Math.random() < stats2.evasao;
        let dano1 = esquivou1 ? 0 : Math.max(0, Math.floor(stats1.atkTotal * (0.8 + Math.random() * 0.4) - stats2.defTotal / 2));
        let isCrit1 = !esquivou1 && Math.random() < stats1.crit;
        if (isCrit1) dano1 = Math.floor(dano1 * 1.5);
        hp2 -= dano1;
        log += `${nome1} atacou ${nome2} causando *${dano1}* de dano${esquivou1 ? " 💨 (Esquiva!)" : ""}${isCrit1 ? " 💥 (Crítico!)" : ""}. (HP: ${Math.max(0, hp2)})\n`;

        if (hp2 <= 0) {
            vencedor = "A";
            log += `\n${nome2} foi derrotado!\n`;
            break;
        }

        // Ataque do Jogador 2
        const esquivou2 = stats1.evasao > 0 && Math.random() < stats1.evasao;
        let dano2 = esquivou2 ? 0 : Math.max(0, Math.floor(stats2.atkTotal * (0.8 + Math.random() * 0.4) - stats1.defTotal / 2));
        let isCrit2 = !esquivou2 && Math.random() < stats2.crit;
        if (isCrit2) dano2 = Math.floor(dano2 * 1.5);
        hp1 -= dano2;
        log += `${nome2} atacou ${nome1} causando *${dano2}* de dano${esquivou2 ? " 💨 (Esquiva!)" : ""}${isCrit2 ? " 💥 (Crítico!)" : ""}. (HP: ${Math.max(0, hp1)})\n`;

        if (hp1 <= 0) {
            vencedor = "B";
            log += `\n${nome1} foi derrotado!\n`;
            break;
        }

        turno++;
    }

    if (!vencedor) {
        log += "\nO duelo terminou em empate por limite de turnos!\n";
        // Se empatar, o jogador com mais HP restante vence
        if (hp1 > hp2) vencedor = "A";
        else if (hp2 > hp1) vencedor = "B";
        else vencedor = "Empate";
    }

    // Atualizar HP dos jogadores no DB (se for PvP, PvE é tratado no comando)
    p1.hp = Math.max(0, hp1);
    p2.hp = Math.max(0, hp2);

    return { log, vencedor };
}

module.exports = {
    verificarIntegridade,
    calcularStatus,
    engineBatalha,
    nomeVisual,
    rotuloLuta,
    renderizarBatalha,
    renderizarDungeon
};
