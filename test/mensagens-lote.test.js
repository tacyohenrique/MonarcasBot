const test = require('node:test');
const assert = require('node:assert/strict');
const { desembrulharEfemera, criarFilaMensagens, criarFluxoMensagens } = require('../src/engine/mensagens');

const inicio = 1800000000;
const raw = (id, message, tempo = inicio) => ({
    key: { id, remoteJid: 'grupo-ficticio@g.us', participant: 'jogador-ficticio' },
    message, messageTimestamp: tempo
});
const text = conversation => ({ conversation });
const ephemeral = message => ({ ephemeralMessage: { message } });

test('abre somente efêmeras, preserva mídia normal e recusa view-once até dentro da citação', async () => {
    const image = { imageMessage: { caption: '.fig', viewOnce: false } };
    assert.equal(desembrulharEfemera(ephemeral(ephemeral(image))), image);
    for (const protectedMsg of [
        { viewOnceMessage: { message: image } },
        { viewOnceMessageV2: { message: image } },
        { viewOnceMessageV2Extension: { message: image } },
        { imageMessage: { caption: '.fig', viewOnce: true } },
        { protocolMessage: {} }
    ]) {
        assert.equal(desembrulharEfemera(ephemeral(protectedMsg)), null);
    }

    const seen = [];
    const fluxo = criarFluxoMensagens({ agora: () => inicio * 1000, processar: async msg => seen.push(msg) });
    fluxo.abriu();
    const quote = { extendedTextMessage: { text: '.fig', contextInfo: { quotedMessage: ephemeral(image) } } };
    const protectedQuote = { extendedTextMessage: { text: '.fig', contextInfo: { quotedMessage: ephemeral({ viewOnceMessageV2: { message: image } }) } } };
    await fluxo.receber({ type: 'notify', messages: [raw('normal', ephemeral(quote)), raw('protected', protectedQuote)] });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].message.extendedTextMessage.contextInfo.quotedMessage, image);
    assert.ok(quote.extendedTextMessage.contextInfo.quotedMessage.ephemeralMessage);
});

test('ignora antes de conectar, append, histórico, status, mensagens comuns e processa todos os comandos do lote', async () => {
    const seen = [];
    const errors = [];
    const fluxo = criarFluxoMensagens({
        agora: () => inicio * 1000,
        processar: async msg => { seen.push(msg.key.id); if (msg.key.id === 'erro') throw Error('simulado'); },
        aoErro: async msg => { errors.push(msg.key.id); }
    });
    const live = id => raw(id, text('.ping'));
    await fluxo.receber({ type: 'notify', messages: [live('antes')] });
    fluxo.abriu();
    await fluxo.receber({ type: 'append', messages: [live('append')] });
    const status = live('status'); status.key.remoteJid = 'status@broadcast';
    await fluxo.receber({ type: 'notify', messages: [
        raw('antigo', text('.ping'), inicio - 1),
        raw('sem-comando', text('olá')),
        raw('invalid-timestamp', text('.ping'), null),
        status, raw('primeiro', ephemeral(text('.ping'))), live('erro'),
        raw('long', text('.menu'), { toNumber: () => inicio }), live('ultimo')
    ] });
    assert.deepEqual(seen, ['primeiro', 'erro', 'long', 'ultimo']);
    assert.deepEqual(errors, ['erro']);
    fluxo.fechou();
    await fluxo.receber({type:'notify', messages:[live('depois')]});
    assert.equal(seen.length, 4);
});

test('fila serializa eventos e reconexões sem executar itens de sessão encerrada', async () => {
    const seen = [];
    const fila = criarFilaMensagens();
    let release;
    let started;
    const inicioPrimeiro = new Promise(resolve => { started = resolve; });
    const pause = new Promise(resolve => { release = resolve; });
    const a = criarFluxoMensagens({
        fila, agora: () => inicio * 1000,
        processar: async msg => { seen.push(msg.key.id); if (msg.key.id === 'aberto') { started(); await pause; } }
    });
    const b = criarFluxoMensagens({ fila, agora: () => (inicio + 1) * 1000, processar: async msg => seen.push(msg.key.id) });
    a.abriu();
    const primeira = a.receber({type:'notify',messages:[raw('aberto',text('.ping')),raw('por-processar',text('.menu'))]});
    await inicioPrimeiro;
    a.fechou();
    b.abriu();
    const segunda = b.receber({type:'notify',messages:[raw('historico',text('.ping')),raw('novo',text('.ping'),inicio + 1)]});
    assert.deepEqual(seen,['aberto']);
    release();
    await Promise.all([primeira,segunda]);
    assert.deepEqual(seen,['aberto','novo']);
});

test('fila limita sobrecarga, avisa e aceita novo trabalho após liberar capacidade', async () => {
    const seen = [];
    const avisos = [];
    let release;
    const pause = new Promise(resolve => { release = resolve; });
    const fluxo = criarFluxoMensagens({
        fila: criarFilaMensagens(2), agora: () => inicio * 1000,
        processar: async msg => { seen.push(msg.key.id); if (msg.key.id === '1') await pause; },
        aoSobrecarga: async (msg, n) => avisos.push([msg.key.id,n])
    });
    fluxo.abriu();
    const outro=raw('outro',text('.menu')); outro.key.remoteJid='outro-grupo-ficticio@g.us';
    const pending = fluxo.receber({ type:'notify',messages:[...['1','2','3','4'].map(id=>raw(id,text('.menu'))),outro] });
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(avisos,[['3',2],['outro',1]]);
    release();
    await pending;
    await fluxo.receber({type:'notify',messages:[raw('3',text('.ping')),raw('5',text('.ping'))]});
    assert.deepEqual(seen,['1','2','3','5']);
});

