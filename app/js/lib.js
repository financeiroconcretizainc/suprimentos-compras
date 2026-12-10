import { SUPABASE_URL, SUPABASE_KEY, BUCKET } from './config.js';

export const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  db: { schema: 'suprimentos' },
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'concretiza-suprimentos' },
});

// ---------- Estado da sessão ----------
export const S = {
  user: null, usuario: null, admin: false,
  vinculos: [], obras: [], obraId: null, perfis: new Set(),
  cache: {},
};
export const obraAtual = () => S.obras.find((o) => o.id === S.obraId);
export const pode = (...perfis) => S.admin || perfis.some((p) => S.perfis.has(p));
export const PERFIS_VALOR = ['ENGENHARIA', 'SUPRIMENTOS', 'ADMINISTRATIVO', 'DIRETORIA'];
export const NOME_PERFIL = { CAMPO: 'Campo', ENGENHARIA: 'Engenharia', SUPRIMENTOS: 'Suprimentos', ADMINISTRATIVO: 'Financeiro', DIRETORIA: 'Diretoria' };

// ---------- Banco ----------
const AMIGAVEL = [
  [/row-level security|42501|permission denied/i, 'Seu perfil não tem permissão para esta ação nesta obra.'],
  [/Invalid login credentials/i, 'E-mail ou senha incorretos.'],
  [/etapas_codigo_por_obra/i, 'Já existe etapa com este código nesta obra.'],
  [/etapas_nome_por_pai/i, 'Já existe etapa com este nome no mesmo nível.'],
  [/duplicate key/i, 'Já existe um registro com esses dados.'],
  [/violates foreign key constraint .*(etapa|on table "etapas")/i, 'Esta etapa já é usada em lançamentos e não pode ser excluída. Marque como encerrada.'],
  [/Failed to fetch|NetworkError/i, 'Sem conexão com o servidor. Verifique a internet e tente de novo.'],
  [/violates check constraint "anexos_caminho_da_obra"/i, 'O arquivo não pertence a esta obra.'],
  [/mime type .* is not supported|invalid_mime_type/i, 'Tipo de arquivo não aceito. Envie PDF, foto (JPG, PNG, HEIC) ou XML.'],
  [/exceeded the maximum allowed size|Payload too large/i, 'Arquivo acima de 15 MB.'],
];
export function mensagemErro(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e);
  for (const [re, txt] of AMIGAVEL) if (re.test(m) || re.test(e?.code || '')) return txt;
  return m;
}
// Executa uma chamada do Supabase e lança erro legível
export async function q(promessa) {
  const { data, error } = await promessa;
  if (error) throw new Error(mensagemErro(error));
  return data;
}
export const rpc = (fn, args) => q(sb.rpc(fn, args));
export const uuid = () => crypto.randomUUID();

// ---------- Cadastros de apoio (com cache por obra) ----------
export async function apoio(forcar = false) {
  const k = S.obraId;
  if (!forcar && S.cache[k]) return S.cache[k];
  const [fornecedores, etapas, tipos, usuarios] = await Promise.all([
    q(sb.from('fornecedores').select('*').order('razao_social')),
    q(sb.from('etapas').select('*').eq('obra_id', k).order('ordem', { nullsFirst: false }).order('nome')),
    q(sb.from('tipos_custo').select('*').eq('ativo', true).order('grupo').order('nome')),
    q(sb.from('usuarios').select('id,nome,email,ativo,is_admin')),
  ]);
  const mapa = (l) => Object.fromEntries(l.map((x) => [x.id, x]));
  S.cache[k] = { fornecedores, etapas: arvoreEtapas(etapas), tipos, usuarios, F: mapa(fornecedores), E: mapa(etapas), T: mapa(tipos), U: mapa(usuarios) };
  return S.cache[k];
}
// Ordena etapas em árvore (etapa principal seguida dos seus subitens) e prepara o rótulo "1.1 · Nome"
export function arvoreEtapas(lista) {
  const ord = (a, b) => (a.ordem ?? 1e9) - (b.ordem ?? 1e9) || String(a.codigo || '').localeCompare(String(b.codigo || ''), 'pt-BR', { numeric: true }) || a.nome.localeCompare(b.nome, 'pt-BR');
  const filhos = {};
  lista.forEach((e) => { if (e.etapa_pai_id) (filhos[e.etapa_pai_id] = filhos[e.etapa_pai_id] || []).push(e); });
  const ids = new Set(lista.map((e) => e.id));
  const saida = [];
  lista.filter((e) => !e.etapa_pai_id || !ids.has(e.etapa_pai_id)).sort(ord).forEach((r) => {
    saida.push(Object.assign(r, { nivel: 1, rotulo: r.codigo ? `${r.codigo} · ${r.nome}` : r.nome, temFilhos: !!filhos[r.id] }));
    (filhos[r.id] || []).sort(ord).forEach((f) => saida.push(Object.assign(f, { nivel: 2, rotulo: f.codigo ? `${f.codigo} · ${f.nome}` : f.nome, temFilhos: false })));
  });
  return saida;
}
// <option>s de etapa em árvore; subitens recuados. Encerradas só aparecem se já estiverem escolhidas.
export function opcoesEtapa(etapas, valor, vazio = 'Etapa…') {
  return `<option value="">${esc(vazio)}</option>` + etapas.filter((e) => !e.encerrada || e.id === valor)
    .map((e) => `<option value="${esc(e.id)}" ${e.id === valor ? 'selected' : ''}>${e.nivel === 2 ? '\u00a0\u00a0\u00a0└ ' : ''}${esc(e.rotulo)}${e.encerrada ? ' (encerrada)' : ''}</option>`).join('');
}
export const nomeEtapa = (e) => (e ? e.rotulo || e.nome : '—');
export const limparApoio = () => { S.cache = {}; };
export const nomeForn = (f) => (f ? f.nome_fantasia || f.razao_social : '—');

