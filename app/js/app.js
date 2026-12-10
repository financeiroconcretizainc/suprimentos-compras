import { sb, S, q, pode, esc, toast, mensagemErro, obraAtual, NOME_PERFIL, limparApoio, $ } from './lib.js';
import { AMBIENTE } from './config.js';

const ROTAS = [
  { re: /^\/?$/, mod: 'inicio', fn: 'inicio' },
  { re: /^\/requisicoes$/, mod: 'requisicoes', fn: 'lista' },
  { re: /^\/requisicoes\/nova$/, mod: 'requisicoes', fn: 'form' },
  { re: /^\/requisicoes\/([\w-]+)\/editar$/, mod: 'requisicoes', fn: 'form' },
  { re: /^\/requisicoes\/([\w-]+)$/, mod: 'requisicoes', fn: 'detalhe' },
  { re: /^\/compras$/, mod: 'compras', fn: 'lista' },
  { re: /^\/compras\/nova$/, mod: 'compras', fn: 'form' },
  { re: /^\/compras\/([\w-]+)\/editar$/, mod: 'compras', fn: 'form' },
  { re: /^\/compras\/([\w-]+)\/imprimir$/, mod: 'compras', fn: 'imprimir' },
  { re: /^\/compras\/([\w-]+)$/, mod: 'compras', fn: 'detalhe' },
  { re: /^\/receber$/, mod: 'receber', fn: 'lista' },
  { re: /^\/receber\/([\w-]+)$/, mod: 'receber', fn: 'form' },
  { re: /^\/notas$/, mod: 'notas', fn: 'lista' },
  { re: /^\/notas\/nova$/, mod: 'notas', fn: 'form' },
  { re: /^\/notas\/([\w-]+)$/, mod: 'notas', fn: 'detalhe' },
  { re: /^\/relatorios$/, mod: 'relatorios', fn: 'relatorios' },
  { re: /^\/contratacoes$/, mod: 'contratacoes', fn: 'lista' },
  { re: /^\/etapas$/, mod: 'cadastros', fn: 'etapas' },
  { re: /^\/fornecedores$/, mod: 'cadastros', fn: 'fornecedores' },
  { re: /^\/usuarios$/, mod: 'cadastros', fn: 'usuarios' },
];

function menu() {
  const itens = [
    ['', '🏠', 'Início', true],
    ['requisicoes', '📝', 'Requisições', true],
    ['compras', '🛒', 'Compras', pode('ENGENHARIA', 'SUPRIMENTOS', 'ADMINISTRATIVO', 'DIRETORIA')],
    ['receber', '📦', 'Receber', pode('CAMPO', 'ENGENHARIA')],
    ['notas', '🧾', 'Notas', pode('ENGENHARIA', 'SUPRIMENTOS', 'ADMINISTRATIVO', 'DIRETORIA')],
    ['contratacoes', '🤝', 'Contratações', pode('ENGENHARIA', 'SUPRIMENTOS', 'ADMINISTRATIVO', 'DIRETORIA')],
    ['relatorios', '📊', 'Relatórios', pode('ENGENHARIA', 'SUPRIMENTOS', 'ADMINISTRATIVO', 'DIRETORIA')],
    ['sep', '', 'Cadastros', true],
    ['etapas', '🧱', 'Etapas', true],
    ['fornecedores', '🏢', 'Fornecedores', pode('ENGENHARIA', 'SUPRIMENTOS', 'ADMINISTRATIVO', 'DIRETORIA')],
    ['usuarios', '👥', 'Usuários', S.admin],
  ];
  const atual = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  return itens.filter((i) => i[3]).map(([r, ic, t]) => r === 'sep' ? `<div class="sep">${t}</div>`
    : `<a href="#/${r}" class="${r === atual ? 'ativo' : ''}"><span class="ic">${ic}</span><span>${t}</span></a>`).join('');
}

function perfisTexto() {
  if (S.admin) return 'Administrador';
  return [...S.perfis].map((p) => NOME_PERFIL[p] || p).join(', ') || 'sem perfil';
}

function layout() {
  document.getElementById('app').innerHTML = `
    <header class="topo">
      <div class="marca">Concretiza <span>Suprimentos</span>${AMBIENTE ? ` <small style="opacity:.6">(${AMBIENTE})</small>` : ''}</div>
      <select id="obra" aria-label="Obra">${S.obras.map((o) => `<option value="${o.id}" ${o.id === S.obraId ? 'selected' : ''}>${esc(o.codigo)} · ${esc(o.nome)}</option>`).join('')}</select>
      <div class="usuario"><span class="nome">${esc(S.usuario.nome)}<br></span><small id="perfis">${esc(perfisTexto())}</small> · <button id="sair">Sair</button></div>
    </header>
    <div class="corpo"><nav class="menu" id="menu"></nav><main id="conteudo"></main></div>`;
  $('#obra').addEventListener('change', (e) => { definirObra(e.target.value); location.hash = '#/'; rota(); });
  $('#sair').addEventListener('click', async () => { await sb.auth.signOut(); location.hash = ''; location.reload(); });
}

function definirObra(id) {
  S.obraId = id;
  localStorage.setItem('obra', id);
  S.perfis = new Set(S.vinculos.filter((v) => v.obra_id === id).map((v) => v.perfil));
  const p = document.getElementById('perfis'); if (p) p.textContent = perfisTexto();
}

