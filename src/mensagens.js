// Em grupo com mensagens temporárias, o texto chega dentro de ephemeralMessage.
// A mídia de "ver uma vez" continua embrulhada, porque o bot não pode abrir.
function desembrulhar(message) {
    let conteudo = message;
    while (conteudo?.ephemeralMessage?.message) {
        conteudo = conteudo.ephemeralMessage.message;
    }
    return conteudo;
}

// O WhatsApp manda a hora em segundos, como número ou como objeto Long.
function ehAntiga(msg, conectadoEm) {
    const enviadaEm = Number(msg.messageTimestamp);
    return enviadaEm > 0 && enviadaEm < Math.floor(conectadoEm / 1000);
}

// Uma mensagem por vez, porque os comandos leem e gravam o mesmo arquivo.
async function tratarLote(mensagens, conectadoEm, tratar) {
    if (!Array.isArray(mensagens)) return;
    for (const msg of mensagens) {
        if (!msg?.key || ehAntiga(msg, conectadoEm)) continue;
        msg.message = desembrulhar(msg.message);
        await tratar(msg);
    }
}

module.exports = { desembrulhar, ehAntiga, tratarLote };
