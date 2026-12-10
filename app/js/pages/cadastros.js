import { sb, S, q, rpc, pode, esc, brl, tabela, apoio, limparApoio, acao, toast, $, $$, uuid, lerNumero, nomeForn, obraAtual, NOME_PERFIL } from '../lib.js';

export async function etapas(el) {
  const ap = await apoio(true);
  const edita = pode('ENGENHARIA');
  const total = ap.etapas.reduce((s, e) => s + (+e.valor_orcado || 0), 0);
  el.innerHTML = `
    <div class="cab"><div><h1>Etapas do orçamento</h1><p class="sub">Todo item comprado é lançado em uma etapa. ${edita ? 'A Engenharia cadastra e encerra as etapas.' : 'Somente a Engenharia altera.'}</p></div></div>
    <div class="tabela-wrap"><table><thead><tr><th class="num">Ordem</th><th>Etapa</th><th class="num">Valor orçado</th><th>Indireta</th><th>Encerrada</th>${edita ? '<th></th>' : ''}</tr></thead>
    <tbody>${ap.etapas.map((e) => edita ? `<tr data-id="${e.id}">
        <td style="width:80px"><input class="e-ordem" inputmode="numeric" value="${e.ordem ?? ''}"></td><td><input class="e-nome" value="${esc(e.nome)}"></td>
        <td style="width:150px"><input class="e-valor" inputmode="decimal" value="${e.valor_orcado ?? ''}"></td>
        <td><input type="checkbox" class="e-ind" ${e.indireta ? 'checked' : ''}></td><td><input type="checkbox" class="e-enc" ${e.encerrada ? 'checked' : ''}></td>
        <td><button class="peq e-salvar">Salvar</button></td></tr>`
      : `<tr><td class="num">${e.ordem ?? ''}</td><td>${esc(e.nome)}</td><td class="num">${brl(e.valor_orcado)}</td><td>${e.indireta ? 'sim' : ''}</td><td>${e.encerrada ? '<span class="selo">encerrada</span>' : ''}</td></tr>`).join('')
      || `<tr><td colspan="6" class="vazio">Nenhuma etapa cadastrada.</td></tr>`}</tbody>
    <tfoot><tr><td colspan="2">Total orçado</td><td class="num">${brl(total)}</td><td colspan="${edita ? 3 : 2}"></td></tr></tfoot></table></div>
    ${edita ? `<form class="cartao" id="nova" style="margin-top:1rem"><h3 style="margin-top:0">Nova etapa</h3><div class="campos">
      <div><label>Ordem</label><input id="n-ordem" inputmode="numeric" value="${(Math.max(0, ...ap.etapas.map((e) => e.ordem || 0)) + 1)}"></div>
      <div class="largo" style="grid-column:span 2"><label>Nome da etapa</label><input id="n-nome" placeholder="Ex.: 03 - Estrutura"></div>
      <div><label>Valor orçado (R$)</label><input id="n-valor" inputmode="decimal"></div>
      <div><label>&nbsp;</label><label class="check"><input type="checkbox" id="n-ind"> Custo indireto</label></div>
    </div><div class="linha-acoes"><button class="prim" id="criar">Incluir etapa</button></div></form>` : ''}`;
  $$('.e-salvar', el).forEach((b) => acao(b, async () => {
    const tr = b.closest('tr');
    const nome = tr.querySelector('.e-nome').value.trim();
    if (!nome) throw new Error('Informe o nome da etapa.');
    await q(sb.from('etapas').update({ nome, ordem: parseInt(tr.querySelector('.e-ordem').value, 10) || null, valor_orcado: lerNumero(tr.querySelector('.e-valor').value),
      indireta: tr.querySelector('.e-ind').checked, encerrada: tr.querySelector('.e-enc').checked }).eq('id', tr.dataset.id));
    limparApoio(); toast('Etapa salva.');
  }));
  acao($('#criar', el), async () => {
    const nome = $('#n-nome').value.trim();
    if (!nome) throw new Error('Informe o nome da etapa.');
    await q(sb.from('etapas').insert({ id: uuid(), obra_id: S.obraId, nome, ordem: parseInt($('#n-ordem').value, 10) || null, valor_orcado: lerNumero($('#n-valor').value), indireta: $('#n-ind').checked }));
    limparApoio(); toast('Etapa incluída.'); etapas(el);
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
