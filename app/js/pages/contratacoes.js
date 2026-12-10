import { sb, S, q, pode, esc, data, tabela, apoio, opcoes, opcoesEtapa, acao, toast, ir, $, $$, uuid, nomeForn, obraAtual } from '../lib.js';

export const STATUS_CONTRATACAO = { NAO_INICIADO: 'Não iniciado', EM_COTACAO: 'Em cotação', CONTRATADO: 'Contratado', EM_EXECUCAO: 'Em execução', CONCLUIDO: 'Concluído', CANCELADO: 'Cancelado' };
export const SITUACAO = {
  CONTRATACAO_ATRASADA: ['Contratação atrasada', 'erro'], COTACAO_ATRASADA: ['Cotação atrasada', 'alerta'],
  PROXIMOS_30_DIAS: ['Contratar em até 30 dias', 'info'], NO_PRAZO: ['No prazo', ''], OK: ['Resolvido', 'ok'],
};
const FILTROS = [['', 'A contratar'], ['atrasadas', 'Atrasadas'], ['30', 'Próximos 30 dias'], ['todas', 'Todas']];

export async function lista(el, _, params) {
  const f = params.get('f') || '';
  const edita = pode('ENGENHARIA', 'SUPRIMENTOS');
  const o = obraAtual();
  const [ap, todas] = await Promise.all([apoio(), q(sb.from('vw_plano_contratacao').select('*').eq('obra_id', S.obraId).order('ordem', { nullsFirst: false }).order('contratar_ate'))]);
  const conta = (fn) => todas.filter(fn).length;
  const atrasada = (p) => ['CONTRATACAO_ATRASADA', 'COTACAO_ATRASADA'].includes(p.situacao);
  const linhas = todas.filter((p) => (f === 'todas' ? true : f === 'atrasadas' ? atrasada(p) : f === '30' ? p.situacao === 'PROXIMOS_30_DIAS' : p.situacao !== 'OK'));
  const selo = (p) => { const [t, c] = SITUACAO[p.situacao] || [p.situacao, '']; return `<span class="selo ${c}">${esc(t)}</span>`; };
  let grupoAnterior = null;
  el.innerHTML = `
    <div class="cab"><div><h1>Plano de contratação</h1><p class="sub">${esc(o.codigo)} · terceirizados da obra e prazos para cotar e contratar.</p></div>
      ${edita ? '<div class="acoes"><button class="prim" id="novo">+ Novo serviço</button></div>' : ''}</div>
    <div class="grade" style="margin-bottom:1rem">
      <a class="indicador ${conta(atrasada) ? 'acao' : 'zero'}" href="#/contratacoes?f=atrasadas"><div class="rot">Atrasadas</div><div class="val">${conta(atrasada)}</div></a>
      <a class="indicador ${conta((p) => p.situacao === 'PROXIMOS_30_DIAS') ? '' : 'zero'}" href="#/contratacoes?f=30"><div class="rot">Contratar em até 30 dias</div><div class="val">${conta((p) => p.situacao === 'PROXIMOS_30_DIAS')}</div></a>
      <div class="indicador ${conta((p) => p.status === 'EM_COTACAO') ? '' : 'zero'}"><div class="rot">Em cotação</div><div class="val">${conta((p) => p.status === 'EM_COTACAO')}</div></div>
      <div class="indicador zero"><div class="rot">Contratados / concluídos</div><div class="val">${conta((p) => ['CONTRATADO', 'EM_EXECUCAO', 'CONCLUIDO'].includes(p.status))} de ${todas.length}</div></div>
    </div>
    <div class="filtros">${FILTROS.map(([k, t]) => `<button class="${k === f ? 'ativo' : ''}" data-f="${k}">${t}</button>`).join('')}</div>
    ${tabela([
      { t: 'Serviço', v: (p) => { const g = p.grupo && p.grupo !== grupoAnterior ? `<small class="sub">${esc(p.grupo)}</small><br>` : ''; grupoAnterior = p.grupo; return `${g}<b>${esc(p.servico)}</b>${p.escopo ? `<br><small class="sub">${esc(p.escopo)}</small>` : ''}`; } },
      { t: 'Etapa', v: (p) => esc(ap.E[p.etapa_id]?.rotulo || '') + (p.atividades ? `<br><small class="sub">${esc(p.atividades)}</small>` : '') },
      { t: 'Cotar até', v: (p) => data(p.cotar_ate) },
      { t: 'Contratar até', v: (p) => `<b>${data(p.contratar_ate)}</b>` + (p.situacao !== 'OK' && p.dias_para_contratar !== null ? `<br><small class="sub">${p.dias_para_contratar < 0 ? `${-p.dias_para_contratar} dia(s) de atraso` : `faltam ${p.dias_para_contratar} dia(s)`}</small>` : '') },
      { t: 'Mobilização', v: (p) => data(p.mobilizacao) },
      { t: 'Situação', v: selo },
      { t: 'Status', v: (p) => esc(STATUS_CONTRATACAO[p.status] || p.status) + (p.cotacoes_recebidas ? `<br><small class="sub">${p.cotacoes_recebidas} cotação(ões)</small>` : '') },
      { t: 'Fornecedor', v: (p) => esc(p.fornecedor_id ? nomeForn(ap.F[p.fornecedor_id]) : '') },
      ...(edita ? [{ t: '', v: (p) => `<button class="peq" data-ed="${p.id}">Editar</button>` }] : []),
    ], linhas, { vazio: todas.length ? 'Nada neste filtro.' : 'Nenhum serviço no plano. Importe a planilha da obra em Etapas ou inclua aqui.' })}
    ${edita ? '<div class="cartao" id="editor" style="margin-top:1rem" hidden></div>' : ''}`;
  $$('[data-f]', el).forEach((b) => b.addEventListener('click', () => ir('#/contratacoes' + (b.dataset.f ? '?f=' + b.dataset.f : ''))));
  if (!edita) return;
  const P = Object.fromEntries(todas.map((p) => [p.id, p]));
  function editor(p = {}) {
    const box = $('#editor', el);
    box.hidden = false;
    const c = (k, t, tipo = 'text') => `<div><label>${t}</label><input id="p-${k}" type="${tipo}" value="${esc(p[k] ?? '')}"></div>`;
    box.innerHTML = `<h3 style="margin-top:0">${p.id ? esc(p.servico) : 'Novo serviço a contratar'}</h3><div class="campos">
      <div style="grid-column:span 2"><label>Serviço</label><input id="p-servico" value="${esc(p.servico || '')}"></div>
      ${c('grupo', 'Grupo')}
      <div class="largo"><label>Escopo</label><input id="p-escopo" value="${esc(p.escopo || '')}"></div>
      <div><label>Etapa principal</label><select id="p-etapa">${opcoesEtapa(ap.etapas.filter((e) => e.nivel === 1), p.etapa_id, '—')}</select></div>
      ${c('atividades', 'Atividades (códigos)')}
      ${c('cotar_ate', 'Cotar até', 'date')}${c('contratar_ate', 'Contratar até', 'date')}${c('mobilizacao', 'Mobilização', 'date')}${c('desmobilizacao', 'Desmobilização', 'date')}
      <div><label>Status</label><select id="p-status">${Object.entries(STATUS_CONTRATACAO).map(([k, t]) => `<option value="${k}" ${k === (p.status || 'NAO_INICIADO') ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      ${c('cotacoes_recebidas', 'Cotações recebidas', 'number')}
      <div><label>Fornecedor contratado</label><select id="p-forn">${opcoes(ap.fornecedores.filter((x) => x.ativo !== false || x.id === p.fornecedor_id), p.fornecedor_id, nomeForn, '—')}</select></div>
      <div class="largo"><label>Observação</label><input id="p-observacao" value="${esc(p.observacao || '')}"></div>
    </div><div class="linha-acoes"><button class="prim" id="p-salvar">Salvar</button><button id="p-fechar">Fechar</button>${p.id ? '<button class="perigo" id="p-excluir">Excluir</button>' : ''}</div>`;
    $('#p-fechar', box).addEventListener('click', () => { box.hidden = true; });
    acao($('#p-salvar', box), async () => {
      const v = (k) => $('#p-' + k, box).value.trim() || null;
      const reg = { servico: v('servico'), grupo: v('grupo'), escopo: v('escopo'), atividades: v('atividades'), etapa_id: $('#p-etapa', box).value || null,
        cotar_ate: v('cotar_ate'), contratar_ate: v('contratar_ate'), mobilizacao: v('mobilizacao'), desmobilizacao: v('desmobilizacao'),
        status: $('#p-status', box).value, cotacoes_recebidas: parseInt(v('cotacoes_recebidas') || '0', 10) || 0,
        fornecedor_id: $('#p-forn', box).value || null, observacao: v('observacao') };
      if (!reg.servico) throw new Error('Informe o serviço.');
      if (['CONTRATADO', 'EM_EXECUCAO'].includes(reg.status) && !reg.fornecedor_id) throw new Error('Informe o fornecedor contratado.');
      if (p.id) await q(sb.from('plano_contratacao').update(reg).eq('id', p.id));
      else await q(sb.from('plano_contratacao').insert({ id: uuid(), obra_id: S.obraId, ordem: todas.length + 1, ...reg }));
      toast('Salvo.'); lista(el, _, params);
    });
    acao($('#p-excluir', box), async () => {
      if (!confirm(`Excluir "${p.servico}" do plano?`)) return;
      await q(sb.from('plano_contratacao').delete().eq('id', p.id));
      toast('Excluído.'); lista(el, _, params);
    });
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  $('#novo', el).addEventListener('click', () => editor({}));
  $$('[data-ed]', el).forEach((b) => b.addEventListener('click', () => editor(P[b.dataset.ed])));
}
