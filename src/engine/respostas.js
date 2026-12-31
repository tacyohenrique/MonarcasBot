const comandos = ['perfil', 'classe', 'explorar', 'atacar', 'skills', 'fugir', 'usar', 'pocoes', 'inv', 'inventario', 'mochila', 'dungeon', 'torre', 'viajar', 'raid', 'rebirth', 'upar', 'pvp', 'banco', 'depositar', 'sacar', 'loja', 'apostar', 'menu', 'ping', 'ranking', 'guilda', 'curar', 'setnick', 'pix', 'equipar', 'treinar', 'minerar', 'pescar', 'forjar', 'alquimia', 'lenhar', 'coletar', 'quests', 'pet', 'ajuda'];
const exigemConta = new Set(['inv', 'inventario', 'mochila', 'dungeon', 'masmorra', 'torre', 'viajar', 'raid', 'boss', 'rebirth', 'renascer', 'upar', 'pvp', 'duelo', 'duelar', 'perfil', 'curar', 'skills', 'skill', 'grimorio', 'magias', 'atacar', 'fugir', 'usar', 'explorar', 'pocoes', 'pet', 'pets', 'equipar', 'treinar', 'aprender', 'minerar', 'pescar', 'forjar', 'alquimia', 'lenhar', 'coletar', 'quests', 'quest', 'missoes', 'missao', 'abrir', 'banco', 'depositar', 'sacar', 'apostar', 'cassino', 'pix', 'doar', 'vender', 'guilda', 'setnick']);

function distancia(a, b) {
    let anterior = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const linha = [i];
        for (let j = 1; j <= b.length; j++) {
            linha[j] = Math.min(anterior[j] + 1, linha[j - 1] + 1, anterior[j - 1] + Number(a[i - 1] !== b[j - 1]));
        }
        anterior = linha;
    }
    return anterior[b.length];
}

function respostaDesconhecido(comando, temConta) {
    if (!temConta && exigemConta.has(comando)) return 'Crie sua conta primeiro com .classe.';
    if (!comando || comando.length > 24) return 'Comando desconhecido. Use .menu para ver as opções.';
    const alternativas = comandos.map(nome => ({ nome, erros: distancia(comando, nome) }));
    alternativas.sort((a, b) => a.erros - b.erros);
    const melhor = alternativas[0];
    return melhor.erros > 0 && melhor.erros <= (melhor.nome.length < 5 ? 1 : 2)
        ? `Comando desconhecido. Você quis dizer .${melhor.nome}?${!temConta && exigemConta.has(melhor.nome) ? ' Crie sua conta primeiro com .classe.' : ''}`
        : 'Comando desconhecido. Use .menu para ver as opções.';
}

async function responderErro(sock, grupo, erro) {
    // Não registre o objeto de erro inteiro: clientes HTTP podem carregar URLs, tokens ou conteúdo.
    const seguro = valor => typeof valor === 'string' && /^[a-zA-Z0-9_]{1,48}$/.test(valor) ? valor : undefined;
    console.error('Falha ao processar comando:', { tipo: seguro(erro?.name) || 'Error', codigo: seguro(erro?.code) });
    if (grupo) await sock.sendMessage(grupo, { text: 'Algo deu errado. Tente novamente em instantes.' });
}

module.exports = { respostaDesconhecido, responderErro };
