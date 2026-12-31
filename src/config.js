// 📂 src/config.js
// Centralização de configurações e variáveis de ambiente

require('dotenv').config();

function validarApiBase(valor) {
    try {
        const url = new URL(valor || 'https://monarcas-api.vercel.app');
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw Error();
        return url.origin;
    } catch {
        throw new Error('MONARCAS_API_BASE_URL deve ser uma origem HTTPS, sem credenciais nem caminho.');
    }
}

const CONFIG = {
    // 👑 CONFIGURAÇÕES DO DONO
    NUMERO_DONO: (process.env.NUMERO_DONO || "").trim(),
    LID_DONO: (process.env.LID_DONO || "").trim(),
    // Só uma configuração, SEM requisito aprovado, não desbloqueia a classe secreta.
    CLASSE_SECRETA_HABILITADA: process.env.CLASSE_SECRETA_HABILITADA === 'true',
    API_BASE_URL: validarApiBase(process.env.MONARCAS_API_BASE_URL),
    INITIAL_PLAYER_LEVEL: 1,
    INITIAL_PLAYER_GOLD: 100,
    
    // ⚙️ CONFIGURAÇÕES TÉCNICAS
    PLAYERS_DB_PATH: "./src/dados/players.sqlite",
    LEGACY_PLAYERS_DB_PATH: "./src/dados/players.json",
    PLAYERS_BACKUP_DIR: "./src/dados/backups",
    RATE_LIMIT_WINDOW: 1000 * 5, 
    RATE_LIMIT_MAX_REQUESTS: 3,
    CLIMA_CHANGE_INTERVAL: 1000 * 60 * 30, // 30 minutos
};

module.exports = CONFIG;

