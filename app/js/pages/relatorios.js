import { sb, S, q, pode, esc, brl, mes, pct, tabela, baixarCSV, csvNum, obraAtual, $, $$, apoio, nomeForn, data } from '../lib.js';

export async function relatorios(el) {
  if (!pode('ENGENHARIA', 'SUPRIMENTOS', 'ADMINISTRATIVO', 'DIRETORIA')) { el.innerHTML = '<div class="aviso erro">Relatórios não disponíveis para o seu perfil.</div>'; return; }
  const o = obraAtual();
  const ap = await apoio();
  const [taxa, orc, pend, frac, custo] = await Promise.all([
    q(sb.from('vw_taxa_administracao').select('*').eq('obra_id', S.obraId).order('competencia')),
    q(sb.from('vw_orcado_realizado').select('*').eq('obra_id', S.obraId).order('ordem', { nullsFirst: false })),
    q(sb.from('vw_pendencias').select('*').eq('obra_id', S.obraId)),
    q(sb.from('vw_alerta_fracionamento').select('*').eq('obra_id', S.obraId)),
    q(sb.from('vw_custo_competencia').select('*').eq('obra_id', S.obraId)),
  ]);
  const cTaxa = [{ t: 'Competência', k: 'competencia', v: (r) => mes(r.competencia), csv: (r) => mes(r.competencia) },
    { t: 'Custo comprado', num: 1, v: (r) => brl(r.custo_competencia), csv: (r) => csvNum(r.custo_competencia) },
    { t: 'Taxa %', num: 1, v: (r) => pct(r.taxa_adm_pct), csv: (r) => csvNum(r.taxa_adm_pct) },
    { t: 'Taxa a faturar', num: 1, v: (r) => `<b>${brl(r.taxa_a_faturar)}</b>`, csv: (r) => csvNum(r.taxa_a_faturar) }];
  const cOrc = [{ t: 'Etapa', v: (r) => esc(r.etapa) + (r.encerrada ? ' <span class="selo">encerrada</span>' : ''), csv: (r) => r.etapa },
    { t: 'Orçado', num: 1, v: (r) => brl(r.valor_orcado), csv: (r) => csvNum(r.valor_orcado) },
    { t: 'Realizado (notas)', num: 1, v: (r) => brl(r.realizado), csv: (r) => csvNum(r.realizado) },
    { t: 'Comprometido em OC', num: 1, v: (r) => brl(r.comprometido_a_realizar), csv: (r) => csvNum(r.comprometido_a_realizar) },
    { t: 'Saldo', num: 1, v: (r) => `<span style="color:${+r.saldo < 0 ? 'var(--erro)' : 'inherit'}">${brl(r.saldo)}</span>`, csv: (r) => csvNum(r.saldo) },
    { t: 'Consumo', num: 1, v: (r) => (r.consumo_pct === null ? '—' : `<span class="selo ${+r.consumo_pct > 1 ? 'erro' : +r.consumo_pct > 0.9 ? 'alerta' : ''}">${pct(r.consumo_pct)}</span>`), csv: (r) => csvNum(r.consumo_pct) }];
  // Custo por etapa x tipo de custo, por competência
  const porTipo = {};
  custo.forEach((c) => { const k = `${c.competencia}|${c.tipo_custo_id}`; porTipo[k] = porTipo[k] || { competencia: c.competencia, tipo: ap.T[c.tipo_custo_id]?.nome || '—', grupo: ap.T[c.tipo_custo_id]?.grupo || '—', valor: 0 }; porTipo[k].valor += +c.valor; });
  const linhasTipo = Object.values(porTipo).sort((a, b) => b.competencia.localeCompare(a.competencia) || b.valor - a.valor);
  const cTipo = [{ t: 'Competência', v: (r) => mes(r.competencia), csv: (r) => mes(r.competencia) }, { t: 'Grupo', v: (r) => esc(r.grupo), csv: (r) => r.grupo },
    { t: 'Tipo de custo', v: (r) => esc(r.tipo), csv: (r) => r.tipo }, { t: 'Valor', num: 1, v: (r) => brl(r.valor), csv: (r) => csvNum(r.valor) }];
  const cPend = [{ t: 'Tipo', v: (p) => esc(p.tipo.replace(/_/g, ' ').toLowerCase()), csv: (p) => p.tipo }, { t: 'Descrição', v: (p) => esc(p.descricao), csv: (p) => p.descricao },
    { t: 'Competência', v: (p) => mes(p.competencia), csv: (p) => mes(p.competencia) }, { t: 'Bloqueia fechamento', v: (p) => (p.bloqueia_fechamento ? '<span class="selo erro">sim</span>' : 'não'), csv: (p) => (p.bloqueia_fechamento ? 'sim' : 'não') },
    { t: 'Responsável', v: (p) => esc(p.responsavel || '—'), csv: (p) => p.responsavel }];
  const tot = (l, k) => l.reduce((s, r) => s + (+r[k] || 0), 0);
  el.innerHTML = `
    <div class="cab"><div><h1>Relatórios</h1><p class="sub">${esc(o.codigo)} · ${esc(o.nome)}</p></div></div>
    <h2>Taxa de administração por competência <button class="peq" data-csv="taxa">⬇ CSV</button></h2>
    <p class="sub">Base: notas, recibos, medições e lançamentos diretos pela data do documento. Compra recebida sem nota não entra até a nota chegar.</p>
    ${tabela(cTaxa, taxa, { vazio: 'Sem custo lançado.', rodape: taxa.length ? `<td>Total</td><td class="num">${brl(tot(taxa, 'custo_competencia'))}</td><td></td><td class="num">${brl(tot(taxa, 'taxa_a_faturar'))}</td>` : '' })}
    <h2>Orçado × realizado por etapa <button class="peq" data-csv="orc">⬇ CSV</button></h2>
    ${tabela(cOrc, orc, { vazio: 'Nenhuma etapa cadastrada.' })}
    <h2>Custo por tipo e competência <button class="peq" data-csv="tipo">⬇ CSV</button></h2>
    ${tabela(cTipo, linhasTipo, { vazio: 'Sem custo lançado.' })}
    <h2>Pendências (${pend.length}) <button class="peq" data-csv="pend">⬇ CSV</button></h2>
    ${tabela(cPend, pend, { vazio: 'Nenhuma pendência.' })}
    <h2>Alerta de fracionamento de compra</h2>
    <p class="sub">OCs do mesmo fornecedor que, somadas em poucos dias, passam da alçada.</p>
    ${tabela([{ t: 'Fornecedor', v: (r) => esc(nomeForn(ap.F[r.fornecedor_id])) }, { t: 'OCs', v: (r) => `${r.oc_a} e ${r.oc_b}` }, { t: 'Datas', v: (r) => `${data(r.emitida_a)} e ${data(r.emitida_b)}` },
      { t: 'Soma', num: 1, v: (r) => brl(r.soma) }, { t: 'Alçada', num: 1, v: (r) => brl(r.alcada) }], frac, { vazio: 'Nenhum alerta. 👍' })}`;
  const arqs = { taxa: [cTaxa, taxa], orc: [cOrc, orc], tipo: [cTipo, linhasTipo], pend: [cPend, pend] };
  $$('[data-csv]', el).forEach((b) => b.addEventListener('click', () => { const [c, l] = arqs[b.dataset.csv]; baixarCSV(`${o.codigo}-${b.dataset.csv}.csv`, c, l); }));
}
