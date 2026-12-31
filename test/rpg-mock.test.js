const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const CONFIG = require('../src/config');
const { comandosGerais } = require('../src/comandos/geral');
const { comandosEconomia } = require('../src/comandos/economia');
const { comandosPersonagem } = require('../src/comandos/personagem');

function ambiente(t) {
    const donor = CONFIG.NUMERO_DONO, lid = CONFIG.LID_DONO;
    CONFIG.NUMERO_DONO = '1000@s.whatsapp.net'; CONFIG.LID_DONO = '';
    t.after(()=>{ CONFIG.NUMERO_DONO = donor; CONFIG.LID_DONO = lid; });
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'monarcas-rpg-'));
    t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
    const arquivo = path.join(pasta, 'jogadores.json');
    const ficha = nome => ({
        nome, classe: 'guerreiro', nivel: 10, xp: 0, moedas: 1000, banco: 0,
        pontos: 5, hp: 50, mp: 20, str: 5, int: 5, dex: 5, vit: 5,
        equip: {}, materiais: {}, local: 'floresta'
    });
    const db = { jogadorA: ficha('A'), jogadorB: ficha('B') };
    fs.writeFileSync(arquivo, JSON.stringify(db));
    const mensagens = [];
    const sock = {
        // URLs são registradas, nunca abertas. Não existe conexão WhatsApp neste teste.
        sendMessage: async (destino, corpo) => {
            assert.equal(destino, 'grupo-ficticio');
            mensagens.push(corpo);
            return { key: { id: 'mensagem-ficticia' } };
        },
        profilePictureUrl: async () => { throw Error('Offline'); }
    };
    // Bloqueia chamadas HTTP mesmo se uma regressão tentar consultar a API.
    t.mock.method(require('axios'), 'get', async () => { throw Error('Teste sem rede'); });
    const rodar = (modulo, comando, args = [], contextInfo = {}) => {
        const msg = { key: {remoteJid:'grupo-ficticio@g.us',participant:CONFIG.NUMERO_DONO}, message: { extendedTextMessage: { contextInfo } } };
        const params = [sock, 'grupo-ficticio', msg, db, 'jogadorA', comando, args];
        if (modulo !== comandosEconomia) params.push('neutro');
        return modulo(...params, arquivo);
    };
    return { rodar, arquivo, db, mensagens, sock };
}

test('testeclasse usa nivel conforme contrato da API e não afirma sucesso do sprite', async t => {
    const { rodar, mensagens, arquivo } = ambiente(t);
    const inicial = fs.readFileSync(arquivo, 'utf8');
    assert.equal(await rodar(comandosGerais, 'testeclasse', ['MaGo']), true);
    assert.equal(mensagens.length, 1);
    const envio = mensagens[0];
    const url = new URL(envio.image.url);
    assert.equal(url.pathname, '/api/teste');
    assert.equal(url.searchParams.get('classe'), 'MAGO');
    assert.equal(url.searchParams.get('nivel'), '99');
    assert.equal(url.searchParams.has('level'), false);
    assert.match(envio.caption, /prévia|preview/i);
    assert.doesNotMatch(envio.caption, /100%/);
    assert.equal(fs.readFileSync(arquivo, 'utf8'), inicial);
});

test('testeclasse rejeita classe inexistente sem solicitar imagem remota', async t => {
    const { rodar, mensagens } = ambiente(t);
    for (const args of [[], ['classe-inexistente'], ['constructor']]) {
        await rodar(comandosGerais, 'testeclasse', args);
        assert.equal(mensagens.at(-1).image, undefined);
        assert.match(mensagens.at(-1).text, /classe/i);
    }
});

test('perfil preserva ficha no privado quando a entrega da imagem local falha', async t => {
    const { db, arquivo } = ambiente(t);
    const id = '100010@s.whatsapp.net', grupo = '100001@g.us';
    const saidas = [];
    const sock = { sendMessage: async (destino, corpo) => {
        assert.equal(destino, id);
        saidas.push(corpo);
        if (corpo.image) throw Error('Falha de mídia simulada');
    } };
    const p = { [id]: db.jogadorA };
    assert.equal(await comandosGerais(sock, grupo, {key:{remoteJid:grupo,participant:id}, message:{}},
        p, id, 'perfil', [], 'neutro', arquivo), true);
    assert.equal(saidas.length, 2);
    assert.ok(Buffer.isBuffer(saidas[0].image));
    assert.equal(saidas[1].text, saidas[0].caption);
    assert.match(saidas[1].text, /Nível: 10/);
    assert.match(saidas[1].text, /HP: 50\//);
    assert.match(saidas[1].text, /Ouro: 1000/);
});

test('pix fictício conserva ouro e rejeita entradas inválidas sem gravar', async t => {
    const { rodar, db, arquivo, mensagens } = ambiente(t);
    const ctx = { mentionedJid: ['jogadorB'] };
    const inicial = fs.readFileSync(arquivo, 'utf8');
    for (const valor of ['-1', '0', '1.5', 'NaN', 'Infinity', '1001']) {
        await rodar(comandosEconomia, 'pix', [valor], ctx);
        assert.equal(fs.readFileSync(arquivo, 'utf8'), inicial, valor);
    }
    await rodar(comandosEconomia, 'pix', ['50'], { participant: 'jogadorA' });
    assert.equal(fs.readFileSync(arquivo, 'utf8'), inicial);
    await rodar(comandosEconomia, 'pix', ['200'], ctx);
    assert.match(mensagens.at(-1).text, /PIX REALIZADO/);
    assert.equal(db.jogadorA.moedas, 800);
    assert.equal(db.jogadorB.moedas, 1200);
    const salvo = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    assert.equal(salvo.jogadorA.moedas + salvo.jogadorB.moedas, 2000);
    assert.deepEqual(fs.readdirSync(path.dirname(arquivo)), ['jogadores.json']);
});

test('upar recusa fraude de pontos e não restaura HP/MP em combate', async t => {
    const { rodar, db, arquivo } = ambiente(t);
    const inicial = fs.readFileSync(arquivo, 'utf8');
    for (const args of [['for', '-2'], ['for', '1.25'], ['for', '6'], ['moedas', '1']]) {
        await rodar(comandosPersonagem, 'upar', args);
        assert.equal(fs.readFileSync(arquivo, 'utf8'), inicial);
    }
    db.jogadorA.combate = { ativo: true };
    assert.equal(await rodar(comandosPersonagem, 'upar', ['for', '2']), true);
    const salvo = JSON.parse(fs.readFileSync(arquivo, 'utf8')).jogadorA;
    assert.equal(salvo.str, 7);
    assert.equal(salvo.pontos, 3);
    assert.equal(salvo.hp, 50);
    assert.equal(salvo.mp, 20);
});
