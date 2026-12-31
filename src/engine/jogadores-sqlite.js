const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const assert = require('node:assert/strict');

const VERSAO = 1;
const RETENCAO_DIAS = 7;
const snapshots = new WeakMap();

function conferirObjeto(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('A raiz do banco deve ser um objeto JSON.');
}

function registros(value) {
    conferirObjeto(value);
    return new Map(Object.entries(value).map(([chave, item]) => {
        const payload = JSON.stringify(item);
        if (payload === undefined) throw Error('Registro não serializável.');
        return [chave, payload];
    }));
}

function transacao(db, operacao) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const retorno = operacao();
        db.exec('COMMIT');
        return retorno;
    } catch (erro) {
        db.exec('ROLLBACK');
        throw erro;
    }
}

function abrir(arquivo, somenteLeitura = false) {
    if (!fs.existsSync(arquivo)) throw Error('Banco SQLite de jogadores ausente.');
    const db = new DatabaseSync(arquivo, { readOnly: somenteLeitura });
    try {
        db.exec('PRAGMA busy_timeout = 5000');
        if (db.prepare('PRAGMA user_version').get().user_version !== VERSAO) throw Error('Versão do banco de jogadores incompatível.');
        // A consulta confere a existência da tabela antes de o bot receber comandos.
        db.prepare('SELECT chave, payload FROM jogadores LIMIT 0').all();
        return db;
    } catch (erro) {
        db.close();
        throw erro;
    }
}

function mapa(db) {
    return new Map(db.prepare('SELECT chave, payload FROM jogadores').all().map(({ chave, payload }) => [chave, payload]));
}

function objeto(rows) {
    return Object.fromEntries([...rows].map(([chave, payload]) => [chave, JSON.parse(payload)]));
}

function lerSQLite(arquivo) {
    const db = abrir(arquivo, true);
    try {
        const antes = mapa(db);
        const dados = objeto(antes);
        snapshots.set(dados, { arquivo: path.resolve(arquivo), antes });
        return dados;
    } finally { db.close(); }
}

// Só atualiza chaves alteradas pelo comando. Rejeita um conflito na mesma chave
// em vez de sobrescrever outro comando, preservando mudanças independentes.
function salvarSQLite(arquivo, jogadores) {
    const original = snapshots.get(jogadores);
    if (!original || original.arquivo !== path.resolve(arquivo)) {
        throw Error('Escrita SQLite exige um snapshot obtido por lerJogadores.');
    }
    const depois = registros(jogadores);
    const chaves = new Set([...original.antes.keys(), ...depois.keys()]);
    const alteradas = [...chaves].filter(chave => original.antes.get(chave) !== depois.get(chave));
    if (!alteradas.length) return;
    const db = abrir(arquivo);
    try {
        transacao(db, () => {
            const obter = db.prepare('SELECT payload FROM jogadores WHERE chave = ?');
            const remover = db.prepare('DELETE FROM jogadores WHERE chave = ?');
            const gravar = db.prepare('INSERT INTO jogadores (chave, payload) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET payload = excluded.payload');
            for (const chave of alteradas) {
                if (obter.get(chave)?.payload !== original.antes.get(chave)) throw Error('Conflito de gravação do RPG; recarregue e tente novamente.');
            }
            for (const chave of alteradas) {
                if (depois.has(chave)) gravar.run(chave, depois.get(chave));
                else remover.run(chave);
            }
        });
        snapshots.set(jogadores, { arquivo: original.arquivo, antes: depois });
    } finally { db.close(); }
}

function conferirBanco(arquivo) {
    const db = abrir(arquivo, true);
    try {
        const resultado = db.prepare('PRAGMA quick_check').all();
        if (resultado.length !== 1 || resultado[0].quick_check !== 'ok') throw Error('Verificação de integridade SQLite falhou.');
        const rows = mapa(db);
        objeto(rows); // valida os JSON de todos os registros, sem expô-los.
        return { registros: rows.size };
    } finally { db.close(); }
}

