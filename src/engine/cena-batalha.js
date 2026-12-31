// A rede só recebe identificadores de arte de um vocabulário fechado. Nome, barras
// e atributos são compostos LOCALMENTE sobre a cena; nunca entram no pedido/log.
const sharp = require('sharp');
const axios = require('axios');
const { API_BASE_URL } = require('../config');

const classes = new Set('guerreiro mago ladino clerigo necromante paladino berserker arquimago ilusionista assassino cacador sacerdote inquisidor lich lorde_ossos princesa campones'.split(' '));
const inimigos = new Set([...classes, ...'slime lobo goblin rei_goblin morcego esqueleto troll troll_anciao elemental golem dragao_bebe fenix demonio sombra rei_lich deus_caido dragao_primordial guardiao_torre entrada bau armadilha corredor vazio'.split(' ')]);
const locais = new Set('floresta caverna vulcao abismo dungeon torre'.split(' '));
const id = (valor, aceitos, padrao) => aceitos.has(valor) ? valor : padrao;
const numero = n => Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
const escapar = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const png = Buffer.from('89504e470d0a1a0a','hex');

async function cenaBatalha({ classe, inimigo, local, nome, nomeInimigo, hp, maxhp, mp, maxmp, hpInimigo, maxHpInimigo }) {
    const params = { arte:'1', classe:id(classe,classes,'campones'), monstro:id(inimigo,inimigos,'goblin'), local:id(local,locais,'floresta') };
    const r = await axios.get(API_BASE_URL + '/api/batalha', { params, responseType:'arraybuffer', timeout:15000, maxContentLength:10*1024*1024, maxRedirects:0 });
    const arte = Buffer.from(r.data);
    if (!arte.subarray(0,8).equals(png)) throw Error('Cena indisponível');
    const imagem = sharp(arte, { limitInputPixels:600*400 });
    const meta = await imagem.metadata();
    if (meta.format !== 'png' || meta.width !== 600 || meta.height !== 400) throw Error('Cena incompatível');
    const barra = (x,y,atual,max,cor) => {
        const w = 174 * Math.min(1,numero(atual)/Math.max(1,numero(max)));
        return '<rect x="'+x+'" y="'+y+'" width="174" height="6" rx="3" fill="#535568"/><rect x="'+x+'" y="'+y+'" width="'+w+'" height="6" rx="3" fill="'+cor+'"/>';
    };
    const nomeCurto = s => escapar([...String(s)].slice(0,23).join(''));
    const hud = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="73" fill="#171925" fill-opacity=".94"/><g font-family="sans-serif" fill="white">'
        + '<text x="12" y="20" font-size="15">'+nomeCurto(nome)+'</text><text x="378" y="20" font-size="15">'+nomeCurto(nomeInimigo)+'</text>'
        + '<text x="12" y="37" font-size="12">HP '+numero(hp)+'/'+numero(maxhp)+' · MP '+numero(mp)+'/'+numero(maxmp)+'</text>'
        + '<text x="378" y="37" font-size="12">HP '+numero(hpInimigo)+'/'+numero(maxHpInimigo)+'</text></g>'
        + barra(12,45,hp,maxhp,'#85df91') + barra(12,56,mp,maxmp,'#73baf5') + barra(378,45,hpInimigo,maxHpInimigo,'#e99286') + '</svg>';
    return imagem.composite([{input:Buffer.from(hud)}]).png().toBuffer();
}
module.exports = { cenaBatalha };
