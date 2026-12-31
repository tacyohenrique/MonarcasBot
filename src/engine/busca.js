// Uma regra para códigos e nomes apresentados ao jogador; não altera o texto salvo.
function normalizarBusca(valor) {
    return String(valor ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, '_');
}

function buscarItem(tabela, texto) {
    const chave = normalizarBusca(texto);
    if (!chave || !tabela) return null;
    const entradas = Object.entries(tabela);
    const porCodigo = entradas.filter(([id]) => normalizarBusca(id) === chave);
    if (porCodigo.length === 1) return porCodigo[0][0];
    if (porCodigo.length > 1) return null;
    const porNome = entradas.filter(([, dados]) => dados && typeof dados === 'object' &&
        [dados.nome, ...(Array.isArray(dados.aliases) ? dados.aliases : [])].some(nome => normalizarBusca(nome) === chave));
    return porNome.length === 1 ? porNome[0][0] : null;
}

// Primeiro reconhece o nome completo (inclusive nomes com números, como XP 3x).
// Somente depois interpreta o último token como quantidade.
function buscarItemQuantidade(tabela, args) {
    const completo = args.join(' ');
    const idCompleto = buscarItem(tabela, completo);
    if (idCompleto) return { id: idCompleto, quantidade: undefined };
    if (args.length > 1) {
        const id = buscarItem(tabela, args.slice(0, -1).join(' '));
        if (id) return { id, quantidade: args.at(-1) };
    }
    return { id: null, quantidade: undefined };
}

function lerQuantidade(valor, disponivel, aceitarPartes = false) {
    if (valor === undefined) return 1;
    const texto = normalizarBusca(valor);
    if (aceitarPartes && Number.isSafeInteger(disponivel) && disponivel >= 0) {
        if (texto === 'tudo') return disponivel;
        if (texto === 'metade') return Math.floor(disponivel / 2);
    }
    const qtd = Number(valor);
    return Number.isSafeInteger(qtd) && qtd > 0 ? qtd : NaN;
}

module.exports = { normalizarBusca, buscarItem, buscarItemQuantidade, lerQuantidade };
