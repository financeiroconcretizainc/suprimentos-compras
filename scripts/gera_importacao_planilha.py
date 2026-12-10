#!/usr/bin/env python3
"""
Gera o SQL de importação da planilha ComprasADM (uma obra) para o schema suprimentos.

Uso:
  python3 scripts/gera_importacao_planilha.py <planilha.xlsx> <uuid_usuario_admin> > importacao.sql

Regras de conversão:
- Cada (PEDIDO, FORNECEDOR) vira uma OC. Ela passa pelo fluxo real:
  emitir (fn_emitir_oc), enviar, receber e lançar nota (fn_conciliar_documento).
- OC acima da alçada fica AGUARDANDO_APROVACAO na emissão. A aprovação é
  registrada como histórica, porque ocorreu fora do sistema (WhatsApp).
- Cada (FORNECEDOR, NOTA) vira um documento fiscal. Uma nota pode atender várias OCs.
  NOTA iniciada por REC, ou código interno AAAAMMDD+letra, vira RECIBO.
  Os demais documentos são NFE (material) ou NFSE (serviço).
- LINK.NOTA vira anexo do documento, como link externo (SharePoint).
- Folha, impostos, tarifas, sistema, contabilidade e serviços administrativos
  viram lançamentos diretos.
- Linhas sem valor e sem nota viram requisições aprovadas e pendentes de cotação.
- Todos os itens vão para uma etapa única "HISTÓRICO PLANILHA", que fica encerrada no fim.
- O status de pagamento da planilha não é importado, porque o sistema exige
  comprovante para marcar PAGO. Ele fica registrado na observação da OC.
"""
import sys, json, uuid, re, datetime, collections
import openpyxl

class Raw(str):
    """Expressão SQL que entra sem aspas."""

_chaves = {}
def uid(*parts):
    """Id determinístico: o banco calcula md5('jsiv|<chave curta>')::uuid. Rodar de novo gera os mesmos ids."""
    k = '|'.join(str(p) for p in parts)
    if k not in _chaves: _chaves[k] = f"{parts[0]}{len(_chaves)}"
    return Raw(f"pg_temp.u('{_chaves[k]}')")

def q(v):
    if v is None: return 'null'
    if isinstance(v, Raw): return str(v)
    if isinstance(v, (int, float)): return repr(round(v, 4)) if isinstance(v, float) else str(v)
    return "'" + str(v).replace("'", "''") + "'"

ARQ, UID_REAL = sys.argv[1], str(uuid.UUID(sys.argv[2]))
UID = Raw('pg_temp.me()')

def d(v):
    return v.date().isoformat() if isinstance(v, datetime.datetime) else v

wb = openpyxl.load_workbook(ARQ, data_only=True)
ws = wb['fPedidos']
hdr = [c.value for c in ws[3]][:20]
rows = []
for r in ws.iter_rows(min_row=4, values_only=True):
    if not any(r[:20]): continue
    x = {k: d(v) for k, v in zip(hdr, r[:20])}
    x['FORNECEDOR'] = ' '.join((x['FORNECEDOR'] or '').split())
    x['PEDIDO'] = None if x['PEDIDO'] is None else str(x['PEDIDO']).strip()
    x['NOTA'] = None if x['NOTA'] is None else str(x['NOTA']).strip()
    rows.append(x)

sup = wb['Suporte']
tipos = {}
for i in range(2, sup.max_row + 1):
    n, nat = sup.cell(row=i, column=1).value, sup.cell(row=i, column=2).value
    if n: tipos[n.strip()] = nat.strip()

cad = wb['dCadObras']
obra_nome = cad.cell(row=3, column=1).value.strip()
endereco = cad.cell(row=3, column=2).value.strip()
taxa = cad.cell(row=3, column=4).value
msg = cad.cell(row=3, column=6).value or ''
m_cnpj = re.search(r'CNPJ:\s*([\d./-]+)', msg)
cnpj = re.sub(r'\D', '', m_cnpj.group(1))
razao = re.search(r'\n([^\n]*SPE LTDA)', msg).group(1).strip()
m_map = re.search(r'(https://www\.google\.com/maps\S+)', msg)
m_nf = re.search(r'NF e boleto:\s*([^\n]+)', msg)
m_hor = re.search(r'Horário para entregas:\s*([^\n]+)', msg)

