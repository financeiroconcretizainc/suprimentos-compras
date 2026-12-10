import { sb, S, q, pode, esc, brl, mes, obraAtual, tabela, hoje, rpc } from '../lib.js';

const conta = async (p) => { const { count, error } = await p; if (error) throw error; return count || 0; };

export async function inicio(el) {
  const o = obraAtual();
  const obra = S.obraId;
  const c = (t) => sb.from(t).select('id', { count: 'exact', head: true }).eq('obra_id', obra);
  const valor = pode('ENGENHARIA', 'SUPRIMENTOS', 'ADMINISTRATIVO', 'DIRETORIA');

  const cards = [];
  const tarefas = [];
  if (pode('ENGENHARIA', 'DIRETORIA')) tarefas.push(conta(c('requisicoes').eq('status', 'ENVIADA')).then((n) => cards.push([1, 'Requisições para aprovar', n, '#/requisicoes?f=ENVIADA', true])));
  if (pode('CAMPO', 'ENGENHARIA')) tarefas.push(conta(c('requisicoes').eq('solicitante_id', S.user.id).in('status', ['RASCUNHO', 'DEVOLVIDA'])).then((n) => cards.push([2, 'Minhas requisições em rascunho ou devolvidas', n, '#/requisicoes?f=minhas', true])));
  if (pode('SUPRIMENTOS')) {
    tarefas.push(conta(c('requisicoes').in('status', ['APROVADA', 'EM_COTACAO'])).then((n) => cards.push([3, 'Requisições aprovadas para comprar', n, '#/requisicoes?f=APROVADA', true])));
    tarefas.push(conta(c('ordens_compra').eq('status', 'APROVADA')).then((n) => cards.push([5, 'OCs aprovadas para enviar ao fornecedor', n, '#/compras?f=APROVADA', true])));
    tarefas.push(conta(c('ordens_compra').in('status', ['RASCUNHO', 'REPROVADA'])).then((n) => cards.push([6, 'OCs em rascunho ou reprovadas', n, '#/compras?f=RASCUNHO', true])));
  }
  if (pode('DIRETORIA')) tarefas.push(conta(c('ordens_compra').eq('status', 'AGUARDANDO_APROVACAO')).then((n) => cards.push([4, 'OCs acima da alçada para aprovar', n, '#/compras?f=AGUARDANDO_APROVACAO', true])));
  if (pode('CAMPO', 'ENGENHARIA')) tarefas.push(rpc('fn_ocs_a_receber', { p_obra: obra }).then((l) => cards.push([7, 'Entregas a receber', l.length, '#/receber', true])));
  if (pode('ENGENHARIA', 'SUPRIMENTOS')) tarefas.push(conta(sb.from('vw_plano_contratacao').select('id', { count: 'exact', head: true }).eq('obra_id', obra).in('situacao', ['CONTRATACAO_ATRASADA', 'COTACAO_ATRASADA'])).then((n) => cards.push([9, 'Contratações atrasadas', n, '#/contratacoes?f=atrasadas', true])));
  if (valor) tarefas.push(conta(c('documentos_fiscais').eq('status_conciliacao', 'DIVERGENTE')).then((n) => cards.push([8, 'Notas divergentes', n, '#/notas?f=DIVERGENTE', pode('DIRETORIA', 'ADMINISTRATIVO', 'SUPRIMENTOS')])));

  let taxa = [], pend = [];
  if (valor) tarefas.push(q(sb.from('vw_taxa_administracao').select('*').eq('obra_id', obra).order('competencia', { ascending: false }).limit(3)).then((r) => { taxa = r; }));
  tarefas.push(q(sb.from('vw_pendencias').select('*').eq('obra_id', obra)).then((r) => { pend = r; }).catch(() => {}));
  await Promise.all(tarefas);
  cards.sort((a, b) => a[0] - b[0]);

  const mesAtual = hoje().slice(0, 7) + '-01';
  el.innerHTML = `
    <div class="cab"><div><h1>Olá, ${esc(S.usuario.nome.split(' ')[0])}</h1><p class="sub">${esc(o.codigo)} · ${esc(o.nome)}</p></div>
      <div class="acoes">
        ${pode('CAMPO', 'ENGENHARIA') ? '<a class="botao prim" href="#/requisicoes/nova">+ Nova requisição</a>' : ''}
        ${pode('SUPRIMENTOS') ? '<a class="botao" href="#/compras/nova">+ Nova OC</a>' : ''}
        ${pode('SUPRIMENTOS', 'ADMINISTRATIVO') ? '<a class="botao" href="#/notas/nova">+ Lançar nota</a>' : ''}
      </div></div>
    <h2>O que precisa de você</h2>
    <div class="grade">${cards.map(([, t, n, h, acao]) => `<a class="indicador ${acao && n ? 'acao' : ''} ${n ? '' : 'zero'}" href="${h}"><div class="rot">${esc(t)}</div><div class="val">${n}</div></a>`).join('') || '<div class="sub">Nenhuma tarefa para o seu perfil.</div>'}</div>
    ${valor ? `<h2>Taxa de administração (${(o.taxa_adm_pct * 100).toLocaleString('pt-BR')}%)</h2>
      ${tabela([{ t: 'Competência', v: (r) => mes(r.competencia) + (r.competencia === mesAtual ? ' <span class="selo info">mês atual</span>' : '') },
        { t: 'Custo comprado', num: 1, v: (r) => brl(r.custo_competencia) }, { t: 'Taxa a faturar', num: 1, v: (r) => `<b>${brl(r.taxa_a_faturar)}</b>` }],
        taxa, { vazio: 'Ainda não há custo lançado nesta obra.' })}
      <p class="sub" style="margin-top:.4rem"><a href="#/relatorios">Ver todos os meses e relatórios →</a></p>` : ''}
    <h2>Pendências da obra (${pend.length})</h2>
    ${tabela([{ t: 'Tipo', v: (p) => `<span class="selo ${p.bloqueia_fechamento ? 'erro' : 'alerta'}">${esc(p.tipo.replace(/_/g, ' ').toLowerCase())}</span>` },
      { t: 'Descrição', v: (p) => esc(p.descricao) }, { t: 'Competência', v: (p) => mes(p.competencia) }, { t: 'Responsável', v: (p) => esc(p.responsavel || '—') }],
      pend, { vazio: 'Nenhuma pendência. 👍' })}`;
}
