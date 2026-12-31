const { CLASSES } = require('../dados/constantes');
const NIVEL_TROCA_GRATIS = 5;

function classeVisivel(id) {
    return Object.hasOwn(CLASSES, id) && id !== 'princesa';
}

// Não há requisito aprovado para desbloquear a classe secreta. Uma flag
// sozinha NÃO concede a classe; um critério validado precisa ser implementado.
function classeSecretaLiberada(_config, _jogador) {
    return false;
}

function classeBasePublica(id) { return classeVisivel(id) && !CLASSES[id].req_rebirth; }
function podeTrocarCedo(p) {
    return Boolean(p && classeBasePublica(p.classe) && (p.rebirth || 0) === 0 &&
        Number.isSafeInteger(p.nivel) && p.nivel >= 1 && p.nivel <= NIVEL_TROCA_GRATIS &&
        Number.isFinite(p.hp) && p.hp > 0 && !p.trocaClasseGratisUsada && !p.combate?.ativo && !p.dungeon_estado && !p.pvp);
}

module.exports = { classeVisivel, classeBasePublica, classeSecretaLiberada, podeTrocarCedo, NIVEL_TROCA_GRATIS };
