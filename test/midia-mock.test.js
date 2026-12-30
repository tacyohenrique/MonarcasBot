const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const sharp = require('sharp');

function ambiente(t, nome, { buffer, falhaDownload = false, conversoes = [] } = {}) {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'monarcas-midia-'));
    t.after(() => fs.rmSync(pasta, { recursive: true, force: true }));
    const temporarios = path.join(pasta, 'tmp');
    const downloads = [], chamadas = [], mensagens = [];
    const ffmpeg = entrada => {
        const dados = { entrada, filtros: [], opcoes: [], formato: null };
        chamadas.push(dados);
        const listeners = new Map();
        const chain = {
            inputOptions: opcoes => { dados.input = opcoes; return chain; },
            addOutputOptions: opcoes => { dados.opcoes = opcoes; return chain; },
            audioFilter: filtros => { dados.filtros = filtros; return chain; },
            toFormat: formato => { dados.formato = formato; return chain; },
            save: saida => {
                dados.saida = saida;
                dados.bytesEntrada = fs.readFileSync(entrada);
                const resultado = conversoes[chamadas.length - 1] || Buffer.from('saida-ficticia');
                // Emite o resultado somente depois de os listeners serem registrados.
                queueMicrotask(() => {
                    if (resultado instanceof Error) {
                        fs.writeFileSync(saida, 'arquivo-parcial');
                        listeners.get('error')(resultado);
                    } else {
                        fs.writeFileSync(saida, resultado);
                        listeners.get('end')();
                    }
                });
                return chain;
            },
            on: (evento, fn) => { listeners.set(evento, fn); return chain; }
        };
        return chain;
    };
    ffmpeg.setFfmpegPath = () => {};
    const sock = {
        sendMessage: async (destino, corpo) => {
            assert.equal(destino, 'grupo-ficticio');
            mensagens.push(corpo);
            return { key: { id: 'mensagem-ficticia' } };
        },
        updateMediaMessage: () => { throw Error('Download real proibido no teste'); }
    };
    const mod = { exports: {} };
    const origem = path.join(__dirname, '..', 'src', 'comandos', nome + '.js');
    const overrides = {
        sharp, path,
        'fs-extra': { ...fs, ensureDirSync: dir => fs.mkdirSync(dir, { recursive: true }) },
        'fluent-ffmpeg': ffmpeg,
        '@ffmpeg-installer/ffmpeg': { path: '/ffmpeg-ficticio' },
        '@whiskeysockets/baileys': {
            downloadMediaMessage: async (msg, tipo, _, options) => {
                assert.equal(tipo, 'buffer');
                assert.equal(options.reuploadRequest, sock.updateMediaMessage);
                downloads.push(msg);
                if (falhaDownload) throw Error('Sem rede (simulado)');
                assert.ok(Buffer.isBuffer(buffer));
                return buffer;
            }
        }
    };
    // Carrega o código de produção, substituindo apenas os imports de I/O.
    // Não usa cache global nem abre sessão. __dirname aponta a uma pasta descartável.
    const load = vm.runInThisContext('(function(require, module, exports, __dirname) {\n' + fs.readFileSync(origem, 'utf8') + '\n})', { filename: origem });
    load(id => {
        assert.ok(Object.hasOwn(overrides, id), 'Import inesperado no teste: ' + id);
        return overrides[id];
    }, mod, mod.exports, path.join(pasta, 'src', 'comandos'));
    const executar = nome === 'audio' ? mod.exports.comandosAudio : mod.exports.comandosMidia;
    const chave = { remoteJid: 'grupo-ficticio', id: 'ficticia' };
    const rodar = (cmd, args = [], atual = null, citado = null) => {
        const msgType = atual?.type || 'text';
        const msg = { key: chave, message: atual ? { [atual.type]: atual.body } : { conversation: '.' + cmd } };
        return executar(sock, 'grupo-ficticio', msg, {}, 'jogador-ficticio', cmd, args, msgType, citado?.body, citado?.type);
    };
    const semTemporarios = () => assert.deepEqual(fs.readdirSync(temporarios), []);
    return { rodar, mensagens, chamadas, downloads, semTemporarios, chave };
}

const imagem = { type: 'imageMessage', body: { mimetype: 'image/png' } };
const figurinha = { type: 'stickerMessage', body: { mimetype: 'image/webp' } };
const video = { type: 'videoMessage', body: { mimetype: 'video/mp4' } };
const audio = { type: 'audioMessage', body: { mimetype: 'audio/ogg' } };

async function pngFicticio() {
    return sharp({ create: { width: 24, height: 12, channels: 3, background: '#993322' } }).png().toBuffer();
}

test('fig imagem e toimg convertem bytes sintéticos com Sharp real', async t => {
    const orig = await pngFicticio();
    const fig = ambiente(t, 'midia', { buffer: orig });
    assert.equal(await fig.rodar('fig', [], imagem), true);
    assert.equal(fig.downloads.length, 1);
    const meta = await sharp(fig.mensagens[0].sticker).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ['webp', 512, 512]);
    assert.equal(fig.chamadas.length, 0);
    fig.semTemporarios();
    const toimg = ambiente(t, 'midia', { buffer: fig.mensagens[0].sticker });
    assert.equal(await toimg.rodar('toimg', [], null, figurinha), true);
    assert.equal(toimg.downloads[0].message.stickerMessage, figurinha.body);
    const png = await sharp(toimg.mensagens[0].image).metadata();
    assert.deepEqual([png.format, png.width, png.height], ['png', 512, 512]);
    toimg.semTemporarios();
});

