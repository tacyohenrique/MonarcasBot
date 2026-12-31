// 📂 src/comandos/economia.js
const { lerJogadores, salvarJogadores } = require('../engine/jogadores');
const { ITENS, POCOES, PETS_DATA, PRECOS } = require('../dados/constantes');
const { buscarItem, buscarItemQuantidade, normalizarBusca, lerQuantidade } = require('../engine/busca');
const { calcularStatus } = require('../engine/sistemas');

const OVOS = {
    ovo_comum: { ...PETS_DATA.ovo_comum, aliases: ['comum'] },
    ovo_raro: { ...PETS_DATA.ovo_raro, aliases: ['raro'] }
};
const VENDAVEIS = Object.fromEntries(Object.keys(PRECOS).map(id =>
    [id, { nome: id.replace(/_/g, ' '), aliases: id === 'peixe_raro' ? ['Peixe Dourado'] : [] }]));
const CONFIRMACAO_MS = 2 * 60 * 1000;
const saldoValido = n => Number.isSafeInteger(n) && n >= 0;

function planoVenda(p, modo) {
    const itens = [];
    let total = 0;
    for (const id of Object.keys(PRECOS).sort()) {
        const estoque = p.materiais?.[id];
        if (!saldoValido(estoque)) continue;
        const qtd = modo === 'metade' ? Math.floor(estoque / 2) : estoque;
        if (!qtd) continue;
        const valor = qtd * PRECOS[id];
        if (!saldoValido(valor) || !saldoValido(total + valor)) return null;
        total += valor;
        itens.push({ id, qtd, valor });
    }
    return { modo, itens, total };
}


