// A XP guardada é o resto do nível atual. Todos os ganhos passam aqui;
// gastar XP para subir não é cura, nem cria atributos fora dos cinco pontos por nível.
const inteiroNaoNegativo = n => Number.isSafeInteger(n) && n >= 0;

function limiteNivel(p) {
    const renascimentos = inteiroNaoNegativo(p.rebirth) ? p.rebirth : 0;
    return Math.min(Math.floor(Number.MAX_SAFE_INTEGER / 500), 50 + renascimentos * 100);
}

function bonusRebirthAcumulado(quantidade) {
    const n = inteiroNaoNegativo(quantidade) ? quantidade : 0;
    const iniciais = Math.min(5, n);
    return Math.min(Number.MAX_SAFE_INTEGER - 5, 10 * iniciais + 5 * iniciais * (iniciais - 1) / 2 + Math.max(0, n - 5) * 30);
}

function ganharXp(p, quantidade) {
    const ganho = typeof quantidade === 'number' ? Math.floor(quantidade) : NaN;
    const xpInicial = p.xp ?? 0;
    const pontos = p.pontos ?? 0;
    const nivel = p.nivel ?? 1;
    const nenhum = { niveis: 0, limiteAtingido: false, ganho: 0 };
    if (!inteiroNaoNegativo(ganho) || ganho === 0 || !Number.isFinite(xpInicial) || xpInicial < 0 || xpInicial > Number.MAX_SAFE_INTEGER ||
        !inteiroNaoNegativo(pontos) || !Number.isSafeInteger(nivel) || nivel < 1) return nenhum;

    // Soma aritmética dos limiares (nível × 500); procura binária evita milhões de
    // iterações mesmo quando uma recompensa administrativa é muito grande.
    const limite = limiteNivel(p);
    // Preserva frações de XP de saves antigos em vez de bloquear ganhos ou arredondar a ficha.
    const xpInteiro = Math.floor(xpInicial);
    const fracao = xpInicial - xpInteiro;
    const saldo = BigInt(xpInteiro) + BigInt(ganho);
    const custo = q => 250n * BigInt(q) * (2n * BigInt(nivel) + BigInt(q) - 1n);
    let baixo = 0, alto = Math.max(0, limite - nivel);
    while (baixo < alto) {
        const meio = baixo + Math.ceil((alto - baixo) / 2);
        if (custo(meio) <= saldo) baixo = meio;
        else alto = meio - 1;
    }

    const novoNivel = nivel + baixo;
    const resto = saldo - custo(baixo);
    const tetoResto = BigInt(novoNivel) * 500n - 1n;
    const limiteAtingido = novoNivel >= limite && resto > tetoResto;
    const xpFinal = limiteAtingido ? tetoResto : resto;
    p.nivel = novoNivel;
    p.xp = Number(xpFinal > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : xpFinal) + (limiteAtingido ? 0 : fracao);
    p.pontos = Math.min(Number.MAX_SAFE_INTEGER, pontos + baixo * 5);
    const aproveitado = xpFinal + custo(baixo) - BigInt(xpInteiro);
    return { niveis: baixo, limiteAtingido, ganho: Number(aproveitado > 0n ? aproveitado : 0n) };
}

module.exports = { ganharXp, limiteNivel, bonusRebirthAcumulado };