let rodando = 0;
async function rota() {
  const main = document.getElementById('conteudo');
  if (!main) return;
  // Cada tela desenha num contêiner novo: uma tela antiga que termine de carregar depois não sobrescreve a atual
  const el = document.createElement('div');
  main.replaceChildren(el);
  document.getElementById('menu').innerHTML = menu();
  const [caminho, busca] = location.hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(busca || '');
  const r = ROTAS.find((x) => x.re.test(caminho || '/'));
  const vez = ++rodando;
  el.innerHTML = '<div class="carregando">Carregando…</div>';
  if (!r) { el.innerHTML = '<div class="cartao">Página não encontrada. <a href="#/">Voltar ao início</a></div>'; return; }
  try {
    const mod = await import(`./pages/${r.mod}.js`);
    const m = caminho.match(r.re);
    if (vez !== rodando) return;
    await mod[r.fn](el, m[1], params);
    window.scrollTo(0, 0);
  } catch (e) {
    console.warn(e);
    if (vez === rodando) el.innerHTML = `<div class="aviso erro">${esc(mensagemErro(e))}</div><a href="#/">Voltar ao início</a>`;
  }
}

function telaLogin(msg = '') {
  document.getElementById('app').innerHTML = `
    <div class="login"><form id="f-login">
      <div class="marca">Concretiza <span>Suprimentos</span></div>
      <p class="sub">Pedido, compra, recebimento e notas das obras.</p>
      ${msg ? `<div class="aviso erro">${esc(msg)}</div>` : ''}
      <div><label for="email">E-mail</label><input id="email" type="email" autocomplete="username" required></div>
      <div><label for="senha">Senha</label><input id="senha" type="password" autocomplete="current-password" required></div>
      <button class="prim" type="submit">Entrar</button>
      <button type="button" class="ligacao" id="esqueci">Esqueci minha senha</button>
    </form></div>`;
  $('#f-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = e.target.querySelector('button[type=submit]'); b.disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#senha').value });
    b.disabled = false;
    if (error) return telaLogin(mensagemErro(error));
    iniciar();
  });
  $('#esqueci').addEventListener('click', async () => {
    const email = $('#email').value.trim();
    if (!email) return toast('Digite seu e-mail e clique de novo em "Esqueci minha senha".', true);
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname + '#/nova-senha' });
    toast(error ? mensagemErro(error) : 'Se o e-mail estiver cadastrado, você vai receber o link para criar uma nova senha.', !!error);
  });
}

function telaNovaSenha() {
  document.getElementById('app').innerHTML = `
    <div class="login"><form id="f-senha">
      <div class="marca">Criar nova senha</div>
      <div><label for="s1">Nova senha (mínimo 8 caracteres)</label><input id="s1" type="password" minlength="8" autocomplete="new-password" required></div>
      <button class="prim" type="submit">Salvar senha</button>
    </form></div>`;
  $('#f-senha').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ password: $('#s1').value });
    if (error) return toast(mensagemErro(error), true);
    toast('Senha alterada.'); location.hash = '#/'; iniciar();
  });
}

async function iniciar() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return telaLogin();
  if (location.hash.startsWith('#/nova-senha')) return telaNovaSenha();
  S.user = session.user;
  try {
    const [usuario] = await q(sb.from('usuarios').select('*').eq('id', S.user.id));
    if (!usuario || !usuario.ativo) {
      document.getElementById('app').innerHTML = `<div class="login"><form><div class="marca">Acesso não liberado</div>
        <p>Seu login (${esc(S.user.email)}) ainda não foi liberado no sistema de compras. Peça ao Financeiro para cadastrar você na obra.</p>
        <button class="prim" type="button" id="sair2">Sair</button></form></div>`;
      $('#sair2').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
      return;
    }
    S.usuario = usuario; S.admin = !!usuario.is_admin;
    S.vinculos = await q(sb.from('usuario_obra').select('*').eq('usuario_id', S.user.id));
    S.obras = await q(sb.from('obras').select('*, clientes(razao_social, cpf_cnpj)').order('codigo'));
    if (!S.obras.length) {
      document.getElementById('app').innerHTML = `<div class="login"><form><div class="marca">Nenhuma obra</div>
        <p>Você ainda não está vinculado a nenhuma obra. Fale com o Financeiro.</p></form></div>`;
      return;
    }
    const salva = localStorage.getItem('obra');
    definirObra(S.obras.some((o) => o.id === salva) ? salva : (S.obras.find((o) => o.status === 'ATIVA') || S.obras[0]).id);
    limparApoio();
    layout();
    rota();
  } catch (e) { telaLogin(mensagemErro(e)); }
}

window.addEventListener('hashchange', () => { if (S.usuario) rota(); });
sb.auth.onAuthStateChange((ev) => {
  if (ev === 'PASSWORD_RECOVERY') telaNovaSenha();
  if (ev === 'SIGNED_OUT') { S.usuario = null; telaLogin(); }
});
export const recarregar = rota;
export { obraAtual };
iniciar();

if ('serviceWorker' in navigator && !AMBIENTE) navigator.serviceWorker.register('sw.js').catch(() => {});
