const { extrairSelecaoMenu } = require("./menu");

// Processa apenas eventos ao vivo, sem normalizadores que abram mídia de visualização única.
function restrita(message) {
    return Boolean(message.viewOnceMessage || message.viewOnceMessageV2 ||
        message.viewOnceMessageV2Extension || message.imageMessage?.viewOnce ||
        message.videoMessage?.viewOnce || message.audioMessage?.viewOnce ||
        message.documentWithCaptionMessage || message.editedMessage || message.associatedChildMessage ||
        message.groupStatusMessage || message.groupStatusMessageV2 || message.groupStatusMentionMessage ||
            message.pollCreationOptionImageMessage || message.audioStickerMessage);
}

function desembrulharEfemera(message) {
    for (let depth = 0; depth <= 8; depth++) {
        if (!message || typeof message !== 'object' || restrita(message) || message.protocolMessage) return null;
        if (!message.ephemeralMessage) return message;
        message = message.ephemeralMessage.message;
    }
    return null; // Envelope cíclico ou excessivamente aninhado
}

function prepararMensagem(raw, inicio) {
    const jid = raw?.key?.remoteJid;
    if (typeof jid !== 'string' || !jid || jid === 'status@broadcast') return null;
    const originalTime = raw.messageTimestamp;
    const timestamp = typeof originalTime === 'object' && originalTime !== null &&
        typeof originalTime.toNumber === 'function' ? originalTime.toNumber() : Number(originalTime);
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp < inicio) return null;
    let message = desembrulharEfemera(raw.message);
    if (!message) return null;
    for (const tipo of ['extendedTextMessage', 'imageMessage', 'videoMessage', 'interactiveResponseMessage', 'buttonsResponseMessage']) {
        const content = message[tipo];
        const context = content?.contextInfo;
        if (!context?.quotedMessage) continue;
        const quoted = desembrulharEfemera(context.quotedMessage);
        if (!quoted) return null;
        if (quoted !== context.quotedMessage) {
            message = { ...message, [tipo]: { ...content, contextInfo: { ...context, quotedMessage: quoted } } };
        }
    }
    return { ...raw, message };
}

// A fila é compartilhada entre conexões para que uma escrita anterior que está
// aguardando I/O não seja sobrescrita por outro comando após uma reconexão.
function criarFilaMensagens(limite = 128) {
    let tail = Promise.resolve();
    let pendentes = 0;
    return function enfileirar(work) {
        if (pendentes >= limite) return null;
        pendentes++;
        const result = tail.then(work).finally(() => { pendentes--; });
        tail = result.catch(() => {});
        return result;
    };
}

function corpoComando(message) {
    if (message.conversation) return message.conversation;
    if (message.extendedTextMessage?.text) return message.extendedTextMessage.text;
    if (message.imageMessage) return message.imageMessage.caption || '';
    if (message.videoMessage) return message.videoMessage.caption || '';
    return extrairSelecaoMenu(message);
}

function interpretarComando(text) {
    if (typeof text !== 'string' || !text.startsWith('.')) return null;
    const args = text.slice(1).trim().split(/ +/);
    const command = args.shift().toLowerCase().replace(/^\./, '');
    return { command, args };
}

function mensagemComando(message) { return Boolean(interpretarComando(corpoComando(message))); }

// A mesma fila acompanha o bot entre sockets. IDs iniciados permanecem consumidos
// mesmo se o processamento falhar após um efeito. Reservas ainda na fila podem
// ser liberadas no encerramento da sessão, sem perder uma reentrega ao novo socket.
const dedupPorFila = new WeakMap();

function criarFluxoMensagens({ fila = criarFilaMensagens(), processar, aoErro = async () => {},
    aoSobrecarga = async () => {}, antesDaFila = () => null, agora = Date.now }) {
    if (!dedupPorFila.has(fila)) dedupPorFila.set(fila, { iniciadas: new Set(), reservas: new Map() });
    const { iniciadas, reservas } = dedupPorFila.get(fila);
    let sessao = null;
    return {
        abriu() { if (!sessao) sessao = { inicio: Math.floor(agora() / 1000) }; },
        fechou() {
            if (!sessao) return;
            for (const [id, dona] of reservas) {
                if (dona === sessao) reservas.delete(id);
            }
            sessao = null;
        },
        async receber(evento) {
            const atual = sessao;
            if (!atual || evento?.type !== 'notify' || !Array.isArray(evento.messages)) return;
            const trabalhos = [];
            const recusadas = new Map();
            for (const raw of evento.messages) {
                let msg;
                try { msg = prepararMensagem(raw, atual.inicio); } catch { continue; }
                if (!msg || !mensagemComando(msg.message)) continue;
                const remetente = [msg.key.remoteJid, msg.key.participant || '', Boolean(msg.key.fromMe)];
                const id = typeof msg.key.id === 'string' && msg.key.id
                    ? JSON.stringify([...remetente, msg.key.id]) : null;
                if (id && (iniciadas.has(id) || reservas.has(id))) continue;
                // A única ação fora da fila na aplicação é retirar o consentimento do
                // próprio autor. O normalizador e a deduplicação ainda valem.
                const imediato = antesDaFila(msg);
                if (imediato) {
                    if (id) {
                        iniciadas.add(id);
                        if (iniciadas.size > 2048) iniciadas.delete(iniciadas.values().next().value);
                    }
                    trabalhos.push(Promise.resolve(imediato).catch(erro => aoErro(msg, erro)).catch(() => {}));
                    continue;
                }
                const trabalho = fila(async () => {
                    if (sessao !== atual) return;
                    if (id) {
                        reservas.delete(id);
                        iniciadas.add(id);
                        if (iniciadas.size > 2048) iniciadas.delete(iniciadas.values().next().value);
                    }
                    try { await processar(msg); }
                    catch (erro) { try { await aoErro(msg, erro); } catch { /* continua o lote */ } }
                });
                if (trabalho) {
                    trabalhos.push(trabalho);
                    if (id) reservas.set(id, atual);
                }
                else {
                    // A permissão é avaliada por autor; um recusado bloqueado não
                    // deve suprimir o aviso a outro autor permitido no mesmo grupo.
                    const chave = JSON.stringify(remetente);
                    const anterior = recusadas.get(chave);
                    recusadas.set(chave, { mensagem: anterior?.mensagem || msg, quantidade: (anterior?.quantidade || 0) + 1 });
                }
            }
            // EventEmitter não espera a resposta do consumidor. Com a fila cheia,
            // recuse explicitamente em vez de manter memória indefinidamente.
            for (const { mensagem, quantidade } of recusadas.values()) {
                try { await aoSobrecarga(mensagem, quantidade); } catch { /* fila continua */ }
            }
            await Promise.all(trabalhos);
        }
    };
}

module.exports = { corpoComando, interpretarComando, desembrulharEfemera, prepararMensagem, criarFilaMensagens, criarFluxoMensagens };
