// ==========================================
// 👑 MONARCAS RPG - ARQUIVO PRINCIPAL
// ==========================================
// Refatorado com suporte a .env, segurança e logging estruturado

// 1. CARREGAMENTO DE VARIÁVEIS DE AMBIENTE & CONFIG
const GLOBAL_CONFIG = require('./src/config');
const { version: BOT_VERSION } = require('./package.json');
const { idsDono, identificarRemetente } = require('./src/engine/dono');
const { entradaPrivacidade } = require('./src/engine/perfil-privado');

// 2. TRATAMENTO DE ERROS GLOBAIS (Pra não cair à toa)
process.on('uncaughtException', e => {
    console.error('🔴 CRITICAL ERROR:', e);
    // process.exit(1); -> REMOVIDO para impedir que o bot caia por erro de arquivo temporário
});

process.on('unhandledRejection', e => {
    console.error('🔴 UNHANDLED REJECTION:', e);
    // process.exit(1); -> REMOVIDO para impedir que o bot caia
});

// 3. BIBLIOTECAS EXTERNAS
const { 
    default: makeWASocket, 
    useMultiFileAuthState, 
    DisconnectReason,
    DEFAULT_CONNECTION_CONFIG
} = require('@whiskeysockets/baileys');
const P = require('pino');
const fs = require('fs-extra');
const path = require('path');
const qrcode = require('qrcode-terminal');
const chalk = require('chalk');

// 4. LOGGER ESTRUTURADO
const logger = {
    info: (msg) => console.log(chalk.cyan('[[ INFO ]] ') + msg),
    success: (msg) => console.log(chalk.green('[[ SUCESSO ]] ') + msg),
    warn: (msg) => console.log(chalk.yellow('[[ AVISO ]] ') + msg),
    error: (msg) => console.log(chalk.red('[[ ERRO ]] ') + msg),
    bot: (msg) => console.log(chalk.magenta('[[ MONARCAS ]] ') + msg),
    debug: (msg) => {
        if (process.env.LOG_LEVEL === 'debug') {
            console.log(chalk.gray('[[ DEBUG ]] ') + msg);
        }
    }
};

if (!GLOBAL_CONFIG || !idsDono(GLOBAL_CONFIG).length) {
    logger.error("❌ ERRO CRÍTICO: Configure NUMERO_DONO (JID completo) e, se verificado, LID_DONO no .env.");
    process.exit(1);
}

// 7. IMPORTAÇÃO DOS MÓDULOS LOCAIS
const { CLIMAS } = require('./src/dados/constantes');
const { respostaDesconhecido, responderErro } = require('./src/engine/respostas');
const { lerJogadores, salvarJogadores, prepararJogadores, backupDiario } = require('./src/engine/jogadores');
const { criarFilaMensagens, criarFluxoMensagens } = require('./src/engine/mensagens');
const filaMensagens = criarFilaMensagens();

// Comandos Modularizados - RPG
const { comandosAdmin }      = require('./src/comandos/admin');
const { comandosGerais }     = require('./src/comandos/geral');
const { comandosAventura }   = require('./src/comandos/aventura');
const { comandosEconomia }   = require('./src/comandos/economia');
const { comandosSocial }     = require('./src/comandos/social');
const { comandosPersonagem } = require('./src/comandos/personagem');
const { comandosTrabalho }   = require('./src/comandos/trabalho');
const { comandosMundo }      = require('./src/comandos/mundo');

// Comandos Modularizados - MULTIMÍDIA & UTILIDADES
const { comandosMidia }      = require('./src/comandos/midia');
const { comandosMediaRecuperada } = require('./src/comandos/media-recuperada');
const { comandosAudio }      = require('./src/comandos/audio');
const { comandosUtilidades } = require('./src/comandos/utilidades');

// 8. SISTEMA DE CLIMA AUTOMÁTICO
let climaGlobal = "ensolarado";

