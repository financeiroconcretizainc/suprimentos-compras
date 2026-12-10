import { sb, S, q, rpc, pode, esc, brl, pct, data, hoje, opcoes, tabela, apoio, limparApoio, acao, toast, $, $$, uuid, lerNumero, nomeForn, obraAtual, NOME_PERFIL } from '../lib.js';

export async function etapas(el) {
  const ap = await apoio(true);
  const edita = pode('ENGENHARIA');
  const total = ap.etapas.reduce((s, e) => s + (+e.valor_orcado || 0), 0);
  const subs = ap.etapas.filter((e) => e.nivel === 2).length;
  const temCodigo = ap.etapas.some((e) => e.codigo);
  const outras = S.obras.filter((o) => o.id !== S.obraId);
  const datas = (e) => {
    if (!e.data_inicio && !e.data_fim) return '<span class="sub">—</span>';
    const mudou = (e.data_inicio_base && e.data_inicio_base !== e.data_inicio) || (e.data_fim_base && e.data_fim_base !== e.data_fim);
    return `${data(e.data_inicio)} a ${data(e.data_fim)}${mudou ? `<br><small class="sub" title="Linha de base (prazo original)">base: ${data(e.data_inicio_base)} a ${data(e.data_fim_base)}</small>` : ''}`;
  };
  el.innerHTML = `
    <div class="cab"><div><h1>Etapas e cronograma</h1><p class="sub">Estrutura própria desta obra: etapas, subitens, orçamento e datas. ${edita ? 'A Engenharia monta, importa ou copia de outra obra.' : 'Somente a Engenharia altera.'}</p></div>
      ${edita ? `<div class="acoes"><button id="b-importar" class="prim">Importar planilha</button><a class="botao" href="modelos/modelo-estrutura-obra.xlsx" download>Baixar modelo</a>
        ${!temCodigo && outras.length ? '<button id="b-copiar">Copiar de outra obra</button>' : ''}</div>` : ''}</div>
    <div id="painel"></div>
    <p class="sub">${ap.etapas.length - subs} etapa(s) · ${subs} subitem(ns) · orçado total <b>${brl(total)}</b></p>
    <div class="tabela-wrap"><table><thead><tr><th>Código</th><th>Etapa / subitem</th><th>Un.</th><th class="num">Peso</th><th class="num">Orçado</th><th>Período</th><th></th>${edita ? '<th></th>' : ''}</tr></thead>
    <tbody>${ap.etapas.map((e) => `<tr class="${e.nivel === 2 ? 'subitem' : 'etapa-raiz'}">
        <td>${esc(e.codigo || '')}</td><td>${e.nivel === 2 ? '<span class="recuo">└</span> ' : ''}${e.nivel === 1 ? '<b>' + esc(e.nome) + '</b>' : esc(e.nome)}</td>
        <td>${esc(e.unidade || '')}</td><td class="num">${e.peso === null || e.peso === undefined ? '' : pct(e.peso)}</td>
        <td class="num">${+e.valor_orcado ? brl(e.valor_orcado) : ''}</td><td>${datas(e)}</td>
        <td>${e.encerrada ? '<span class="selo">encerrada</span>' : ''}${e.indireta ? ' <span class="selo info">indireta</span>' : ''}</td>
        ${edita ? `<td style="white-space:nowrap"><button class="peq" data-ed="${e.id}">Editar</button>${e.nivel === 1 ? ` <button class="peq" data-sub="${e.id}">+ Subitem</button>` : ''}</td>` : ''}</tr>`).join('')
      || `<tr><td colspan="8" class="vazio">Nenhuma etapa cadastrada.${edita ? ' Importe a planilha da obra, copie de outra obra ou cadastre abaixo.' : ''}</td></tr>`}</tbody>
    <tfoot><tr><td colspan="4">Total orçado</td><td class="num">${brl(total)}</td><td colspan="${edita ? 3 : 2}"></td></tr></tfoot></table></div>
    ${edita ? '<div class="cartao" id="editor" style="margin-top:1rem"></div>' : ''}`;
  if (!edita) return;
  const recarregar = () => { limparApoio(); etapas(el); };

  function editor(e = {}) {
    const raizes = ap.etapas.filter((x) => x.nivel === 1 && x.id !== e.id);
    const box = $('#editor', el);
    box.innerHTML = `<h3 style="margin-top:0">${e.id ? `Editar ${esc(e.rotulo)}` : e.etapa_pai_id ? 'Novo subitem' : 'Nova etapa'}</h3><div class="campos">
      <div><label>Código</label><input id="e-codigo" value="${esc(e.codigo || '')}" placeholder="Ex.: 3 ou 3.2"></div>
      <div style="grid-column:span 2"><label>Nome</label><input id="e-nome" value="${esc(e.nome || '')}"></div>
      <div><label>Subitem de</label><select id="e-pai" ${e.temFilhos ? 'disabled title="Tem subitens"' : ''}>${opcoes(raizes, e.etapa_pai_id, (x) => x.rotulo, '— é etapa principal —')}</select></div>
      <div><label>Unidade</label><input id="e-un" value="${esc(e.unidade || '')}" placeholder="m², un, vb…"></div>
      <div><label>Peso físico na etapa (%)</label><input id="e-peso" inputmode="decimal" value="${e.peso === null || e.peso === undefined ? '' : String(+(e.peso * 100).toFixed(4)).replace('.', ',')}"></div>
      <div><label>Valor orçado (R$)</label><input id="e-valor" inputmode="decimal" value="${+e.valor_orcado ? String(e.valor_orcado).replace('.', ',') : ''}"></div>
      <div><label>Início previsto</label><input id="e-ini" type="date" value="${e.data_inicio || ''}"></div>
      <div><label>Término previsto</label><input id="e-fim" type="date" value="${e.data_fim || ''}"></div>
      <div><label>&nbsp;</label><label class="check"><input type="checkbox" id="e-ind" ${e.indireta ? 'checked' : ''}> Custo indireto</label></div>
      ${e.id ? `<div><label>&nbsp;</label><label class="check"><input type="checkbox" id="e-enc" ${e.encerrada ? 'checked' : ''}> Encerrada</label></div>` : ''}
    </div>
    <p class="sub">Orçamento em um nível só: na etapa principal <i>ou</i> nos subitens (a soma sobe para a etapa). A primeira data gravada vira a linha de base; mudanças depois ficam como replanejamento.</p>
    <div class="linha-acoes"><button class="prim" id="e-salvar">Salvar</button>${e.id ? '<button id="e-novo">Nova etapa</button><button class="perigo" id="e-excluir">Excluir</button>' : ''}</div>`;
    $('#e-novo', box)?.addEventListener('click', () => editor({}));
    acao($('#e-salvar', box), async () => {
      const v = (id) => $(id, box).value.trim();
      const peso = lerNumero(v('#e-peso'));
      const reg = { codigo: v('#e-codigo') || null, nome: v('#e-nome'), etapa_pai_id: $('#e-pai', box).value || null, unidade: v('#e-un') || null,
        peso: peso === null ? null : peso / 100, valor_orcado: lerNumero(v('#e-valor')) || 0, data_inicio: v('#e-ini') || null, data_fim: v('#e-fim') || null,
        indireta: $('#e-ind', box).checked };
      if ($('#e-enc', box)) reg.encerrada = $('#e-enc', box).checked;
      if (!reg.nome) throw new Error('Informe o nome.');
      if (reg.peso !== null && (reg.peso < 0 || reg.peso > 1)) throw new Error('Peso deve estar entre 0 e 100%.');
      if (reg.data_inicio && reg.data_fim && reg.data_fim < reg.data_inicio) throw new Error('O término não pode ser antes do início.');
      if (e.id) await q(sb.from('etapas').update(reg).eq('id', e.id));
      else await q(sb.from('etapas').insert({ id: uuid(), obra_id: S.obraId, ordem: Math.max(0, ...ap.etapas.map((x) => x.ordem || 0)) + 1, ...reg }));
      toast('Salvo.'); recarregar();
    });
    acao($('#e-excluir', box), async () => {
      if (!confirm(`Excluir ${e.rotulo}? Se já tiver compra lançada, o sistema não deixa: encerre em vez de excluir.`)) return;
      await q(sb.from('etapas').delete().eq('id', e.id));
      toast('Excluída.'); recarregar();
    });
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  $$('[data-ed]', el).forEach((b) => b.addEventListener('click', () => editor(ap.E[b.dataset.ed])));
  $$('[data-sub]', el).forEach((b) => b.addEventListener('click', () => {
    const pai = ap.E[b.dataset.sub];
    const n = ap.etapas.filter((x) => x.etapa_pai_id === pai.id).length + 1;
    editor({ etapa_pai_id: pai.id, codigo: pai.codigo ? `${pai.codigo}.${n}` : '' });
  }));
  editor({});

  $('#b-importar', el).addEventListener('click', () => {
    const p = $('#painel', el);
    p.innerHTML = `<div class="cartao"><h3 style="margin-top:0">Importar planilha da obra</h3>
      <p class="sub">Aceita o <a href="modelos/modelo-estrutura-obra.xlsx" download>modelo padrão</a> ou a planilha da engenharia, desde que as abas tenham cabeçalhos como
      <b>Código/Item</b>, <b>Etapa/Atividade</b>, Valor, Início e Término; opcionalmente <b>Mês + Previsto</b> (desembolso) e <b>Serviço + Contratar até</b> (plano de contratação).
      Nada é apagado: o que já existe é atualizado pelo código.</p>
      <input type="file" id="arq" accept=".xlsx"><div id="previa"></div></div>`;
    $('#arq', p).addEventListener('change', async (ev) => {
      const prev = $('#previa', p);
      const arq = ev.target.files[0];
      if (!arq) return;
      prev.innerHTML = '<p class="sub">Lendo a planilha…</p>';
      let r;
      try {
        const { lerXlsx } = await import('../xlsx.js');
        const { interpretar } = await import('../estrutura.js');
        r = interpretar(await lerXlsx(await arq.arrayBuffer()), hoje());
      } catch (e) { prev.innerHTML = `<div class="aviso erro">${esc(e.message)}</div>`; return; }
      const z = r.resumo;
      const raizes = r.dados.etapas.filter((x) => !x.pai_codigo);
      prev.innerHTML = `
        <dl class="dl" style="margin:.75rem 0"><dt>Etapas</dt><dd>${z.etapas} etapa(s) e ${z.subitens} subitem(ns) <small class="sub">(aba "${esc(z.abaEtapas || '—')}")</small></dd>
          <dt>Orçado</dt><dd>${brl(z.totalOrcado)}</dd><dt>Período</dt><dd>${z.inicio ? `${data(z.inicio)} a ${data(z.fim)}` : 'sem datas'}</dd>
          <dt>Desembolso</dt><dd>${z.meses ? `${z.meses} mês(es), ${brl(z.totalDes)} <small class="sub">(aba "${esc(z.abaDes)}")</small>` : 'não encontrado'}</dd>
          <dt>Contratações</dt><dd>${z.contratacoes ? `${z.contratacoes} serviço(s) <small class="sub">(aba "${esc(z.abaCon)}")</small>` : 'não encontrado'}</dd></dl>
        ${r.erros.map((x) => `<div class="aviso erro">${esc(x)}</div>`).join('')}
        ${r.avisos.map((x) => `<div class="aviso alerta">${esc(x)}</div>`).join('')}
        ${tabela([{ t: 'Código', v: (x) => esc(x.codigo) }, { t: 'Etapa', v: (x) => esc(x.nome) },
          { t: 'Subitens', num: 1, v: (x) => r.dados.etapas.filter((y) => y.pai_codigo === x.codigo).length },
          { t: 'Orçado', num: 1, v: (x) => brl(x.valor_orcado + r.dados.etapas.filter((y) => y.pai_codigo === x.codigo).reduce((s, y) => s + y.valor_orcado, 0)) },
          { t: 'Período', v: (x) => (x.data_inicio ? `${data(x.data_inicio)} a ${data(x.data_fim)}` : '—') }], raizes, { vazio: 'Nada encontrado.' })}
        <div class="linha-acoes">${r.erros.length ? '<span class="sub">Corrija a planilha e envie de novo.</span>' : '<button class="prim" id="confirmar">Confirmar importação</button>'}<button id="cancelar">Cancelar</button></div>`;
      $('#cancelar', prev).addEventListener('click', () => { p.innerHTML = ''; });
      acao($('#confirmar', prev), async () => {
        const res = await rpc('fn_importar_estrutura', { p_obra: S.obraId, p_dados: r.dados });
        toast(`Importado: ${res.etapas_incluidas} novas e ${res.etapas_atualizadas} atualizadas; ${res.meses_incluidos + res.meses_revisados} mês(es) de desembolso; ${res.contratacoes_incluidas + res.contratacoes_atualizadas} contratação(ões).`);
        recarregar();
      });
    });
  });

  $('#b-copiar', el)?.addEventListener('click', () => {
    const p = $('#painel', el);
    p.innerHTML = `<div class="cartao"><h3 style="margin-top:0">Copiar estrutura de outra obra</h3>
      <p class="sub">Copia etapas e subitens com os códigos (as encerradas não vêm). As datas não são copiadas: cada obra tem o seu cronograma.</p>
      <div class="campos"><div><label>Obra de origem</label><select id="origem">${opcoes(outras, null, (o) => `${o.codigo} · ${o.nome}`)}</select></div>
      <div><label>&nbsp;</label><label class="check"><input type="checkbox" id="com-valores"> Copiar também os valores orçados</label></div></div>
      <div class="linha-acoes"><button class="prim" id="copiar">Copiar</button><button id="cancelar">Cancelar</button></div></div>`;
    $('#cancelar', p).addEventListener('click', () => { p.innerHTML = ''; });
    acao($('#copiar', p), async () => {
      const origem = $('#origem', p).value;
      if (!origem) throw new Error('Escolha a obra de origem.');
      const n = await rpc('fn_copiar_estrutura', { p_origem: origem, p_destino: S.obraId, p_com_valores: $('#com-valores', p).checked });
      toast(`${n} etapa(s)/subitem(ns) copiados. Agora ajuste nomes, valores e datas.`); recarregar();
    });
  });
}

export async function fornecedores(el) {
  const ap = await apoio(true);
  const edita = pode('SUPRIMENTOS');
  const semCnpj = ap.fornecedores.filter((f) => !f.cpf_cnpj).length;
  el.innerHTML = `
    <div class="cab"><div><h1>Fornecedores</h1><p class="sub">Cadastro único para todas as obras. ${edita ? '' : 'Somente Suprimentos altera.'}</p></div></div>
    ${semCnpj ? `<div class="aviso alerta">${semCnpj} fornecedor(es) sem CNPJ/CPF. Sem ele não dá para conferir automaticamente se a nota veio do fornecedor certo.</div>` : ''}
    <input id="busca" placeholder="Buscar por nome ou CNPJ…" style="max-width:360px;margin-bottom:.75rem">
    <div id="lista"></div>
    ${edita ? '<div class="cartao" id="editor" style="margin-top:1rem"></div>' : ''}`;
  const desenhar = () => {
    const t = $('#busca').value.trim().toLowerCase();
    const l = ap.fornecedores.filter((f) => !t || [f.razao_social, f.nome_fantasia, f.cpf_cnpj].some((x) => (x || '').toLowerCase().includes(t)));
    $('#lista').innerHTML = tabela([
      { t: 'Razão social', v: (f) => esc(f.razao_social) + (f.nome_fantasia ? `<br><small class="sub">${esc(f.nome_fantasia)}</small>` : '') },
      { t: 'CNPJ/CPF', v: (f) => (f.cpf_cnpj ? esc(f.cpf_cnpj) : '<span class="selo alerta">faltando</span>') },
      { t: 'Contato', v: (f) => esc([f.telefone, f.email].filter(Boolean).join(' · ')) }, { t: 'Pix', v: (f) => esc(f.chave_pix || '') },
      { t: '', v: (f) => (f.ativo === false ? '<span class="selo">inativo</span>' : '') + (edita ? ` <button class="peq" data-ed="${f.id}">Editar</button>` : '') },
    ], l, { vazio: 'Nenhum fornecedor encontrado.' });
    $$('[data-ed]').forEach((b) => b.addEventListener('click', () => editor(ap.F[b.dataset.ed])));
  };
  function editor(f = {}) {
    const box = $('#editor'); if (!box) return;
    const c = (k, t, extra = '') => `<div><label>${t}</label><input id="f-${k}" value="${esc(f[k] || '')}" ${extra}></div>`;
    box.innerHTML = `<h3 style="margin-top:0">${f.id ? 'Editar fornecedor' : 'Novo fornecedor'}</h3><div class="campos">
      <div class="largo">${''}<label>Razão social</label><input id="f-razao_social" value="${esc(f.razao_social || '')}"></div>
      ${c('nome_fantasia', 'Nome fantasia')}${c('cpf_cnpj', 'CNPJ ou CPF (só números)', 'inputmode="numeric"')}${c('telefone', 'Telefone')}${c('email', 'E-mail', 'type="email"')}
      ${c('chave_pix', 'Chave Pix')}${c('banco', 'Banco')}${c('agencia', 'Agência')}${c('conta', 'Conta')}
      <div><label>&nbsp;</label><label class="check"><input type="checkbox" id="f-ativo" ${f.ativo === false ? '' : 'checked'}> Ativo</label></div>
    </div><div class="linha-acoes"><button class="prim" id="f-salvar">Salvar</button>${f.id ? '<button id="f-novo">Novo fornecedor</button>' : ''}</div>`;
    $('#f-novo')?.addEventListener('click', () => editor({}));
    acao($('#f-salvar'), async () => {
      const v = (k) => $('#f-' + k).value.trim() || null;
      const reg = { razao_social: v('razao_social'), nome_fantasia: v('nome_fantasia'), cpf_cnpj: (v('cpf_cnpj') || '').replace(/\D/g, '') || null, telefone: v('telefone'), email: v('email'),
        chave_pix: v('chave_pix'), banco: v('banco'), agencia: v('agencia'), conta: v('conta'), ativo: $('#f-ativo').checked };
      if (!reg.razao_social) throw new Error('Informe a razão social.');
      if (reg.cpf_cnpj && ![11, 14].includes(reg.cpf_cnpj.length)) throw new Error('CNPJ deve ter 14 dígitos e CPF 11.');
      if (reg.cpf_cnpj && ap.fornecedores.some((x) => x.cpf_cnpj === reg.cpf_cnpj && x.id !== f.id)) throw new Error('Já existe fornecedor com este CNPJ/CPF.');
      if (f.id) await q(sb.from('fornecedores').update(reg).eq('id', f.id)); else await q(sb.from('fornecedores').insert({ id: uuid(), ...reg }));
      limparApoio(); toast('Fornecedor salvo.'); fornecedores(el);
    });
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  $('#busca').addEventListener('input', desenhar);
  desenhar();
  if (edita) editor({});
}

export async function usuarios(el) {
  if (!S.admin) { el.innerHTML = '<div class="aviso erro">Somente o administrador gerencia usuários.</div>'; return; }
  const o = obraAtual();
  const [us, vinc] = await Promise.all([q(sb.from('usuarios').select('*').order('nome')), q(sb.from('usuario_obra').select('*').eq('obra_id', S.obraId))]);
  const U = Object.fromEntries(us.map((u) => [u.id, u]));
  el.innerHTML = `
    <div class="cab"><div><h1>Usuários da obra</h1><p class="sub">${esc(o.codigo)} · ${esc(o.nome)}</p></div></div>
    ${tabela([{ t: 'Nome', v: (v) => esc(U[v.usuario_id]?.nome || '—') }, { t: 'E-mail', v: (v) => esc(U[v.usuario_id]?.email || '') }, { t: 'Perfil', v: (v) => esc(NOME_PERFIL[v.perfil] || v.perfil) },
      { t: '', v: (v) => `<button class="peq perigo" data-rm="${v.usuario_id}|${v.perfil}">Remover</button>` }], vinc, { vazio: 'Ninguém vinculado a esta obra.' })}
    <p class="sub">Administradores (acesso a todas as obras): ${us.filter((u) => u.is_admin).map((u) => esc(u.nome)).join(', ')}</p>
    <form class="cartao" id="f"><h3 style="margin-top:0">Incluir pessoa nesta obra</h3>
      <div class="campos"><div><label>E-mail de login</label><input id="email" type="email"></div><div><label>Nome completo</label><input id="nome"></div>
      <div><label>Perfil</label><select id="perfil">${Object.entries(NOME_PERFIL).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></div></div>
      <p class="sub">A pessoa precisa já ter login no Supabase. Para alguém novo, primeiro envie o convite em Authentication → Users → Invite user, no painel do Supabase.</p>
      <div class="linha-acoes"><button class="prim" id="incluir">Incluir</button></div></form>
    <details class="cartao"><summary>O que cada perfil faz</summary><ul>
      <li><b>Campo:</b> abre requisições e recebe material. Não vê preços.</li>
      <li><b>Engenharia:</b> cadastra etapas, abre e aprova requisições, recebe material, vê custos e relatórios.</li>
      <li><b>Suprimentos:</b> cadastra fornecedores, emite e envia OCs (até a alçada sem aprovação), lança as notas e recibos, vê relatórios. Não recebe o que comprou.</li>
      <li><b>Financeiro:</b> também lança notas e recibos, acompanha a conciliação e os relatórios.</li>
      <li><b>Diretoria:</b> aprova OCs acima da alçada e libera notas divergentes.</li></ul></details>`;
  $$('[data-rm]', el).forEach((b) => acao(b, async () => {
    const [uid, perfil] = b.dataset.rm.split('|');
    if (!confirm(`Remover ${U[uid]?.nome} (${NOME_PERFIL[perfil]}) desta obra?`)) return;
    await q(sb.from('usuario_obra').delete().eq('usuario_id', uid).eq('obra_id', S.obraId).eq('perfil', perfil));
    toast('Removido.'); usuarios(el);
  }));
  acao($('#incluir', el), async () => {
    const email = $('#email').value.trim(), nome = $('#nome').value.trim();
    if (!email || !nome) throw new Error('Informe e-mail e nome.');
    await rpc('fn_admin_vincular_usuario', { p_email: email, p_nome: nome, p_obra: S.obraId, p_perfil: $('#perfil').value });
    limparApoio(); toast('Usuário incluído na obra.'); usuarios(el);
  });
}
