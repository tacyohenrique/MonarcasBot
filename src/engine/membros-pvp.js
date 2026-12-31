const { normalizarJid } = require('./dono');
// Somente a associação devolvida pelo próprio grupo é confiável. Um ID repetido
// em duas linhas torna ambas ambíguas; não usar o número de um @lid como telefone.
async function membrosPvP(sock, grupo) {
    if (typeof grupo !== 'string' || !grupo.endsWith('@g.us')) return [];
    try {
        const meta = await sock.groupMetadata(grupo);
        if (meta?.id !== grupo || !Array.isArray(meta.participants)) return [];
        const listas = meta.participants.map(p => [...new Set([p.id,p.lid,p.phoneNumber].map(normalizarJid).filter(Boolean))]);
        const frequencias = new Map();
        for (const lista of listas) for (const id of lista) frequencias.set(id,(frequencias.get(id)||0)+1);
        return listas.filter(lista => lista.length && lista.every(id => frequencias.get(id) === 1));
    } catch { return []; }
}
const linhaMembro = (membros, id) => membros.find(lista => lista.includes(normalizarJid(id)));
module.exports = { membrosPvP, linhaMembro };
