import { sb, S, q, rpc, pode, esc, num, brl, data, mes, dataHora, selo, tabela, apoio, opcoes, acao, toast, ir, $, $$, uuid, lerNumero, nomeForn, obraAtual, anexosDe, htmlAnexos, enviarAnexo, hoje } from '../lib.js';

const FILTROS = [['', 'Todas'], ['PENDENTE', 'Pendentes'], ['DIVERGENTE', 'Divergentes'], ['CONCILIADO', 'Conciliadas'], ['LIBERADO_COM_JUSTIFICATIVA', 'Liberadas']];
const TIPOS = [['NFE', 'NF-e (material)'], ['NFSE', 'NFS-e (serviço)'], ['RECIBO', 'Recibo'], ['FATURA', 'Fatura'], ['GUIA', 'Guia'], ['SEM_DOCUMENTO', 'Sem documento']];

export async function lista(el, _, params) {
  const f = params.get('f') || '';
  const ap = await apoio();
  let cons = sb.from('documentos_fiscais').select('*').eq('obra_id', S.obraId).order('data_emissao', { ascending: false }).limit(500);
  if (f) cons = cons.eq('status_conciliacao', f);
  const docs = await q(cons);
  el.innerHTML = `
    <div class="cab"><div><h1>Notas e recibos</h1><p class="sub">Cada nota é conferida contra a OC e o recebimento (conciliação de 3 vias). A taxa de administração entra pela data da nota.</p></div>
      <div class="acoes">${pode('SUPRIMENTOS', 'ADMINISTRATIVO') ? '<a class="botao prim" href="#/notas/nova">+ Lançar nota</a>' : ''}</div></div>
    <div class="filtros">${FILTROS.map(([k, t]) => `<button class="${k === f ? 'ativo' : ''}" data-f="${k}">${t}</button>`).join('')}</div>
    ${tabela([
      { t: 'Documento', v: (d) => `<b>${esc(d.tipo)}</b> ${esc(d.numero || '')}` }, { t: 'Fornecedor', v: (d) => esc(nomeForn(ap.F[d.fornecedor_id])) },
      { t: 'Emissão', v: (d) => data(d.data_emissao) }, { t: 'Competência', v: (d) => mes(d.competencia) },
      { t: 'Valor', num: 1, v: (d) => brl(d.valor_total) }, { t: 'Conciliação', v: (d) => selo(d.status_conciliacao) },
    ], docs, { clicavel: (d) => '#/notas/' + d.id, vazio: 'Nenhuma nota neste filtro.',
      rodape: docs.length ? `<td colspan="4">${docs.length} documentos</td><td class="num">${brl(docs.reduce((s, d) => s + +d.valor_total, 0))}</td><td></td>` : '' })}`;
  $$('[data-f]', el).forEach((b) => b.addEventListener('click', () => ir('#/notas' + (b.dataset.f ? '?f=' + b.dataset.f : ''))));
}

// Lê o XML da NF-e (padrão nacional) para preencher o lançamento
function lerXML(txt) {
  const x = new DOMParser().parseFromString(txt, 'text/xml');
  if (x.getElementsByTagName('parsererror').length) throw new Error('Arquivo XML inválido.');
  const t = (nome, base = x) => base.getElementsByTagNameNS('*', nome)[0]?.textContent?.trim() || '';
  const inf = x.getElementsByTagNameNS('*', 'infNFe')[0];
  if (!inf) throw new Error('Este XML não é de NF-e. Para NFS-e, preencha os campos manualmente.');
  const emit = x.getElementsByTagNameNS('*', 'emit')[0], dest = x.getElementsByTagNameNS('*', 'dest')[0];
  return {
    chave: (inf.getAttribute('Id') || '').replace(/^NFe/, ''), numero: t('nNF'), serie: t('serie'),
    data: (t('dhEmi') || t('dEmi')).slice(0, 10), cnpjEmit: t('CNPJ', emit) || t('CPF', emit), nomeEmit: t('xNome', emit),
    cnpjDest: dest ? t('CNPJ', dest) || t('CPF', dest) : '', valor: +t('vNF'),
    itens: [...x.getElementsByTagNameNS('*', 'det')].map((d) => ({ desc: t('xProd', d), un: t('uCom', d), qtd: +t('qCom', d), valor: +(t('vProd', d) || 0) - +(t('vDesc', d) || 0) })),
  };
}