setInterval(() => {
    if (CLIMAS) {
        let chaves = Object.keys(CLIMAS);
        let novoClima = chaves[Math.floor(Math.random() * chaves.length)];
        if (novoClima !== climaGlobal) {
            climaGlobal = novoClima;
            logger.debug(`🌦️ Clima mudou para: ${novoClima.toUpperCase()}`);
        }
    }
}, GLOBAL_CONFIG.CLIMA_CHANGE_INTERVAL);

// 9. RATE LIMITING (ANTI-SPAM)
const rateLimitMap = new Map();

function checkRateLimit(user) {
    const now = Date.now();
    if (!rateLimitMap.has(user)) {
        rateLimitMap.set(user, []);
    }
    
    let requests = rateLimitMap.get(user);
    requests = requests.filter(t => now - t < GLOBAL_CONFIG.RATE_LIMIT_WINDOW);
    
    if (requests.length >= GLOBAL_CONFIG.RATE_LIMIT_MAX_REQUESTS) {
        return false; // Rate limit atingido
    }
    
    requests.push(now);
    rateLimitMap.set(user, requests);
    return true;
}

let reconnectTimer = null;
let isStarting = false;

// ==========================================
// 🚀 INICIALIZAÇÃO DO BOT
// ==========================================
async function start() {
    if (isStarting) return;
    isStarting = true;
    logger.bot(`🟡 Iniciando Monarcas RPG V${BOT_VERSION}...`);
    
    try {
        const { state, saveCreds } = await useMultiFileAuthState('auth_info');
        // Use Baileys' bundled version so startup does not depend on GitHub being reachable.
        const version = DEFAULT_CONNECTION_CONFIG.version;

        const sock = makeWASocket({
            version,
            logger: P({ level: 'silent' }),
            printQRInTerminal: false,
            auth: state,
            browser: ["Monarcas RPG", "Termux", BOT_VERSION]
        });

        sock.ev.on('creds.update', saveCreds);
        const fluxo = criarFluxoMensagens({
            fila: filaMensagens,
            processar: processarMensagem,
            antesDaFila: msg => entradaPrivacidade(sock, msg, identificarRemetente(sock, msg, GLOBAL_CONFIG).id, GLOBAL_CONFIG.PLAYERS_DB_PATH),
            aoErro: (mensagem, erro) => responderErro(sock, mensagem?.key?.remoteJid, erro)
                .catch(falha => logger.error(falha.message)),
            aoSobrecarga: (mensagem, quantidade) => {
                logger.warn(`Fila de comandos cheia: ${quantidade} pedido(s) recusado(s) neste lote.`);
                // Não responder a quem já seria bloqueado pelo modo manutenção.
                const caminho = path.join(__dirname, 'src', 'dados', 'permissoes.json');
                const permissoes = fs.existsSync(caminho) ? fs.readJsonSync(caminho) : {};
                const { id: user, dono } = identificarRemetente(sock, mensagem, GLOBAL_CONFIG);
                if (!user) return;
                if (permissoes.blockedGroups?.includes(mensagem.key.remoteJid)) return;
                if (!dono && (permissoes.blacklist?.some(b => {
                    const base = b.split('@')[0];
                    return user.includes(base) || user.includes(base.slice(-8));
                }) || (permissoes.ownerOnly && !permissoes.whitelist?.includes(user)))) return;
                return sock.sendMessage(mensagem.key.remoteJid, { text: `⏳ O bot está ocupado (${quantidade} pedido(s) não processado(s)). Tente novamente em instantes.` });
            }
        });


        // CONEXÃO
        sock.ev.on('connection.update', (update) => {
            const { connection, lastDisconnect, qr } = update;
            
            if (qr) {
                logger.info("🔳 Escaneie o QR Code abaixo para logar:");
                qrcode.generate(qr, { small: true });
            }
            
            if (connection === 'open') {
                fluxo.abriu();
                isStarting = false;
                if (reconnectTimer) {
                    clearTimeout(reconnectTimer);
                    reconnectTimer = null;
                }
                console.log("\n" + chalk.magenta.bold("============================================="));
                logger.success(chalk.bold(`MONARCAS RPG V${BOT_VERSION} - ONLINE E OPERANTE!`));
                logger.bot(chalk.italic('O Reino está de portas abertas. Pronto para a batalha.'));
                console.log(chalk.magenta.bold("=============================================\n"));
            }
            
            if (connection === 'close') {
                fluxo.fechou();
                isStarting = false;
                const error = lastDisconnect?.error;
                const statusCode = error?.output?.statusCode ?? error?.statusCode;
                logger.warn(`Conexão fechada (status ${statusCode ?? 'desconhecido'}): ${error?.message || 'sem detalhe do Baileys'}`);
                // 440 means another WhatsApp Web socket took over this session.
                // Retrying here creates a loop where both instances keep replacing each other.
                if (statusCode === DisconnectReason.connectionReplaced) {
                    logger.error('Sessão substituída (440). Pare as outras instâncias do bot/WhatsApp Web usando esta sessão e reinicie o Monarcas. Reconexão automática pausada.');
                    return;
                }

                const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
                if (shouldReconnect) {
                    if (!reconnectTimer) {
                        const delay = statusCode === DisconnectReason.restartRequired ? 1000 : 10000;
                        logger.warn(`Tentando reconectar em ${delay / 1000}s...`);
                        reconnectTimer = setTimeout(() => {
                            reconnectTimer = null;
                            start();
                        }, delay);
                    }
                } else {
                    logger.error('Bot desconectado manualmente. O script não irá reiniciar.');
                }
            }
        });

        // ESCUTA DE MENSAGENS
        sock.ev.on('messages.upsert', fluxo.receber);

        async function processarMensagem(msg) {
                const from = msg.key.remoteJid;

                // ======================================================
                // 📨 PARSER DE MENSAGENS EXPANDIDO (Suporta mídia)
                // ======================================================
                // Detecta o tipo de mensagem
                const msgContent = msg.message;
                let body = require('./src/engine/menu').extrairSelecaoMenu(msgContent);
                let msgType = null;

                if (msgContent.conversation) {
                    body = msgContent.conversation;
                    msgType = 'text';
                } else if (msgContent.extendedTextMessage?.text) {
                    body = msgContent.extendedTextMessage.text;
                    msgType = 'text';
                } else if (msgContent.imageMessage) {
                    body = msgContent.imageMessage.caption || '';
                    msgType = 'imageMessage';
                } else if (msgContent.videoMessage) {
                    body = msgContent.videoMessage.caption || '';
                    msgType = 'videoMessage';
                } else if (msgContent.audioMessage) {
                    // Áudio não tem caption, mas pode ser respondido com comando
                    msgType = 'audioMessage';
                } else if (msgContent.stickerMessage) {
                    msgType = 'stickerMessage';
                }

                // Detecta mensagem citada (quoted) para responder com comandos
                const contextInfo = msgContent.extendedTextMessage?.contextInfo ||
                                    msgContent.imageMessage?.contextInfo ||
                                    msgContent.videoMessage?.contextInfo || null;
                const quotedMessage = contextInfo?.quotedMessage || null;
                let quotedMsg = null;
                let quotedType = null;

                if (quotedMessage) {
                    if (quotedMessage.imageMessage) { quotedMsg = quotedMessage.imageMessage; quotedType = 'imageMessage'; }
                    else if (quotedMessage.videoMessage) { quotedMsg = quotedMessage.videoMessage; quotedType = 'videoMessage'; }
                    else if (quotedMessage.audioMessage) { quotedMsg = quotedMessage.audioMessage; quotedType = 'audioMessage'; }
                    else if (quotedMessage.stickerMessage) { quotedMsg = quotedMessage.stickerMessage; quotedType = 'stickerMessage'; }
                }

                // Verifica se é comando
                if (!body.startsWith('.')) return;

                // Identifica apenas o remetente completo ou a sessão autenticada.
                const { id: user, dono: isDonoReal } = identificarRemetente(sock, msg, GLOBAL_CONFIG);
                if (!user) return;

                // ======================================================
                // 🛑 SISTEMA DE PERMISSÕES E BLACKLIST
                // ======================================================
                const permissoesPath = path.join(__dirname, 'src', 'dados', 'permissoes.json');
                if (!fs.existsSync(permissoesPath)) {
                    fs.writeJsonSync(permissoesPath, { ownerOnly: false, whitelist: [], blacklist: [] }, { spaces: 2 });
                }
                const permissoes = fs.readJsonSync(permissoesPath);

                if (!isDonoReal) {
                    let isBlacklisted = permissoes.blacklist && permissoes.blacklist.some(b => {
                        let base = b.split('@')[0];
                        let last8 = base.length > 8 ? base.slice(-8) : base;
                        return user.includes(base) || user.includes(last8);
                    });
                    if (isBlacklisted) {
                        return; // Ignora silenciosamente blacklistados
                    }
                    if (permissoes.ownerOnly && (!permissoes.whitelist || !permissoes.whitelist.includes(user))) {
                        return sock.sendMessage(from, { text: "⛔ O bot está em *Modo Manutenção* (Apenas Dono/Aprovados). Volte mais tarde!" });
                    }
                }

                // ⛔ BLOQUEIO DE GRUPOS
                if (from.endsWith('@g.us')) {
                    let isGroupBlocked = permissoes.blockedGroups && permissoes.blockedGroups.includes(from);
                    // Deixa passar apenas o comando de desbloqueio pelo dono
                    if (isGroupBlocked && (!isDonoReal || !body.startsWith('.unblockgroup'))) {
                        return; // Ignora tudo nesse grupo
                    }
                }

                // RATE LIMITING
                if (!checkRateLimit(user)) {
                    logger.warn('⏱️ Rate limit atingido.');
                    return sock.sendMessage(from, { text: "⏱️ Você está enviando comandos muito rápido. Aguarde um pouco." });
                }

                // Prepara Comando e Argumentos
                const args = body.slice(1).trim().split(/ +/);
                const command = args.shift().toLowerCase().replace(/^\./, '');

                // Log de Console
                logger.debug(`🤖 Comando recebido | Tipo: ${msgType}`);

                // Cada comando carrega um snapshot SQLite; a fila serializa o processamento.
                let db = lerJogadores(GLOBAL_CONFIG.PLAYERS_DB_PATH);

                // ======================================================
                // 🚥 ROTEADOR DE COMANDOS (A ORDEM IMPORTA)
                // ======================================================

                // 1. ADMIN (Poder Supremo)
                if (await comandosAdmin(sock, from, msg, db, user, command, args, GLOBAL_CONFIG.PLAYERS_DB_PATH)) return;

                // 2. GERAL (Ping, Menu, Ajuda)
                if (await comandosGerais(sock, from, msg, db, user, command, args, climaGlobal, GLOBAL_CONFIG.PLAYERS_DB_PATH, isDonoReal)) return;

                // 3. MÍDIA (Figurinhas, Efeitos de Imagem)
                if (await comandosMediaRecuperada(sock, from, msg, command, args)) return;
                if (await comandosMidia(sock, from, msg, db, user, command, args, msgType, quotedMsg, quotedType)) return;

                // 4. ÁUDIO (Efeitos de Áudio)
                if (await comandosAudio(sock, from, msg, db, user, command, args, msgType, quotedMsg, quotedType)) return;

                // 5. UTILIDADES (Dado, Sorteio)
                if (await comandosUtilidades(sock, from, msg, db, user, command, args)) return;

                // 6. SOCIAL (Guilda, Rank, Classe, Setnick)
                if (await comandosSocial(sock, from, msg, db, user, command, args, climaGlobal, GLOBAL_CONFIG.PLAYERS_DB_PATH)) return;

                // 7. AVENTURA (Explorar, Batalha, Curar)
                if (await comandosAventura(sock, from, msg, db, user, command, args, climaGlobal, GLOBAL_CONFIG.PLAYERS_DB_PATH)) return;

                // 8. MUNDO (Inv, Dungeon, Raid, Torre, Viajar, Clima, Duelo)
                if (await comandosMundo(sock, from, msg, db, user, command, args, climaGlobal, GLOBAL_CONFIG.PLAYERS_DB_PATH)) return;

                // 9. ECONOMIA (Loja, Banco, Pix)
                if (await comandosEconomia(sock, from, msg, db, user, command, args, GLOBAL_CONFIG.PLAYERS_DB_PATH)) return;

                // 10. PERSONAGEM (Upar, Pet, Treinar, Rebirth)
                if (await comandosPersonagem(sock, from, msg, db, user, command, args, climaGlobal, GLOBAL_CONFIG.PLAYERS_DB_PATH)) return;

                // 11. TRABALHO (Minerar, Forjar, Pescar)
                if (await comandosTrabalho(sock, from, msg, db, user, command, args, GLOBAL_CONFIG.PLAYERS_DB_PATH)) return;

                // ======================================================
                // 🎁 SISTEMA DE DROP ALEATÓRIO NO CHAT (2% DE CHANCE)
                // ======================================================
                if (from.endsWith('@g.us') && Math.random() < 0.02) {
                    db._VARS_ = db._VARS_ || {};
                    db._VARS_.drops = db._VARS_.drops || {};
                    
                    // Se não tiver um drop ativo nesse grupo (evita spam)
                    if (!db._VARS_.drops[from]) {
                        let goldDrop = Math.floor(Math.random() * 5000) + 1000;
                        let xpDrop = Math.floor(Math.random() * 2000) + 500;
                        
                        db._VARS_.drops[from] = {
                            ouro: goldDrop,
                            xp: xpDrop,
                            timestamp: Date.now()
                        };
                        salvarJogadores(GLOBAL_CONFIG.PLAYERS_DB_PATH, db);
                        
                        setTimeout(() => {
                            sock.sendMessage(from, { text: `🎁 *UMA CAIXA MISTERIOSA CAIU DO CÉU!*\n\nO primeiro jogador que digitar *.resgatar* vai levar os tesouros de dentro dela!` });
                        }, 2500); // Manda o aviso pouco depois da resposta do comando original
                    }
                }

                await sock.sendMessage(from, { text: respostaDesconhecido(command, Boolean(db[user])) });
        }

    } catch (err) {
        isStarting = false;
        logger.error("❌ ERRO NA INICIALIZAÇÃO: " + err.message);
        console.error(err);
        if (!reconnectTimer) {
            reconnectTimer = setTimeout(() => {
                reconnectTimer = null;
                start();
            }, 15000);
        }
    }
}

// Banco e backup precisam estar prontos antes de qualquer conexão/pareamento.
try {
    prepararJogadores(GLOBAL_CONFIG.PLAYERS_DB_PATH, GLOBAL_CONFIG.LEGACY_PLAYERS_DB_PATH);
    backupDiario(GLOBAL_CONFIG.PLAYERS_DB_PATH, GLOBAL_CONFIG.PLAYERS_BACKUP_DIR);
} catch (erro) {
    logger.error('Banco do RPG não está pronto: ' + erro.message);
    process.exit(1);
}
setInterval(() => {
    try { backupDiario(GLOBAL_CONFIG.PLAYERS_DB_PATH, GLOBAL_CONFIG.PLAYERS_BACKUP_DIR); }
    catch (erro) { logger.error('Falha no backup do RPG: ' + erro.message); }
}, 60 * 60 * 1000).unref();
start();
