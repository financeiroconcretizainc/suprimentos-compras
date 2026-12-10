import { sb, S, q, rpc, pode, esc, num, brl, data, dataHora, selo, tabela, apoio, opcoes, acao, toast, ir, $, $$, uuid, lerNumero, nomeForn, obraAtual, anexosDe, htmlAnexos, enviarAnexo } from '../lib.js';

const FILTROS = [['', 'Todas'], ['RASCUNHO', 'Rascunho/reprovadas'], ['AGUARDANDO_APROVACAO', 'Aguardando aprovação'], ['APROVADA', 'Aprovadas (enviar)'],
  ['ENVIADA', 'Enviadas'], ['RECEBIDA_PARCIAL', 'Recebidas parcial'], ['RECEBIDA', 'Recebidas'], ['CANCELADA', 'Canceladas']];
const FORMAS = ['PIX', 'BOLETO', 'TRANSFERENCIA', 'CARTAO', 'DINHEIRO', 'OUTRO'];
const NOME_FORMA = { PIX: 'Pix', BOLETO: 'Boleto', TRANSFERENCIA: 'Transferência', CARTAO: 'Cartão', DINHEIRO: 'Dinheiro', OUTRO: 'Outro' };

export async function lista(el, _, params) {
  const f = params.get('f') || '';
  const ap = await apoio();
  let cons = sb.from('ordens_compra').select('*').eq('obra_id', S.obraId).order('numero', { ascending: false }).limit(500);
  if (f === 'RASCUNHO') cons = cons.in('status', ['RASCUNHO', 'REPROVADA']); else if (f) cons = cons.eq('status', f);
  const ocs = await q(cons);
  const total = ocs.filter((o) => o.status !== 'CANCELADA').reduce((s, o) => s + +o.valor_total, 0);
  el.innerHTML = `
    <div class="cab"><div><h1>Ordens de compra</h1><p class="sub">Da emissão ao recebimento. Acima da alçada, a OC só sai com aprovação da Diretoria.</p></div>
      <div class="acoes">${pode('SUPRIMENTOS') ? '<a class="botao prim" href="#/compras/nova">+ Nova OC</a>' : ''}</div></div>
    <div class="filtros">${FILTROS.map(([k, t]) => `<button class="${k === f ? 'ativo' : ''}" data-f="${k}">${t}</button>`).join('')}</div>
    ${tabela([
      { t: 'OC', v: (o) => `<b>${o.numero}</b>` },
      { t: 'Fornecedor', v: (o) => esc(nomeForn(ap.F[o.fornecedor_id])) },
      { t: 'Emissão', v: (o) => data(o.emitida_em) },
      { t: 'Previsão', v: (o) => data(o.previsao_entrega) },
      { t: 'Valor', num: 1, v: (o) => brl(o.valor_total) },
      { t: 'Status', v: (o) => selo(o.status, 'oc') },
    ], ocs, { clicavel: (o) => '#/compras/' + o.id, vazio: 'Nenhuma OC neste filtro.',
      rodape: ocs.length ? `<td colspan="4">${ocs.length} OCs (sem as canceladas)</td><td class="num">${brl(total)}</td><td></td>` : '' })}`;
  $$('[data-f]', el).forEach((b) => b.addEventListener('click', () => ir('#/compras' + (b.dataset.f ? '?f=' + b.dataset.f : ''))));
}

