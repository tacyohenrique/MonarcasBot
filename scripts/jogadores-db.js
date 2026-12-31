// Ferramentas offline. Sempre recebem caminhos explícitos; nunca conectam ao WhatsApp.
const { migrarJogadores, backupDiario, conferirBanco, restaurarJogadores } = require('../src/engine/jogadores');

const [acao, origem, destino, ...extras] = process.argv.slice(2);
try {
    if (extras.length || !origem || (acao !== 'verify' && !destino) || (acao === 'verify' && destino)) throw Error('Argumentos inválidos.');
    let resultado;
    switch (acao) {
        case 'migrate': resultado = migrarJogadores(origem, destino); break;
        case 'backup': resultado = backupDiario(origem, destino); break;
        case 'verify': resultado = conferirBanco(origem); break;
        case 'restore': resultado = restaurarJogadores(origem, destino); break;
        default: throw Error('Operação desconhecida.');
    }
    console.log(JSON.stringify({ ok: true, ...resultado }));
} catch {
    // Diagnósticos do parser, filesystem e SQLite podem incluir trechos de fichas ou caminhos.
    console.error('Operação não concluída. Confira a origem, o destino e o formato dos dados.');
    console.error('Uso: npm run db:migrate -- origem.json destino.sqlite | db:backup -- origem.sqlite pasta | db:verify -- arquivo.sqlite | db:restore -- backup.sqlite novo.sqlite');
    process.exitCode = 1;
}