GRUPOS_LANC = ('D.PESSOAL', 'IMPOSTO', 'TARIFA BANCARIA', 'SISTEMA', 'CONTABILIDADE',
               'ADMINISTRATIVAS', 'COMISSAO', 'CONDOMINIO')
def grupo(t): return t.split(' - ')[0].strip()
def eh_lancamento(r):
    return grupo(r['TIPO']) in GRUPOS_LANC or r['TIPO'] == 'SERVIÇO - CONTAS DE CONSUMO (ÁGUA/ENERGIA/INTERNET)'
def sem_valor(r): return not r['TOTAL.FINAL']

CLIENTE, OBRA = uid('cliente', cnpj), uid('obra', obra_nome)
ETAPA = uid('etapa', obra_nome, 'historico')
out = []
w = out.append
w('-- Importação gerada por scripts/gera_importacao_planilha.py')
w('set search_path = suprimentos, public;')
w(f"create or replace function pg_temp.u(k text) returns uuid language sql immutable as $f$ select md5('jsiv|' || k)::uuid $f$;")
w(f"create or replace function pg_temp.me() returns uuid language sql immutable as $f$ select '{UID_REAL}'::uuid $f$;")
w(f"select set_config('request.jwt.claim.sub', '{UID_REAL}', true), set_config('request.jwt.claims', json_build_object('sub', '{UID_REAL}', 'role', 'authenticated')::text, true);")
w(f"insert into usuarios (id, nome, email, is_admin) select id, 'Financeiro Concretiza', email, true from auth.users where id = {q(UID)} on conflict (id) do update set is_admin = true;")
w(f"insert into clientes (id, razao_social, cpf_cnpj) values ({q(CLIENTE)}, {q(razao)}, {q(cnpj)}) on conflict do nothing;")
w(f"""insert into obras (id, codigo, nome, cliente_id, endereco, link_mapa, contato_nf, horario_entrega, taxa_adm_pct, integra_omie, data_inicio)
values ({q(OBRA)}, 'JSIV', {q(obra_nome)}, {q(CLIENTE)}, {q(endereco)}, {q(m_map.group(1) if m_map else None)},
        {q(m_nf.group(1).strip() if m_nf else None)}, {q(m_hor.group(1).strip() if m_hor else None)}, {taxa}, true, '2026-09-01') on conflict do nothing;""")
for n, nat in tipos.items():
    w(f"insert into tipos_custo (id, nome, natureza, grupo) values ({q(uid('tipo', n))}, {q(n)}, {q(nat)}, {q(grupo(n))}) on conflict (nome) do nothing;")
w(f"insert into etapas (id, obra_id, nome, ordem, indireta) values ({q(ETAPA)}, {q(OBRA)}, 'HISTÓRICO PLANILHA (até 10/12/2026)', 0, false) on conflict do nothing;")

def TIPO(n): return f"(select id from tipos_custo where nome = {q(n)})"

forn = sorted({r['FORNECEDOR'] for r in rows if r['FORNECEDOR']})
for f in forn:
    w(f"insert into fornecedores (id, razao_social) values ({q(uid('forn', f))}, {q(f)}) on conflict do nothing;")

