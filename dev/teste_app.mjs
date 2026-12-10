// Teste de ponta a ponta do app no ambiente local (gateway em http://localhost:8080).
// Percorre o fluxo completo com cada perfil: requisição → aprovação → OC → envio → recebimento → nota → relatórios.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://localhost:8080';
const SHOTS = process.env.SHOTS || '/var/tmp/dev/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const erros = [];
let passo = 0;
const ok = (m) => console.log(`OK ${++passo}. ${m}`);
const falha = (m) => { console.error('FALHOU: ' + m); process.exitCode = 1; throw new Error(m); };

const browser = await chromium.launch();
async function sessao(email, { mobile = false } = {}) {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => erros.push(`${email}: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) erros.push(`${email}: ${m.text()}`); });
  p.on('dialog', async (d) => { await d.accept(d.type() === 'prompt' ? 'Motivo de teste' : undefined); });
  await p.goto(BASE + '/');
  await p.fill('#email', email); await p.fill('#senha', 'teste123');
  await p.click('button[type=submit]');
  await p.waitForSelector('#conteudo h1');
  return { p, ctx };
}
const toastTexto = async (p) => { await p.waitForSelector('#toast.mostrar'); return p.textContent('#toast'); };
const esperarToast = async (p, re) => {
  await p.waitForFunction((r) => { const t = document.getElementById('toast'); return t.classList.contains('mostrar') && new RegExp(r).test(t.textContent); }, re.source, { timeout: 8000 })
    .catch(async () => falha(`toast esperado ${re} mas veio: ${await p.textContent('#toast')}`));
};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

try {
  // 1. Campo abre requisição (celular)
  let { p, ctx } = await sessao('campo@teste.local', { mobile: true });
  const menuCampo = await p.$$eval('#menu a span:last-child', (l) => l.map((x) => x.textContent));
  if (menuCampo.includes('Compras') || menuCampo.includes('Notas') || menuCampo.includes('Relatórios')) falha('Campo não deveria ver Compras/Notas/Relatórios: ' + menuCampo);
  ok('Campo entra pelo celular e não vê Compras, Notas nem Relatórios');
  await p.screenshot({ path: `${SHOTS}/01-inicio-campo-celular.png` });
  await p.goto(BASE + '/#/requisicoes/nova'); await p.waitForSelector('#itens .item-req');
  await p.selectOption('#etapa_padrao', { label: 'FUNDAÇÃO' });
  let tr = p.locator('#itens .item-req').nth(0);
  await tr.locator('.i-desc').fill('Cimento CP II 50kg'); await tr.locator('.i-un').fill('SC'); await tr.locator('.i-qtd').fill('100');
  await p.click('#add');
  tr = p.locator('#itens .item-req').nth(1);
  await tr.locator('.i-desc').fill('Areia média'); await tr.locator('.i-un').fill('M3'); await tr.locator('.i-qtd').fill('12,5');
  await p.fill('#observacao', 'Entregar no portão 2');
  await p.screenshot({ path: `${SHOTS}/02-nova-requisicao-celular.png`, fullPage: true });
  await p.click('#enviar');
  await esperarToast(p, /enviada para aprovação/);
  await p.waitForSelector('h1:has-text("Requisição")');
  const reqUrl = p.url(); const reqId = reqUrl.split('/').pop();
  ok('Campo cria requisição com 2 itens e envia (quantidade com vírgula aceita)');
  await ctx.close();

  // 2. Engenharia aprova
  ({ p, ctx } = await sessao('eng@teste.local'));
  const card = await p.textContent('.grade');
  if (!/Requisições para aprovar\s*1/.test(card)) falha('Engenharia deveria ver 1 requisição para aprovar: ' + card);
  await p.goto(BASE + '/#/requisicoes/' + reqId); await p.waitForSelector('#acoes button');
  await p.click('button:has-text("Aprovar")');
  await esperarToast(p, /aprovada/);
  await p.waitForSelector('h1 .selo:has-text("Aprovada")');
  ok('Engenharia vê a pendência no início e aprova a requisição');
  await ctx.close();

  // 3. Suprimentos gera OC (abaixo da alçada), emite e envia
  ({ p, ctx } = await sessao('sup@teste.local'));
  await p.goto(BASE + '/#/requisicoes/' + reqId); await p.click('button:has-text("Gerar ordem de compra")');
  await p.waitForSelector('#fornecedor');
  await p.selectOption('#fornecedor', { index: 1 });
  const fornNome = await p.$eval('#fornecedor', (s) => s.options[s.selectedIndex].text);
  await p.fill('#numero_orcamento', 'ORC-123'); await p.selectOption('#forma_pagamento', 'BOLETO'); await p.fill('#condicao_pagamento', '28 dias');
  await p.fill('#frete', '50');
  const linhas = p.locator('#itens tr');
  await linhas.nth(0).locator('.i-preco').fill('32,90'); await linhas.nth(0).locator('.i-tipo').selectOption({ index: 1 });
  await linhas.nth(1).locator('.i-preco').fill('95'); await linhas.nth(1).locator('.i-desconto').fill('7,50'); await linhas.nth(1).locator('.i-tipo').selectOption({ index: 1 });
  const totalTela = await p.textContent('#total');
  // 100*32,90 = 3290 ; 12,5*95 = 1187,50 - 7,50 = 1180 ; + 50 frete = 4520
  if (!totalTela.includes('4.520,00')) falha('Total da OC na tela deveria ser R$ 4.520,00: ' + totalTela);
  await p.screenshot({ path: `${SHOTS}/03-nova-oc.png`, fullPage: true });
  await p.click('#emitir');
  await esperarToast(p, /emitida e aprovada/i);
  await p.waitForSelector('h1:has-text("OC")');
  const ocId = p.url().split('/').pop();
  const valorOC = await p.textContent('.cab .sub');
  if (!valorOC.includes('4.520,00')) falha('Valor da OC gravado diferente: ' + valorOC);
  ok(`Suprimentos gera OC a partir da requisição (${fornNome}), total R$ 4.520,00 bate com o banco, aprovada direto (abaixo da alçada)`);
  await p.click('button:has-text("Marcar como enviada")');
  await esperarToast(p, /enviada ao fornecedor/);
  await p.goto(BASE + `/#/compras/${ocId}/imprimir`); await p.waitForSelector('.doc-oc');
  const doc = await p.textContent('.doc-oc');
  if (!/Faturar em nome de:\s*RESIDENCIAL JANELA DA SERRA IV/.test(doc) || !/68\.795\.484\/0001-46/.test(doc)) falha('OC impressa sem dados de faturamento corretos');
  await p.screenshot({ path: `${SHOTS}/04-oc-impressao.png`, fullPage: true });
  ok('OC enviada ao fornecedor; impressão traz "faturar em nome de" a SPE com CNPJ formatado');

  // 3b. OC acima da alçada sem requisição
  await p.goto(BASE + '/#/compras/nova'); await p.waitForSelector('#fornecedor');
  await p.selectOption('#fornecedor', { index: 2 });
  const l0 = p.locator('#itens tr').nth(0);
  await l0.locator('.i-desc').fill('Aço CA-50 10mm'); await l0.locator('.i-un').fill('BR'); await l0.locator('.i-qtd').fill('200'); await l0.locator('.i-preco').fill('45');
  await l0.locator('.i-tipo').selectOption({ index: 1 }); await l0.locator('.i-etapa').selectOption({ label: 'ESTRUTURA' });
  if (!(await p.textContent('#aviso-alcada')).includes('acima da alçada')) falha('Aviso de alçada não apareceu');
  await p.click('#emitir');
  await esperarToast(p, /aprovação da Diretoria/);
  await p.waitForSelector('h1:has-text("OC")');
  const ocAlta = p.url().split('/').pop();
  const temEnviar = await p.$('button:has-text("Marcar como enviada")');
  if (temEnviar) falha('OC acima da alçada não pode ter botão de enviar antes da aprovação');
  ok('OC de R$ 9.000 sem requisição vai para aprovação da Diretoria e não pode ser enviada antes');
  await ctx.close();

  // 4. Diretoria aprova a OC acima da alçada
  ({ p, ctx } = await sessao('dir@teste.local'));
  await p.goto(BASE + '/#/compras/' + ocAlta); await p.click('button:has-text("Aprovar OC")');
  await esperarToast(p, /OC aprovada/);
  ok('Diretoria aprova a OC acima da alçada');
  await ctx.close();

  // 5. Campo recebe a primeira OC com foto, parcial
  ({ p, ctx } = await sessao('campo@teste.local', { mobile: true }));
  await p.goto(BASE + '/#/receber/' + ocId); await p.waitForSelector('#confirmar');
  const r = p.locator('.item-rec');
  await r.filter({ hasText: 'Areia' }).locator('.r-qtd').fill('10'); // areia: chegou 10 de 12,5
  await p.setInputFiles('#fotos', { name: 'canhoto.png', mimeType: 'image/png', buffer: png });
  await p.fill('#obs', 'Faltou 2,5 m3 de areia');
  await p.screenshot({ path: `${SHOTS}/05-recebimento-celular.png`, fullPage: true });
  await p.click('#confirmar');
  await esperarToast(p, /Recebimento registrado\.$/);
  ok('Campo recebe pelo celular: cimento completo, areia parcial, com foto do canhoto');
  // tentativa de receber mais do que o saldo
  await p.goto(BASE + '/#/receber/' + ocId); await p.waitForSelector('#confirmar');
  await p.locator('.item-rec:not(.feito)', { hasText: 'Areia' }).locator('.r-qtd').fill('5');
  await p.click('#confirmar');
  await esperarToast(p, /maior que o saldo/);
  ok('Recebimento acima do saldo pedido é bloqueado');
  await ctx.close();

  // 6. Engenharia vê o recebimento e a foto na OC
  ({ p, ctx } = await sessao('eng@teste.local'));
  await p.goto(BASE + '/#/compras/' + ocId); await p.waitForSelector('h2:has-text("Recebimentos")');
  if (!(await p.textContent('h1')).includes('Recebida parcial')) falha('OC deveria estar Recebida parcial');
  const [popup] = await Promise.all([p.waitForEvent('popup'), p.click('[data-anexo]')]);
  await popup.waitForURL(/token=/, { timeout: 8000 }).catch(() => {});
  if (!/token=/.test(popup.url())) falha('Foto do recebimento não abriu com link temporário: ' + popup.url());
  await popup.close();
  ok('OC fica "Recebida parcial" e a foto abre por link temporário');
  await ctx.close();

  // 7. Comprador lança a nota da areia recebida + cimento, com PDF
  ({ p, ctx } = await sessao('sup@teste.local'));
  await p.goto(BASE + '/#/notas/nova'); await p.waitForSelector('#fornecedor');
  await p.selectOption('#fornecedor', { label: fornNome });
  await p.waitForSelector('#itens tbody tr');
  const soma = await p.textContent('#soma');
  // cimento 100 x 32,90 = 3290 ; areia 10 de 12,5 => 1180*10/12,5 = 944 => 4234
  if (!soma.includes('4.234,00')) falha('Sugestão de itens da nota deveria somar R$ 4.234,00: ' + soma);
  await p.selectOption('#tipo', 'NFE'); await p.fill('#numero', '998877'); await p.fill('#valor_total', '4234');
  await p.setInputFiles('#arquivos', { name: 'nota.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 teste') });
  await p.screenshot({ path: `${SHOTS}/06-lancar-nota.png`, fullPage: true });
  await p.click('#salvar');
  await esperarToast(p, /lançada e conciliada/);
  ok('Comprador (Suprimentos) lança a nota: sistema sugere só o que foi recebido (R$ 4.234,00) e concilia');
  // nota que cobra mais do que recebido => divergente
  await p.goto(BASE + '/#/notas/nova'); await p.waitForSelector('#fornecedor');
  await p.selectOption('#fornecedor', { label: fornNome }); await p.waitForSelector('#itens tbody tr');
  const linhaAreia = p.locator('#itens tbody tr', { hasText: 'Areia' });
  await linhaAreia.locator('.n-inc').check(); await linhaAreia.locator('.n-qtd').fill('2,5'); await linhaAreia.locator('.n-val').fill('236');
  await p.fill('#numero', '998878'); await p.fill('#valor_total', '236');
  await p.click('#salvar');
  await esperarToast(p, /divergência/);
  const motivo = await p.textContent('.aviso.erro');
  if (!/acima da recebida/.test(motivo)) falha('Motivo da divergência deveria citar quantidade acima da recebida: ' + motivo);
  ok('Nota cobrando areia ainda não entregue fica DIVERGENTE com o motivo explicado');
  await ctx.close();

  // 8. Relatórios e taxa (Engenharia) + campo sem acesso
  ({ p, ctx } = await sessao('eng@teste.local'));
  await p.goto(BASE + '/#/relatorios'); await p.waitForSelector('h2:has-text("Taxa")');
  const txt = await p.textContent('main');
  if (!/12\/2026/.test(txt)) falha('Relatório de taxa sem dezembro');
  await p.screenshot({ path: `${SHOTS}/07-relatorios.png`, fullPage: true });
  ok('Engenharia abre relatórios (taxa, orçado × realizado, custo por tipo, pendências)');
  await ctx.close();
  ({ p, ctx } = await sessao('campo@teste.local'));
  await p.goto(BASE + '/#/relatorios'); await p.waitForSelector('.aviso.erro');
  await p.goto(BASE + '/#/compras/' + ocId); await p.waitForSelector('#conteudo .aviso, #conteudo h1');
  const vazouPreco = /4\.520,00/.test(await p.textContent('main'));
  if (vazouPreco) falha('Campo conseguiu ver valor da OC');
  ok('Campo não acessa relatórios nem valores da OC, mesmo digitando o endereço');
  await ctx.close();

  // 9. Admin: tela de usuários e etapas
  ({ p, ctx } = await sessao('admin@teste.local'));
  await p.goto(BASE + '/#/usuarios'); await p.waitForSelector('#incluir');
  await p.fill('#email', 'naoexiste@teste.local'); await p.fill('#nome', 'Fulano'); await p.click('#incluir');
  await esperarToast(p, /Não existe login/);
  ok('Admin: incluir e-mail sem login mostra orientação de convite');
  await p.goto(BASE + '/#/'); await p.waitForSelector('.grade');
  await p.screenshot({ path: `${SHOTS}/08-inicio-admin.png`, fullPage: true });
  await ctx.close();

  // 10. Planejamento: Engenharia importa o modelo padrão (etapas + subitens + desembolso + contratações)
  ({ p, ctx } = await sessao('eng@teste.local'));
  await p.goto(BASE + '/#/etapas'); await p.click('#b-importar');
  await p.setInputFiles('#arq', new URL('../app/modelos/modelo-estrutura-obra.xlsx', import.meta.url).pathname);
  await p.waitForSelector('#confirmar');
  const previa = await p.textContent('#previa');
  if (!/3 etapa\(s\) e 4 subitem/.test(previa) || !/82\.000,00/.test(previa)) falha('Prévia da importação não bate: ' + previa.slice(0, 200));
  await p.screenshot({ path: `${SHOTS}/09-previa-importacao.png`, fullPage: true });
  await p.click('#confirmar');
  await esperarToast(p, /Importado/);
  await p.waitForSelector('tr.subitem');
  const tab = await p.textContent('main table');
  if (!/2\.1/.test(tab) || !/Estacas/.test(tab)) falha('Subitens não aparecem na tela de etapas');
  // "FUNDAÇÃO" cadastrada à mão (sem código) recebe o código 2 em vez de duplicar
  if ((tab.match(/Fundação|FUNDAÇÃO/gi) || []).length !== 1) falha('Etapa Fundação duplicada na importação');
  await p.screenshot({ path: `${SHOTS}/10-etapas-arvore.png`, fullPage: true });
  ok('Engenharia importa o modelo: prévia com totais, etapas com subitens e etapa existente reaproveitada pelo nome');
  // Orçado em dois níveis é bloqueado na edição
  await p.click('tr.etapa-raiz:has-text("Serviços preliminares") [data-sub]');
  await p.fill('#e-nome', 'Subitem com valor'); await p.fill('#e-valor', '100'); await p.click('#e-salvar');
  await esperarToast(p, /dois níveis/);
  ok('Valor no subitem de etapa já orçada é bloqueado com explicação');
  await p.goto(BASE + '/#/requisicoes/nova'); await p.waitForSelector('#etapa_padrao');
  const opc = await p.$$eval('#etapa_padrao option', (os) => os.map((o) => o.textContent));
  if (!opc.some((t) => /└ 2\.1 · Estacas/.test(t))) falha('Subitem não aparece na escolha de etapa da requisição: ' + opc.join(' | '));
  ok('Requisição permite escolher etapa ou subitem (árvore recuada)');
  await p.goto(BASE + '/#/relatorios'); await p.waitForSelector('h2');
  const rel = await p.textContent('main');
  if (!/Desembolso: previsto × realizado/.test(rel) || !/82\.000,00/.test(rel) || !/2 · Fundação/.test(rel)) falha('Relatório sem desembolso ou sem árvore de etapas');
  await p.screenshot({ path: `${SHOTS}/11-relatorios-planejamento.png`, fullPage: true });
  ok('Relatórios mostram orçado × realizado em árvore e desembolso previsto × realizado');
  await ctx.close();

  // 11. Suprimentos atualiza o plano de contratação
  ({ p, ctx } = await sessao('sup@teste.local'));
  await p.goto(BASE + '/#/contratacoes?f=todas'); await p.waitForSelector('[data-ed]');
  if ((await p.$$('[data-ed]')).length !== 3) falha('Plano de contratação deveria ter 3 serviços');
  await p.click('tr:has-text("Caçambas") [data-ed]');
  await p.selectOption('#p-status', 'EM_COTACAO'); await p.fill('#p-cotacoes_recebidas', '2'); await p.click('#p-salvar');
  await esperarToast(p, /Salvo/);
  await p.waitForSelector('tr:has-text("Caçambas") >> text=2 cotação(ões)');
  await p.click('tr:has-text("Concreto usinado") [data-ed]');
  await p.selectOption('#p-status', 'CONTRATADO'); await p.click('#p-salvar');
  await esperarToast(p, /fornecedor contratado/);
  await p.screenshot({ path: `${SHOTS}/12-contratacoes.png`, fullPage: true });
  ok('Suprimentos atualiza o plano (em cotação com 2 cotações); contratado exige fornecedor');
  await ctx.close();
  ({ p, ctx } = await sessao('campo@teste.local', { mobile: true }));
  if (await p.$('a[href="#/contratacoes"]')) falha('Campo vê o menu Contratações');
  await p.goto(BASE + '/#/etapas'); await p.waitForSelector('main table');
  if (await p.$('#b-importar')) falha('Campo pode importar etapas');
  ok('Campo vê as etapas, mas não importa nem vê contratações');
  await ctx.close();
} catch (e) {
  if (!process.exitCode) { console.error('ERRO:', e.message); process.exitCode = 1; }
} finally {
  await browser.close();
  if (erros.length) { console.error('Erros de JavaScript no navegador:\n' + erros.join('\n')); process.exitCode = 1; }
  console.log(process.exitCode ? 'TESTE COM FALHAS' : 'TODOS OS PASSOS DO APP PASSARAM');
}
