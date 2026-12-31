// Apenas ouro virtual. Resultado, recibo e saldo são gravados juntos, antes de qualquer envio.
const { createHash } = require('node:crypto');
const { lerJogadores, salvarJogadores } = require('./jogadores');
const LIMITE_RECIBOS = 128;
const saldoValido = n => Number.isSafeInteger(n) && n >= 0;

function renderizar({ jogo, escolha, valor, dados }) {
    if (jogo === 'moeda') {
        const lado = dados[0] === 1 ? 'cara' : 'coroa';
        return { ganhou: escolha === lado, texto: escolha === lado
            ? `🪙 Deu *${lado.toUpperCase()}*! Ganhou ${valor * 2}g! 🎉`
            : `🪙 Deu *${lado.toUpperCase()}*... Você perdeu.` };
    }
    if (jogo === 'corrida') {
        const vencedor = dados[0];
        const ganhou = Number(escolha) === vencedor;
        return { ganhou, texto: '🏇 *A LARGADA FOI DADA!*\n1️⃣ 🐺 Lobo Veloz\n2️⃣ 🦎 Lagarto Turbo\n3️⃣ 🐇 Coelho Doido\n\n' +
            `💨 E O VENCEDOR É... *CORREDOR ${vencedor}!*\n` + (ganhou ? `🏆 *JACKPOT!* Você triplicou sua aposta: +${valor * 3}g!` : `💩 Você apostou no ${escolha} e ele comeu poeira.`) };
    }
    const [a, b] = dados, soma = a + b;
    const resultado = soma === 7 ? 'casa' : soma < 7 ? 'baixo' : 'alto';
    const ganhou = escolha === resultado;
    const texto = `🎲 *RESULTADO FINAL*\n\n1º Dado: 🟥 *[ ${a} ]*\n2º Dado: ⬜ *[ ${b} ]*\n📊 SOMA: *${soma}*\n\n` +
        (ganhou ? `🎉 *VITÓRIA!* Deu ${resultado.toUpperCase()}!\n💰 Você ganhou ${valor * 2}g!` :
            soma === 7 ? '💸 *7 DA SORTE (DA CASA)*. O Goblin riu da sua cara.' : `❌ Deu ${resultado.toUpperCase()}. Você perdeu tudo.`);
    return { ganhou, texto };
}

function liquidarAposta(from, message, user, args, arquivo) {
    const id = message?.key?.id;
    const instante = Number(message?.messageTimestamp);
    if (typeof id !== 'string' || !id.trim() || !Number.isSafeInteger(instante) || instante <= 0 || instante > Date.now() / 1000 + 300) {
        return { texto: '⚠️ Não foi possível identificar a mensagem. Nenhuma aposta registrada.' };
    }
    // O ledger pertence ao jogador; o ID do transporte é escopado ao chat.
    const chave = createHash('sha256').update(JSON.stringify([from, id])).digest('base64url');
    const db = lerJogadores(arquivo);
    const p = db[user];
    if (!p) return { texto: '❌ Crie sua conta com .classe antes de apostar.' };
    const ledger = p.apostasLiquidadas ?? { ate: 0, recibos: [] };
    const anterior = ledger.recibos.find(r => r.id === chave);
    if (anterior) return { texto: renderizar(anterior).texto, pendente: ledger.pendentes?.find(r => r.id === chave), existente: true };
    if ((ledger.pendentes?.length ?? 0) >= LIMITE_RECIBOS) return { texto: '⚠️ Há resultados aguardando entrega. Tente novamente em instantes.' };
    // Uma mensagem já expulsa do histórico não pode se tornar uma aposta nova.
    if (instante <= ledger.ate) return { texto: '⚠️ Mensagem antiga. Nenhuma nova aposta registrada.' };
    const jogo = args[0]?.toLowerCase(), valor = Number(args[1]), escolha = args[2]?.toLowerCase();
    const permitidos = { moeda: ['cara','coroa'], dados: ['alto','baixo'], corrida: ['1','2','3'] };
    if (!Object.hasOwn(permitidos, jogo)) return { texto: '❌ Jogo inválido. Escolha moeda, dados ou corrida.' };
    if (!Number.isSafeInteger(valor) || valor < 50) return { texto: '⚠️ Informe uma aposta inteira. A aposta mínima é 50 Ouro.' };
    if (!permitidos[jogo].includes(escolha)) return { texto: '⚠️ Escolha: ' + permitidos[jogo].join(' ou ') + '.' };
    if (!saldoValido(p.moedas)) return { texto: '❌ Saldo inválido.' };
    if (p.moedas < valor) return { texto: `❌ Você só tem ${p.moedas}g.` };
    const premio = valor * (jogo === 'corrida' ? 3 : 2);
    if (!saldoValido(premio) || !saldoValido(p.moedas - valor + premio)) return { texto: '❌ Aposta acima do limite seguro.' };
    const rolar = lados => Math.floor(Math.random() * lados) + 1;
    const dados = jogo === 'dados' ? [rolar(6), rolar(6)] : [rolar(jogo === 'moeda' ? 2 : 3)];
    const recibo = { id: chave, instante, jogo, valor, escolha, dados };
    const { ganhou, texto } = renderizar(recibo);
    p.moedas = p.moedas - valor + (ganhou ? premio : 0);
    ledger.recibos.push(recibo);
    if (ledger.recibos.length > LIMITE_RECIBOS) {
        ledger.recibos.sort((a,b) => a.instante - b.instante);
        ledger.ate = Math.max(ledger.ate, ledger.recibos.shift().instante);
    }
    p.apostasLiquidadas = ledger;
    ledger.pendentes ??= [];
    ledger.pendentes.push({ id: chave, from, texto });
    salvarJogadores(arquivo, db);
    return { texto, primeiroDado: jogo === 'dados' ? dados[0] : undefined, pendente: ledger.pendentes.at(-1) };
}

function concluirAviso(arquivo, user, id) {
    const db = lerJogadores(arquivo), p = db[user];
    if (!p?.apostasLiquidadas?.pendentes) return;
    p.apostasLiquidadas.pendentes = p.apostasLiquidadas.pendentes.filter(r => r.id !== id);
    salvarJogadores(arquivo, db);
}

module.exports = { liquidarAposta, concluirAviso };
