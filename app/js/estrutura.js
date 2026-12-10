// Interpreta a planilha de planejamento de uma obra, reconhecendo as colunas pelo cabeçalho (não pela posição).
// Aceita o modelo padrão do sistema e planilhas da engenharia no formato "Planilha Unificada".
import { dataExcel } from './xlsx.js';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const CAMPOS_ETAPA = {
  codigo: ['codigo', 'item', 'cod.'],
  nome: ['etapa / subitem', 'etapa/subitem', 'atividade', 'descricao', 'etapa', 'nome'],
  unidade: ['=un.', '=un', '=unidade'],
  peso: ['peso'],
  valor_orcado: ['valor orcado', 'valor da etapa', 'valor (r$)', '=valor'],
  data_inicio: ['inicio previsto', 'inicio', 'data de inicio', 'data inicio'],
  data_fim: ['termino previsto', 'termino', 'fim', 'data de termino', 'data fim'],
  indireta: ['indireta', 'custo indireto'],
};
const CAMPOS_DESEMBOLSO = { competencia: ['mes', 'competencia'], valor: ['previsto original', 'valor previsto', 'previsto (r$)', '=previsto'] };
const CAMPOS_CONTRATACAO = {
  ordem: ['=no', '=nº', '=n°', '=n.'],
  servico: ['terceirizado / servico', 'terceirizado', 'servico'],
  escopo: ['escopo'], atividades: ['atividades'],
  mobilizacao: ['mobilizacao'], desmobilizacao: ['desmobilizacao'],
  cotar_ate: ['cotar ate'], contratar_ate: ['contratar ate'], status: ['status', 'situacao'],
};

// Acha a coluna de cada campo no cabeçalho. Alias com "=" exige nome exato; sem "=", basta começar igual.
function mapear(cab, campos) {
  const c = cab.map(norm);
  const m = {};
  for (const [campo, aliases] of Object.entries(campos)) {
    for (const a of aliases) {
      const exato = a.startsWith('=');
      const alvo = exato ? a.slice(1) : a;
      const i = c.findIndex((h, j) => h && !Object.values(m).includes(j) && (exato ? h === alvo : h.startsWith(alvo)));
      if (i >= 0) { m[campo] = i; break; }
    }
  }
  return m;
}
function acharCabecalho(linhas, campos, obrigatorios) {
  for (let i = 0; i < Math.min(linhas.length, 40); i++) {
    const m = mapear(linhas[i] || [], campos);
    if (obrigatorios.every((k) => k in m)) return { linha: i, m };
  }
  return null;
}
const numero = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/R\$|\s/g, '');
  const n = parseFloat(/,/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) ? n : null;
};
const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());
const codigoDe = (v) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  return String(v).trim();
};
const CODIGO_VALIDO = /^[0-9A-Za-z]+(\.[0-9A-Za-z]+)?$/;
const STATUS = { 'nao iniciado': 'NAO_INICIADO', 'em cotacao': 'EM_COTACAO', contratado: 'CONTRATADO', 'em execucao': 'EM_EXECUCAO', concluido: 'CONCLUIDO', cancelado: 'CANCELADO' };

