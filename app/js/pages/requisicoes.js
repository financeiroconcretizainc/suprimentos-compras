import { sb, S, q, rpc, pode, esc, num, data, dataHora, selo, tabela, apoio, opcoes, acao, toast, ir, $, $$, uuid, hoje, lerNumero, brl, nomeForn } from '../lib.js';

const FILTROS = [['', 'Todas'], ['minhas', 'Minhas'], ['ENVIADA', 'Aguardando aprovação'], ['APROVADA', 'Aprovadas'], ['DEVOLVIDA', 'Devolvidas'], ['ATENDIDA', 'Atendidas']];

export async function lista(el, _, params) {
  const f = params.get('f') || '';
  const ap = await apoio();
  let cons = sb.from('requisicoes').select('*, requisicao_itens(count)').eq('obra_id', S.obraId).order('numero', { ascending: false }).limit(300);
  if (f === 'minhas') cons = cons.eq('solicitante_id', S.user.id);
  else if (f === 'APROVADA') cons = cons.in('status', ['APROVADA', 'EM_COTACAO']);
  else if (f) cons = cons.eq('status', f);
  const reqs = await q(cons);
  el.innerHTML = `
    <div class="cab"><div><h1>Requisições</h1><p class="sub">Pedidos de material e serviço feitos pela obra.</p></div>
      <div class="acoes">${pode('CAMPO', 'ENGENHARIA') ? '<a class="botao prim" href="#/requisicoes/nova">+ Nova requisição</a>' : ''}</div></div>
    <div class="filtros">${FILTROS.map(([k, t]) => `<button class="${k === f ? 'ativo' : ''}" data-f="${k}">${t}</button>`).join('')}</div>
    ${tabela([
      { t: 'Nº', v: (r) => `<b>${r.numero}</b>` },
      { t: 'Precisa em', v: (r) => data(r.data_necessidade) + (r.urgente ? ' <span class="selo erro">urgente</span>' : '') },
      { t: 'Solicitante', v: (r) => esc(ap.U[r.solicitante_id]?.nome || '—') },
      { t: 'Itens', num: 1, v: (r) => r.requisicao_itens?.[0]?.count ?? 0 },
      { t: 'Status', v: (r) => selo(r.status) },
      { t: 'Observação', v: (r) => esc((r.observacao || '').slice(0, 80)) },
    ], reqs, { clicavel: (r) => `#/requisicoes/${r.id}`, vazio: 'Nenhuma requisição neste filtro.' })}`;
  $$('[data-f]', el).forEach((b) => b.addEventListener('click', () => ir('#/requisicoes' + (b.dataset.f ? '?f=' + b.dataset.f : ''))));
}

function opcoesEtapa(etapas, valor) {
  return opcoes(etapas.filter((e) => !e.encerrada || e.id === valor), valor, (e) => e.nome + (e.encerrada ? ' (encerrada)' : ''), 'Etapa…');
}

