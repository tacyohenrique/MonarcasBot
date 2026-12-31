const { normalizarJid } = require('./dono');
const { lerJogadores, salvarJogadores } = require('./jogadores');
const { calcularStatus, nomeVisual } = require('./sistemas');

const NEGADO = 'Perfil indisponível para esta consulta.';
const inteiroVisual = valor => Number.isFinite(valor) ? Math.max(0, Math.trunc(valor)) : 0;
const texto = valor => nomeVisual(valor).replace(/[*~`]/g, '').slice(0, 80);
const nomeBusca = valor => String(valor || '').normalize('NFC').trim().toLocaleLowerCase('pt-BR');
const pertence = (ids, jid) => Array.isArray(ids) && ids.includes(jid);
const enviarTexto = (sock, jid, valor) => sock.sendMessage(jid, { text: valor });

function membros(meta, grupo) {
    if (meta?.id !== grupo || !Array.isArray(meta.participants)) return [];
    return meta.participants.map(p => [p.id, p.lid, p.phoneNumber].map(normalizarJid).filter(Boolean));
}

// A lista de aliases só vem dos metadados do próprio grupo, nunca de menção, nome ou sufixo.
async function membrosAtuais(sock, grupo) {
    try { return membros(await sock.groupMetadata(grupo), grupo); }
    catch { return []; }
}

function revogar(db, user, grupo) {
    const grupos = db._VARS_?.perfisCompartilhados;
    if (!grupos) return false;
    let alterado = false;
    for (const [chat, porJogador] of Object.entries(grupos)) {
        if (grupo && chat !== grupo) continue;
        for (const [jid, ids] of Object.entries(porJogador)) {
            if (jid === user || pertence(ids, user)) { delete porJogador[jid]; alterado = true; }
        }
        if (!Object.keys(porJogador).length) delete grupos[chat];
    }
    return alterado;
}

// Exceção estrita antes dos filtros de grupo/manutenção e do limitador de frequência.
// Não consulta outra ficha, não ativa o bot no grupo e só confirma no privado do autor.
async function receberRevogacao(sock, from, user, body, arquivo) {
    if (typeof body !== 'string' || !/^\.perfil +revogar$/i.test(body.trim())) return false;
    const privado = normalizarJid(user);
    const grupo = from.endsWith('@g.us') ? from : null;
    if (!privado || (!grupo && normalizarJid(from) !== privado)) return true;
    const db = lerJogadores(arquivo);
    if (revogar(db, privado, grupo)) salvarJogadores(arquivo, db);
    try { await enviarTexto(sock, privado, grupo ? 'Compartilhamento revogado neste grupo.' : 'Compartilhamento revogado em todos os grupos.'); }
    catch { /* Não publique a confirmação no grupo se a entrega privada falhar. */ }
    return true;
}

function resumo(p) {
    return 'Personagem: ' + texto(p.nome) + ' | Classe: ' + texto(p.classe) + ' | Nível: ' + inteiroVisual(p.nivel);
}

function ficha(p) {
    const s = calcularStatus({ ...p }, null);
    const xp = inteiroVisual(p.xp), nivel = inteiroVisual(p.nivel), maxXp = nivel * 500;
    const titulo = ['Viajante','Lendário','Semideus','Deus','Deus Supremo'][inteiroVisual(p.rebirth)] || 'Entidade Cósmica';
    return { nivel, xp, maxXp, descricao: [
        resumo(p), 'Título: ' + titulo + ' | Pontos para upar: ' + inteiroVisual(p.pontos),
        'XP: ' + xp + '/' + maxXp,
        'HP: ' + inteiroVisual(p.hp) + '/' + s.maxHp + ' | MP: ' + inteiroVisual(p.mp) + '/' + s.maxMp,
        'Ouro: ' + inteiroVisual(p.moedas) + ' | Local: ' + texto(p.local || 'floresta') + ' | Guilda: ' + texto(p.guilda || 'sem guilda'),
        'STR: ' + inteiroVisual(p.str) + ' | VIT: ' + inteiroVisual(p.vit) + ' | DEX: ' + inteiroVisual(p.dex) + ' | INT: ' + inteiroVisual(p.int),
        'Ataque: ' + s.atkTotal + ' | Defesa: ' + s.defTotal
    ].join('\n') };
}

async function imagemLocal({ nivel, xp, maxXp }) {
    // Só números e formas geométricas entram no SVG. Sem recursos externos nem foto de WhatsApp.
    const w = Math.round(270 * Math.min(1, xp / Math.max(1, maxXp)));
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="150">'
        + '<rect width="480" height="150" rx="16" fill="#211b32"/><circle cx="68" cy="75" r="44" fill="#433051"/>'
        + '<path d="M40 61l14 12 14-25 14 25 14-12-8 32H48z" fill="#ffd277"/>'
        + '<g font-family="sans-serif" fill="#fff"><text x="132" y="51" font-size="24">MONARCAS RPG</text>'
        + '<text x="132" y="77" font-size="17">Nível ' + nivel + '  ·  XP ' + xp + '/' + maxXp + '</text></g>'
        + '<rect x="132" y="97" width="270" height="11" rx="4" fill="#59475d"/><rect x="132" y="97" width="' + w + '" height="11" rx="4" fill="#ffd277"/></svg>';
    return require('sharp')(Buffer.from(svg)).png().toBuffer();
}

async function perfilPrivado(sock, from, msg, db, user, args, arquivo) {
    const grupo = from.endsWith('@g.us') ? from : null;
    const privado = normalizarJid(user);
    if (!privado || (!grupo && normalizarJid(from) !== privado)) return true;
    const info = msg.message?.extendedTextMessage?.contextInfo || msg.message?.imageMessage?.contextInfo || msg.message?.videoMessage?.contextInfo;
    const mencoes = info?.mentionedJid || [];
    const termo = nomeBusca(args.join(' '));
    const responder = async valor => { await enviarTexto(sock, privado, valor); return true; };
    if (!mencoes.length && termo === 'revogar') {
        return receberRevogacao(sock, from, privado, '.perfil revogar', arquivo);
    }
    if (!Object.hasOwn(db, privado) || !db[privado]?.classe || !db[privado]?.nome) {
        return responder('Crie ou complete sua conta com .classe.');
    }
    if (!mencoes.length && termo === 'compartilhar') {
        if (!grupo) return responder('Use .perfil compartilhar no grupo desejado. Apenas apelido, classe e nível serão compartilhados.');
        const membros = await membrosAtuais(sock, grupo);
        const ids = membros.find(lista => lista.includes(privado));
        if (!ids) return responder(NEGADO);
        const atual = lerJogadores(arquivo);
        if (!atual[privado]?.classe || !atual[privado]?.nome) return responder(NEGADO);
        const grupos = (atual._VARS_ ??= {}).perfisCompartilhados ??= {};
        (grupos[grupo] ??= {})[privado] = [...new Set(ids)];
        salvarJogadores(arquivo, atual);
        return responder('Só apelido, classe e nível podem ser consultados por participantes deste grupo. Use .perfil revogar para desfazer.');
    }

    const idMencao = mencoes.length === 1 && normalizarJid(mencoes[0]);
    if ((!termo && !mencoes.length) || idMencao === privado) {
        const dados = ficha(db[privado]);
        try { await sock.sendMessage(privado, { image: await imagemLocal(dados), caption: dados.descricao }); }
        catch { return responder(dados.descricao); }
        return true;
    }
    if (!grupo || mencoes.length > 1 || (mencoes.length && !idMencao)) return responder(NEGADO);
    if (!Object.keys(db._VARS_?.perfisCompartilhados?.[grupo] || {}).length) return responder(NEGADO);
    const participantes = await membrosAtuais(sock, grupo);
    if (!participantes.some(ids => ids.includes(privado))) return responder(NEGADO);
    // Releia após a operação assíncrona: uma revogação já gravada vence o snapshot antigo.
    const atual = lerJogadores(arquivo);
    const autorizados = Object.entries(atual._VARS_?.perfisCompartilhados?.[grupo] || {})
        .filter(([id, ids]) => normalizarJid(id) === id && pertence(ids, id) && participantes.some(m => m.includes(id))
            && atual[id]?.classe && atual[id]?.nome);
    let encontrados;
    if (idMencao) {
        encontrados = autorizados.filter(([id, ids]) => pertence(ids, idMencao)
            && participantes.some(m => m.includes(id) && m.includes(idMencao)));
    } else {
        const exatos = autorizados.filter(([id]) => nomeBusca(atual[id].nome) === termo);
        encontrados = exatos.length ? exatos : autorizados.filter(([id]) => nomeBusca(atual[id].nome).includes(termo));
    }
    if (encontrados.length !== 1) return responder(NEGADO);
    // Publicação de terceiros nunca contém saldo, atributos detalhados, XP nem foto.
    return responder(resumo(atual[encontrados[0][0]]));
}

module.exports = { perfilPrivado, receberRevogacao };