// ---------- Anexos ----------
const MIME_EXT = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', xml: 'text/xml' };
export async function enviarAnexo({ entidade, entidadeId, arquivo, tipo }) {
  const ext = (arquivo.name.split('.').pop() || '').toLowerCase();
  const mime = arquivo.type && arquivo.type !== 'application/octet-stream' ? arquivo.type : MIME_EXT[ext];
  if (!mime) throw new Error('Tipo de arquivo não aceito. Envie PDF, foto (JPG, PNG, HEIC) ou XML.');
  if (arquivo.size > 15 * 1024 * 1024) throw new Error('Arquivo acima de 15 MB.');
  const nome = arquivo.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.\-]+/g, '_').slice(-80);
  const caminho = `${S.obraId}/${entidade}/${entidadeId}/${Date.now()}-${nome}`;
  await q(sb.storage.from(BUCKET).upload(caminho, await arquivo.arrayBuffer(), { contentType: mime, upsert: false }));
  await q(sb.from('anexos').insert({ obra_id: S.obraId, entidade, entidade_id: entidadeId, storage_path: caminho,
    nome_arquivo: arquivo.name, tipo, enviado_por: S.user.id }));
}
export async function anexosDe(entidade, id) {
  return q(sb.from('anexos').select('*').eq('entidade', entidade).eq('entidade_id', id).order('criado_em'));
}
export function htmlAnexos(lista) {
  if (!lista.length) return '<span class="sub">Nenhum anexo.</span>';
  return `<div class="anexos">${lista.map((a) => a.tipo === 'link_externo'
    ? `<a href="${esc(a.storage_path)}" target="_blank" rel="noopener">📎 ${esc(a.nome_arquivo || 'link')}</a>`
    : `<a href="#" data-anexo="${esc(a.storage_path)}">📎 ${esc(a.nome_arquivo || a.storage_path.split('/').pop())}</a>`).join('')}</div>`;
}
// Abre anexos privados com link temporário (10 min)
document.addEventListener('click', async (ev) => {
  const a = ev.target.closest('[data-anexo]');
  if (!a) return;
  ev.preventDefault();
  const janela = window.open('', '_blank');
  try {
    const { signedUrl } = await q(sb.storage.from(BUCKET).createSignedUrl(a.dataset.anexo, 600));
    if (janela) janela.location = signedUrl; else location.href = signedUrl;
  } catch (e) { janela?.close(); toast(e.message, true); }
});