function novoArquivo(arquivo, criar) {
    if (fs.existsSync(arquivo)) throw Error('Destino já existe; nada foi sobrescrito.');
    const diretorio = path.dirname(arquivo);
    fs.mkdirSync(diretorio, { recursive: true, mode: 0o700 });
    const temporario = path.join(diretorio, '.' + path.basename(arquivo) + '.' + randomUUID() + '.tmp');
    try {
        criar(temporario);
        fs.chmodSync(temporario, 0o600);
        conferirBanco(temporario);
        // Publicação atômica sem substituir um destino criado simultaneamente.
        fs.linkSync(temporario, arquivo);
    } finally {
        for (const sufixo of ['', '-journal', '-wal', '-shm']) {
            if (fs.existsSync(temporario + sufixo)) fs.unlinkSync(temporario + sufixo);
        }
    }
}

function criarBanco(arquivo, dados) {
    const rows = registros(dados);
    novoArquivo(arquivo, temp => {
        // Reserva com modo privado antes de o SQLite abrir o arquivo.
        fs.closeSync(fs.openSync(temp, 'wx', 0o600));
        const db = new DatabaseSync(temp);
        try {
            transacao(db, () => {
                db.exec('CREATE TABLE jogadores (chave TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload))); PRAGMA user_version = 1;');
                const inserir = db.prepare('INSERT INTO jogadores (chave, payload) VALUES (?, ?)');
                for (const [chave, payload] of rows) inserir.run(chave, payload);
            });
            assert.deepEqual(objeto(mapa(db)), JSON.parse(JSON.stringify(dados)));
        } finally { db.close(); }
    });
    return { registros: rows.size };
}

function migrarJogadores(json, destino) {
    if (path.resolve(json) === path.resolve(destino)) throw Error('Origem e destino precisam ser distintos.');
    if (path.extname(destino).toLowerCase() !== '.sqlite') throw Error('O destino deve ser um arquivo .sqlite.');
    const dados = JSON.parse(fs.readFileSync(json, 'utf8'));
    return criarBanco(destino, dados);
}

function prepararJogadores(arquivo, legado) {
    if (fs.existsSync(arquivo)) return conferirBanco(arquivo);
    if (legado && fs.existsSync(legado)) {
        throw Error('players.json legado encontrado; execute a migração offline indicada no README antes de ligar o bot.');
    }
    return criarBanco(arquivo, {});
}

function copiarSnapshot(origem, destino) {
    novoArquivo(destino, temp => {
        const db = abrir(origem, true);
        try {
            // VACUUM INTO produz cópia consistente mesmo com WAL ou uma escrita concorrente.
            fs.closeSync(fs.openSync(temp, 'wx', 0o600));
            db.prepare('VACUUM INTO ?').run(temp);
        } finally { db.close(); }
    });
    return conferirBanco(destino);
}

function backupDiario(arquivo, diretorio, agora = new Date()) {
    abrir(arquivo, true).close();
    const dia = agora.toISOString().slice(0, 10);
    fs.mkdirSync(diretorio, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') fs.chmodSync(diretorio, 0o700);
    const destino = path.join(diretorio, 'players-' + dia + '.sqlite');
    let criado = false;
    if (fs.existsSync(destino)) conferirBanco(destino);
    else { copiarSnapshot(arquivo, destino); criado = true; }

    // Sete dias UTC incluindo hoje; só remove arquivos próprios com o formato documentado.
    const minimo = new Date(Date.parse(dia + 'T00:00:00Z') - (RETENCAO_DIAS - 1) * 86400000).toISOString().slice(0, 10);
    for (const entrada of fs.readdirSync(diretorio, { withFileTypes: true })) {
        const match = /^players-(\d{4}-\d{2}-\d{2})\.sqlite$/.exec(entrada.name);
        if (entrada.isFile() && match && match[1] < minimo) fs.unlinkSync(path.join(diretorio, entrada.name));
    }
    return { dia, criado };
}

function restaurarJogadores(backup, destino) {
    if (path.extname(destino).toLowerCase() !== '.sqlite') throw Error('O destino deve ser um arquivo .sqlite.');
    conferirBanco(backup);
    return copiarSnapshot(backup, destino);
}

module.exports = { lerSQLite, salvarSQLite, migrarJogadores, prepararJogadores, conferirBanco, backupDiario, restaurarJogadores };
