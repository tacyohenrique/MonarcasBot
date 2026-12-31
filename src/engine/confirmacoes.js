const pendentes = new Map();
const PRAZO = 90_000;
function pedirConfirmacao(chave, dados) {
    const agora = Date.now();
    for (const [id, item] of pendentes) if (item.ate <= agora) pendentes.delete(id);
    pendentes.delete(chave);
    pendentes.set(chave, { dados, ate: agora + PRAZO });
    while (pendentes.size > 1000) pendentes.delete(pendentes.keys().next().value);
}
function consumirConfirmacao(chave) {
    const item = pendentes.get(chave);
    pendentes.delete(chave);
    return item && item.ate > Date.now() ? item.dados : null;
}
module.exports = { pedirConfirmacao, consumirConfirmacao };