export async function form(el, id, params) {
  const ap = await apoio();
  if (!pode('SUPRIMENTOS')) { el.innerHTML = '<div class="aviso erro">Somente Suprimentos emite ordens de compra.</div>'; return; }
  const alcada = await rpc('fn_alcada_obra', { p_obra: S.obraId });
  let oc = { frete: 0, pagamento_antecipado: false };
  let itens = [];
  let req = null;
  const reqId = id ? null : params.get('req');
  if (id) {
    [oc] = await q(sb.from('ordens_compra').select('*').eq('id', id));
    if (!oc || !['RASCUNHO', 'REPROVADA'].includes(oc.status)) { el.innerHTML = '<div class="aviso erro">Esta OC já foi emitida e não pode ser alterada. Cancele e emita outra, se preciso.</div>'; return; }
    itens = (await q(sb.from('oc_itens').select('*').eq('oc_id', id))).map((i) => ({ ...i, incluir: true }));
    if (oc.requisicao_id) [req] = await q(sb.from('requisicoes').select('*').eq('id', oc.requisicao_id));
  } else if (reqId) {
    [req] = await q(sb.from('requisicoes').select('*').eq('id', reqId));
    if (!req || !['APROVADA', 'EM_COTACAO'].includes(req.status)) { el.innerHTML = '<div class="aviso erro">A requisição precisa estar aprovada para virar OC.</div>'; return; }
    const ri = await q(sb.from('requisicao_itens').select('*').eq('requisicao_id', reqId));
    const ja = await q(sb.from('oc_itens').select('requisicao_item_id, quantidade, ordens_compra!inner(status)').in('requisicao_item_id', ri.map((i) => i.id)).neq('ordens_compra.status', 'CANCELADA'));
    const pedido = {}; ja.forEach((x) => { pedido[x.requisicao_item_id] = (pedido[x.requisicao_item_id] || 0) + +x.quantidade; });
    itens = ri.map((i) => {
      const resta = Math.max(0, +i.quantidade - (pedido[i.id] || 0));
      return { requisicao_item_id: i.id, insumo_id: i.insumo_id, descricao: i.descricao, unidade: i.unidade, quantidade: resta || i.quantidade, etapa_id: i.etapa_id, desconto: 0, incluir: resta > 0, jaPedido: pedido[i.id] || 0, pedidoReq: +i.quantidade };
    });
    oc.observacao = req.observacao || '';
  }
  if (!itens.length) itens = [{ incluir: true, desconto: 0 }];
  const fornAtivos = ap.fornecedores.filter((f) => f.ativo !== false || f.id === oc.fornecedor_id);
  const grupos = [...new Set(ap.tipos.map((t) => t.grupo))];
  const opTipos = (v) => '<option value="">Tipo de custo…</option>' + grupos.map((g) => `<optgroup label="${esc(g)}">${ap.tipos.filter((t) => t.grupo === g).map((t) => `<option value="${t.id}" ${t.id === v ? 'selected' : ''}>${esc(t.nome)}</option>`).join('')}</optgroup>`).join('');
  const etapasOC = ap.etapas.filter((e) => !e.encerrada);

  el.innerHTML = `
    <div class="cab"><div><h1>${id ? `OC ${oc.numero} (${oc.status === 'REPROVADA' ? 'reprovada' : 'rascunho'})` : 'Nova ordem de compra'}</h1>
      <p class="sub">${req ? `A partir da requisição ${req.numero}.` : 'OC sem requisição: informe a etapa de cada item.'} Alçada desta obra: <b>${brl(alcada)}</b> por OC.</p></div></div>
    ${oc.motivo_reprovacao ? `<div class="aviso erro"><b>Reprovada:</b> ${esc(oc.motivo_reprovacao)}</div>` : ''}
    <form class="cartao" id="f">
      <div class="campos">
        <div class="largo"><label>Fornecedor</label><select id="fornecedor" required>${opcoes(fornAtivos, oc.fornecedor_id, (f) => nomeForn(f) + (f.cpf_cnpj ? ' · ' + f.cpf_cnpj : ''))}</select>
          <small class="sub">Não está na lista? <a href="#/fornecedores">Cadastre o fornecedor</a> e volte.</small></div>
        <div><label>Nº do orçamento do fornecedor</label><input id="numero_orcamento" value="${esc(oc.numero_orcamento || '')}"></div>
        <div><label>Previsão de entrega</label><input type="date" id="previsao_entrega" value="${esc(oc.previsao_entrega || '')}"></div>
        <div><label>Forma de pagamento</label><select id="forma_pagamento"><option value="">—</option>${FORMAS.map((x) => `<option ${x === oc.forma_pagamento ? 'selected' : ''} value="${x}">${NOME_FORMA[x]}</option>`).join('')}</select></div>
        <div><label>Condição de pagamento</label><input id="condicao_pagamento" placeholder="Ex.: 28 dias, à vista" value="${esc(oc.condicao_pagamento || '')}"></div>
        <div><label>Frete (R$)</label><input id="frete" inputmode="decimal" value="${oc.frete || 0}"></div>
        <div><label>&nbsp;</label><label class="check"><input type="checkbox" id="pagamento_antecipado" ${oc.pagamento_antecipado ? 'checked' : ''}> Pagamento antecipado</label></div>
        <div class="largo"><label>Observação para o fornecedor</label><textarea id="observacao">${esc(oc.observacao || '')}</textarea></div>
      </div>
      <h3>Itens</h3>
      <div class="tabela-wrap"><table><thead><tr>${req ? '<th></th>' : ''}<th>Descrição</th><th>Unid.</th><th class="num">Qtd.</th><th class="num">Preço unit.</th><th class="num">Desconto R$</th><th>Tipo de custo</th><th>Etapa</th><th class="num">Total</th>${req ? '' : '<th></th>'}</tr></thead>
        <tbody id="itens"></tbody>
        <tfoot><tr><td colspan="${req ? 8 : 7}">Itens + frete</td><td class="num" id="total">—</td>${req ? '' : '<td></td>'}</tr></tfoot></table></div>
      ${req ? '' : '<button type="button" class="peq" id="add" style="margin-top:.5rem">+ Item</button>'}
      <div id="aviso-alcada"></div>
      <div class="linha-acoes">
        <button type="button" id="salvar">Salvar rascunho</button>
        <button type="button" id="emitir" class="prim">Salvar e emitir</button>
        <a class="botao" href="${id ? '#/compras/' + id : req ? '#/requisicoes/' + req.id : '#/compras'}">Cancelar</a>
      </div>
    </form>`;

  const tbody = $('#itens', el);
  function linha(it) {
    const tr = document.createElement('tr');
    tr.innerHTML = `${req ? `<td><input type="checkbox" class="i-inc" ${it.incluir ? 'checked' : ''} title="Incluir nesta OC"></td>` : ''}
      <td style="min-width:200px"><input class="i-desc" value="${esc(it.descricao || '')}" ${req ? 'readonly' : ''}>${it.jaPedido ? `<small class="sub">Já pedido em outra OC: ${num(it.jaPedido)} de ${num(it.pedidoReq)}</small>` : ''}</td>
      <td style="width:80px"><input class="i-un" value="${esc(it.unidade || '')}" ${req ? 'readonly' : ''}></td>
      <td style="width:100px"><input class="i-qtd" inputmode="decimal" value="${it.quantidade ?? ''}"></td>
      <td style="width:120px"><input class="i-preco" inputmode="decimal" value="${it.preco_unitario ?? ''}"></td>
      <td style="width:110px"><input class="i-desconto" inputmode="decimal" value="${it.desconto || 0}"></td>
      <td style="min-width:180px"><select class="i-tipo">${opTipos(it.tipo_custo_id)}</select></td>
      <td style="min-width:150px"><select class="i-etapa">${opcoes(etapasOC.concat(ap.etapas.filter((e) => e.encerrada && e.id === it.etapa_id)), it.etapa_id, (e) => e.nome, 'Etapa…')}</select></td>
      <td class="num i-total">—</td>${req ? '' : '<td><button type="button" class="peq perigo i-del">✕</button></td>'}`;
    tr.querySelectorAll('input,select').forEach((x) => x.addEventListener('input', calcular));
    tr.querySelector('.i-del')?.addEventListener('click', () => { tr.remove(); calcular(); });
    return tr;
  }
  function ler() {
    return $$('#itens tr', el).map((tr) => ({
      tr, incluir: req ? tr.querySelector('.i-inc').checked : true,
      descricao: tr.querySelector('.i-desc').value.trim(), unidade: tr.querySelector('.i-un').value.trim().toUpperCase(),
      quantidade: lerNumero(tr.querySelector('.i-qtd').value), preco_unitario: lerNumero(tr.querySelector('.i-preco').value),
      desconto: lerNumero(tr.querySelector('.i-desconto').value) || 0, tipo_custo_id: tr.querySelector('.i-tipo').value || null,
      etapa_id: tr.querySelector('.i-etapa').value || null,
    }));
  }
  function calcular() {
    let soma = 0;
    ler().forEach((l, k) => {
      const t = l.quantidade > 0 && l.preco_unitario >= 0 ? Math.round(l.quantidade * l.preco_unitario * 100) / 100 - l.desconto : null;
      l.tr.querySelector('.i-total').textContent = t === null ? '—' : brl(t);
      l.tr.style.opacity = l.incluir ? 1 : 0.45;
      if (l.incluir && t !== null) soma += t;
    });
    soma += lerNumero($('#frete').value) || 0;
    $('#total').textContent = brl(soma);
    $('#aviso-alcada').innerHTML = soma > alcada
      ? `<div class="aviso alerta">Total de ${brl(soma)} acima da alçada de ${brl(alcada)}: ao emitir, a OC vai para aprovação da Diretoria antes de ser enviada ao fornecedor.</div>` : '';
  }
  itens.forEach((it, k) => tbody.append(linha({ ...it, _k: k })));
  const orig = itens;
  $('#add', el)?.addEventListener('click', () => { tbody.append(linha({ incluir: true, desconto: 0 })); calcular(); });
  $('#frete', el).addEventListener('input', calcular);
  calcular();

  async function salvar(emitir) {
    const fornecedor_id = $('#fornecedor').value;
    if (!fornecedor_id) throw new Error('Escolha o fornecedor.');
    const linhas = ler().map((l, k) => ({ ...l, base: orig[k] || {} })).filter((l) => l.incluir && (l.descricao || l.quantidade));
    if (!linhas.length) throw new Error('Inclua ao menos um item.');
    for (const l of linhas) {
      if (!l.descricao || !l.unidade || !(l.quantidade > 0) || !(l.preco_unitario >= 0) || l.preco_unitario === null) throw new Error(`Item "${l.descricao || 'sem descrição'}": informe quantidade e preço.`);
      if (!l.tipo_custo_id || !l.etapa_id) throw new Error(`Item "${l.descricao}": escolha o tipo de custo e a etapa.`);
      if (Math.round(l.quantidade * l.preco_unitario * 100) / 100 - l.desconto < 0) throw new Error(`Item "${l.descricao}": desconto maior que o valor do item.`);
    }
    const cab = {
      fornecedor_id, numero_orcamento: $('#numero_orcamento').value.trim() || null, previsao_entrega: $('#previsao_entrega').value || null,
      forma_pagamento: $('#forma_pagamento').value || null, condicao_pagamento: $('#condicao_pagamento').value.trim() || null,
      pagamento_antecipado: $('#pagamento_antecipado').checked, frete: lerNumero($('#frete').value) || 0, observacao: $('#observacao').value.trim() || null,
    };
    const ocId = id || uuid();
    if (id) {
      const { fornecedor_id: _f, ...semForn } = cab;
      if (fornecedor_id !== oc.fornecedor_id) throw new Error('Para trocar o fornecedor, cancele esta OC e gere outra.');
      await q(sb.from('ordens_compra').update(semForn).eq('id', id));
      await q(sb.from('oc_itens').delete().eq('oc_id', id));
    } else {
      await q(sb.from('ordens_compra').insert({ id: ocId, obra_id: S.obraId, requisicao_id: req?.id || null, ...cab }));
    }
    await q(sb.from('oc_itens').insert(linhas.map((l) => ({
      id: uuid(), oc_id: ocId, requisicao_item_id: l.base.requisicao_item_id || null, insumo_id: l.base.insumo_id || null,
      descricao: l.descricao, unidade: l.unidade, quantidade: l.quantidade, preco_unitario: l.preco_unitario, desconto: l.desconto,
      etapa_id: l.etapa_id, tipo_custo_id: l.tipo_custo_id,
    }))));
    if (emitir) {
      const st = await rpc('fn_emitir_oc', { p_oc: ocId });
      toast(st === 'AGUARDANDO_APROVACAO' ? 'OC emitida. Está acima da alçada e foi para aprovação da Diretoria.' : 'OC emitida e aprovada. Já pode ser enviada ao fornecedor.');
    } else toast('Rascunho salvo.');
    ir('#/compras/' + ocId);
  }
  acao($('#salvar', el), () => salvar(false));
  acao($('#emitir', el), () => salvar(true));
}