# ---------- Requisições (linhas sem valor) ----------
for i, r in enumerate([r for r in rows if sem_valor(r)]):
    rq = uid('req', i, r['ITEM'])
    obs = f"Importado da planilha: {r['STATUS']}" + (f" | fornecedor indicado: {r['FORNECEDOR']}" if r['FORNECEDOR'] else ' | sem fornecedor') + ' | sem valor informado'
    nec = r['PREV.ENTREGA'] or r['DT.PEDIDO'] or '2026-12-10'
    w(f"insert into requisicoes (id, obra_id, solicitante_id, etapa_padrao_id, data_necessidade, observacao) values ({q(rq)}, {q(OBRA)}, {q(UID)}, {q(ETAPA)}, {q(nec)}, {q(obs)}) on conflict do nothing;")
    w(f"insert into requisicao_itens (id, requisicao_id, obra_id, descricao, unidade, quantidade, etapa_id) values ({q(uid('reqi', rq))}, {q(rq)}, {q(OBRA)}, {q(r['ITEM'].strip())}, 'un', {r['QTD'] or 1}, {q(ETAPA)}) on conflict do nothing;")
    w(f"select fn_enviar_requisicao({q(rq)}); select fn_decidir_requisicao({q(rq)}, 'APROVADA');")

# ---------- Lançamentos diretos ----------
for i, r in enumerate([r for r in rows if not sem_valor(r) and eh_lancamento(r)]):
    desc = r['ITEM'].strip() + (f" (doc {r['NOTA']})" if r['NOTA'] and r['NOTA'] != 'SEM EMISSAO' else '')
    w(f"insert into lancamentos_diretos (id, obra_id, etapa_id, tipo_custo_id, fornecedor_id, descricao, valor, data_documento, recorrente, lancado_por) values "
      f"({q(uid('lanc', i, r['ITEM'], r['NOTA']))}, {q(OBRA)}, {q(ETAPA)}, {TIPO(r['TIPO'])}, {q(uid('forn', r['FORNECEDOR']))}, {q(desc)}, {r['TOTAL.FINAL']}, {q(r['DT.NOTA'])}, {str(r['CLASS.PEDIDO'] == 'RECORRENTE').lower()}, {q(UID)}) on conflict do nothing;")

# ---------- OCs, recebimentos, notas ----------
compras = [r for r in rows if not sem_valor(r) and not eh_lancamento(r)]
ocs = collections.OrderedDict()
for r in compras: ocs.setdefault((r['PEDIDO'], r['FORNECEDOR']), []).append(r)
docs = collections.OrderedDict()
ajustes = []
for (ped, f), itens in ocs.items():
    oc = uid('oc', ped, f)
    st = sorted({x['STATUS'] for x in itens}); cl = sorted({x['CLASS.PEDIDO'] or '-' for x in itens})
    emit = min(x['DT.PEDIDO'] or x['DT.NOTA'] for x in itens)
    prev = max((x['PREV.ENTREGA'] for x in itens if x['PREV.ENTREGA']), default=None)
    w(f"insert into ordens_compra (id, obra_id, fornecedor_id, numero_orcamento, previsao_entrega, observacao) values ({q(oc)}, {q(OBRA)}, {q(uid('forn', f))}, {q(ped)}, {q(prev)}, "
      f"{q('Importado da planilha ComprasADM | status: ' + '/'.join(st) + ' | classificação: ' + '/'.join(cl))}) on conflict do nothing;")
    for j, x in enumerate(itens):
        oi = uid('oci', oc, j)
        qtd, pu, desc, tot = x['QTD'] or 1, x['VALOR.UNIT'], x['DESCONTO'] or 0, round(x['TOTAL.FINAL'], 2)
        pu4 = round(pu, 4)
        if abs(round(round(qtd * pu4, 2) - desc, 2) - tot) > 0.001:   # preço com mais de 4 casas: ajusta pelo total
            ajustes.append((ped, x['ITEM'], qtd, pu, tot)); pu4 = round((tot + desc) / qtd, 4)
            if abs(round(round(qtd * pu4, 2) - desc, 2) - tot) > 0.001:
                desc = round(round(qtd * pu4, 2) - tot, 2)
        x['_oi'], x['_tot'], x['_qtd'] = oi, tot, qtd
        w(f"insert into oc_itens (id, oc_id, obra_id, descricao, unidade, quantidade, preco_unitario, desconto, etapa_id, tipo_custo_id) values "
          f"({q(oi)}, {q(oc)}, {q(OBRA)}, {q(x['ITEM'].strip())}, 'un', {qtd}, {pu4}, {desc}, {q(ETAPA)}, {TIPO(x['TIPO'])}) on conflict do nothing;")
    w(f"""do $$ declare v suprimentos.status_oc; begin
  v := suprimentos.fn_emitir_oc({q(oc)});
  if v = 'AGUARDANDO_APROVACAO' then
    update suprimentos.ordens_compra set status = 'APROVADA', aprovada_por = {q(UID)}, aprovada_em = {q(emit)}::timestamptz,
           observacao = observacao || ' | acima da alçada: aprovação histórica realizada fora do sistema' where id = {q(oc)};
  end if;
  update suprimentos.ordens_compra set emitida_em = {q(emit)}::timestamptz where id = {q(oc)};
  perform suprimentos.fn_enviar_oc({q(oc)});
end $$;""")
    rec = uid('rec', oc)
    receb = max(x['DT.NOTA'] or emit for x in itens)
    w(f"insert into recebimentos (id, oc_id, recebido_por, recebido_em, status, observacao) values ({q(rec)}, {q(oc)}, {q(UID)}, {q(receb)}, 'TOTAL', 'Recebimento histórico (planilha)') on conflict do nothing;")
    for x in itens:
        w(f"insert into recebimento_itens (recebimento_id, oc_item_id, qtd_recebida) values ({q(rec)}, {q(x['_oi'])}, {x['_qtd']}) on conflict do nothing;")
        if x['NOTA'] and x['NOTA'] not in ('None', 'SEM EMISSAO'):
            docs.setdefault((f, x['NOTA']), []).append(x)