test('duplicatas não reaplicam comandos, mas IDs novos de um lote posterior são admitidos', async () => {
    const seen = [];
    const fluxo = criarFluxoMensagens({ agora: () => inicio * 1000, processar: async msg => seen.push(msg.key.id) });
    fluxo.abriu();
    const duplicate = raw('repetido',text('.menu'));
    await fluxo.receber({type:'notify',messages:[duplicate,duplicate]});
    await fluxo.receber({type:'notify',messages:[duplicate,raw('novo',text('.menu'))]});
    assert.deepEqual(seen,['repetido','novo']);
});

test('deduplica IDs processados entre sockets no mesmo segundo e libera reserva descartada', async () => {
    const seen = [];
    const fila = criarFilaMensagens();
    let release, started;
    const pause = new Promise(resolve => { release = resolve; });
    const firstStarted = new Promise(resolve => { started = resolve; });
    const live = id => raw(id, text('.menu'));
    const a = criarFluxoMensagens({
        fila, agora: () => inicio * 1000,
        processar: async msg => {
            seen.push(['a', msg.key.id]);
            if (msg.key.id === 'em-andamento') { started(); await pause; }
        }
    });
    const b = criarFluxoMensagens({
        fila, agora: () => inicio * 1000,
        processar: async msg => seen.push(['b', msg.key.id])
    });
    a.abriu();
    await a.receber({type:'notify', messages:[live('concluido')]});
    const primeira = a.receber({type:'notify', messages:[live('em-andamento'), live('descartado')]});
    await firstStarted;
    const sobreposto = a.receber({type:'notify', messages:[live('em-andamento'), live('descartado')]});
    a.fechou();
    b.abriu();
    const segunda = b.receber({type:'notify', messages:[live('concluido'), live('em-andamento'), live('descartado'), live('novo')]});
    const terceira = b.receber({type:'notify', messages:[live('descartado'), live('novo')]});
    release();
    await Promise.all([primeira,sobreposto,segunda,terceira]);
    assert.deepEqual(seen,[['a','concluido'],['a','em-andamento'],['b','descartado'],['b','novo']]);
});

test('falha após início do processamento não autoriza reaplicar efeitos parciais após reconexão', async () => {
    const seen = [];
    const fila = criarFilaMensagens();
    const msg = raw('efeito-parcial', text('.menu'));
    const a = criarFluxoMensagens({
        fila, agora: () => inicio * 1000,
        processar: async m => { seen.push(m.key.id); throw Error('falha após efeito'); }
    });
    const b = criarFluxoMensagens({fila, agora: () => inicio * 1000, processar: async m => seen.push(m.key.id)});
    a.abriu();
    await a.receber({type:'notify', messages:[msg]});
    a.fechou();
    b.abriu();
    await b.receber({type:'notify', messages:[msg]});
    assert.deepEqual(seen,['efeito-parcial']);
});

test('sobrecarga não omite aviso de autor permitido por compartilhar grupo com autor bloqueado', async () => {
    const avisos = [];
    let release;
    const pause = new Promise(resolve => { release = resolve; });
    const fluxo = criarFluxoMensagens({
        fila: criarFilaMensagens(1), agora: () => inicio * 1000,
        processar: async () => { await pause; },
        // Mesmo princípio do filtro de permissões em index.js.
        aoSobrecarga: async (msg, n) => {
            if (msg.key.participant !== 'bloqueado') avisos.push([msg.key.id,n]);
        }
    });
    fluxo.abriu();
    const blocked = raw('bloqueado', text('.menu')); blocked.key.participant = 'bloqueado';
    const pending = fluxo.receber({type:'notify', messages:[
        raw('em-andamento',text('.menu')), blocked, raw('permitido',text('.menu')),raw('permitido-2',text('.menu'))
    ]});
    await new Promise(resolve => setImmediate(resolve));
    release();
    await pending;
    assert.deepEqual(avisos,[['permitido',2]]);
});


test('cache mantém janela de 2048 IDs iniciados compartilhada e limitada', async () => {
    const fila = criarFilaMensagens();
    const seen = [];
    const options = {fila, agora: () => inicio * 1000, processar: async msg => seen.push(msg.key.id)};
    const a = criarFluxoMensagens(options);
    a.abriu();
    for (let i = 0; i < 2049; i++) {
        await a.receber({type:'notify', messages:[raw(String(i),text('.menu'))]});
    }
    a.fechou();
    const b = criarFluxoMensagens(options);
    b.abriu();
    await b.receber({type:'notify', messages:[raw('1',text('.menu')),raw('2048',text('.menu'))]});
    assert.equal(seen.length,2049);
    // O cache limitado não retém IDs indefinidamente.
    await b.receber({type:'notify', messages:[raw('0',text('.menu'))]});
    assert.equal(seen.length,2050);
    assert.equal(seen.at(-1),'0');
});
