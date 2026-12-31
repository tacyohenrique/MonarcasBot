const { normalizarJid } = require('./dono');
const { lerJogadores, salvarJogadores } = require('./jogadores');
const { calcularStatus, nomeVisual } = require('./sistemas');

const NEGADO = 'Perfil indisponível para esta consulta.';
const inteiroVisual = valor => Number.isFinite(valor) ? Math.max(0, Math.trunc(valor)) : 0;
const texto = valor => nomeVisual(valor).replace(/[*~`]/g, '').slice(0, 80);
const nomeBusca = valor => String(valor || '').normalize('NFC').trim().toLocaleLowerCase('pt-BR');
const parVerificado = ids => Array.isArray(ids) && ids.length === 2 && ids.some(id => id.endsWith('@lid')) && ids.some(id => id.endsWith('@s.whatsapp.net'));
const pertence = (ids, jid) => Array.isArray(ids) && ids.includes(jid);
const enviarTexto = (sock, jid, valor) => sock.sendMessage(jid, { text: valor });

function membros(meta, grupo) {
    if (meta?.id !== grupo || !Array.isArray(meta.participants)) return [];
    const linhas = meta.participants.map(p => [...new Set([p.id, p.lid, p.phoneNumber].map(normalizarJid).filter(Boolean))]);
    // Nunca atribua um alias que o transporte associa simultaneamente a duas pessoas.
    const todos = linhas.flat();
    return new Set(todos).size === todos.length ? linhas : [];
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

// Registro curto para cancelar consultas/autorizações em voo. Se o anel girar
// inteiro, uma operação antiga falha fechada; uma nova autorização continua possível.
const tickets = new WeakMap(), retiradas = [];
let sequencia = 0;
function anulada(ticket, ids, grupo) {
    if (ticket < sequencia - retiradas.length) return true;
    return retiradas.some(r => r.seq > ticket && (!r.grupo || r.grupo === grupo) && ids.includes(r.user));
}

function entradaPrivacidade(sock, msg, user, arquivo) {
    const conteudo = msg.message;
    const body = conteudo.conversation || conteudo.extendedTextMessage?.text || conteudo.imageMessage?.caption || conteudo.videoMessage?.caption;
    if (typeof body !== 'string') return null;
    if (/^\.perfil(?: |$)/i.test(body.trim())) tickets.set(msg, sequencia);
    if (!/^\.perfil +revogar$/i.test(body.trim())) return null;
    return receberRevogacao(sock, msg.key.remoteJid, user, body, arquivo);
}

// Exceção estrita antes dos filtros de grupo/manutenção e do limitador de frequência.
// Não consulta outra ficha, não ativa o bot no grupo e só confirma no privado do autor.
async function receberRevogacao(sock, from, user, body, arquivo) {
    if (typeof body !== 'string' || !/^\.perfil +revogar$/i.test(body.trim())) return false;
    const privado = normalizarJid(user);
    const grupo = from.endsWith('@g.us') ? from : null;
    if (!privado || (!grupo && normalizarJid(from) !== privado)) return true;
    retiradas.push({ seq: ++sequencia, user: privado, grupo });
    if (retiradas.length > 2048) retiradas.shift();
    const db = lerJogadores(arquivo);
    if (revogar(db, privado, grupo)) salvarJogadores(arquivo, db);
    // O commit acima é síncrono. Uma DM pendurada não segura a fila nem a revogação.
    void Promise.resolve().then(() => enviarTexto(sock, privado, grupo ? 'Compartilhamento revogado neste grupo.' : 'Compartilhamento revogado em todos os grupos.')).catch(() => {});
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
    const ticket = tickets.get(msg) ?? sequencia;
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
        if (!parVerificado(ids)) return responder('Não foi possível confirmar os dois identificadores da sua conta. O perfil continua privado.');
        if (anulada(ticket, ids, grupo)) return responder(NEGADO);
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
        .filter(([id, ids]) => normalizarJid(id) === id && parVerificado(ids) && pertence(ids, id) && participantes.some(m => ids.every(v => m.includes(v)))
            && atual[id]?.classe && atual[id]?.nome);
    let encontrados;
    if (idMencao) {
        encontrados = autorizados.filter(([id, ids]) => pertence(ids, idMencao)
            && participantes.some(m => m.includes(id) && m.includes(idMencao)));
    } else {
        const exatos = autorizados.filter(([id]) => nomeBusca(atual[id].nome) === termo);
        encontrados = exatos.length ? exatos : autorizados.filter(([id]) => nomeBusca(atual[id].nome).includes(termo));
    }
    if (encontrados.length !== 1 || anulada(ticket, encontrados[0][1], grupo)) return responder(NEGADO);
    // Publicação de terceiros nunca contém saldo, atributos detalhados, XP nem foto.
    return responder(resumo(atual[encontrados[0][0]]));
}

module.exports = { perfilPrivado, receberRevogacao, entradaPrivacidade };