async function carregarOC(id) {
  const [oc] = await q(sb.from('ordens_compra').select('*').eq('id', id));
  if (!oc) throw new Error('OC não encontrada.');
  const itens = await q(sb.from('oc_itens').select('*').eq('oc_id', id).order('descricao'));
  return { oc, itens };
}

export async function detalhe(el, id) {
  const ap = await apoio();
  const { oc, itens } = await carregarOC(id);
  const ids = itens.map((i) => i.id);
  const [recs, rItens, dItens, anexosOC, frac] = await Promise.all([
    q(sb.from('recebimentos').select('*').eq('oc_id', id).order('recebido_em')),
    ids.length ? q(sb.from('recebimento_itens').select('*').in('oc_item_id', ids)) : [],
    ids.length ? q(sb.from('documento_itens').select('*, documentos_fiscais(id,tipo,numero,data_emissao,status_conciliacao)').in('oc_item_id', ids)) : [],
    anexosDe('oc', id),
    q(sb.from('vw_alerta_fracionamento').select('*').eq('obra_id', S.obraId).or(`oc_a.eq.${oc.numero},oc_b.eq.${oc.numero}`)),
  ]);
  const recebido = {}, faturado = {};
  rItens.forEach((r) => { recebido[r.oc_item_id] = (recebido[r.oc_item_id] || 0) + +r.qtd_recebida; });
  dItens.forEach((d) => { faturado[d.oc_item_id] = (faturado[d.oc_item_id] || 0) + +d.quantidade; });
  const notas = [...new Map(dItens.map((d) => [d.documentos_fiscais.id, d.documentos_fiscais])).values()];
  const anexosRec = {};
  for (const r of recs) anexosRec[r.id] = await anexosDe('recebimento', r.id);
  const f = ap.F[oc.fornecedor_id];

  el.innerHTML = `
    <div class="cab"><div><h1>OC ${oc.numero} ${selo(oc.status, 'oc')}</h1><p class="sub">${esc(nomeForn(f))} · ${brl(oc.valor_total)}</p></div>
      <div class="acoes"><a class="botao" href="#/compras">← Voltar</a><a class="botao" href="#/compras/${id}/imprimir">🖨️ Imprimir / PDF</a></div></div>
    ${oc.motivo_reprovacao ? `<div class="aviso erro"><b>Reprovada:</b> ${esc(oc.motivo_reprovacao)}</div>` : ''}
    ${oc.status === 'AGUARDANDO_APROVACAO' ? '<div class="aviso alerta">Acima da alçada: aguardando aprovação da Diretoria. Só depois disso pode ser enviada ao fornecedor.</div>' : ''}
    ${frac.length ? `<div class="aviso alerta"><b>Atenção a fracionamento:</b> ${frac.map((x) => `OCs ${x.oc_a} e ${x.oc_b} do mesmo fornecedor somam ${brl(x.soma)}, acima da alçada de ${brl(x.alcada)}, em poucos dias.`).join(' ')}</div>` : ''}
    <div class="cartao"><dl class="dl">
      <dt>Fornecedor</dt><dd>${esc(f?.razao_social || '—')} ${f?.cpf_cnpj ? '· ' + esc(f.cpf_cnpj) : '<span class="selo alerta">sem CNPJ</span>'}</dd>
      ${oc.requisicao_id ? `<dt>Requisição</dt><dd><a href="#/requisicoes/${oc.requisicao_id}">ver requisição</a></dd>` : ''}
      <dt>Orçamento</dt><dd>${esc(oc.numero_orcamento || '—')}</dd>
      <dt>Emissão</dt><dd>${dataHora(oc.emitida_em)} ${oc.emitida_por ? '· ' + esc(ap.U[oc.emitida_por]?.nome || '') : ''}</dd>
      <dt>Aprovação</dt><dd>${oc.aprovada_por ? esc(ap.U[oc.aprovada_por]?.nome || '') + ' · ' + dataHora(oc.aprovada_em) : '—'}</dd>
      <dt>Previsão de entrega</dt><dd>${data(oc.previsao_entrega)}</dd>
      <dt>Pagamento</dt><dd>${esc(NOME_FORMA[oc.forma_pagamento] || '—')} ${esc(oc.condicao_pagamento || '')} ${oc.pagamento_antecipado ? '<span class="selo info">antecipado</span>' : ''}</dd>
      <dt>Observação</dt><dd>${esc(oc.observacao || '—')}</dd>
      <dt>Anexos</dt><dd>${htmlAnexos(anexosOC)} ${pode('SUPRIMENTOS') ? '<label class="ligacao" style="display:inline;cursor:pointer;margin-left:.5rem">+ anexar orçamento<input type="file" id="anexo-oc" accept="application/pdf,image/*" hidden></label>' : ''}</dd>
    </dl></div>
    <h2>Itens</h2>
    ${tabela([
      { t: 'Descrição', v: (i) => esc(i.descricao) + `<br><small class="sub">${esc(ap.E[i.etapa_id]?.nome || '')} · ${esc(ap.T[i.tipo_custo_id]?.nome || '')}</small>` },
      { t: 'Unid.', v: (i) => esc(i.unidade) }, { t: 'Pedido', num: 1, v: (i) => num(i.quantidade) },
      { t: 'Recebido', num: 1, v: (i) => num(recebido[i.id] || 0) }, { t: 'Faturado', num: 1, v: (i) => num(faturado[i.id] || 0) },
      { t: 'Preço', num: 1, v: (i) => brl(i.preco_unitario) }, { t: 'Desc.', num: 1, v: (i) => (+i.desconto ? brl(i.desconto) : '—') }, { t: 'Total', num: 1, v: (i) => brl(i.total) },
    ], itens, { rodape: `<td colspan="7">Frete ${brl(oc.frete)} · Total da OC</td><td class="num">${brl(oc.valor_total)}</td>` })}
    <h2>Recebimentos</h2>
    ${tabela([{ t: 'Data', v: (r) => dataHora(r.recebido_em) }, { t: 'Recebido por', v: (r) => esc(ap.U[r.recebido_por]?.nome || '—') }, { t: 'Situação', v: (r) => selo(r.status) },
      { t: 'Observação', v: (r) => esc(r.observacao || '') }, { t: 'Fotos / canhoto', v: (r) => htmlAnexos(anexosRec[r.id]) }], recs, { vazio: 'Nada recebido ainda.' })}
    <h2>Notas e recibos</h2>
    ${tabela([{ t: 'Documento', v: (d) => `${esc(d.tipo)} ${esc(d.numero || '')}` }, { t: 'Emissão', v: (d) => data(d.data_emissao) }, { t: 'Conciliação', v: (d) => selo(d.status_conciliacao) }], notas,
      { clicavel: (d) => '#/notas/' + d.id, vazio: 'Nenhuma nota vinculada.' })}
    <div class="linha-acoes" id="acoes"></div>`;

  const A = $('#acoes', el);
  const botao = (txt, cls, fn) => { const b = document.createElement('button'); b.textContent = txt; if (cls) b.className = cls; A.append(b); acao(b, fn); };
  const rec = () => detalhe(el, id);
  if (['RASCUNHO', 'REPROVADA'].includes(oc.status) && pode('SUPRIMENTOS')) {
    botao('Emitir OC', 'prim', async () => {
      const st = await rpc('fn_emitir_oc', { p_oc: id });
      toast(st === 'AGUARDANDO_APROVACAO' ? 'Emitida. Acima da alçada: foi para aprovação da Diretoria.' : 'Emitida e aprovada.'); rec();
    });
    botao('Editar', '', () => ir(`#/compras/${id}/editar`));
  }
  if (oc.status === 'AGUARDANDO_APROVACAO' && pode('DIRETORIA')) {
    if (oc.emitida_por === S.user.id) A.insertAdjacentHTML('beforeend', '<span class="sub">Você emitiu esta OC, então outra pessoa da Diretoria precisa aprovar.</span>');
    else {
      botao('Aprovar OC', 'ok', async () => { await rpc('fn_decidir_oc', { p_oc: id, p_aprovar: true, p_motivo: null }); toast('OC aprovada.'); rec(); });
      botao('Reprovar', 'perigo', async () => { const m = prompt('Motivo da reprovação:'); if (!m) return; await rpc('fn_decidir_oc', { p_oc: id, p_aprovar: false, p_motivo: m }); toast('OC reprovada.'); rec(); });
    }
  }
  if (oc.status === 'APROVADA' && pode('SUPRIMENTOS')) {
    botao('Marcar como enviada ao fornecedor', 'prim', async () => { await rpc('fn_enviar_oc', { p_oc: id }); toast('OC enviada ao fornecedor.'); rec(); });
  }
  if (!['RECEBIDA', 'CANCELADA'].includes(oc.status) && pode('SUPRIMENTOS', 'DIRETORIA') && !rItens.length && !dItens.length) {
    botao('Cancelar OC', 'perigo', async () => { const m = prompt('Motivo do cancelamento:'); if (!m) return; await rpc('fn_cancelar_oc', { p_oc: id, p_motivo: m }); toast('OC cancelada.'); rec(); });
  }
  $('#anexo-oc', el)?.addEventListener('change', async (e) => {
    const arq = e.target.files[0]; if (!arq) return;
    try { await enviarAnexo({ entidade: 'oc', entidadeId: id, arquivo: arq, tipo: 'orcamento' }); toast('Anexo enviado.'); rec(); } catch (er) { toast(er.message, true); }
  });
}

