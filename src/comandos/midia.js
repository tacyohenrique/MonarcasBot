// 📂 src/comandos/midia.js
// Módulo de Figurinhas e Efeitos de Imagem
const sharp = require('sharp');
const fs = require('fs-extra');
const path = require('path');
const ffmpeg = require('fluent-ffmpeg');
const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
const { downloadMediaMessage } = require('@whiskeysockets/baileys');

// Configura o caminho do ffmpeg
ffmpeg.setFfmpegPath(ffmpegPath);

// Pasta temporária
const TMP_DIR = path.join(__dirname, '..', '..', 'tmp');
fs.ensureDirSync(TMP_DIR);

/**
 * Converte um buffer de imagem em figurinha (WebP 512x512, cover mode, sem bordas)
 */
async function imageToSticker(buffer) {
  return await sharp(buffer)
    .resize(512, 512, {
      fit: 'cover',        // Preenche o quadrado inteiro, cortando o excesso
      position: 'centre'   // Centraliza o crop
    })
    .webp({ quality: 80 })
    .toBuffer();
}

/**
 * Converte um buffer de vídeo em figurinha animada (WebP)
 * Multi-pass: tenta configurações progressivamente mais agressivas até caber em 1MB
 */
async function videoToSticker(buffer) {
    // Cada conversão possui seu próprio diretório (inclusive com relógio idêntico).
    const pastaConversao = fs.mkdtempSync(path.join(TMP_DIR, 'fig-'));
    const inputPath = path.join(pastaConversao, 'entrada.mp4');

    // Configurações progressivas: cada pass é mais agressivo
    const passes = [
        { maxTime: 10, fps: 8,  size: 512, quality: 25, label: 'Alta' },
        { maxTime: 8,  fps: 6,  size: 384, quality: 15, label: 'Média' },
        { maxTime: 6,  fps: 5,  size: 256, quality: 10, label: 'Baixa' },
    ];

    try {
        fs.writeFileSync(inputPath, buffer);

        for (const pass of passes) {
            const outputPath = path.join(pastaConversao, `stk_${pass.label}.webp`);
            try {
                await new Promise((resolve, reject) => {
                    ffmpeg(inputPath)
                        .inputOptions([`-t`, `${pass.maxTime}`]) // Corta o vídeo
                        .addOutputOptions([
                            '-vcodec', 'libwebp',
                            '-vf', `fps=fps=${pass.fps},scale=${pass.size}:${pass.size}:flags=lanczos:force_original_aspect_ratio=increase,crop=${pass.size}:${pass.size}`,
                            '-lossless', '0',
                            '-compression_level', '5',
                            '-q:v', `${pass.quality}`,
                            '-loop', '0',
                            '-preset', 'default',
                            '-an',
                            '-vsync', '0'
                        ])
                        .toFormat('webp')
                        .save(outputPath)
                        .on('end', resolve)
                        .on('error', reject);
                });

                const stickerBuffer = fs.readFileSync(outputPath);
                fs.unlinkSync(outputPath);

                // Se coube em 1MB, sucesso!
                if (stickerBuffer.length <= 1024 * 1024) {
                    console.log(`✅ Figurinha criada no pass ${pass.label} (${(stickerBuffer.length / 1024).toFixed(0)}KB)`);
                    return stickerBuffer;
                }

                console.log(`⚠️ Pass ${pass.label}: ${(stickerBuffer.length / 1024).toFixed(0)}KB > 1MB, tentando próximo...`);
            } catch (e) {
                if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
                console.error(`❌ Pass ${pass.label} falhou:`, e.message);
            }
        }

        // Se nenhum pass funcionou, retorna o último resultado mesmo assim
        // (a checagem de tamanho nos comandos vai barrar se necessário)
        const lastPath = path.join(pastaConversao, 'stk_final.webp');
        await new Promise((resolve, reject) => {
            ffmpeg(inputPath)
                .inputOptions([`-t`, `4`]) // Último recurso: só 4 segundos
                .addOutputOptions([
                    '-vcodec', 'libwebp',
                    '-vf', `fps=fps=4,scale=200:200:flags=lanczos:force_original_aspect_ratio=increase,crop=200:200`,
                    '-lossless', '0',
                    '-compression_level', '6',
                    '-q:v', '5',
                    '-loop', '0',
                    '-preset', 'default',
                    '-an',
                    '-vsync', '0'
                ])
                .toFormat('webp')
                .save(lastPath)
                .on('end', resolve)
                .on('error', reject);
        });
        const finalBuffer = fs.readFileSync(lastPath);
        fs.unlinkSync(lastPath);
        console.log(`⚠️ Pass Final (Emergência): ${(finalBuffer.length / 1024).toFixed(0)}KB`);
        return finalBuffer;

    } finally {
        fs.rmSync(pastaConversao, { recursive: true, force: true });
    }
}