async function comandosEconomia(sock, from, message, db, user, command, args, playersPath) {
    let p = db[user];
    
    // 🏪 --- LOJA GERAL E ANIMAIS ---
    if (command === 'loja') {
        if (!args[0]) {
            let menu = `🏪 *LOJA DO MERCADOR*\n\n`;
            menu += `🥚 *.loja comum* (1000g) - _Ovo: Lobo ou Slime_\n`;
            menu += `🌟 *.loja raro* (5000g) - _Ovo: Golem ou Fênix_\n\n`;
            menu += `🧪 *POÇÕES E ELIXIRES*\n`;
            
            for (let k in POCOES) {
                if (POCOES[k].custo && !POCOES[k].req) {
                    menu += `🔹 *.loja ${k}* (${POCOES[k].custo}g)\n   _${POCOES[k].nome} - ${POCOES[k].desc}_\n\n`;
                }
            }
            menu += `👉 Ex: *.loja pocao_forca*`;
            return sock.sendMessage(from, { text: menu });
        }

        if (!p) return sock.sendMessage(from, { text: "❌ Crie sua conta com .classe antes de comprar." });
        if (p.combate) {
            return sock.sendMessage(from, { text: "❌ Você não pode acessar a loja enquanto está em combate! Termine a luta ou fuja primeiro." });
        }

        const confirmar = normalizarBusca(args.at(-1)) === 'confirmar';
        const compraArgs = confirmar ? args.slice(0, -1) : args;
        const { id: tipo, quantidade } = buscarItemQuantidade(POCOES, compraArgs);

        // Compra de poções: o nome completo, código ou acentos são equivalentes.
        if (tipo && POCOES[tipo].custo && !POCOES[tipo].req && !confirmar) {
            const qtd = lerQuantidade(quantidade);
            if (!Number.isSafeInteger(qtd) || qtd < 1) return sock.sendMessage(from, { text: "❌ Informe uma quantidade inteira maior que zero." });
            const pocao = POCOES[tipo];
            const custoTotal = pocao.custo * qtd;
            const estoque = p.materiais?.[tipo] ?? 0;
            if (!saldoValido(custoTotal) || !saldoValido(estoque) || !saldoValido(estoque + qtd) || !saldoValido(p.moedas)) return sock.sendMessage(from, { text: "❌ Quantidade ou saldo acima do limite seguro." });
            if (p.moedas < custoTotal) return sock.sendMessage(from, { text: `❌ Você precisa de ${custoTotal} Ouro para comprar ${qtd}x ${pocao.nome}.` });

            p.moedas -= custoTotal;
            p.materiais ??= {};
            p.materiais[tipo] = estoque + qtd;
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: `🎉 Você comprou ${qtd}x *${pocao.nome}* por ${custoTotal}g!\n👉 Guardada na mochila. Use com \`.usar ${tipo}\`.` });
        }

        if (normalizarBusca(compraArgs.join(' ')) === 'xp') {
            return sock.sendMessage(from, { text: "⚠️ Use o comando certo agora: *.loja pocao_xp*" });
        }

        const ovoKey = buscarItem(OVOS, compraArgs.join(' '));
        if (!ovoKey) return sock.sendMessage(from, { text: "❌ Item inválido. Veja o menu em .loja" });
        const ovo = OVOS[ovoKey];
        if (!saldoValido(p.moedas) || p.moedas < ovo.custo) return sock.sendMessage(from, { text: `❌ Você precisa de ${ovo.custo} Ouro.` });

        // Um segundo pet substitui o atual somente depois de uma prévia explícita,
        // vinculada ao ovo e ao pet que será substituído.
        if (p.pet) {
            const pendente = p.petCompraPendente;
            if (!confirmar || !pendente || pendente.ovo !== ovoKey || pendente.pet !== p.pet || !Number.isSafeInteger(pendente.expiraEm) || pendente.expiraEm < Date.now()) {
                p.petCompraPendente = { ovo: ovoKey, pet: p.pet, expiraEm: Date.now() + CONFIRMACAO_MS };
                salvarJogadores(playersPath, db);
                return sock.sendMessage(from, { text: `🐾 Você já tem ${PETS_DATA[p.pet]?.nome || p.pet}. Comprar ${ovo.nome} por ${ovo.custo}g substituirá o pet atual (não será guardado). Nada foi cobrado. Confirme em 2 minutos: *.loja ${ovoKey} confirmar*` });
            }
        }
        delete p.petCompraPendente;
        p.moedas -= ovo.custo;

        // Preserva a distribuição que a loja já praticava.
        const chaves = Object.keys(ovo.chance);
        const sorteado = chaves[Math.floor(Math.random() * chaves.length)];
        const petNovo = PETS_DATA[sorteado];
        p.pet = sorteado;
        const status = calcularStatus(p);
        if (Number.isFinite(p.hp)) p.hp = Math.min(p.hp, status.maxHp);
        if (Number.isFinite(p.mp)) p.mp = Math.min(p.mp, status.maxMp);
        salvarJogadores(playersPath, db);
        return sock.sendMessage(from, { text: `🎉 *PARABÉNS!* O ovo chocou...\n\nVocê ganhou um *${petNovo.nome}*!\n${petNovo.desc}` });
    }

    // 🏦 --- BANCO (DEPOSITAR/SACAR) ---
    if (command === 'banco' || command === 'depositar' || command === 'sacar') {
        if (!p) return sock.sendMessage(from, { text: "❌ Crie sua conta com .classe primeiro." });
        const banco = p.banco ?? 0;
        const carteira = p.moedas;

        if (command === 'banco' || args[0] === undefined) {
            return sock.sendMessage(from, { text: `🏦 *BANCO CENTRAL*\n\n💰 Carteira: ${carteira}g\n🔐 Cofre: ${banco}g\n\n👉 .depositar [valor|tudo|metade]\n👉 .sacar [valor|tudo|metade]` });
        }
        if (!saldoValido(carteira) || !saldoValido(banco) || args.length !== 1) return sock.sendMessage(from, { text: "❌ Saldo ou valor inválido." });

        const origem = command === 'depositar' ? carteira : banco;
        const destino = command === 'depositar' ? banco : carteira;
        const valor = lerQuantidade(args[0], origem, true);
        if (!Number.isSafeInteger(valor) || valor <= 0) return sock.sendMessage(from, { text: "❌ Informe valor inteiro positivo, tudo ou metade." });
        if (valor > origem) return sock.sendMessage(from, { text: "❌ Saldo insuficiente." });
        if (!saldoValido(destino + valor)) return sock.sendMessage(from, { text: "❌ Saldo acima do limite seguro." });

        if (command === 'depositar') {
            p.moedas = carteira - valor;
            p.banco = banco + valor;
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: `✅ Depositou ${valor}g no cofre.` });
        }
        p.banco = banco - valor;
        p.moedas = carteira + valor;
        salvarJogadores(playersPath, db);
        return sock.sendMessage(from, { text: `✅ Sacou ${valor}g para a carteira.` });
    }

    // 💸 --- PIX V2 (INTELIGENTE) ---
    if (command === 'pix' || command === 'doar') {
        if (!db[user]) return sock.sendMessage(from, { text: "❌ Crie conta primeiro." });
        
        // 1. Tenta pegar quem foi marcado (@)
        let mencao = message.message.extendedTextMessage?.contextInfo?.mentionedJid;
        // 2. Tenta pegar quem foi respondido (quote)
        let respondido = message.message.extendedTextMessage?.contextInfo?.participant;
        
        let destinatario = (mencao && mencao[0]) ? mencao[0] : respondido;
        let valor = args[0] === undefined ? NaN : Number(args[0]);

        if (!destinatario || !Number.isSafeInteger(valor) || valor <= 0) {
            return sock.sendMessage(from, { text: "💸 *SISTEMA PIX*\n\nUse de dois jeitos:\n1️⃣ .pix 100 @amigo\n2️⃣ Responda msg dele com .pix 100" });
        }

        if (destinatario === user) return sock.sendMessage(from, { text: "❌ Não pode mandar pra si mesmo." });
        if (!db[destinatario]) return sock.sendMessage(from, { text: "❌ Essa pessoa não tem conta no RPG." });
        if (db[user].moedas < valor) return sock.sendMessage(from, { text: "❌ Saldo insuficiente." });

        // Transação
        db[user].moedas -= valor;
        db[destinatario].moedas += valor;
        
        salvarJogadores(playersPath, db);
        
        // Pega o nome de quem recebeu pra ficar bonito
        let nomeDest = db[destinatario].nome || "Desconhecido";
        return sock.sendMessage(from, { text: `✅ *PIX REALIZADO!*\n💸 Enviou ${valor}g para ${nomeDest}.` });
    }

    // 🎰 --- CASSINO ROYALE V3.5 (COMPLETO) ---
    if (command === 'apostar' || command === 'cassino') {
        // MENU DO CASSINO
        if (!args[0]) {
            let menu = `🎰 *CASSINO ROYALE*\n\n`;
            menu += `🪙 *CARA OU COROA* (x2)\n`;
            menu += `👉 .apostar moeda [valor] [cara/coroa]\n\n`;

            menu += `🎲 *DADOS DA SORTE* (x2)\n`;
            menu += `👉 .apostar dados [valor] [alto/baixo]\n`;
            menu += `_Baixo (2-6) | Alto (8-12) | 7 a Casa ganha._\n\n`;

            menu += `🏇 *CORRIDA MONSTRO* (x3)\n`;
            menu += `👉 .apostar corrida [valor] [1/2/3]\n`;
            menu += `_Escolha seu corredor. Risco alto, lucro alto!_`;

            return sock.sendMessage(from, { text: menu });
        }

        let jogo = args[0].toLowerCase();
        if (!p) return sock.sendMessage(from, { text: "❌ Crie sua conta com .classe antes de apostar." });
        if (!['moeda', 'dados', 'corrida'].includes(jogo)) return sock.sendMessage(from, { text: "❌ Jogo inválido. Escolha moeda, dados ou corrida. Use .apostar para ver as regras." });
        let valor = args[1] === undefined ? NaN : Number(args[1]);

        // 🚫 VALIDAÇÕES GERAIS
        if (!Number.isSafeInteger(valor) || valor < 50) return sock.sendMessage(from, { text: "⚠️ Informe uma aposta inteira. A aposta mínima é 50 Ouro." });
        if (db[user].moedas < valor) return sock.sendMessage(from, { text: `❌ Você só tem ${db[user].moedas}g.` });

        // 🪙 JOGO 1: MOEDA
        if (jogo === 'moeda') {
            let escolha = args[2]?.toLowerCase();
            if (!['cara', 'coroa'].includes(escolha)) return sock.sendMessage(from, { text: "⚠️ Escolha: cara ou coroa." });

            db[user].moedas -= valor; // Tira o dinheiro
            let resultado = Math.random() < 0.5 ? 'cara' : 'coroa';
            
            if (escolha === resultado) {
                let premio = valor * 2;
                db[user].moedas += premio;
                salvarJogadores(playersPath, db);
                return sock.sendMessage(from, { text: `🪙 Deu *${resultado.toUpperCase()}*! Ganhou ${premio}g! 🎉` });
            } else {
                salvarJogadores(playersPath, db);
                return sock.sendMessage(from, { text: `🪙 Deu *${resultado.toUpperCase()}*... Você perdeu.` });
            }
        }

        // 🎲 JOGO 2: DADOS COM SUSPENSE (V3.6)
        if (jogo === 'dados') {
            let escolha = args[2]?.toLowerCase();
            if (!['alto', 'baixo'].includes(escolha)) return sock.sendMessage(from, { text: "⚠️ Escolha: alto (8-12) ou baixo (2-6)." });

            // Cobra a aposta antes pra garantir
            db[user].moedas -= valor;
            salvarJogadores(playersPath, db);

            // 1. ROLA O PRIMEIRO DADO
            let d1 = Math.floor(Math.random() * 6) + 1;

            // Uma falha de entrega da animação não pode cobrar a aposta sem liquidá-la.
            try {
                await sock.sendMessage(from, { text: `🎲 *A SORTE FOI LANÇADA...*\n\n1º Dado: 🟥 *[ ${d1} ]*\n\n_O segundo dado está girando no tabuleiro..._ 😰` });
                await new Promise(r => setTimeout(r, 2500));
            } catch {
                // Se o primeiro aviso não foi entregue, conclui imediatamente e tenta o resultado final.
            }

            // Uma aposta pendente só altera seu próprio saldo, usando a versão mais recente do banco.
            const atual = lerJogadores(playersPath);
            if (!atual[user]) return sock.sendMessage(from, { text: "Conta indisponível para concluir a aposta." });

            // 3. ROLA O SEGUNDO DADO E CALCULA
            let d2 = Math.floor(Math.random() * 6) + 1;
            let soma = d1 + d2;
            let resultado = "";

            if (soma === 7) resultado = "7 (CASA)";
            else if (soma < 7) resultado = "baixo";
            else resultado = "alto";

            // 4. MANDA O RESULTADO FINAL
            let msg = `🎲 *RESULTADO FINAL*\n\n`;
            msg += `1º Dado: 🟥 *[ ${d1} ]*\n`;
            msg += `2º Dado: ⬜ *[ ${d2} ]*\n`;
            msg += `📊 SOMA: *${soma}*\n\n`;

            if (escolha === resultado) {
                let premio = valor * 2;
                atual[user].moedas += premio;
                msg += `🎉 *VITÓRIA!* Deu ${resultado.toUpperCase()}!\n💰 Você ganhou ${premio}g!`;
            } else if (soma === 7) {
                msg += `💸 *7 DA SORTE (DA CASA)*. O Goblin riu da sua cara.`;
            } else {
                msg += `❌ Deu ${resultado.toUpperCase()}. Você perdeu tudo.`;
            }
            
            // A perda já foi debitada. Na vitória, persiste o crédito sobre o estado recém-lido.
            if (escolha === resultado) salvarJogadores(playersPath, atual);
            return sock.sendMessage(from, { text: msg });
        }

        // 🏇 JOGO 3: CORRIDA (1 vs 1 vs 1)
        if (jogo === 'corrida') {
            let escolha = args[2] === undefined ? NaN : Number(args[2]);
            if (![1, 2, 3].includes(escolha)) return sock.sendMessage(from, { text: "⚠️ Escolha o corredor: 1, 2 ou 3." });
            if (!Number.isSafeInteger(valor * 3)) return sock.sendMessage(from, { text: "❌ Aposta acima do limite seguro." });

            db[user].moedas -= valor;
            
            // Simulação da Corrida
            let vencedor = Math.floor(Math.random() * 3) + 1; // 1, 2 ou 3
            let monstros = ['🐺 Lobo Veloz', '🦎 Lagarto Turbo', '🐇 Coelho Doido']; // Nomes de sabor
            
            let msg = `🏇 *A LARGADA FOI DADA!*\n`;
            msg += `1️⃣ ${monstros[0]}\n2️⃣ ${monstros[1]}\n3️⃣ ${monstros[2]}\n\n`;
            msg += `💨 E O VENCEDOR É... *CORREDOR ${vencedor}!*\n`;

            if (escolha === vencedor) {
                let premio = valor * 3;
                db[user].moedas += premio;
                msg += `🏆 *JACKPOT!* Você triplicou sua aposta: +${premio}g!`;
            } else {
                msg += `💩 Você apostou no ${escolha} e ele comeu poeira.`;
            }

            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: msg });
        }
    }
        
    // 💰 --- VENDER ITENS ---
    if (command === 'vender') {
        if (!args[0]) return sock.sendMessage(from, { text: "💰 Use: .vender [nome_item] [qtd|tudo|metade]\nEx: .vender adaga quebrada 10\nEx: .vender tudo (prévia, sem vender automaticamente)." });
        if (!p) return sock.sendMessage(from, { text: "❌ Crie sua conta com .classe antes de vender." });

        const modo = normalizarBusca(args[0]);
        if ((modo === 'tudo' || modo === 'metade') && (args.length === 1 || args.length === 2 && normalizarBusca(args[1]) === 'confirmar')) {
            const plano = planoVenda(p, modo);
            if (!plano || !saldoValido(p.moedas) || !saldoValido(p.moedas + plano.total)) {
                return sock.sendMessage(from, { text: "❌ Venda acima do limite seguro." });
            }
            if (plano.total === 0) return sock.sendMessage(from, { text: "❌ Nada de valor para vender." });
            const anterior = p.vendaPendente;
            const confirmar = args.length === 2;
            if (!confirmar || !anterior || anterior.modo !== modo || !Number.isSafeInteger(anterior.expiraEm) || anterior.expiraEm < Date.now() ||
                anterior.total !== plano.total || JSON.stringify(anterior.itens) !== JSON.stringify(plano.itens)) {
                p.vendaPendente = { ...plano, expiraEm: Date.now() + CONFIRMACAO_MS };
                salvarJogadores(playersPath, db);
                const lista = plano.itens.map(i => `• ${i.qtd}x ${i.id.replace(/_/g, ' ')} = ${i.valor}g`).join('\n');
                return sock.sendMessage(from, { text: `💰 *PRÉVIA DA VENDA (${modo})*\n${lista}\n\nTotal: ${plano.total}g. Nenhum item vendido. Confirme em 2 minutos: *.vender ${modo} confirmar*` });
            }
            for (const { id, qtd } of plano.itens) {
                p.materiais[id] -= qtd;
                if (p.materiais[id] === 0) delete p.materiais[id];
            }
            p.moedas += plano.total;
            delete p.vendaPendente;
            salvarJogadores(playersPath, db);
            return sock.sendMessage(from, { text: `💰 *VENDA CONFIRMADA*\n${plano.itens.map(i => `${i.qtd}x ${i.id}`).join(', ')}\nLucro: +${plano.total} Ouro` });
        }

        const { id: item, quantidade } = buscarItemQuantidade(VENDAVEIS, args);
        if (!item) return sock.sendMessage(from, { text: "❌ O mercador não compra este item." });
        const mat = p.materiais || {};
        const estoque = mat[item];
        const qtd = lerQuantidade(quantidade, estoque, true);
        if (!Number.isSafeInteger(qtd) || qtd < 1) return sock.sendMessage(from, { text: "❌ Informe quantidade inteira positiva, tudo ou metade." });
        if (!saldoValido(estoque) || estoque < qtd) return sock.sendMessage(from, { text: "❌ Você não tem essa quantidade." });
        const valor = PRECOS[item] * qtd;
        if (!saldoValido(valor) || !saldoValido(p.moedas) || !saldoValido(p.moedas + valor)) return sock.sendMessage(from, { text: "❌ Quantidade acima do limite seguro." });
        mat[item] -= qtd;
        if (mat[item] === 0) delete mat[item];
        p.moedas += valor;
        delete p.vendaPendente;
        salvarJogadores(playersPath, db);
        return sock.sendMessage(from, { text: `🤝 Vendido ${qtd}x ${item} por ${valor} Ouro.` });
    }

    return false; // Retorna false se não for comando de economia
}

module.exports = { comandosEconomia };