function lerEtapas(abas, erros, avisos) {
  // Entre as abas com código + nome, usa a que tem mais linhas válidas (de preferência com subitens)
  let melhor = null;
  for (const [nome, linhas] of Object.entries(abas)) {
    const h = acharCabecalho(linhas, CAMPOS_ETAPA, ['codigo', 'nome']);
    if (!h) continue;
    const validas = linhas.slice(h.linha + 1).filter((l) => l && CODIGO_VALIDO.test(codigoDe(l[h.m.codigo])) && texto(l[h.m.nome]));
    const sub = validas.filter((l) => codigoDe(l[h.m.codigo]).includes('.')).length;
    const nota = validas.length + sub * 1000 + ('data_inicio' in h.m ? 100 : 0);
    if (validas.length && (!melhor || nota > melhor.nota)) melhor = { nome, linhas, h, nota };
  }
  if (!melhor) return { etapas: [], aba: null };
  const { m } = melhor.h;
  const etapas = [], vistos = new Set();
  for (const [k, l] of melhor.linhas.slice(melhor.h.linha + 1).entries()) {
    if (!l) continue;
    const codigo = codigoDe(l[m.codigo]), nome = texto(l[m.nome]);
    if (!codigo || !nome) continue;
    if (!CODIGO_VALIDO.test(codigo)) {
      if (/^[0-9]+(\.[0-9A-Za-z]+){2,}$/.test(codigo)) avisos.push(`Linha ${melhor.h.linha + k + 2}: "${codigo}" tem mais de 2 níveis e foi ignorada (o sistema usa etapa e subitem).`);
      continue;
    }
    if (vistos.has(codigo)) { erros.push(`Código ${codigo} aparece mais de uma vez na aba "${melhor.nome}".`); continue; }
    vistos.add(codigo);
    const pai = codigo.includes('.') ? codigo.split('.')[0] : null;
    let peso = 'peso' in m ? numero(l[m.peso]) : null;
    if (peso !== null && peso > 1) peso = peso / 100;
    etapas.push({
      codigo, nome, pai_codigo: pai,
      unidade: 'unidade' in m ? texto(l[m.unidade]) || null : null,
      peso: pai ? peso : null,
      valor_orcado: 'valor_orcado' in m ? Math.round((numero(l[m.valor_orcado]) || 0) * 100) / 100 : 0,
      data_inicio: 'data_inicio' in m ? dataExcel(l[m.data_inicio]) : null,
      data_fim: 'data_fim' in m ? dataExcel(l[m.data_fim]) : null,
      indireta: 'indireta' in m ? /^(s|sim|x|true|1)$/i.test(texto(l[m.indireta])) : false,
    });
  }
  // Sem valor na aba escolhida: procura outra aba com código + valor (ex.: aba Orçamento)
  if (!('valor_orcado' in m)) {
    for (const [nome, linhas] of Object.entries(abas)) {
      if (nome === melhor.nome) continue;
      const h = acharCabecalho(linhas, CAMPOS_ETAPA, ['codigo', 'valor_orcado']);
      if (!h) continue;
      const val = {};
      linhas.slice(h.linha + 1).forEach((l) => { if (l) { const c = codigoDe(l[h.m.codigo]); const v = numero(l[h.m.valor_orcado]); if (c && v) val[c] = Math.round(v * 100) / 100; } });
      if (Object.keys(val).length) { etapas.forEach((e) => { if (val[e.codigo]) e.valor_orcado = val[e.codigo]; }); break; }
    }
  }
  return { etapas, aba: melhor.nome };
}

function lerDesembolso(abas) {
  const nomes = Object.keys(abas).sort((a, b) => (/desembolso/i.test(b) ? 1 : 0) - (/desembolso/i.test(a) ? 1 : 0));
  for (const nome of nomes) {
    const h = acharCabecalho(abas[nome], CAMPOS_DESEMBOLSO, ['competencia', 'valor']);
    if (!h) continue;
    const meses = {};
    for (const l of abas[nome].slice(h.linha + 1)) {
      if (!l) continue;
      const d = dataExcel(l[h.m.competencia]), v = numero(l[h.m.valor]);
      if (!d || v === null) continue;
      const comp = d.slice(0, 7) + '-01';
      meses[comp] = (meses[comp] || 0) + v;
    }
    const lista = Object.entries(meses).sort().map(([competencia, valor]) => ({ competencia, valor: Math.round(valor * 100) / 100 }));
    if (lista.length) return { desembolso: lista, aba: nome };
  }
  return { desembolso: [], aba: null };
}

function lerContratacoes(abas, codigos) {
  for (const [nome, linhas] of Object.entries(abas)) {
    const h = acharCabecalho(linhas, CAMPOS_CONTRATACAO, ['servico', 'contratar_ate']);
    if (!h) continue;
    const { m } = h;
    let grupo = null;
    const lista = [];
    for (const l of linhas.slice(h.linha + 1)) {
      if (!l) continue;
      const preenchidas = l.filter((x) => x !== null && x !== undefined && x !== '');
      // Linha só com um texto = título de grupo (ex.: "INSTALAÇÕES")
      if (preenchidas.length === 1 && typeof preenchidas[0] === 'string') { grupo = preenchidas[0].trim(); continue; }
      const servico = texto(l[m.servico]);
      if (!servico || !(dataExcel(l[m.contratar_ate]) || dataExcel(l[m.cotar_ate]))) continue;
      const atividades = 'atividades' in m ? texto(l[m.atividades]) : '';
      const primeira = (atividades.match(/[0-9A-Za-z]+(\.[0-9A-Za-z]+)?/) || [])[0];
      const raiz = primeira ? primeira.split('.')[0] : null;
      lista.push({
        grupo, servico, escopo: 'escopo' in m ? texto(l[m.escopo]) || null : null,
        atividades: atividades || null, etapa_codigo: raiz && codigos.has(raiz) ? raiz : null,
        mobilizacao: 'mobilizacao' in m ? dataExcel(l[m.mobilizacao]) : null,
        desmobilizacao: 'desmobilizacao' in m ? dataExcel(l[m.desmobilizacao]) : null,
        cotar_ate: 'cotar_ate' in m ? dataExcel(l[m.cotar_ate]) : null,
        contratar_ate: dataExcel(l[m.contratar_ate]),
        status: 'status' in m ? STATUS[norm(l[m.status])] || null : null,
      });
    }
    if (lista.length) return { contratacoes: lista, aba: nome };
  }
  return { contratacoes: [], aba: null };
}