export async function form(el) {
  if (!pode('SUPRIMENTOS', 'ADMINISTRATIVO')) { el.innerHTML = '<div class="aviso erro">Somente Suprimentos ou o Financeiro lançam notas.</div>'; return; }
  const ap = await apoio();
  const o = obraAtual();
  let xml = null, arquivoXML = null;
  el.innerHTML = `
    <div class="cab"><div><h1>Lançar nota ou recibo</h1><p class="sub">Vincule a nota aos itens das OCs do fornecedor. A conciliação roda ao salvar.</p></div>
      <div class="acoes"><a class="botao" href="#/notas">Cancelar</a></div></div>
    <div class="cartao"><label>Tem o XML da NF-e? Importe para preencher automaticamente</label><input type="file" id="xml" accept=".xml,text/xml,application/xml"><div id="xml-info"></div></div>
    <form class="cartao" id="f">
      <div class="campos">
        <div class="largo"><label>Fornecedor</label><select id="fornecedor">${opcoes(ap.fornecedores, null, (f) => nomeForn(f) + (f.cpf_cnpj ? ' · ' + f.cpf_cnpj : ''))}</select></div>
        <div><label>Tipo</label><select id="tipo">${TIPOS.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></div>
        <div><label>Número</label><input id="numero"></div>
        <div><label>Série</label><input id="serie"></div>
        <div><label>Data de emissão</label><input type="date" id="data_emissao" value="${hoje()}"></div>
        <div><label>Valor total da nota (R$)</label><input id="valor_total" inputmode="decimal"></div>
        <div><label>CNPJ do destinatário (na nota)</label><input id="destinatario" value="${esc(o.clientes?.cpf_cnpj || '')}"></div>
        <div class="largo"><label>Chave de acesso</label><input id="chave" inputmode="numeric"></div>
      </div>
      <h3>Itens das OCs deste fornecedor</h3>
      <div id="itens"><p class="sub">Escolha o fornecedor para ver as OCs em aberto.</p></div>
      <div id="xml-itens"></div>
      <div class="campos" style="margin-top:1rem"><div class="largo"><label>Arquivo da nota (PDF, foto ou XML)</label><input type="file" id="arquivos" accept="application/pdf,image/*,.xml" multiple></div></div>
      <div class="linha-acoes"><button type="button" class="prim" id="salvar">Salvar e conciliar</button></div>
    </form>`;

  let ocItens = [];
  async function carregarItens() {
    const forn = $('#fornecedor').value;
    const box = $('#itens');
    if (!forn) { box.innerHTML = '<p class="sub">Escolha o fornecedor para ver as OCs em aberto.</p>'; return; }
    const ocs = await q(sb.from('ordens_compra').select('id,numero,pagamento_antecipado,status').eq('obra_id', S.obraId).eq('fornecedor_id', forn).in('status', ['APROVADA', 'ENVIADA', 'RECEBIDA_PARCIAL', 'RECEBIDA']).order('numero'));
    if (!ocs.length) { box.innerHTML = '<div class="aviso alerta">Nenhuma OC aprovada deste fornecedor nesta obra. Toda nota precisa estar ligada a uma OC.</div>'; ocItens = []; return; }
    const its = await q(sb.from('oc_itens').select('*').in('oc_id', ocs.map((x) => x.id)));
    const ids = its.map((i) => i.id);
    const [ri, di] = await Promise.all([
      q(sb.from('recebimento_itens').select('oc_item_id,qtd_recebida').in('oc_item_id', ids)),
      q(sb.from('documento_itens').select('oc_item_id,quantidade,valor,documentos_fiscais!inner(status_conciliacao)').in('oc_item_id', ids).neq('documentos_fiscais.status_conciliacao', 'DIVERGENTE')),
    ]);
    const soma = (l, k, campo) => l.filter((x) => x.oc_item_id === k).reduce((s, x) => s + +x[campo], 0);
    const OC = Object.fromEntries(ocs.map((x) => [x.id, x]));
    ocItens = its.map((i) => {
      const rec = soma(ri, i.id, 'qtd_recebida'), fat = soma(di, i.id, 'quantidade'), fatV = soma(di, i.id, 'valor');
      const base = OC[i.oc_id].pagamento_antecipado ? +i.quantidade : rec;
      const qtd = Math.max(0, Math.round((base - fat) * 1000) / 1000);
      return { ...i, oc: OC[i.oc_id], rec, fat, qtd, valor: qtd > 0 ? Math.round(Math.min(+i.total - fatV, (+i.total * qtd) / +i.quantidade) * 100) / 100 : 0 };
    }).sort((a, b) => a.oc.numero - b.oc.numero || a.descricao.localeCompare(b.descricao));
    box.innerHTML = `<div class="tabela-wrap"><table><thead><tr><th></th><th>OC</th><th>Item</th><th class="num">Pedido</th><th class="num">Recebido</th><th class="num">Já faturado</th><th class="num">Qtd. nesta nota</th><th class="num">Valor nesta nota</th></tr></thead>
      <tbody>${ocItens.map((i, k) => `<tr data-k="${k}"><td><input type="checkbox" class="n-inc" ${i.qtd > 0 ? 'checked' : ''}></td><td>${i.oc.numero}</td><td>${esc(i.descricao)} <small class="sub">${esc(i.unidade)} · ${brl(i.preco_unitario)}</small></td>
        <td class="num">${num(i.quantidade)}</td><td class="num">${num(i.rec)}</td><td class="num">${num(i.fat)}</td>
        <td style="width:110px"><input class="n-qtd" inputmode="decimal" value="${i.qtd}"></td><td style="width:130px"><input class="n-val" inputmode="decimal" value="${i.valor.toFixed(2)}"></td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="7">Soma dos itens marcados</td><td class="num" id="soma">—</td></tr></tfoot></table></div>`;
    const recalc = () => {
      let s = 0;
      $$('#itens tbody tr').forEach((tr) => { if (tr.querySelector('.n-inc').checked) s += lerNumero(tr.querySelector('.n-val').value) || 0; });
      const v = lerNumero($('#valor_total').value);
      $('#soma').innerHTML = brl(s) + (v !== null && Math.abs(v - s) > 0.05 ? ` <span class="selo alerta">difere da nota em ${brl(v - s)}</span>` : '');
    };
    $$('#itens input').forEach((x) => x.addEventListener('input', recalc));
    $('#valor_total').addEventListener('input', recalc);
    recalc();
  }
  $('#fornecedor', el).addEventListener('change', () => carregarItens().catch((e) => toast(e.message, true)));

  $('#xml', el).addEventListener('change', async (e) => {
    const arq = e.target.files[0]; if (!arq) return;
    try {
      xml = lerXML(await arq.text()); arquivoXML = arq;
      $('#tipo').value = 'NFE'; $('#numero').value = xml.numero; $('#serie').value = xml.serie; $('#data_emissao').value = xml.data;
      $('#valor_total').value = xml.valor.toFixed(2); $('#destinatario').value = xml.cnpjDest; $('#chave').value = xml.chave;
      const forn = ap.fornecedores.find((f) => f.cpf_cnpj && f.cpf_cnpj === xml.cnpjEmit);
      const avisos = [];
      if (forn) { $('#fornecedor').value = forn.id; await carregarItens(); }
      else avisos.push(`Emitente ${esc(xml.nomeEmit)} (CNPJ ${esc(xml.cnpjEmit)}) não encontrado pelo CNPJ. Escolha o fornecedor na lista e peça ao Suprimentos para completar o CNPJ no cadastro.`);
      if (o.clientes?.cpf_cnpj && xml.cnpjDest !== o.clientes.cpf_cnpj) avisos.push(`<b>Destinatário da nota (${esc(xml.cnpjDest)}) diferente do cliente da obra (${esc(o.clientes.cpf_cnpj)}).</b> A nota vai ficar divergente.`);
      $('#xml-info').innerHTML = `<div class="aviso ${avisos.length ? 'alerta' : 'ok'}">NF-e ${esc(xml.numero)} de ${esc(xml.nomeEmit)} · ${brl(xml.valor)} lida.${avisos.length ? '<br>' + avisos.join('<br>') : ''}</div>`;
      $('#xml-itens').innerHTML = `<h3>Itens na NF-e (para conferência)</h3>${tabela([{ t: 'Produto', v: (i) => esc(i.desc) }, { t: 'Unid.', v: (i) => esc(i.un) }, { t: 'Qtd.', num: 1, v: (i) => num(i.qtd) }, { t: 'Valor', num: 1, v: (i) => brl(i.valor) }], xml.itens)}`;
    } catch (er) { toast(er.message, true); }
  });

  acao($('#salvar', el), async () => {
    const fornecedor_id = $('#fornecedor').value;
    if (!fornecedor_id) throw new Error('Escolha o fornecedor.');
    const valor_total = lerNumero($('#valor_total').value);
    if (!(valor_total > 0)) throw new Error('Informe o valor total da nota.');
    if (!$('#data_emissao').value) throw new Error('Informe a data de emissão.');
    const linhas = $$('#itens tbody tr', el).filter((tr) => tr.querySelector('.n-inc').checked).map((tr) => ({
      oc_item_id: ocItens[+tr.dataset.k].id, quantidade: lerNumero(tr.querySelector('.n-qtd').value), valor: lerNumero(tr.querySelector('.n-val').value),
    }));
    if (!linhas.length) throw new Error('Marque os itens da OC cobrados nesta nota.');
    if (linhas.some((l) => !(l.quantidade > 0) || !(l.valor >= 0) || l.valor === null)) throw new Error('Informe quantidade e valor dos itens marcados.');
    const arquivos = [...$('#arquivos').files];
    if (arquivoXML && !arquivos.includes(arquivoXML)) arquivos.push(arquivoXML);
    if (!arquivos.length && !confirm('Nenhum arquivo da nota anexado. A nota vai ficar como pendência até receber o arquivo. Salvar mesmo assim?')) return;
    const did = uuid();
    await q(sb.from('documentos_fiscais').insert({
      id: did, obra_id: S.obraId, fornecedor_id, tipo: $('#tipo').value, numero: $('#numero').value.trim() || null, serie: $('#serie').value.trim() || null,
      chave_acesso: $('#chave').value.trim() || null, data_emissao: $('#data_emissao').value, destinatario_doc: $('#destinatario').value.trim() || null,
      valor_total, origem: xml ? 'XML' : 'MANUAL', lancado_por: S.user.id,
    }));
    await q(sb.from('documento_itens').insert(linhas.map((l) => ({ id: uuid(), documento_id: did, ...l }))));
    let falhas = 0;
    for (const arq of arquivos) { try { await enviarAnexo({ entidade: 'documento', entidadeId: did, arquivo: arq, tipo: /xml$/i.test(arq.name) ? 'nf_xml' : 'nf_pdf' }); } catch (e) { falhas++; console.error(e); } }
    const st = await rpc('fn_conciliar_documento', { p_doc: did });
    toast(st === 'CONCILIADO' ? 'Nota lançada e conciliada.' : 'Nota lançada com divergência. Veja o motivo.', st !== 'CONCILIADO' || !!falhas);
    if (falhas) setTimeout(() => toast(`${falhas} arquivo(s) não subiram. Anexe de novo na nota.`, true), 3600);
    ir('#/notas/' + did);
  });
}

export async function detalhe(el, id) {
  const ap = await apoio();
  const [d] = await q(sb.from('documentos_fiscais').select('*').eq('id', id));
  if (!d) { el.innerHTML = '<div class="aviso erro">Documento não encontrado.</div>'; return; }
  const [itens, anexos] = await Promise.all([
    q(sb.from('documento_itens').select('*, oc_itens(descricao,unidade,quantidade,preco_unitario,total,oc_id,ordens_compra(numero))').eq('documento_id', id)),
    anexosDe('documento', id),
  ]);
  el.innerHTML = `
    <div class="cab"><div><h1>${esc(d.tipo)} ${esc(d.numero || '')} ${selo(d.status_conciliacao)}</h1><p class="sub">${esc(nomeForn(ap.F[d.fornecedor_id]))} · ${brl(d.valor_total)}</p></div>
      <div class="acoes"><a class="botao" href="#/notas">← Voltar</a></div></div>
    ${d.status_conciliacao === 'DIVERGENTE' ? `<div class="aviso erro"><b>Divergência:</b> ${esc(d.motivo_divergencia)}</div>` : ''}
    ${d.justificativa_liberacao ? `<div class="aviso info"><b>Liberada pela Diretoria:</b> ${esc(d.justificativa_liberacao)}</div>` : ''}
    <div class="cartao"><dl class="dl">
      <dt>Emissão</dt><dd>${data(d.data_emissao)} · competência ${mes(d.competencia)}</dd>
      <dt>Série / chave</dt><dd>${esc(d.serie || '—')} · ${esc(d.chave_acesso || '—')}</dd>
      <dt>Destinatário</dt><dd>${esc(d.destinatario_doc || '—')}</dd>
      <dt>Origem</dt><dd>${esc(d.origem || '—')} · lançada por ${esc(ap.U[d.lancado_por]?.nome || '—')} em ${dataHora(d.criado_em)}</dd>
      <dt>Arquivos</dt><dd>${htmlAnexos(anexos)} ${pode('SUPRIMENTOS', 'ADMINISTRATIVO') ? '<label class="ligacao" style="display:inline;cursor:pointer;margin-left:.5rem">+ anexar arquivo<input type="file" id="anexo" accept="application/pdf,image/*,.xml" hidden></label>' : ''}</dd>
    </dl></div>
    <h2>Itens cobrados</h2>
    ${tabela([
      { t: 'OC', v: (i) => `<a href="#/compras/${i.oc_itens.oc_id}">${i.oc_itens.ordens_compra?.numero ?? ''}</a>` }, { t: 'Item', v: (i) => esc(i.oc_itens.descricao) },
      { t: 'Qtd. na nota', num: 1, v: (i) => num(i.quantidade) }, { t: 'Valor na nota', num: 1, v: (i) => brl(i.valor) },
      { t: 'Pedido na OC', num: 1, v: (i) => `${num(i.oc_itens.quantidade)} × ${brl(i.oc_itens.preco_unitario)}` },
    ], itens, { vazio: 'Sem itens vinculados.', rodape: `<td colspan="3">Soma</td><td class="num">${brl(itens.reduce((s, i) => s + +i.valor, 0))}</td><td></td>` })}
    <div class="linha-acoes" id="acoes"></div>`;
  const A = $('#acoes', el);
  const botao = (txt, cls, fn) => { const b = document.createElement('button'); b.textContent = txt; if (cls) b.className = cls; A.append(b); acao(b, fn); };
  const rec = () => detalhe(el, id);
  if (pode('SUPRIMENTOS', 'ADMINISTRATIVO') && ['PENDENTE', 'DIVERGENTE'].includes(d.status_conciliacao)) {
    botao('Conciliar de novo', '', async () => { const st = await rpc('fn_conciliar_documento', { p_doc: id }); toast(st === 'CONCILIADO' ? 'Conciliada.' : 'Continua divergente.', st !== 'CONCILIADO'); rec(); });
    botao('Excluir lançamento', 'perigo', async () => {
      if (!confirm('Excluir este lançamento de nota? Os itens voltam a ficar em aberto para outra nota.')) return;
      await q(sb.from('documento_itens').delete().eq('documento_id', id));
      await q(sb.from('documentos_fiscais').delete().eq('id', id));
      toast('Lançamento excluído.'); ir('#/notas');
    });
  }
  if (pode('DIRETORIA') && d.status_conciliacao === 'DIVERGENTE') {
    botao('Liberar com justificativa', 'ok', async () => {
      const j = prompt('Justificativa para aceitar a nota mesmo com a divergência:'); if (!j) return;
      await rpc('fn_liberar_divergencia', { p_doc: id, p_justificativa: j }); toast('Nota liberada.'); rec();
    });
  }
  $('#anexo', el)?.addEventListener('change', async (e) => {
    const arq = e.target.files[0]; if (!arq) return;
    try { await enviarAnexo({ entidade: 'documento', entidadeId: id, arquivo: arq, tipo: /xml$/i.test(arq.name) ? 'nf_xml' : 'nf_pdf' }); toast('Arquivo anexado.'); rec(); } catch (er) { toast(er.message, true); }
  });
}