// ---------- Formatação ----------
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const fNum = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 });
export const brl = (v) => (v === null || v === undefined || v === '' ? '—' : fBRL.format(+v));
export const num = (v) => (v === null || v === undefined || v === '' ? '—' : fNum.format(+v));
export const pct = (v) => (v === null || v === undefined ? '—' : `${(+v * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`);
export function data(v) {
  if (!v) return '—';
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { const [a, m, d] = s.split('-'); return `${d}/${m}/${a}`; }
  return new Date(s).toLocaleDateString('pt-BR');
}
export const dataHora = (v) => (v ? new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const mes = (v) => { if (!v) return '—'; const [a, m] = String(v).split('-'); return `${m}/${a}`; };
export const hoje = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const numero = (v) => { const n = parseFloat(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
// Aceita "1.234,56" e "1234.56"
export function lerNumero(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/,/.test(s)) return numero(s);
  const n = parseFloat(s); return Number.isFinite(n) ? n : null;
}

const STATUS = {
  RASCUNHO: ['Rascunho', ''], ENVIADA: ['Aguardando aprovação', 'alerta'], DEVOLVIDA: ['Devolvida', 'erro'], APROVADA: ['Aprovada', 'ok'],
  REPROVADA: ['Reprovada', 'erro'], EM_COTACAO: ['Em cotação', 'info'], ATENDIDA: ['Atendida', 'ok'], CANCELADA: ['Cancelada', ''],
  AGUARDANDO_APROVACAO: ['Aguardando aprovação', 'alerta'], RECEBIDA_PARCIAL: ['Recebida parcial', 'info'], RECEBIDA: ['Recebida', 'ok'],
  PENDENTE: ['Pendente', 'alerta'], CONCILIADO: ['Conciliada', 'ok'], DIVERGENTE: ['Divergente', 'erro'], LIBERADO_COM_JUSTIFICATIVA: ['Liberada c/ justificativa', 'info'],
  TOTAL: ['Total', 'ok'], PARCIAL: ['Parcial', 'info'], RECUSADO: ['Recusado', 'erro'],
};
export function selo(status, contexto) {
  let [txt, cls] = STATUS[status] || [status, ''];
  if (contexto === 'oc' && status === 'ENVIADA') { txt = 'Enviada ao fornecedor'; cls = 'info'; }
  return `<span class="selo ${cls}">${esc(txt)}</span>`;
}

// ---------- Interface ----------
let tToast;
export function toast(msg, erro = false) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'mostrar' + (erro ? ' erro' : '');
  clearTimeout(tToast); tToast = setTimeout(() => { t.className = ''; }, erro ? 7000 : 3500);
}
// Liga um botão a uma ação assíncrona com trava e mensagem de erro
export function acao(botao, fn) {
  if (!botao) return;
  botao.addEventListener('click', async (ev) => {
    ev.preventDefault();
    if (botao.disabled) return;
    botao.disabled = true;
    try { await fn(ev); } catch (e) { console.warn(e); toast(mensagemErro(e), true); } finally { botao.disabled = false; }
  });
}
export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
export const ir = (hash) => { location.hash = hash; };
export function opcoes(lista, valor, rotulo = (x) => x.nome, vazio = 'Selecione…') {
  return `<option value="">${esc(vazio)}</option>` + lista.map((x) => `<option value="${esc(x.id)}" ${x.id === valor ? 'selected' : ''}>${esc(rotulo(x))}</option>`).join('');
}
export function tabela(colunas, linhas, { vazio = 'Nada por aqui.', clicavel, rodape } = {}) {
  if (!linhas.length) return `<div class="tabela-wrap"><div class="vazio">${esc(vazio)}</div></div>`;
  return `<div class="tabela-wrap"><table><thead><tr>${colunas.map((c) => `<th class="${c.num ? 'num' : ''}">${esc(c.t)}</th>`).join('')}</tr></thead>
  <tbody>${linhas.map((l) => `<tr ${clicavel ? `class="clicavel" data-ir="${esc(clicavel(l))}"` : ''}>${colunas.map((c) => `<td class="${c.num ? 'num' : ''}">${c.v(l)}</td>`).join('')}</tr>`).join('')}</tbody>
  ${rodape ? `<tfoot><tr>${rodape}</tr></tfoot>` : ''}</table></div>`;
}
document.addEventListener('click', (ev) => {
  const tr = ev.target.closest('tr[data-ir]');
  if (tr && !ev.target.closest('a,button,input,select')) ir(tr.dataset.ir);
});
export function baixarCSV(nome, colunas, linhas) {
  const c = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const txt = [colunas.map((x) => c(x.t)).join(';'), ...linhas.map((l) => colunas.map((x) => c(x.csv ? x.csv(l) : l[x.k])).join(';'))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + txt], { type: 'text/csv;charset=utf-8' }));
  a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export const csvNum = (v) => (v === null || v === undefined ? '' : String(v).replace('.', ','));
