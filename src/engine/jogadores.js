const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// O arquivo visível só muda depois da escrita completa, no mesmo diretório.
function salvarJogadores(arquivo, jogadores) {
    const temporario = path.join(path.dirname(arquivo), '.' + path.basename(arquivo) + '.' + randomUUID() + '.tmp');
    try {
        fs.writeFileSync(temporario, JSON.stringify(jogadores), { flag: 'wx', mode: 0o600, flush: true });
        fs.renameSync(temporario, arquivo);
    } finally {
        if (fs.existsSync(temporario)) fs.unlinkSync(temporario);
    }
}

function lerJogadores(arquivo) {
    return JSON.parse(fs.readFileSync(arquivo, 'utf8'));
}

function diaAtual() {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Recife' }).format(new Date());
}

module.exports = { lerJogadores, salvarJogadores, diaAtual };
