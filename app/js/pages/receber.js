import { sb, S, q, rpc, pode, esc, num, data, dataHora, selo, tabela, acao, toast, ir, $, $$, uuid, lerNumero, enviarAnexo, apoio } from '../lib.js';

export async function lista(el) {
  if (!pode('CAMPO', 'ENGENHARIA')) { el.innerHTML = '<div class="aviso erro">Recebimento é feito pelo Campo ou pela Engenharia.</div>'; return; }
  const ap = await apoio();
  const ocs = await rpc('fn_ocs_a_receber', { p_obra: S.obraId });
  const recs = await q(sb.from('recebimentos').select('*').eq('recebido_por', S.user.id).order('recebido_em', { ascending: false }).limit(15));
  const atrasada = (o) => o.previsao_entrega && o.previsao_entrega < new Date().toISOString().slice(0, 10);
  el.innerHTML = `
    <div class="cab"><div><h1>Receber material</h1><p class="sub">Confira o que chegou na obra, registre as quantidades e tire foto do material e do canhoto.</p></div></div>
    ${tabela([
      { t: 'OC', v: (o) => `<b>${o.numero}</b>` }, { t: 'Fornecedor', v: (o) => esc(o.fornecedor) },
      { t: 'Previsão', v: (o) => data(o.previsao_entrega) + (atrasada(o) ? ' <span class="selo erro">atrasada</span>' : '') },
      { t: 'Situação', v: (o) => selo(o.status, 'oc') }, { t: '', v: (o) => `<a class="botao prim peq" href="#/receber/${o.oc_id}">Receber</a>` },
    ], ocs, { clicavel: (o) => '#/receber/' + o.oc_id, vazio: 'Nenhuma entrega pendente nesta obra.' })}
    <h2>Meus últimos recebimentos</h2>
    ${tabela([{ t: 'Data', v: (r) => dataHora(r.recebido_em) }, { t: 'Situação', v: (r) => selo(r.status) }, { t: 'Observação', v: (r) => esc(r.observacao || '') }], recs, { vazio: 'Você ainda não registrou recebimentos.' })}`;
  void ap;
}

export async function form(el, ocId) {
  const ocs = await rpc('fn_ocs_a_receber', { p_obra: S.obraId });
  const oc = ocs.find((o) => o.oc_id === ocId);
  if (!oc) { el.innerHTML = '<div class="aviso erro">Esta OC não está liberada para recebimento (precisa estar aprovada e ainda com saldo a receber).</div><a href="#/receber">← Voltar</a>'; return; }
  const itens = await rpc('fn_itens_para_receber', { p_oc: ocId });
  el.innerHTML = `
    <div class="cab"><div><h1>Receber OC ${oc.numero}</h1><p class="sub">${esc(oc.fornecedor)} · previsão ${data(oc.previsao_entrega)}</p></div>
      <div class="acoes"><a class="botao" href="#/receber">← Voltar</a></div></div>
    <form class="cartao" id="f">
      <p class="sub" style="margin-top:0">Preencha só o que chegou de fato. O que veio com defeito ou errado vai em "Recusado".</p>
      <div id="itens">${itens.map((i) => { const resta = Math.max(0, +i.quantidade - +i.ja_recebido); return `<div class="item-rec ${resta ? '' : 'feito'}" data-id="${i.oc_item_id}" data-resta="${resta}">
        <div class="nome">${esc(i.descricao)}</div>
        <div class="info">Pedido ${num(i.quantidade)} ${esc(i.unidade)} · já recebido ${num(i.ja_recebido)} · ${resta ? `<b>falta ${num(resta)}</b>` : 'completo'}</div>
        ${resta ? `<div class="campos">
          <div><label>Chegou agora (${esc(i.unidade)})</label><input class="r-qtd" inputmode="decimal" value="${resta}"></div>
          <div><label>Recusado</label><input class="r-rec" inputmode="decimal" value="0"></div>
          <div style="grid-column:span 2"><label>Motivo da recusa</label><input class="r-mot"></div>
        </div>` : ''}</div>`; }).join('')}</div>
      <div class="campos" style="margin-top:1rem">
        <div class="largo"><label>Fotos do material e do canhoto assinado</label><input type="file" id="fotos" accept="image/*,application/pdf" capture="environment" multiple></div>
        <div class="largo"><label>Observação</label><textarea id="obs" placeholder="Ex.: entregue às 10h, motorista João, 2 sacos rasgados"></textarea></div>
      </div>
      <div class="linha-acoes"><button type="button" class="prim" id="confirmar">Confirmar recebimento</button></div>
    </form>`;

  acao($('#confirmar', el), async () => {
    const linhas = $$('.item-rec[data-resta]:not(.feito)', el).map((tr) => ({
      oc_item_id: tr.dataset.id, resta: +tr.dataset.resta,
      qtd: lerNumero(tr.querySelector('.r-qtd').value) || 0, rec: lerNumero(tr.querySelector('.r-rec').value) || 0,
      mot: tr.querySelector('.r-mot').value.trim(),
    })).filter((l) => l.resta > 0);
    for (const l of linhas) {
      if (l.qtd < 0 || l.rec < 0) throw new Error('Quantidades não podem ser negativas.');
      if (l.qtd > l.resta + 1e-9) throw new Error('Quantidade recebida maior que o saldo pedido. Se veio a mais, receba só o pedido e registre na observação.');
      if (l.rec > 0 && !l.mot) throw new Error('Informe o motivo da recusa.');
    }
    const validas = linhas.filter((l) => l.qtd > 0 || l.rec > 0);
    if (!validas.length) throw new Error('Informe a quantidade recebida ou recusada de pelo menos um item.');
    const fotos = [...$('#fotos').files];
    const status = validas.every((l) => l.qtd === 0) ? 'RECUSADO' : linhas.every((l) => Math.abs(l.qtd - l.resta) < 1e-9) && validas.every((l) => !l.rec) ? 'TOTAL' : 'PARCIAL';
    if (!fotos.length && !confirm('Nenhuma foto anexada. A foto do canhoto é a prova da entrega. Registrar mesmo assim?')) return;
    const rid = uuid();
    await q(sb.from('recebimentos').insert({ id: rid, oc_id: ocId, recebido_por: S.user.id, status, observacao: $('#obs').value.trim() || null }));
    await q(sb.from('recebimento_itens').insert(validas.map((l) => ({ recebimento_id: rid, oc_item_id: l.oc_item_id, qtd_recebida: l.qtd, qtd_recusada: l.rec, motivo_recusa: l.mot || null }))));
    let falhas = 0;
    for (const arq of fotos) { try { await enviarAnexo({ entidade: 'recebimento', entidadeId: rid, arquivo: arq, tipo: 'foto_material' }); } catch (e) { falhas++; console.error(e); } }
    toast(falhas ? `Recebimento registrado, mas ${falhas} foto(s) não subiram. Avise o Suprimentos para anexar.` : 'Recebimento registrado.', !!falhas);
    ir('#/receber');
  });
}
