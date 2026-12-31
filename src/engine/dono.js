// Identidade administrativa: nunca compara só dígitos entre domínios.
function normalizarJid(jid) {
    if (typeof jid !== 'string') return null;
    const match = jid.match(/^([0-9]+)(?::[0-9]+)?@(s\.whatsapp\.net|lid)$/);
    return match ? `${match[1]}@${match[2]}` : null;
}

function idsDono(config) {
    const principal = normalizarJid(config?.NUMERO_DONO);
    if (!principal || principal !== config.NUMERO_DONO) return [];
    const alternativo = config.LID_DONO ? normalizarJid(config.LID_DONO) : null;
    if (config.LID_DONO && (!principal.endsWith('@s.whatsapp.net') ||
        !alternativo || !alternativo.endsWith('@lid') || alternativo !== config.LID_DONO)) return [];
    return alternativo ? [principal, alternativo] : [principal];
}

function identificarRemetente(sock, mensagem, config) {
    const chave = mensagem?.key;
    if (!chave || typeof chave.remoteJid !== 'string') return { id: null, dono: false };
    const permitidos = idsDono(config);
    // fromMe identifica a sessão real, não necessariamente o dono configurado.
    const candidatos = chave.fromMe
        ? [sock?.user?.id, sock?.user?.lid].map(normalizarJid).filter(Boolean)
        : [normalizarJid(chave.participant || (chave.remoteJid.endsWith('@g.us') ? null : chave.remoteJid))].filter(Boolean);
    const dono = candidatos.some(id => permitidos.includes(id));
    return { id: dono ? permitidos[0] : candidatos[0] || null, dono };
}

function ehDonoDaMensagem(sock, mensagem, config) {
    return identificarRemetente(sock, mensagem, config).dono;
}

module.exports = { normalizarJid, idsDono, identificarRemetente, ehDonoDaMensagem };