// Resultado: { dados: {etapas, desembolso, contratacoes}, resumo, erros, avisos }
export function interpretar({ abas }, hojeISO = new Date().toISOString().slice(0, 10)) {
  const erros = [], avisos = [];
  const { etapas, aba: abaEtapas } = lerEtapas(abas, erros, avisos);
  const { desembolso, aba: abaDes } = lerDesembolso(abas);
  const codigos = new Set(etapas.map((e) => e.codigo));
  const { contratacoes, aba: abaCon } = lerContratacoes(abas, codigos);

  if (!etapas.length) erros.push('Não encontrei a lista de etapas. A aba precisa de um cabeçalho com as colunas "Código" (ou "Item") e "Etapa / subitem" (ou "Atividade").');
  const raizes = etapas.filter((e) => !e.pai_codigo), subs = etapas.filter((e) => e.pai_codigo);
  for (const s of subs) if (!codigos.has(s.pai_codigo)) erros.push(`O subitem ${s.codigo} não tem a etapa principal ${s.pai_codigo}.`);
  for (const r of raizes) {
    const filhos = subs.filter((s) => s.pai_codigo === r.codigo);
    if (r.valor_orcado > 0 && filhos.some((f) => f.valor_orcado > 0)) erros.push(`Etapa ${r.codigo} tem valor na etapa e nos subitens. Deixe o valor em um nível só.`);
    const pesos = filhos.filter((f) => f.peso !== null);
    if (pesos.length && pesos.length === filhos.length) {
      const soma = pesos.reduce((s, f) => s + f.peso, 0);
      if (Math.abs(soma - 1) > 0.011) avisos.push(`Pesos dos subitens da etapa ${r.codigo} somam ${(soma * 100).toFixed(1).replace('.', ',')}% (deveria ser 100%).`);
    }
  }
  const totalOrcado = Math.round(etapas.reduce((s, e) => s + (e.valor_orcado || 0), 0) * 100) / 100;
  const totalDes = desembolso.reduce((s, d) => s + d.valor, 0);
  if (desembolso.length && totalOrcado > 0 && Math.abs(totalDes - totalOrcado) > totalOrcado * 0.005)
    avisos.push(`A previsão de desembolso soma ${totalDes.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}, diferente do orçado de ${totalOrcado.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`);
  const fimObra = etapas.map((e) => e.data_fim).filter(Boolean).sort().pop();
  if (fimObra && desembolso.length && desembolso[desembolso.length - 1].competencia < fimObra.slice(0, 7) + '-01')
    avisos.push(`A previsão de desembolso termina em ${desembolso[desembolso.length - 1].competencia.slice(5, 7)}/${desembolso[desembolso.length - 1].competencia.slice(0, 4)}, mas o cronograma vai até ${fimObra.split('-').reverse().join('/')}.`);
  const semData = etapas.filter((e) => !e.data_inicio || !e.data_fim).length;
  if (semData && semData < etapas.length) avisos.push(`${semData} etapa(s)/subitem(ns) sem data de início ou término.`);
  const vencidas = contratacoes.filter((c) => (!c.status || ['NAO_INICIADO', 'EM_COTACAO'].includes(c.status)) && c.contratar_ate && c.contratar_ate < hojeISO);
  if (vencidas.length) avisos.push(`${vencidas.length} contratação(ões) com prazo de contratar já vencido: ${vencidas.map((c) => c.servico).join('; ')}.`);

  return {
    dados: { etapas, desembolso, contratacoes },
    resumo: { abaEtapas, abaDes, abaCon, etapas: raizes.length, subitens: subs.length, totalOrcado, meses: desembolso.length, totalDes, contratacoes: contratacoes.length, inicio: etapas.map((e) => e.data_inicio).filter(Boolean).sort()[0] || null, fim: fimObra || null },
    erros, avisos,
  };
}