export async function imprimir(el, id) {
  const ap = await apoio();
  const { oc, itens } = await carregarOC(id);
  const o = obraAtual();
  const f = ap.F[oc.fornecedor_id] || {};
  const cli = o.clientes || {};
  const cnpj = (v) => (v && v.length === 14 ? v.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : v || '—');
  el.innerHTML = `
    <div class="nao-imprimir linha-acoes" style="margin-top:0;margin-bottom:1rem"><a class="botao" href="#/compras/${id}">← Voltar</a><button class="prim" onclick="print()">🖨️ Imprimir ou salvar em PDF</button></div>
    ${['RASCUNHO', 'REPROVADA', 'AGUARDANDO_APROVACAO', 'CANCELADA'].includes(oc.status) ? `<div class="aviso erro">Atenção: esta OC está "${esc(oc.status.toLowerCase().replace(/_/g, ' '))}" e não deve ser enviada ao fornecedor.</div>` : ''}
    <div class="doc-oc">
      <header><div><b style="font-size:1.2rem">CONCRETIZA</b><br><small>Ordem de compra</small></div><div style="text-align:right"><b style="font-size:1.4rem">OC Nº ${oc.numero}</b><br><small>Emitida em ${data(oc.emitida_em)}</small></div></header>
      <div class="campos" style="grid-template-columns:1fr 1fr">
        <div><b>Fornecedor</b><br>${esc(f.razao_social || '—')}<br>CNPJ/CPF: ${esc(cnpj(f.cpf_cnpj))}<br>${esc(f.telefone || '')} ${esc(f.email || '')}<br>${oc.numero_orcamento ? 'Orçamento nº ' + esc(oc.numero_orcamento) : ''}</div>
        <div><b>Entrega</b><br>${esc(o.nome)}<br>${esc(o.endereco || '')}<br>${o.contato_entrega ? 'Contato: ' + esc(o.contato_entrega) + '<br>' : ''}${o.horario_entrega ? 'Horário: ' + esc(o.horario_entrega) + '<br>' : ''}Previsão: ${data(oc.previsao_entrega)}</div>
      </div>
      <div class="aviso info" style="margin-top:1rem"><b>Faturar em nome de:</b> ${esc(cli.razao_social || '—')} · CNPJ ${esc(cnpj(cli.cpf_cnpj))}. Informe na nota o número desta OC (${oc.numero}).${o.contato_nf ? ' Envio da nota: ' + esc(o.contato_nf) + '.' : ''}</div>
      <table style="margin-top:.5rem"><thead><tr><th>Item</th><th>Unid.</th><th class="num">Qtd.</th><th class="num">Preço unit.</th><th class="num">Desconto</th><th class="num">Total</th></tr></thead>
        <tbody>${itens.map((i) => `<tr><td>${esc(i.descricao)}</td><td>${esc(i.unidade)}</td><td class="num">${num(i.quantidade)}</td><td class="num">${brl(i.preco_unitario)}</td><td class="num">${+i.desconto ? brl(i.desconto) : '—'}</td><td class="num">${brl(i.total)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td colspan="5">Frete</td><td class="num">${brl(oc.frete)}</td></tr><tr><td colspan="5">Total</td><td class="num">${brl(oc.valor_total)}</td></tr></tfoot></table>
      <p><b>Pagamento:</b> ${esc(NOME_FORMA[oc.forma_pagamento] || '—')} ${esc(oc.condicao_pagamento || '')}${oc.pagamento_antecipado ? ' (antecipado)' : ''}</p>
      ${oc.observacao ? `<p><b>Observação:</b> ${esc(oc.observacao)}</p>` : ''}
      <p class="sub" style="margin-top:2rem">Emitida por ${esc(ap.U[oc.emitida_por]?.nome || '—')}${oc.aprovada_por ? ' · aprovada por ' + esc(ap.U[oc.aprovada_por]?.nome || '') : ''}.</p>
    </div>`;
}
