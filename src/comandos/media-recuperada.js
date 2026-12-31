// Recuperação seletiva MB-068, baseada nas rotas locais antigas do MonarcasBot
// e no trabalho de Erick. Sem baixadores de sites/cache de mídia/view-once.
const { mkdtemp, writeFile, readFile, stat, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const sharp = require('sharp');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;

const MAX_BYTES = 30 * 1024 * 1024;
const MAX_IMAGEM = 10 * 1024 * 1024;
const MAX_STICKER = 1024 * 1024;
const MAX_AUDIO = 600;
const MAX_VIDEO = 120;
const FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,ogg,wav,flac,aac';
const audioVideo = ['audioMessage', 'videoMessage', 'documentMessage'];
const aliasesBusca = {
    yts: 'youtube', ytsearch: 'youtube', buscaryt: 'youtube', procurar: 'youtube',
    ytm: 'music', buscarmusica: 'music', procurarmusica: 'music', musicas: 'music',
    scs: 'soundcloud', soundcloudsearch: 'soundcloud', buscarsc: 'soundcloud'
};
const grupos = {
    tomp3: ['tomp3', 'toaudio', 'mp3', 'extrairaudio'],
    ss: ['ss', 'somfig', 'figsom', 'figurinhacomsom'],
    sm: ['sm', 'musicafig', 'figmusica', 'stickermusica'],
    tts: ['tts', 'voz'],
    totext: ['totext', 'transcrever']
};
const figurinha = ['fig', 'figurinha', 'sticker', 's'];
const logger = { info() {}, error() {}, warn() {}, debug() {}, trace() {}, child() { return this; } };
const semAcento = x => String(x ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function rota(command, args) {
    if (Object.hasOwn(aliasesBusca, command)) return 'busca';
    if (figurinha.includes(command) && semAcento(args[0]) === 'audio') return 'ss';
    return Object.keys(grupos).find(nome => grupos[nome].includes(command));
}

function restrita(message) {
    return !message || typeof message !== 'object' || Boolean(
        message.protocolMessage || message.viewOnceMessage || message.viewOnceMessageV2 ||
        message.viewOnceMessageV2Extension || message.ephemeralMessage ||
        message.documentWithCaptionMessage || message.editedMessage || message.associatedChildMessage ||
        message.groupStatusMessage || message.groupStatusMessageV2 || message.groupStatusMentionMessage ||
        message.pollCreationOptionImageMessage || message.audioStickerMessage ||
        Object.values(message).some(c => c && typeof c === 'object' && c.viewOnce)
    );
}

// Reutiliza somente a mensagem atual ou a citação explícita do mesmo chat.
// Nunca busca mensagens por ID, histórico, status, cache ou outro chat.
function fontesNormais(msg, jid) {
    if (!msg?.key || msg.key.remoteJid !== jid || restrita(msg.message)) return [];
    const ctx = msg.message.extendedTextMessage?.contextInfo ||
        msg.message.imageMessage?.contextInfo || msg.message.videoMessage?.contextInfo;
    if (!ctx?.quotedMessage) return [msg];
    if (restrita(ctx.quotedMessage) || (ctx.remoteJid && ctx.remoteJid !== jid)) return [];
    if (typeof ctx.stanzaId !== 'string' || !ctx.stanzaId) return [msg];
    return [msg, {
        key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant },
        message: ctx.quotedMessage
    }];
}

function localizar(fontes, tipos) {
    for (const mensagem of fontes) for (const tipo of tipos) {
        const conteudo = mensagem.message[tipo];
        if (!conteudo || conteudo.viewOnce ||
            (tipo === 'documentMessage' && !/^(audio|video)\//i.test(conteudo.mimetype ?? ''))) continue;
        return { mensagem, tipo, conteudo };
    }
}

function ambienteLocal(pasta) {
    return {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        HOME: pasta, LANG: 'C.UTF-8',
        HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', HF_DATASETS_OFFLINE: '1'
    };
}

async function temporario(fn) {
    const pasta = await mkdtemp(path.join(tmpdir(), 'monarcas-recuperacao-'));
    try { return await fn(pasta); }
    finally { await rm(pasta, { recursive: true, force: true }); }
}

async function lerLimitado(arquivo, limite) {
    const dados = await stat(arquivo);
    if (!dados.isFile() || !dados.size || dados.size > limite) throw Error('MEDIA_LIMIT');
    return readFile(arquivo);
}

function lerInicio(texto) {
    if (texto === undefined) return 0;
    if (!/^\d{1,3}(?::[0-5]\d)?$/.test(texto)) return NaN;
    const partes = texto.split(':').map(Number);
    return partes.length === 1 ? partes[0] : partes[0] * 60 + partes[1];
}

function linkBusca(command, termo) {
    const q = encodeURIComponent(termo);
    const tipo = aliasesBusca[command];
    if (tipo === 'music') return 'https://music.youtube.com/search?q=' + q;
    if (tipo === 'soundcloud') return 'https://soundcloud.com/search?q=' + q;
    return 'https://www.youtube.com/results?search_query=' + q;
}

function criarComandosMedia({ baixar = downloadMediaMessage, rodar = promisify(execFile),
    ffmpeg = ffmpegPath, modelo = () => process.env.MONARCAS_TRANSCRIBE_MODEL,
    python = () => process.env.MONARCAS_TRANSCRIBE_PYTHON || 'python3',
    espeak = () => process.env.MONARCAS_ESPEAK_BIN || 'espeak-ng' } = {}) {
    let ocupadas = 0;

    async function download(alvo, sock, limite = MAX_BYTES) {
        if (Number(alvo.conteudo.fileLength) > limite) throw Error('MEDIA_LIMIT');
        const stream = await baixar({...alvo.mensagem, message:{[alvo.tipo]:alvo.conteudo}}, 'stream', { options: { signal: AbortSignal.timeout(30_000) } },
            { logger, reuploadRequest: sock.updateMediaMessage });
        const partes = [];
        let bytes = 0;
        for await (const bloco of stream) {
            bytes += bloco.length;
            if (bytes > limite) throw Error('MEDIA_LIMIT');
            partes.push(Buffer.from(bloco));
        }
        if (!bytes) throw Error('MEDIA_EMPTY');
        return Buffer.concat(partes, bytes);
    }

    async function converter(bytes, extensao, opcoes, limite = MAX_BYTES) {
        return temporario(async pasta => {
            const entrada = path.join(pasta, 'entrada');
            const saida = path.join(pasta, 'saida.' + extensao);
            await writeFile(entrada, bytes, { mode: 0o600 });
            // Impede playlists, concat e protocolos remotos; apenas contêineres
            // comuns de áudio/vídeo enviados no chat passam pelo demuxer.
            await rodar(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
                '-protocol_whitelist', 'file', '-format_whitelist', FORMATS,
                '-i', entrada, ...opcoes, saida],
                { timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, env: ambienteLocal(pasta) });
            return lerLimitado(saida, limite);
        });
    }

    const mp3 = (bytes, duracao, inicio = 0) => converter(bytes, 'mp3', [
        '-ss', String(inicio), '-t', String(duracao), '-map', '0:a:0', '-vn', '-c:a', 'libmp3lame', '-q:a', '5'
    ]);
    const wav = bytes => converter(bytes, 'wav', ['-t', String(MAX_AUDIO + 1), '-map', '0:a:0',
        '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le'], 20 * 1024 * 1024);

    async function visualVideo(bytes, inicio) {
        try {
            return await converter(bytes, 'webp', ['-ss', String(inicio), '-t', '8', '-map', '0:v:0',
                '-vf', 'fps=6,scale=512:512:force_original_aspect_ratio=increase,crop=512:512',
                '-c:v', 'libwebp_anim', '-q:v', '35', '-loop', '0', '-an'], MAX_STICKER);
        } catch {
            const frame = await converter(bytes, 'png', ['-ss', String(inicio), '-map', '0:v:0',
                '-frames:v', '1', '-vf', 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512']);
            return sharp(frame, { limitInputPixels: 1024 * 1024 }).webp({ quality: 75 }).toBuffer();
        }
    }

    async function capa(foto, sock) {
        if (foto) {
            return sharp(await download(foto, sock, MAX_IMAGEM), { limitInputPixels: 16_000_000 })
                .resize(512, 512, { fit: 'cover' }).webp({ quality: 75 }).toBuffer();
        }
        return sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" rx="60" fill="#243447"/><path d="M218 132v200c-19-13-54-9-69 11-16 21 2 48 33 48 37 0 58-21 58-49V183l113-30v124c-19-13-54-9-69 11-16 21 2 48 33 48 37 0 58-21 58-49V91Z" fill="#f9a826"/></svg>'))
            .webp({ quality: 80 }).toBuffer();
    }

    async function narracao(texto) {
        return temporario(async pasta => {
            const entrada = path.join(pasta, 'texto.txt'), saida = path.join(pasta, 'fala.wav');
            await writeFile(entrada, texto, { mode: 0o600 });
            await rodar(espeak(), ['-v', 'pt-br', '-f', entrada, '-w', saida], {
                timeout: 30_000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, env: ambienteLocal(pasta)
            });
            return mp3(await lerLimitado(saida, 20 * 1024 * 1024), 120);
        });
    }

    async function transcrever(bytes, pastaModelo, limpo) {
        const audio = await wav(bytes);
        return temporario(async pasta => {
            const entrada = path.join(pasta, 'audio.wav');
            await writeFile(entrada, audio, { mode: 0o600 });
            const worker = path.join(__dirname, '..', 'media', 'transcrever.py');
            const { stdout } = await rodar(python(), [worker, entrada, pastaModelo, String(MAX_AUDIO)], {
                timeout: 180_000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, env: ambienteLocal(pasta)
            });
            const segmentos = JSON.parse(stdout);
            if (segmentos === null) throw Error('MEDIA_DURATION');
            if (!Array.isArray(segmentos)) throw Error('MEDIA_INVALID');
            return segmentos.filter(s => typeof s.text === 'string' && s.text.trim() &&
                Number.isFinite(s.start) && s.start >= 0 && s.start <= MAX_AUDIO).map(s => {
                const segundos = Math.floor(s.start);
                const minuto = String(Math.floor(segundos / 60)).padStart(2, '0');
                const segundo = String(segundos % 60).padStart(2, '0');
                return (limpo ? '' : `[${minuto}:${segundo}] `) + s.text.trim();
            }).join('\n\n');
        });
    }

    return async function comandosMediaRecuperada(sock, jid, msg, command, args = []) {
        const tipo = rota(command, args);
        if (!tipo) return false;
        const resposta = conteudo => sock.sendMessage(jid, typeof conteudo === 'string' ? { text: conteudo } : conteudo);
        const textoArgs = args.join(' ').trim();
        if (tipo === 'busca') {
            if (!textoArgs || textoArgs.length > 150) await resposta('🔎 Digite o que quer pesquisar (até 150 caracteres).');
            else await resposta('🔎 Abra a pesquisa oficial no serviço: ' + linkBusca(command, textoArgs) +
                '\nNão baixo nem converto músicas/vídeos de sites.');
            return true;
        }
        const fontes = fontesNormais(msg, jid);
        if (!fontes.length) { await resposta('🔒 Só processo mídia normal autorizada deste chat; visualização única não é aceita.'); return true; }
        const alvo = tipo === 'tts' ? null : localizar(fontes, tipo === 'ss' ? ['videoMessage'] : audioVideo);
        if (tipo !== 'tts' && !alvo) {
            await resposta(tipo === 'ss' ? '🎬 Responda a um vídeo normal com .ss (ou .fig audio).'
                : '🎵 Responda a um áudio/vídeo normal autorizado. Não aceito links para baixar mídia.');
            return true;
        }
        const duracaoMax = tipo === 'ss' ? MAX_VIDEO : MAX_AUDIO;
        if (alvo && Number(alvo.conteudo.seconds) > duracaoMax) {
            await resposta(`⏱️ Limite: ${duracaoMax / 60} minutos.`); return true;
        }
        const inicio = tipo === 'ss' ? lerInicio(figurinha.includes(command) ? args[1] : args[0]) : 0;
        if (tipo === 'ss' && (!Number.isFinite(inicio) || inicio >= MAX_VIDEO ||
            (Number(alvo.conteudo.seconds) > 0 && inicio >= Number(alvo.conteudo.seconds)))) {
            await resposta('⏱️ Começo inválido. Use .ss 0:05 para escolher o início.'); return true;
        }
        let pastaModelo;
        if (tipo === 'totext') {
            pastaModelo = modelo();
            if (!pastaModelo || !path.isAbsolute(pastaModelo) || !(await stat(pastaModelo).catch(() => null))?.isDirectory()) {
                await resposta('📝 Transcrição local indisponível: configure faster-whisper e um modelo local (sem download automático).'); return true;
            }
        }
        const citado = fontes[1]?.message;
        const textoCitado = citado?.conversation || citado?.extendedTextMessage?.text;
        const fala = tipo === 'tts' ? (textoArgs || (typeof textoCitado === 'string' ? textoCitado : '')).trim() : '';
        if (tipo === 'tts' && (!fala || [...fala].length > 1000)) {
            await resposta('🗣️ Use .tts Seu texto (até 1000 caracteres) ou responda a texto normal.'); return true;
        }
        if (ocupadas >= 2) { await resposta('⏳ Já estou processando duas mídias; tente novamente depois.'); return true; }
        ocupadas++;
        try {
            await sock.sendMessage(jid, { react: { text: '⏳', key: msg.key } }).catch(() => {});
            if (tipo === 'tts') await resposta({ audio: await narracao(fala), mimetype: 'audio/mpeg', ptt: false });
            else {
                const bytes = await download(alvo, sock);
                if (tipo === 'tomp3') {
                    if (!(Number(alvo.conteudo.seconds) > 0)) await resposta('🎵 Conversão local: até os primeiros 10 minutos do arquivo fornecido.');
                    await resposta({ audio: await mp3(bytes, MAX_AUDIO), mimetype: 'audio/mpeg', ptt: false });
                } else if (tipo === 'totext') {
                    const texto = await transcrever(bytes, pastaModelo, semAcento(args[0]) === 'limpo');
                    if (!texto) await resposta('🔇 Não encontrei fala reconhecível.');
                    else if (texto.length > 3500) await resposta({ document: Buffer.from(texto + '\n'), mimetype: 'text/plain', fileName: 'transcricao.txt' });
                    else await resposta('📝 Transcrição local\n\n' + texto);
                } else {
                    const webp = tipo === 'ss' ? await visualVideo(bytes, inicio) : await capa(localizar(fontes, ['imageMessage']), sock);
                    if (webp.length > MAX_STICKER) throw Error('MEDIA_LIMIT');
                    const audio = await mp3(bytes, duracaoMax - inicio, inicio);
                    // O Baileys 7.0.0-rc14 deste projeto remove os campos de
                    // áudio-sticker no protobuf. Não simular suporte nativo.
                    await resposta('🔊 Nesta versão do Baileys, a figurinha sonora nativa não é suportada. Envio a figurinha visual e o áudio separadamente (até ' +
                        (tipo === 'ss' ? '8s de imagem e 2min de áudio' : '10min de áudio') + ').');
                    await resposta({ sticker: webp });
                    await resposta({ audio, mimetype: 'audio/mpeg', ptt: false });
                }
            }
        } catch (erro) {
            if (erro.message === 'MEDIA_LIMIT') await resposta('📦 Arquivo fora do limite de tamanho do comando.');
            else if (erro.message === 'MEDIA_DURATION') await resposta('⏱️ Transcrição aceita até 10 minutos.');
            else if (tipo === 'tts') await resposta('🗣️ Narração local indisponível. Verifique a instalação do eSpeak NG.');
            else if (tipo === 'totext') await resposta('📝 Não consegui transcrever localmente; verifique o modelo e dependências.');
            else await resposta('❌ Não consegui converter essa mídia normal. Confira se existe faixa de áudio.');
        } finally { ocupadas--; }
        return true;
    };
}

module.exports = { criarComandosMedia, comandosMediaRecuperada: criarComandosMedia(), fontesNormais, rota, linkBusca };
