const comandos = ['perfil', 'classe', 'explorar', 'atacar', 'skills', 'fugir', 'usar', 'pocoes', 'inv', 'inventario', 'dungeon', 'torre', 'viajar', 'raid', 'rebirth', 'upar', 'pvp', 'banco', 'depositar', 'sacar', 'loja', 'apostar', 'menu', 'ping', 'ranking', 'guilda', 'curar', 'setnick', 'pix'];
const exigemConta = new Set(['inv', 'inventario', 'dungeon', 'torre', 'viajar', 'raid', 'rebirth', 'upar', 'pvp', 'perfil', 'curar', 'skills', 'skill', 'atacar', 'fugir', 'usar', 'explorar']);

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
        ? `Comando desconhecido. Você quis dizer .${melhor.nome}?`
        : 'Comando desconhecido. Use .menu para ver as opções.';
}

async function responderErro(sock, grupo, erro) {
    console.error('Falha ao processar comando:', erro);
    if (grupo) await sock.sendMessage(grupo, { text: 'Algo deu errado. Tente novamente em instantes.' });
}

module.exports = { respostaDesconhecido, responderErro };