export async function form(el, id) {
  const ap = await apoio();
  if (!pode('CAMPO', 'ENGENHARIA')) { el.innerHTML = '<div class="aviso erro">Somente Campo e Engenharia abrem requisições.</div>'; return; }
  const abertas = ap.etapas.filter((e) => !e.encerrada);
  if (!abertas.length) {
    el.innerHTML = `<h1>Nova requisição</h1><div class="aviso alerta">Esta obra ainda não tem etapas do orçamento abertas. A Engenharia precisa cadastrar as etapas antes da primeira requisição.</div>
      ${pode('ENGENHARIA') ? '<a class="botao prim" href="#/etapas">Cadastrar etapas</a>' : ''}`;
    return;
  }
  let req = { data_necessidade: hoje(), urgente: false, etapa_padrao_id: abertas[0].id };
  let itens = [];
  if (id) {
    [req] = await q(sb.from('requisicoes').select('*').eq('id', id));
    itens = await q(sb.from('requisicao_itens').select('*').eq('requisicao_id', id));
    if (!req || !['RASCUNHO', 'DEVOLVIDA'].includes(req.status) || req.solicitante_id !== S.user.id) {
      el.innerHTML = '<div class="aviso erro">Esta requisição não pode mais ser editada.</div>'; return;
    }
  }
  const insumos = await q(sb.from('insumos').select('descricao,unidade').eq('ativo', true).order('descricao').limit(2000));
  if (!itens.length) itens = [{ etapa_id: req.etapa_padrao_id }];

  el.innerHTML = `
    <div class="cab"><div><h1>${id ? `Requisição ${req.numero}` : 'Nova requisição'}</h1><p class="sub">Informe o que a obra precisa, em que quantidade e para qual etapa do orçamento.</p></div></div>
    ${req.status === 'DEVOLVIDA' ? `<div class="aviso alerta"><b>Devolvida:</b> ${esc(req.motivo_devolucao)}</div>` : ''}
    <form id="f" class="cartao">
      <div class="campos">
        <div><label>Etapa padrão</label><select id="etapa_padrao">${opcoesEtapa(ap.etapas, req.etapa_padrao_id)}</select></div>
        <div><label>Precisa na obra em</label><input type="date" id="data_necessidade" value="${esc(req.data_necessidade)}" required></div>
        <div><label>&nbsp;</label><label class="check"><input type="checkbox" id="urgente" ${req.urgente ? 'checked' : ''}> Urgente</label></div>
        <div class="largo" id="box-urgencia" ${req.urgente ? '' : 'hidden'}><label>Motivo da urgência</label><input id="motivo_urgencia" value="${esc(req.motivo_urgencia || '')}"></div>
        <div class="largo"><label>Observação</label><textarea id="observacao" placeholder="Local de entrega, referência, marca preferida…">${esc(req.observacao || '')}</textarea></div>
      </div>
      <h3>Itens</h3>
      <div id="itens"></div>
      <datalist id="dl-insumos">${insumos.map((i) => `<option value="${esc(i.descricao)}">`).join('')}</datalist>
      <button type="button" id="add" class="peq" style="margin-top:.5rem">+ Item</button>
      <div class="linha-acoes">
        <button type="button" id="salvar">Salvar rascunho</button>
        <button type="button" id="enviar" class="prim">Salvar e enviar para aprovação</button>
        <a class="botao" href="${id ? '#/requisicoes/' + id : '#/requisicoes'}">Cancelar</a>
      </div>
    </form>`;

  const tbody = $('#itens', el);
  const unidadeDe = Object.fromEntries(insumos.map((i) => [i.descricao, i.unidade]));
  function linha(it) {
    const tr = document.createElement('div');
    tr.className = 'item-rec item-req';
    tr.innerHTML = `<div class="campos">
        <div style="grid-column:1/-1"><label>Descrição</label><input class="i-desc" list="dl-insumos" value="${esc(it.descricao || '')}" placeholder="Ex.: Cimento CP II 50kg"></div>
        <div><label>Unidade</label><input class="i-un" value="${esc(it.unidade || '')}" placeholder="UN, SC, M3…"></div>
        <div><label>Quantidade</label><input class="i-qtd" inputmode="decimal" value="${it.quantidade ?? ''}"></div>
        <div style="grid-column:span 2"><label>Etapa</label><select class="i-etapa">${opcoesEtapa(ap.etapas, it.etapa_id || $('#etapa_padrao').value)}</select></div>
        <div style="grid-column:1/-1" class="box-just" ${ap.E[it.etapa_id]?.encerrada ? '' : 'hidden'}><label>Justificativa (etapa encerrada)</label><input class="i-just" value="${esc(it.justificativa_etapa || '')}"></div>
      </div>
      <button type="button" class="peq perigo i-del" style="margin-top:.5rem">Remover item</button>`;
    tr.querySelector('.i-desc').addEventListener('change', (e) => { const u = unidadeDe[e.target.value]; if (u && !tr.querySelector('.i-un').value) tr.querySelector('.i-un').value = u; });
    tr.querySelector('.i-etapa').addEventListener('change', (e) => { tr.querySelector('.box-just').hidden = !ap.E[e.target.value]?.encerrada; });
    tr.querySelector('.i-del').addEventListener('click', () => { tr.remove(); if (!tbody.children.length) tbody.append(linha({})); });
    return tr;
  }
  itens.forEach((it) => tbody.append(linha(it)));
  $('#add', el).addEventListener('click', () => tbody.append(linha({ etapa_id: $('#etapa_padrao').value })));
  $('#urgente', el).addEventListener('change', (e) => { $('#box-urgencia').hidden = !e.target.checked; });

  async function salvar(enviar) {
    const linhas = $$('#itens .item-req', el).map((tr) => ({
      descricao: tr.querySelector('.i-desc').value.trim(), unidade: tr.querySelector('.i-un').value.trim().toUpperCase(),
      quantidade: lerNumero(tr.querySelector('.i-qtd').value), etapa_id: tr.querySelector('.i-etapa').value || null,
      justificativa_etapa: tr.querySelector('.i-just').value.trim() || null,
    })).filter((l) => l.descricao || l.quantidade);
    if (!linhas.length) throw new Error('Inclua ao menos um item.');
    for (const l of linhas) {
      if (!l.descricao || !l.unidade || !(l.quantidade > 0) || !l.etapa_id) throw new Error('Preencha descrição, unidade, quantidade maior que zero e etapa em todos os itens.');
    }
    const urgente = $('#urgente').checked;
    if (urgente && !$('#motivo_urgencia').value.trim()) throw new Error('Informe o motivo da urgência.');
    const cab = { etapa_padrao_id: $('#etapa_padrao').value || null, data_necessidade: $('#data_necessidade').value, urgente,
      motivo_urgencia: urgente ? $('#motivo_urgencia').value.trim() : null, observacao: $('#observacao').value.trim() || null };
    const rid = id || uuid();
    if (id) {
      await q(sb.from('requisicoes').update(cab).eq('id', id));
      await q(sb.from('requisicao_itens').delete().eq('requisicao_id', id));
    } else {
      await q(sb.from('requisicoes').insert({ id: rid, obra_id: S.obraId, solicitante_id: S.user.id, status: 'RASCUNHO', ...cab }));
    }
    await q(sb.from('requisicao_itens').insert(linhas.map((l) => ({ id: uuid(), requisicao_id: rid, ...l }))));
    if (enviar) { await rpc('fn_enviar_requisicao', { p_req: rid }); toast('Requisição enviada para aprovação.'); } else toast('Rascunho salvo.');
    ir('#/requisicoes/' + rid);
  }
  acao($('#salvar', el), () => salvar(false));
  acao($('#enviar', el), () => salvar(true));
}