/**
 * Baixa mídia de uma mensagem do WhatsApp
 */
async function baixarMidia(msg, sock) {
    try {
        const buffer = await downloadMediaMessage(
            msg,
            'buffer',
            {},
            {
                logger: { info: () => {}, error: () => {}, warn: () => {}, debug: () => {}, trace: () => {}, child: () => ({ info: () => {}, error: () => {}, warn: () => {}, debug: () => {}, trace: () => {} }) },
                reuploadRequest: sock.updateMediaMessage
            }
        );
        return buffer;
    } catch (err) {
        console.error('Erro ao baixar mídia:', err.message);
        return null;
    }
}

async function comandosMidia(sock, from, msg, db, user, command, args, msgType, quotedMsg, quotedType) {
    // ==========================================
    // 🖼️ FIGURINHA DE IMAGEM / VÍDEO (.fig)
    // ==========================================
    if (command === 'fig' || command === 'figurinha' || command === 'sticker' || command === 's') {

        // CASO 1: Mensagem É uma imagem com legenda .fig
        if (msgType === 'imageMessage') {
            const buffer = await baixarMidia(msg, sock);
            if (!buffer) return sock.sendMessage(from, { text: "❌ Não consegui baixar a imagem." });

            // Checa se é GIF/vídeo disfarçado
            const mimetype = msg.message?.imageMessage?.mimetype || '';
            const isVideo = mimetype.includes('video') || mimetype.includes('gif');

            try {
                if (isVideo) {
                    const sticker = await videoToSticker(buffer);
                    if (sticker.length > 1024 * 1024) return sock.sendMessage(from, { text: "❌ GIF muito pesado." });
                    await sock.sendMessage(from, { sticker });
                } else {
                    const sticker = await imageToSticker(buffer);
                    await sock.sendMessage(from, { sticker });
                }
                return true;
            } catch (e) {
                // Fallback: tenta o outro método
                try {
                    const sticker = isVideo ? await imageToSticker(buffer) : await videoToSticker(buffer);
                    if (sticker.length > 1024 * 1024) return sock.sendMessage(from, { text: "❌ Mídia muito pesada pra figurinha." });
                    await sock.sendMessage(from, { sticker });
                    return true;
                } catch (e2) {
                    console.error('Erro fig imagem:', e.message);
                    return sock.sendMessage(from, { text: "❌ Erro ao criar figurinha." });
                }
            }
        }

        // CASO 2: Mensagem É um vídeo com legenda .fig
        if (msgType === 'videoMessage') {
            await sock.sendMessage(from, { text: "⏳ Processando vídeo... aguarde." });
            const buffer = await baixarMidia(msg, sock);
            if (!buffer) return sock.sendMessage(from, { text: "❌ Não consegui baixar o vídeo." });

            try {
                const sticker = await videoToSticker(buffer);
                // Verifica se o arquivo não ficou muito grande ( > 1MB)
                if (sticker.length > 1024 * 1024) {
                    return sock.sendMessage(from, { text: "❌ Vídeo muito longo/pesado pra figurinha. Tente com um vídeo mais curto." });
                }
                await sock.sendMessage(from, { sticker });
                return true;
            } catch (e) {
                console.error('Erro fig vídeo:', e);
                return sock.sendMessage(from, { text: "❌ Erro ao criar figurinha de vídeo." });
            }
        }

        // CASO 3: Respondeu a uma imagem (ou GIF disfarçado de imagem)
        if (quotedType === 'imageMessage' && quotedMsg) {
            // GIFs e vídeos podem vir como imageMessage em certos casos
            const mimetype = quotedMsg.mimetype || '';
            const isVideo = mimetype.includes('video') || mimetype.includes('gif') || quotedMsg.gifPlayback;

            if (isVideo) {
                // É um GIF/vídeo, redireciona pro processamento de vídeo
                await sock.sendMessage(from, { text: "⏳ Processando GIF... aguarde." });
                const fakeMsg = { ...msg, message: { imageMessage: quotedMsg } };
                const buffer = await baixarMidia(fakeMsg, sock);
                if (!buffer) return sock.sendMessage(from, { text: "❌ Não consegui baixar o GIF." });

                try {
                    const sticker = await videoToSticker(buffer);
                    if (sticker.length > 1024 * 1024) {
                        return sock.sendMessage(from, { text: "❌ GIF muito pesado pra figurinha." });
                    }
                    await sock.sendMessage(from, { sticker });
                    return true;
                } catch (e) {
                    console.error('Erro fig gif quoted:', e);
                    return sock.sendMessage(from, { text: "❌ Erro ao criar figurinha do GIF." });
                }
            }

            // É uma imagem normal
            const fakeMsg = { ...msg, message: { imageMessage: quotedMsg } };
            const buffer = await baixarMidia(fakeMsg, sock);
            if (!buffer) return sock.sendMessage(from, { text: "❌ Não consegui baixar a imagem." });

            try {
                const sticker = await imageToSticker(buffer);
                await sock.sendMessage(from, { sticker });
                return true;
            } catch (e) {
                // FALLBACK: Se sharp falhou, pode ser um vídeo/GIF mal identificado
                console.log('⚠️ imageToSticker falhou, tentando como vídeo...');
                try {
                    const sticker = await videoToSticker(buffer);
                    if (sticker.length > 1024 * 1024) {
                        return sock.sendMessage(from, { text: "❌ Mídia muito pesada pra figurinha." });
                    }
                    await sock.sendMessage(from, { sticker });
                    return true;
                } catch (e2) {
                    console.error('Erro fig quoted (imagem e vídeo falharam):', e.message);
                    return sock.sendMessage(from, { text: "❌ Formato não suportado pra figurinha." });
                }
            }
        }

        // CASO 4: Respondeu a um vídeo
        if (quotedType === 'videoMessage' && quotedMsg) {
            await sock.sendMessage(from, { text: "⏳ Processando vídeo... aguarde." });
            const fakeMsg = { ...msg, message: { videoMessage: quotedMsg } };
            const buffer = await baixarMidia(fakeMsg, sock);
            if (!buffer) return sock.sendMessage(from, { text: "❌ Não consegui baixar o vídeo." });

            try {
                const sticker = await videoToSticker(buffer);
                if (sticker.length > 1024 * 1024) {
                    return sock.sendMessage(from, { text: "❌ Vídeo muito pesado. Tente um mais curto." });
                }
                await sock.sendMessage(from, { sticker });
                return true;
            } catch (e) {
                console.error('Erro fig vídeo quoted:', e);
                return sock.sendMessage(from, { text: "❌ Erro ao criar figurinha de vídeo." });
            }
        }

        // CASO 5: Respondeu a uma figurinha (transforma de volta em imagem)
        if (quotedType === 'stickerMessage' && quotedMsg) {
            const fakeMsg = { ...msg, message: { stickerMessage: quotedMsg } };
            const buffer = await baixarMidia(fakeMsg, sock);
            if (!buffer) return sock.sendMessage(from, { text: "❌ Não consegui baixar a figurinha." });

            try {
                // Converte WebP de volta para PNG
                const imgBuffer = await sharp(buffer).png().toBuffer();
                await sock.sendMessage(from, { image: imgBuffer, caption: "🖼️ Figurinha convertida em imagem!" });
                return true;
            } catch (e) {
                return sock.sendMessage(from, { text: "❌ Erro ao converter figurinha." });
            }
        }


        return sock.sendMessage(from, { text: "🖼️ *COMO USAR:*\n\n1️⃣ Envie uma *imagem* com legenda *.fig*\n2️⃣ Envie um *vídeo* com legenda *.fig*\n3️⃣ *Responda* uma imagem/vídeo com *.fig*" });
    }

    // ==========================================
    // 🎨 EFEITOS DE IMAGEM
    // ==========================================

    // Pega o buffer de imagem (do próprio msg ou do quoted)
    async function getImageBuffer() {
        if (msgType === 'imageMessage') {
            return await baixarMidia(msg, sock);
        }
        if (quotedType === 'imageMessage' && quotedMsg) {
            const fakeMsg = { ...msg, message: { imageMessage: quotedMsg } };
            return await baixarMidia(fakeMsg, sock);
        }
        return null;
    }

    // 🌫️ BLUR
    if (command === 'blur') {
        const buffer = await getImageBuffer();
        if (!buffer) return sock.sendMessage(from, { text: "❌ Responda ou envie uma *imagem* com *.blur*" });

        try {
            const result = await sharp(buffer).blur(15).toBuffer();
            await sock.sendMessage(from, { image: result, caption: "🌫️ Imagem com blur aplicado!" });
            return true;
        } catch (e) {
            return sock.sendMessage(from, { text: "❌ Erro ao aplicar blur." });
        }
    }

    // 🔄 INVERTER CORES (negativo)
    if (command === 'inverter' || command === 'negativo') {
        const buffer = await getImageBuffer();
        if (!buffer) return sock.sendMessage(from, { text: "❌ Responda ou envie uma *imagem* com *.inverter*" });

        try {
            const result = await sharp(buffer).negate({ alpha: false }).toBuffer();
            await sock.sendMessage(from, { image: result, caption: "🔄 Cores invertidas!" });
            return true;
        } catch (e) {
            return sock.sendMessage(from, { text: "❌ Erro ao inverter cores." });
        }
    }

    // ⬛ PRETO E BRANCO
    if (command === 'cinza' || command === 'pb' || command === 'bw') {
        const buffer = await getImageBuffer();
        if (!buffer) return sock.sendMessage(from, { text: "❌ Responda ou envie uma *imagem* com *.cinza*" });

        try {
            const result = await sharp(buffer).grayscale().toBuffer();
            await sock.sendMessage(from, { image: result, caption: "⬛ Preto e branco aplicado!" });
            return true;
        } catch (e) {
            return sock.sendMessage(from, { text: "❌ Erro ao converter em P&B." });
        }
    }

    // 🪞 ESPELHAR
    if (command === 'espelhar' || command === 'flip') {
        const buffer = await getImageBuffer();
        if (!buffer) return sock.sendMessage(from, { text: "❌ Responda ou envie uma *imagem* com *.espelhar*" });

        try {
            const result = await sharp(buffer).flop().toBuffer();  // flop = horizontal flip
            await sock.sendMessage(from, { image: result, caption: "🪞 Imagem espelhada!" });
            return true;
        } catch (e) {
            return sock.sendMessage(from, { text: "❌ Erro ao espelhar imagem." });
        }
    }

    // 🔃 ROTACIONAR
    if (command === 'girar' || command === 'rotacionar') {
        const graus = args[0] === undefined ? 90 : Number(args[0]);
        if (!Number.isSafeInteger(graus) || Math.abs(graus) > 3600) {
            return sock.sendMessage(from, { text: "❌ Informe um ângulo inteiro entre -3600 e 3600 graus." });
        }
        const buffer = await getImageBuffer();
        if (!buffer) return sock.sendMessage(from, { text: "❌ Responda ou envie uma *imagem* com *.girar*" });

        try {
            const result = await sharp(buffer).rotate(graus).toBuffer();
            await sock.sendMessage(from, { image: result, caption: `🔃 Girado ${graus}° graus!` });
            return true;
        } catch (e) {
            return sock.sendMessage(from, { text: "❌ Erro ao girar imagem." });
        }
    }

    // ==========================================
    // 🖼️ STICKER → IMAGEM (.toimg)
    // ==========================================
    if (command === 'toimg' || command === 'toimage' || command === 'tofoto') {
        // Pega sticker do quoted
        if (quotedType !== 'stickerMessage' || !quotedMsg) {
            return sock.sendMessage(from, { text: "🖼️ *Responda uma figurinha* com *.toimg* pra converter em imagem!" });
        }

        const fakeMsg = { ...msg, message: { stickerMessage: quotedMsg } };
        const buffer = await baixarMidia(fakeMsg, sock);
        if (!buffer) return sock.sendMessage(from, { text: "❌ Não consegui baixar a figurinha." });

        try {
            const imgBuffer = await sharp(buffer).png().toBuffer();
            await sock.sendMessage(from, { image: imgBuffer, caption: "🖼️ Figurinha convertida em imagem!" });
            return true;
        } catch (e) {
            console.error('Erro toimg:', e.message);
            return sock.sendMessage(from, { text: "❌ Erro ao converter figurinha em imagem." });
        }
    }

    // ==========================================
    // 🎬 STICKER ANIMADO → VÍDEO / GIF (.tovid / .togif)
    // ==========================================
    if (command === 'tovid' || command === 'tovideo' || command === 'togif') {
        const isGif = command === 'togif';

        if (quotedType !== 'stickerMessage' || !quotedMsg) {
            return sock.sendMessage(from, { text: `🎬 *Responda uma figurinha animada* com *.${command}* pra converter!` });
        }

        const fakeMsg = { ...msg, message: { stickerMessage: quotedMsg } };
        const buffer = await baixarMidia(fakeMsg, sock);
        if (!buffer) return sock.sendMessage(from, { text: "❌ Não consegui baixar a figurinha." });

        // Detecta se é animada via header ANIM
        const isAnimated = buffer.toString('hex').includes('414e494d');

        if (!isAnimated) {
            try {
                const imgBuffer = await sharp(buffer).png().toBuffer();
                await sock.sendMessage(from, { image: imgBuffer, caption: "🖼️ Essa figurinha é estática! Use *.toimg* pra converter em imagem." });
                return true;
            } catch (e) {
                return sock.sendMessage(from, { text: "❌ Erro ao processar figurinha." });
            }
        }

        // É animada — Pipeline: Sharp (WebP→GIF) → FFmpeg (GIF→MP4)
        await sock.sendMessage(from, { react: { text: "⏳", key: msg.key } });

        let pastaConversao;
        let gifPath;

        try {
            pastaConversao = fs.mkdtempSync(path.join(TMP_DIR, 'tovid-'));
            gifPath = path.join(pastaConversao, 'entrada.gif');
            const mp4Path = path.join(pastaConversao, 'saida.mp4');

            // PASSO 1: Detecta a área de conteúdo (remove padding transparente/branco da fig)
            let cropOptions = null;
            try {
                const trimResult = await sharp(buffer)
                    .trim({ threshold: 30 })
                    .toBuffer({ resolveWithObject: true });

                const tLeft = Math.abs(trimResult.info.trimOffsetLeft || 0);
                const tTop = Math.abs(trimResult.info.trimOffsetTop || 0);
                const tWidth = trimResult.info.width;
                const tHeight = trimResult.info.height;

                // Só aplica crop se detectou padding real (conteúdo menor que o quadro)
                if (tWidth > 10 && tHeight > 10 && (tLeft > 0 || tTop > 0)) {
                    cropOptions = { left: tLeft, top: tTop, width: tWidth, height: tHeight };
                }
            } catch (trimErr) {
                console.log('⚠️ Trim detection falhou, segue sem crop:', trimErr.message);
            }

            // PASSO 2: sharp converte WebP animado → GIF, com crop se detectado
            let sharpPipeline = sharp(buffer, { animated: true });
            if (cropOptions) {
                sharpPipeline = sharpPipeline.extract(cropOptions);
            }
            const gifBuffer = await sharpPipeline.gif().toBuffer();

            fs.writeFileSync(gifPath, gifBuffer);

            // PASSO 2: ffmpeg converte GIF → MP4 (GIF é universalmente suportado)
            await new Promise((resolve, reject) => {
                ffmpeg(gifPath)
                    .inputOptions(['-y'])
                    .addOutputOptions([
                        '-movflags', 'faststart',
                        '-pix_fmt', 'yuv420p',
                        '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
                        '-c:v', 'libx264',
                        '-preset', 'ultrafast',
                        '-crf', '20'
                    ])
                    .toFormat('mp4')
                    .save(mp4Path)
                    .on('end', resolve)
                    .on('error', (err) => {
                        console.error('FFmpeg GIF→MP4 erro:', err.message);
                        reject(err);
                    });
            });

            const videoBuffer = fs.readFileSync(mp4Path);
            await sock.sendMessage(from, {
                video: videoBuffer,
                gifPlayback: isGif,
                caption: isGif ? "🎬 Figurinha convertida em GIF!" : "🎬 Figurinha convertida em vídeo!"
            });
            await sock.sendMessage(from, { react: { text: "🎬", key: msg.key } });
            return true;
        } catch (e) {
            console.error('Erro tovid pipeline:', e.message);
            // Fallback: tenta mandar o GIF direto se existir
            if (gifPath && fs.existsSync(gifPath)) {
                try {
                    const gifBuf = fs.readFileSync(gifPath);
                    await sock.sendMessage(from, {
                        video: gifBuf,
                        gifPlayback: isGif,
                        caption: "🎬 Figurinha convertida! (Fallback)"
                    });
                    return true;
                } catch (e2) { /* ignora */ }
            }
            // Último recurso: primeiro frame como imagem
            try {
                const imgBuffer = await sharp(buffer).png().toBuffer();
                await sock.sendMessage(from, { image: imgBuffer, caption: "⚠️ Não rolou converter pra vídeo, mas aqui tá o primeiro frame!" });
                return true;
            } catch (e3) {
                return sock.sendMessage(from, { text: "❌ Erro ao converter figurinha animada." });
            }
        } finally {
            if (pastaConversao) fs.rmSync(pastaConversao, { recursive: true, force: true });
        }
    }

    // ==========================================
    // 💬 QUOTE / FRASE: composição local, sem foto, telefone ou nome de terceiro.
    // ==========================================
    if (command === 'quote' || command === 'frase' || command === 'citacao') {
        const contexto = msg.message?.extendedTextMessage?.contextInfo;
        const { desembrulharEfemera } = require('../engine/mensagens');
        const { normalizarJid } = require('../engine/dono');
        const autor = normalizarJid(user);
        const citado = normalizarJid(contexto?.participant);
        const qm = desembrulharEfemera(contexto?.quotedMessage);
        const negar = () => sock.sendMessage(from, { text: '💬 Responda a uma mensagem normal enviada pela sua conta neste mesmo chat, com .quote. O bot não gera citações de outras contas.' });
        if (!desembrulharEfemera(msg.message) || !autor || !citado || !qm || typeof contexto.stanzaId !== 'string' || !contexto.stanzaId.trim() ||
            msg.key?.remoteJid !== from || (contexto.remoteJid && contexto.remoteJid !== from)) return negar();

        // JID e LID diferentes só são considerados da mesma pessoa se o
        // próprio grupo confirma ambos no mesmo registro, sem ambiguidade.
        if (from.endsWith('@g.us')) {
            const { membrosPvP, linhaMembro } = require('../engine/membros-pvp');
            const membros = await membrosPvP(sock, from);
            const origem = linhaMembro(membros, autor);
            if (!origem || origem !== linhaMembro(membros, citado)) return negar();
        } else if (normalizarJid(from) !== autor || autor !== citado) return negar();

        const fonte = qm.conversation || qm.extendedTextMessage?.text || qm.imageMessage?.caption || qm.videoMessage?.caption;
        if (typeof fonte !== 'string') return negar();
        // O texto é fornecido pelo solicitante, não um atestado de autoria:
        // não usar aliases customizados nem atribuir a um terceiro.
        const visivel = fonte.replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').trim();
        if (!/[^\s\p{Cf}]/u.test(visivel)) return negar();
        const chars = [...visivel];
        const texto = chars.slice(0,200).join('') + (chars.length > 200 ? '…' : '');
        const escapeXml = t => t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
        const linhas = [];
        let linha = '';
        for (const palavra of texto.split(/\s+/)) {
            const partes = [...palavra];
            while (partes.length) {
                const pedaco = partes.splice(0,26).join('');
                if ([...linha+' '+pedaco].length > 26) { if(linha) linhas.push(linha); linha=pedaco; }
                else linha = linha ? linha+' '+pedaco : pedaco;
            }
        }
        if(linha) linhas.push(linha);
        if(linhas.length > 8) { linhas.length=8; linhas[7]=[...linhas[7]].slice(0,25).join('')+'…'; }
        const tamanho = linhas.length > 6 ? 30 : 38;
        const altura = tamanho + 12;
        const y = 315 - (linhas.length - 1) * altura / 2;
        const conteudo = linhas.map((l,n)=>`<text x="814" y="${y+n*altura}" font-family="sans-serif" font-size="${tamanho}" fill="#fff" text-anchor="middle">${escapeXml(l)}</text>`).join('');
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">' +
            '<rect width="1200" height="630" fill="#151421"/><rect width="420" height="630" fill="#272338"/>' +
            '<circle cx="210" cy="315" r="112" fill="#453953"/><text x="210" y="375" font-family="sans-serif" font-size="180" text-anchor="middle" fill="#d7b779">“</text>' +
            conteudo + '<text x="815" y="580" fill="#b5aec9" font-family="sans-serif" font-size="20" text-anchor="middle">Citação fornecida • arte gerada</text></svg>';
        try {
            const imagem = await sharp(Buffer.from(svg)).png().toBuffer();
            await sock.sendMessage(from,{image:imagem});
            return true;
        } catch {
            console.error('Falha local ao gerar citação.');
            return sock.sendMessage(from,{text:'❌ Erro ao gerar a citação. Tente novamente.'});
        }
    }

    return false;
}

module.exports = { comandosMidia };