test('girar aceita ângulo válido, recusa NaN/fracionário/limite sem download', async t => {
    const midia = ambiente(t, 'midia', { buffer: await pngFicticio() });
    for (const angulo of ['NaN', '1.5', '3601', '-3601', 'Infinity']) {
        await midia.rodar('girar', [angulo], imagem);
        assert.match(midia.mensagens.at(-1).text, /ângulo inteiro/i);
    }
    assert.equal(midia.downloads.length, 0);
    assert.equal(await midia.rodar('girar', ['90'], null, imagem), true);
    const meta = await sharp(midia.mensagens.at(-1).image).metadata();
    assert.deepEqual([meta.width, meta.height], [12, 24]);
    midia.semTemporarios();
});

test('fig sem mídia e falha de download não iniciam conversor', async t => {
    const midia = ambiente(t, 'midia', { falhaDownload: true });
    t.mock.method(console, 'error', () => {});
    await midia.rodar('fig');
    assert.match(midia.mensagens[0].text, /COMO USAR/);
    assert.equal(midia.downloads.length, 0);
    await midia.rodar('fig', [], imagem);
    assert.match(midia.mensagens.at(-1).text, /Não consegui baixar/);
    assert.equal(midia.downloads.length, 1);
    assert.equal(midia.chamadas.length, 0);
    midia.semTemporarios();
});

test('fig vídeo tenta configuração menor após 1MB e limpa temporários', async t => {
    const entrada = Buffer.from('video-ficticio');
    const saida = Buffer.from('webp-ficticio');
    const midia = ambiente(t, 'midia', { buffer: entrada, conversoes: [Buffer.alloc(1024 * 1024 + 1), saida] });
    t.mock.method(console, 'log', () => {});
    assert.equal(await midia.rodar('fig', [], null, video), true);
    assert.equal(midia.chamadas.length, 2);
    assert.ok(midia.chamadas.every(c => c.formato === 'webp' && c.bytesEntrada.equals(entrada)));
    assert.match(midia.chamadas[0].opcoes.join(' '), /scale=512:512/);
    assert.match(midia.chamadas[1].opcoes.join(' '), /scale=384:384/);
    assert.deepEqual(midia.mensagens.at(-1).sticker, saida);
    midia.semTemporarios();
});

test('tovid de figurinha estática devolve PNG em vez de invocar FFmpeg', async t => {
    const webp = await sharp(await pngFicticio()).webp().toBuffer();
    const midia = ambiente(t, 'midia', { buffer: webp });
    assert.equal(await midia.rodar('tovid', [], null, figurinha), true);
    assert.equal(midia.chamadas.length, 0);
    assert.match(midia.mensagens.at(-1).caption, /estática/);
    assert.equal((await sharp(midia.mensagens.at(-1).image).metadata()).format, 'png');
    midia.semTemporarios();
});

test('efeito de áudio cita o áudio correto, usa filtro e limpa arquivos', async t => {
    const entrada = Buffer.from('audio-ficticio');
    const saida = Buffer.from('mp3-ficticio');
    const a = ambiente(t, 'audio', { buffer: entrada, conversoes: [saida] });
    assert.equal(await a.rodar('reverse', [], null, audio), true);
    assert.equal(a.downloads[0].message.audioMessage, audio.body);
    assert.deepEqual(a.chamadas[0].filtros, ['areverse']);
    assert.equal(a.chamadas[0].formato, 'mp3');
    assert.deepEqual(a.chamadas[0].bytesEntrada, entrada);
    assert.deepEqual(a.mensagens[0].react.key, a.chave);
    assert.deepEqual(a.mensagens[1].audio, saida);
    assert.equal(a.mensagens[1].mimetype, 'audio/mpeg');
    assert.equal(a.mensagens[1].ptt, false);
    assert.equal(a.mensagens.length, 3);
    a.semTemporarios();
});

test('falha do conversor de áudio apaga arquivo de entrada e saída parcial', async t => {
    t.mock.method(console, 'error', () => {});
    const a = ambiente(t, 'audio', { buffer: Buffer.from('audio-ficticio'), conversoes: [Error('FFmpeg falhou (simulado)')] });
    await a.rodar('grave', [], audio);
    assert.equal(a.mensagens.some(m => m.audio), false);
    assert.equal(a.mensagens[1].react.text, '❌');
    assert.match(a.mensagens.at(-1).text, /Erro ao aplicar efeito/);
    a.semTemporarios();
});

test('fig vídeo remove também o arquivo parcial do último passe que falha', async t => {
    t.mock.method(console, 'error', () => {});
    const midia = ambiente(t, 'midia', {
        buffer: Buffer.from('video-ficticio'),
        conversoes: Array.from({ length: 4 }, () => Error('FFmpeg falhou (simulado)'))
    });
    await midia.rodar('fig', [], video);
    assert.equal(midia.chamadas.length, 4);
    assert.equal(midia.mensagens.some(m => m.sticker), false);
    assert.match(midia.mensagens.at(-1).text, /Erro ao criar figurinha/);
    midia.semTemporarios();
});

test('fig imagem com fallback de vídeo recusa sticker superior a 1MB', async t => {
    t.mock.method(console, 'log', () => {});
    const midia = ambiente(t, 'midia', {
        buffer: Buffer.from('imagem-ficticia-invalida-no-sharp'),
        conversoes: Array.from({ length: 4 }, () => Buffer.alloc(1024 * 1024 + 1))
    });
    await midia.rodar('fig', [], imagem);
    assert.equal(midia.chamadas.length, 4);
    assert.equal(midia.mensagens.some(m => m.sticker), false);
    assert.match(midia.mensagens.at(-1).text, /pesada|pesado/i);
    midia.semTemporarios();
});