export async function detalhe(el, id) {
  const ap = await apoio();
  const [r] = await q(sb.from('requisicoes').select('*').eq('id', id));
  if (!r) { el.innerHTML = '<div class="aviso erro">Requisição não encontrada.</div>'; return; }
  const itens = await q(sb.from('requisicao_itens').select('*').eq('requisicao_id', id).order('descricao'));
  const verValor = pode('ENGENHARIA', 'SUPRIMENTOS', 'ADMINISTRATIVO', 'DIRETORIA');
  const ocs = verValor ? await q(sb.from('ordens_compra').select('id,numero,status,valor_total,fornecedor_id').eq('requisicao_id', id)) : [];
  const meu = r.solicitante_id === S.user.id;
  const podeCorrigirEtapa = r.status === 'ENVIADA' && pode('ENGENHARIA');

  el.innerHTML = `
    <div class="cab"><div><h1>Requisição ${r.numero} ${selo(r.status)}</h1>
      <p class="sub">Aberta por ${esc(ap.U[r.solicitante_id]?.nome || '—')} em ${dataHora(r.criado_em)}</p></div>
      <div class="acoes"><a class="botao" href="#/requisicoes">← Voltar</a></div></div>
    ${r.motivo_devolucao ? `<div class="aviso ${r.status === 'REPROVADA' ? 'erro' : 'alerta'}"><b>${r.status === 'REPROVADA' ? 'Reprovada' : 'Devolvida'}:</b> ${esc(r.motivo_devolucao)}</div>` : ''}
    <div class="cartao"><dl class="dl">
      <dt>Precisa em</dt><dd>${data(r.data_necessidade)} ${r.urgente ? `<span class="selo erro">urgente</span> ${esc(r.motivo_urgencia || '')}` : ''}</dd>
      <dt>Etapa padrão</dt><dd>${esc(ap.E[r.etapa_padrao_id]?.nome || '—')}</dd>
      <dt>Observação</dt><dd>${esc(r.observacao || '—')}</dd>
      ${r.aprovador_id ? `<dt>Decisão</dt><dd>${esc(ap.U[r.aprovador_id]?.nome || '')} em ${dataHora(r.aprovado_em)}</dd>` : ''}
    </dl></div>
    <h2>Itens</h2>
    ${tabela([
      { t: 'Descrição', v: (i) => esc(i.descricao) }, { t: 'Unid.', v: (i) => esc(i.unidade) }, { t: 'Qtd.', num: 1, v: (i) => num(i.quantidade) },
      { t: 'Etapa', v: (i) => podeCorrigirEtapa
        ? `<select data-item="${i.id}">${opcoesEtapa(ap.etapas, i.etapa_id)}</select>`
        : esc(ap.E[i.etapa_id]?.nome || '—') + (i.etapa_informada_id ? ` <small class="sub">(corrigida; informada: ${esc(ap.E[i.etapa_informada_id]?.nome || '')})</small>` : '') + (i.justificativa_etapa ? `<br><small class="sub">${esc(i.justificativa_etapa)}</small>` : '') },
    ], itens)}
    ${podeCorrigirEtapa ? '<button id="salvar-etapas" class="peq" style="margin-top:.5rem">Salvar correção de etapas</button>' : ''}
    ${ocs.length ? `<h2>Ordens de compra geradas</h2>${tabela([{ t: 'OC', v: (o) => `<b>${o.numero}</b>` }, { t: 'Fornecedor', v: (o) => esc(nomeForn(ap.F[o.fornecedor_id])) }, { t: 'Valor', num: 1, v: (o) => brl(o.valor_total) }, { t: 'Status', v: (o) => selo(o.status, 'oc') }], ocs, { clicavel: (o) => '#/compras/' + o.id })}` : ''}
    <div class="linha-acoes" id="acoes"></div>`;

  const A = $('#acoes', el);
  const botao = (txt, cls, fn) => { const b = document.createElement('button'); b.textContent = txt; if (cls) b.className = cls; A.append(b); acao(b, fn); };
  const recarregar = () => detalhe(el, id);

  if (meu && ['RASCUNHO', 'DEVOLVIDA'].includes(r.status) && pode('CAMPO', 'ENGENHARIA')) {
    botao('Enviar para aprovação', 'prim', async () => { await rpc('fn_enviar_requisicao', { p_req: id }); toast('Enviada para aprovação.'); recarregar(); });
    botao('Editar', '', () => ir(`#/requisicoes/${id}/editar`));
  }
  if (r.status === 'ENVIADA' && pode('ENGENHARIA', 'DIRETORIA')) {
    botao('Aprovar', 'ok', async () => { await rpc('fn_decidir_requisicao', { p_req: id, p_decisao: 'APROVADA', p_motivo: null }); toast('Requisição aprovada.'); recarregar(); });
    botao('Devolver para ajuste', '', async () => {
      const m = prompt('O que precisa ser ajustado?'); if (!m) return;
      await rpc('fn_decidir_requisicao', { p_req: id, p_decisao: 'DEVOLVIDA', p_motivo: m }); toast('Devolvida ao solicitante.'); recarregar();
    });
    botao('Reprovar', 'perigo', async () => {
      const m = prompt('Motivo da reprovação:'); if (!m) return;
      await rpc('fn_decidir_requisicao', { p_req: id, p_decisao: 'REPROVADA', p_motivo: m }); toast('Requisição reprovada.'); recarregar();
    });
  }
  if (['APROVADA', 'EM_COTACAO'].includes(r.status) && pode('SUPRIMENTOS')) {
    botao('Gerar ordem de compra', 'prim', () => ir('#/compras/nova?req=' + id));
    if (r.status === 'APROVADA') botao('Marcar em cotação', '', async () => { await rpc('fn_status_requisicao_suprimentos', { p_req: id, p_status: 'EM_COTACAO' }); recarregar(); });
    if (ocs.some((o) => o.status !== 'CANCELADA')) botao('Marcar como atendida', '', async () => { await rpc('fn_status_requisicao_suprimentos', { p_req: id, p_status: 'ATENDIDA' }); toast('Requisição atendida.'); recarregar(); });
    botao('Cancelar requisição', 'perigo', async () => {
      if (!confirm('Cancelar esta requisição?')) return;
      await rpc('fn_status_requisicao_suprimentos', { p_req: id, p_status: 'CANCELADA' }); recarregar();
    });
  }
  acao($('#salvar-etapas', el), async () => {
    for (const s of $$('select[data-item]', el)) {
      const it = itens.find((i) => i.id === s.dataset.item);
      if (s.value && s.value !== it.etapa_id) await q(sb.from('requisicao_itens').update({ etapa_id: s.value }).eq('id', it.id));
    }
    toast('Etapas corrigidas. A etapa informada original fica registrada.'); recarregar();
  });
}
