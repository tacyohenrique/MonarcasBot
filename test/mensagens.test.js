const test = require('node:test');
const assert = require('node:assert/strict');
const { tratarLote } = require('../src/mensagens');

const CONEXAO = Date.UTC(2026, 11, 27, 12);
const AGORA = CONEXAO / 1000 + 10;
const nova = (message, messageTimestamp = AGORA) => ({ key: { remoteJid: 'grupo-teste@g.us' }, message, messageTimestamp });
const temporaria = message => ({ ephemeralMessage: { message } });

async function receber(...mensagens) {
    const tratadas = [];
    await tratarLote(mensagens, CONEXAO, async msg => { tratadas.push(msg.message); });
    return tratadas;
}

test('mensagem temporária chega sem o embrulho', async () => {
    const texto = { extendedTextMessage: { text: '.ping' } };
    assert.deepEqual(await receber(nova(temporaria(texto))), [texto]);
    assert.deepEqual(await receber(nova(temporaria(temporaria(texto)))), [texto]);
});

test('mídia de ver uma vez continua embrulhada', async () => {
    const midia = { viewOnceMessageV2: { message: { imageMessage: {} } } };
    assert.deepEqual(await receber(nova(temporaria(midia))), [midia]);
});

test('todas as mensagens do lote são tratadas, uma por vez e em ordem', async () => {
    const passos = [];
    const lote = ['.ping', '.menu', '.dado'].map(conversation => nova({ conversation }));
    await tratarLote(lote, CONEXAO, async ({ message }) => {
        passos.push('entra ' + message.conversation);
        await new Promise(pronto => setImmediate(pronto));
        passos.push('sai ' + message.conversation);
    });
    assert.deepEqual(passos, ['entra .ping', 'sai .ping', 'entra .menu', 'sai .menu', 'entra .dado', 'sai .dado']);
});

test('mensagem de antes da conexão é ignorada', async () => {
    const long = segundos => ({ toNumber: () => segundos, toString: () => String(segundos) });
    const tratadas = await receber(
        nova({ conversation: 'velha' }, AGORA - 60),
        nova({ conversation: 'velha long' }, long(AGORA - 60)),
        nova({ conversation: 'nova' }),
        nova({ conversation: 'nova long' }, long(AGORA)),
        nova({ conversation: 'sem hora' }, undefined)
    );
    assert.deepEqual(tratadas.map(m => m.conversation), ['nova', 'nova long', 'sem hora']);
});

test('lote vazio ou estranho não derruba o bot', async () => {
    assert.deepEqual(await receber(), []);
    assert.deepEqual(await receber(null, {}, nova(null)), [null]);
    await tratarLote(undefined, CONEXAO, () => assert.fail('não havia mensagem'));
});