for (f, nota), itens in docs.items():
    doc = uid('doc', f, nota)
    if nota.upper().startswith('REC') or re.fullmatch(r'\d{8}[A-Z]', nota):
        tipo = 'RECIBO'
    else:
        c = collections.Counter(x['TIPO.P/S'] for x in itens)
        tipo = 'NFE' if c['MATERIAL'] >= c['SERVICO'] else 'NFSE'
    emissao = min(x['DT.NOTA'] for x in itens)
    total = round(sum(x['TOTAL.FINAL'] for x in itens), 2)   # total da nota; itens arredondados podem diferir em centavos
    dest = q(cnpj) if tipo in ('NFE', 'NFSE') else 'null'
    w(f"insert into documentos_fiscais (id, obra_id, fornecedor_id, tipo, numero, data_emissao, destinatario_doc, valor_total, lancado_por) values "
      f"({q(doc)}, {q(OBRA)}, {q(uid('forn', f))}, {q(tipo)}, {q(nota)}, {q(emissao)}, {dest}, {total}, {q(UID)}) on conflict do nothing;")
    for x in itens:
        w(f"insert into documento_itens (id, documento_id, oc_item_id, quantidade, valor) values ({q(uid('doci', doc, x['_oi']))}, {q(doc)}, {q(x['_oi'])}, {x['_qtd']}, {x['_tot']}) on conflict do nothing;")
    link = next((x['LINK.NOTA'] for x in itens if x['LINK.NOTA']), None)
    if link:
        w(f"insert into anexos (id, obra_id, entidade, entidade_id, storage_path, nome_arquivo, tipo, enviado_por) values ({q(uid('anx', doc))}, {q(OBRA)}, 'documento', {q(doc)}, {q(link)}, {q(f'{tipo} {nota} (SharePoint)')}, 'link_externo', {q(UID)}) on conflict do nothing;")
    w(f"select fn_conciliar_documento({q(doc)});")

w(f"update etapas set encerrada = true where id = {q(ETAPA)};")
print('\n'.join(out))
print(json.dumps({'linhas': len(rows), 'requisicoes': sum(sem_valor(r) for r in rows),
                  'lancamentos': sum(1 for r in rows if not sem_valor(r) and eh_lancamento(r)),
                  'ocs': len(ocs), 'itens_oc': len(compras), 'documentos': len(docs), 'ajustes_preco': ajustes},
                 ensure_ascii=False), file=sys.stderr)
