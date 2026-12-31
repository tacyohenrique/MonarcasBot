const { RECEITAS, LOOT_ITEMS, CLASSES } = require('../dados/constantes');
const { buscarItem } = require('./busca');

// Recompensas especiais têm código próprio, mas não passam a aparecer nos
// drops dos baús/receitas. Pesca preserva os atributos históricos.
const ESPECIAIS = {
    tridente_poseidon: { nome: 'Tridente de Poseidon (LENDÁRIA)', aliases: ['Tridente de Poseidon'], tipo: 'hibrido', atk: 500, def: 100, hp: 500 },
    foice_leviata: { nome: 'Foice do Leviatã (LENDÁRIA)', aliases: ['Foice do Leviatã'], tipo: 'hibrido', atk: 500, def: 100, hp: 500 },
    espada_lendaria: { nome: 'Espada Excalibur (LENDÁRIA)', aliases: ['Excalibur', 'Espada Excalibur'], tipo: 'hibrido', atk: 500, def: 100, hp: 500 }
};
const EQUIPAMENTOS = Object.freeze({
    ...LOOT_ITEMS,
    ...Object.fromEntries(Object.entries(RECEITAS).filter(([, e]) => e.atk !== undefined)),
    ...ESPECIAIS
});

function podeEquipar(p, dados) {
    const classe = CLASSES[p.classe];
    const base = classe?.base || p.classe;
    if (dados.classe && dados.classe !== p.classe && dados.classe !== base) return false;
    if (classe?.tipo === 'fisico' && dados.tipo === 'magico') return false;
    if (classe?.tipo === 'magico' && dados.tipo === 'fisico') return false;
    return true;
}

function codigoEquipado(p) {
    const e = p.equip;
    if (!e || e.nome === 'Mãos Nuas' || (!e.id && !e.nome && !(e.atk || e.def || e.hp))) return null;
    if (e.id) return e.id;
    return buscarItem(EQUIPAMENTOS, e.nome) || false;
}

// O item antigo volta à mochila ANTES de equipar o novo. Uma ficha antiga
// desconhecida fica intacta e pede revisão, em vez de destruir a arma.
function trocarEquipamento(p, id) {
    const dados = Object.hasOwn(EQUIPAMENTOS, id) ? EQUIPAMENTOS[id] : null;
    const estoque = p.materiais?.[id];
    if (!dados || !Number.isSafeInteger(estoque) || estoque <= 0 || !podeEquipar(p, dados)) return { ok: false, motivo: 'sem_item' };
    const antigo = codigoEquipado(p);
    if (antigo === false) return { ok: false, motivo: 'equipamento_legado' };
    if (antigo === id) return { ok: true, antigo: null, mesmo: true };
    const quantidadeAntiga = antigo ? (p.materiais[antigo] ?? 0) : 0;
    if (antigo && (!Number.isSafeInteger(quantidadeAntiga) || quantidadeAntiga < 0 || quantidadeAntiga === Number.MAX_SAFE_INTEGER)) {
        return { ok: false, motivo: 'estoque_legado' };
    }
    if (antigo) p.materiais[antigo] = quantidadeAntiga + 1;
    p.materiais[id]--;
    if (p.materiais[id] === 0) delete p.materiais[id];
    p.equip = { id, nome: dados.nome, atk: dados.atk || 0, def: dados.def || 0,
        hp: dados.hp || (dados.def ? dados.def * 2 : 0) };
    return { ok: true, antigo };
}

module.exports = { EQUIPAMENTOS, ESPECIAIS, podeEquipar, codigoEquipado, trocarEquipamento };
