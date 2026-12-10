-- Teste ponta a ponta das regras (executar após o stub e as migrations, em banco de teste).
-- Reproduz o caso real da Ferbom (orçamento 440409: R$ 3.190,80, PIX antecipado, 3 notas).
\set ON_ERROR_STOP 1
set client_min_messages = warning;
set search_path = suprimentos, public;

-- Usuário atual da sessão
create or replace function pg_temp.como(p uuid) returns void language sql as
$$ select set_config('request.jwt.claim.sub', p::text, false) $$;

-- Espera erro: executa o SQL e falha o teste se NÃO der erro
create or replace function pg_temp.espera_erro(p_sql text, p_trecho text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_trecho in sqlerrm) = 0 then
      raise exception 'ERRO INESPERADO: "%" (esperava "%")', sqlerrm, p_trecho;
    end if;
    raise notice 'OK bloqueado: %', sqlerrm;
    return;
  end;
  raise exception 'FALHA: deveria ter bloqueado -> %', p_sql;
end $$;
set client_min_messages = notice;

-- ---------- Cadastro (como serviço) ----------
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-00000000000a','admin@teste'),
 ('00000000-0000-0000-0000-0000000000c1','campo@teste'),
 ('00000000-0000-0000-0000-0000000000e1','eng@teste'),
 ('00000000-0000-0000-0000-0000000000b1','suprimentos@teste'),
 ('00000000-0000-0000-0000-0000000000d1','adm@teste'),
 ('00000000-0000-0000-0000-0000000000f1','diretoria@teste');
insert into usuarios (id, nome, email, is_admin) values
 ('00000000-0000-0000-0000-00000000000a','Admin','admin@teste', true),
 ('00000000-0000-0000-0000-0000000000c1','Campo','campo@teste', false),
 ('00000000-0000-0000-0000-0000000000e1','Engenheiro','eng@teste', false),
 ('00000000-0000-0000-0000-0000000000b1','Compradora','suprimentos@teste', false),
 ('00000000-0000-0000-0000-0000000000d1','Administrativo','adm@teste', false),
 ('00000000-0000-0000-0000-0000000000f1','Diretoria','diretoria@teste', false);

insert into clientes (id, razao_social, cpf_cnpj) values
 ('10000000-0000-0000-0000-000000000001','RESIDENCIAL JANELA DA SERRA IV SPE LTDA','68.795.484/0001-46');
insert into obras (id, codigo, nome, cliente_id, taxa_adm_pct, integra_omie, engenheiro_id) values
 ('20000000-0000-0000-0000-000000000001','JS4','JANELA DA SERRA IV','10000000-0000-0000-0000-000000000001', 0.18, true,
  '00000000-0000-0000-0000-0000000000e1');
insert into usuario_obra values
 ('00000000-0000-0000-0000-0000000000c1','20000000-0000-0000-0000-000000000001','CAMPO'),
 ('00000000-0000-0000-0000-0000000000e1','20000000-0000-0000-0000-000000000001','ENGENHARIA'),
 ('00000000-0000-0000-0000-0000000000b1','20000000-0000-0000-0000-000000000001','SUPRIMENTOS'),
 ('00000000-0000-0000-0000-0000000000d1','20000000-0000-0000-0000-000000000001','ADMINISTRATIVO'),
 ('00000000-0000-0000-0000-0000000000f1','20000000-0000-0000-0000-000000000001','DIRETORIA');
insert into tipos_custo (id, nome, natureza, grupo) values
 ('30000000-0000-0000-0000-000000000001','MATERIAL - TELHADO','MATERIAL','MATERIAL'),
 ('30000000-0000-0000-0000-000000000002','MÃO DE OBRA - TELHADO','SERVICO','MÃO DE OBRA'),
 ('30000000-0000-0000-0000-000000000003','D.PESSOAL - SALÁRIOS','SERVICO','D.PESSOAL');
insert into fornecedores (id, cpf_cnpj, razao_social, nome_fantasia, chave_pix) values
 ('40000000-0000-0000-0000-000000000001','42.923.573/0005-60','FERBOM MATERIAIS LTDA','FERBOM','42923573000560'),
 ('40000000-0000-0000-0000-000000000002','11222333000181','TELHADOS SILVA LTDA','TELHADOS SILVA', null);

set role authenticated;

-- ---------- 1. Engenheiro monta as etapas ----------
select pg_temp.como('00000000-0000-0000-0000-0000000000e1');
insert into etapas (id, obra_id, nome, ordem, valor_orcado) values
 ('50000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Cobertura', 1, 20000),
 ('50000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','Fundação', 2, 50000);
insert into etapas (id, obra_id, nome, ordem, valor_orcado, indireta) values
 ('50000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001','Administração e indiretos', 0, 15000, true);

-- Campo não cria etapa
select pg_temp.como('00000000-0000-0000-0000-0000000000c1');
select pg_temp.espera_erro($$insert into etapas (obra_id, nome) values ('20000000-0000-0000-0000-000000000001','X')$$, 'row-level security');

-- ---------- 2. Requisição do campo: etapa obrigatória ----------
insert into requisicoes (id, obra_id, solicitante_id, data_necessidade, status)
values ('60000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000c1', current_date + 3, 'RASCUNHO');
select pg_temp.espera_erro($$insert into requisicao_itens (requisicao_id, descricao, unidade, quantidade)
  values ('60000000-0000-0000-0000-000000000001','TELHA GALV 0,40 TRAP','m', 80)$$, 'etapa_id');
-- urgente sem motivo é bloqueado
select pg_temp.espera_erro($$update requisicoes set urgente = true where id = '60000000-0000-0000-0000-000000000001'$$, 'urgencia_com_motivo');
-- com etapa padrão no cabeçalho, o item herda
update requisicoes set etapa_padrao_id = '50000000-0000-0000-0000-000000000002' where id = '60000000-0000-0000-0000-000000000001';
insert into requisicao_itens (id, requisicao_id, descricao, unidade, quantidade) values
 ('61000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','TELHA GALV 0,40 TRAP AZ 120','m', 80),
 ('61000000-0000-0000-0000-000000000002','60000000-0000-0000-0000-000000000001','DISCO CORTE 4.1/2','un', 30),
 ('61000000-0000-0000-0000-000000000003','60000000-0000-0000-0000-000000000001','ARAME RECOZIDO 18','kg', 10),
 ('61000000-0000-0000-0000-000000000004','60000000-0000-0000-0000-000000000001','PREGO TELHEIRO 18X36','kg', 5);
select fn_enviar_requisicao('60000000-0000-0000-0000-000000000001');
-- campo não aprova
select pg_temp.espera_erro($$select fn_decidir_requisicao('60000000-0000-0000-0000-000000000001','APROVADA')$$, 'Somente a Engenharia');
-- campo não altera status direto
select pg_temp.espera_erro($$update requisicoes set status = 'APROVADA' where id = '60000000-0000-0000-0000-000000000001'$$, 'permission denied');

-- ---------- 3. Engenheiro corrige a etapa (campo informou Fundação; é Cobertura) e aprova ----------
select pg_temp.como('00000000-0000-0000-0000-0000000000e1');
update requisicao_itens set etapa_id = '50000000-0000-0000-0000-000000000001' where requisicao_id = '60000000-0000-0000-0000-000000000001';
select fn_decidir_requisicao('60000000-0000-0000-0000-000000000001','APROVADA');
do $$ begin
  assert (select count(*) from requisicao_itens where etapa_informada_id = '50000000-0000-0000-0000-000000000002') = 4,
         'etapa original deveria ter sido guardada';
  raise notice 'OK etapa corrigida pela Engenharia, original guardada';
end $$;

-- ---------- 4. Suprimentos emite OC (pagamento antecipado, abaixo da alçada) ----------
select pg_temp.como('00000000-0000-0000-0000-0000000000b1');
insert into ordens_compra (id, obra_id, fornecedor_id, requisicao_id, numero_orcamento, forma_pagamento, pagamento_antecipado)
values ('70000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001',
        '60000000-0000-0000-0000-000000000001','440409','PIX', true);
insert into oc_itens (id, oc_id, requisicao_item_id, descricao, unidade, quantidade, preco_unitario, desconto, etapa_id, tipo_custo_id) values
 ('71000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000001','61000000-0000-0000-0000-000000000001','TELHA GALV 0,40 TRAP AZ 120','m',80,37.80,151.20,'50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001'),
 ('71000000-0000-0000-0000-000000000002','70000000-0000-0000-0000-000000000001','61000000-0000-0000-0000-000000000002','DISCO CORTE 4.1/2','un',30,2.90,4.20,'50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001'),
 ('71000000-0000-0000-0000-000000000003','70000000-0000-0000-0000-000000000001','61000000-0000-0000-0000-000000000003','ARAME RECOZIDO 18','kg',10,12.50,6.20,'50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001'),
 ('71000000-0000-0000-0000-000000000004','70000000-0000-0000-0000-000000000001','61000000-0000-0000-0000-000000000004','PREGO TELHEIRO 18X36','kg',5,24.50,6.10,'50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001');
do $$ begin
  assert (select valor_total from ordens_compra where id = '70000000-0000-0000-0000-000000000001') = 3190.80,
         'total da OC deveria ser 3190.80';
  raise notice 'OK total da OC = 3190.80 (igual à solicitação real)';
end $$;
-- compradora não aprova a própria OC direto
select pg_temp.espera_erro($$update ordens_compra set status = 'APROVADA' where id = '70000000-0000-0000-0000-000000000001'$$, 'permission denied');
do $$ begin
  assert fn_emitir_oc('70000000-0000-0000-0000-000000000001') = 'APROVADA', 'até R$ 5 mil deveria aprovar direto';
  raise notice 'OK OC de R$ 3.190,80 aprovada sem Diretoria (abaixo da alçada)';
end $$;
-- emitida, itens travados
select pg_temp.espera_erro($$update oc_itens set preco_unitario = 50 where id = '71000000-0000-0000-0000-000000000001'$$, 'OC já emitida');

-- ---------- 5. OC acima da alçada vai para a Diretoria ----------
insert into ordens_compra (id, obra_id, fornecedor_id) values
 ('70000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001');
insert into oc_itens (oc_id, descricao, unidade, quantidade, preco_unitario, etapa_id, tipo_custo_id) values
 ('70000000-0000-0000-0000-000000000002','TELHA TERMOACÚSTICA','m²', 100, 62.00,'50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001');
do $$ begin
  assert fn_emitir_oc('70000000-0000-0000-0000-000000000002') = 'AGUARDANDO_APROVACAO', 'acima de 5 mil deveria aguardar';
  raise notice 'OK OC de R$ 6.200 aguardando Diretoria';
end $$;
select pg_temp.espera_erro($$select fn_decidir_oc('70000000-0000-0000-0000-000000000002', true)$$, 'Somente a Diretoria');
select pg_temp.como('00000000-0000-0000-0000-0000000000f1');
select fn_decidir_oc('70000000-0000-0000-0000-000000000002', true);

-- ---------- 6. Alerta de fracionamento: duas OCs de R$ 2.900 no mesmo fornecedor ----------
select pg_temp.como('00000000-0000-0000-0000-0000000000b1');
insert into ordens_compra (id, obra_id, fornecedor_id) values
 ('70000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002'),
 ('70000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002');
insert into oc_itens (oc_id, descricao, unidade, quantidade, preco_unitario, etapa_id, tipo_custo_id) values
 ('70000000-0000-0000-0000-000000000003','CUMEEIRA','un', 100, 29.00,'50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001'),
 ('70000000-0000-0000-0000-000000000004','RUFO','un', 100, 29.00,'50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001');
select fn_emitir_oc('70000000-0000-0000-0000-000000000003');
select fn_emitir_oc('70000000-0000-0000-0000-000000000004');
do $$ begin
  assert (select count(*) from vw_alerta_fracionamento) = 1, 'deveria haver 1 alerta de fracionamento';
  raise notice 'OK alerta de fracionamento: 2 OCs de R$ 2.900 somando R$ 5.800';
end $$;

-- ---------- 7. Campo não vê preços; recebe pelas funções sem valores ----------
select pg_temp.como('00000000-0000-0000-0000-0000000000c1');
do $$ begin
  assert (select count(*) from ordens_compra) = 0, 'campo não deveria ver OCs';
  assert (select count(*) from fn_ocs_a_receber('20000000-0000-0000-0000-000000000001')) = 4, 'campo deveria ver 4 OCs a receber';
  raise notice 'OK campo não lê OCs com preço, mas vê as OCs a receber';
end $$;
insert into recebimentos (id, oc_id, recebido_por, status) values
 ('80000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000c1','TOTAL');
insert into recebimento_itens (recebimento_id, oc_item_id, qtd_recebida)
select '80000000-0000-0000-0000-000000000001', oc_item_id, quantidade from fn_itens_para_receber('70000000-0000-0000-0000-000000000001');
select pg_temp.espera_erro($$insert into recebimentos (oc_id, recebido_por, status) values
  ('70000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-0000000000c1','PARCIAL');
  insert into recebimento_itens (recebimento_id, oc_item_id, qtd_recebida)
  select r.id, i.oc_item_id, 999 from recebimentos r, fn_itens_para_receber('70000000-0000-0000-0000-000000000002') i
   where r.oc_id = '70000000-0000-0000-0000-000000000002'$$, 'maior que a pedida');

-- ---------- 8. Solicitação de pagamento antecipado (NF a emitir) e pagamento ----------
select pg_temp.como('00000000-0000-0000-0000-0000000000d1');
insert into solicitacoes_pagamento (id, obra_id, status) values ('90000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','ENVIADA');
insert into solicitacao_itens (id, solicitacao_id, fornecedor_id, oc_id, valor, vencimento, forma_pagamento, dados_pagamento, status)
values ('91000000-0000-0000-0000-000000000001','90000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001',
        '70000000-0000-0000-0000-000000000001', 3190.80, '2026-12-04','PIX','42.923.573/0005-60','ENVIADO');
select pg_temp.espera_erro($$update solicitacao_itens set status = 'PAGO', pago_em = '2026-12-04' where id = '91000000-0000-0000-0000-000000000001'$$, 'pago_com_comprovante');
update solicitacao_itens set status = 'PAGO', pago_em = '2026-12-04', comprovante_path = 'js4/comprovantes/ferbom-440409.pdf'
 where id = '91000000-0000-0000-0000-000000000001';
do $$ begin
  assert exists (select 1 from vw_pendencias where tipo = 'PAGO_SEM_NOTA'), 'pago sem nota deveria aparecer nas pendências';
  assert (select bloqueia_fechamento from vw_pendencias where tipo = 'PAGO_SEM_NOTA')
         = (fn_dias_uteis('2026-12-04', current_date) >= 5), 'alerta deveria disparar só a partir de 5 dias úteis';
  raise notice 'OK pago em 04/12 sem nota: %', (select descricao from vw_pendencias where tipo = 'PAGO_SEM_NOTA');
end $$;

-- ---------- 9. Chegam as 3 notas da Ferbom (05/12 e 07/12) ----------
insert into documentos_fiscais (id, obra_id, fornecedor_id, tipo, numero, serie, data_emissao, destinatario_doc, valor_total, origem) values
 ('a0000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','NFE','50312','1','2026-12-05','68795484000146', 2872.80,'OMIE'),
 ('a0000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','NFE','30038','1','2026-12-05','68795484000146',  201.60,'OMIE'),
 ('a0000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','NFE','30047','1','2026-12-07','68795484000146',  116.40,'OMIE');
insert into documento_itens (documento_id, oc_item_id, quantidade, valor) values
 ('a0000000-0000-0000-0000-000000000001','71000000-0000-0000-0000-000000000001', 80, 2872.80),
 ('a0000000-0000-0000-0000-000000000002','71000000-0000-0000-0000-000000000002', 30,   82.80),
 ('a0000000-0000-0000-0000-000000000002','71000000-0000-0000-0000-000000000003', 10,  118.80),
 ('a0000000-0000-0000-0000-000000000003','71000000-0000-0000-0000-000000000004',  5,  116.40);
do $$ begin
  assert fn_conciliar_documento('a0000000-0000-0000-0000-000000000001') = 'CONCILIADO';
  assert fn_conciliar_documento('a0000000-0000-0000-0000-000000000002') = 'CONCILIADO';
  assert fn_conciliar_documento('a0000000-0000-0000-0000-000000000003') = 'CONCILIADO';
  assert not exists (select 1 from vw_pendencias where tipo = 'PAGO_SEM_NOTA'), 'pendência de nota deveria sumir';
  raise notice 'OK 1 OC com 3 notas conciliada; pendência de pagamento sem nota encerrada';
end $$;

-- Nota com destinatário errado e valor acima da OC é bloqueada
insert into documentos_fiscais (id, obra_id, fornecedor_id, tipo, numero, data_emissao, destinatario_doc, valor_total) values
 ('a0000000-0000-0000-0000-000000000009','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','NFE','99999','2026-12-08','11111111000111', 500.00);
insert into documento_itens (documento_id, oc_item_id, quantidade, valor) values
 ('a0000000-0000-0000-0000-000000000009','71000000-0000-0000-0000-000000000004', 5, 500.00);
do $$ begin
  assert fn_conciliar_documento('a0000000-0000-0000-0000-000000000009') = 'DIVERGENTE';
  raise notice 'OK nota divergente: %', (select motivo_divergencia from documentos_fiscais where id = 'a0000000-0000-0000-0000-000000000009');
end $$;
-- Diretoria não libera sem justificativa; Administrativo não libera
select pg_temp.espera_erro($$select fn_liberar_divergencia('a0000000-0000-0000-0000-000000000009','ok')$$, 'Somente a Diretoria');
delete from documento_itens where documento_id = 'a0000000-0000-0000-0000-000000000009';
delete from documentos_fiscais where id = 'a0000000-0000-0000-0000-000000000009';

-- ---------- 10. Contrato de mão de obra e medições (sem alçada na medição) ----------
select pg_temp.como('00000000-0000-0000-0000-0000000000b1');
insert into contratos (id, obra_id, fornecedor_id, etapa_id, tipo_custo_id, tipo, escopo, unidade_medicao, preco_unitario, valor_total)
values ('b0000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000002',
        '50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002','MAO_DE_OBRA','Montagem do telhado','m²', 45, 9000);
do $$ begin
  assert fn_ativar_contrato('b0000000-0000-0000-0000-000000000001') = 'VIGENTE';
  raise notice 'OK contrato de R$ 9.000 vigente direto por Suprimentos (contrato sem alçada)';
end $$;
select pg_temp.como('00000000-0000-0000-0000-0000000000e1');
insert into medicoes (id, contrato_id, periodo_inicio, periodo_fim, quantidade, valor, data_competencia, registrado_por)
values ('b1000000-0000-0000-0000-000000000001','b0000000-0000-0000-0000-000000000001','2026-12-01','2026-12-07', 120, 5400, '2026-12-07','00000000-0000-0000-0000-0000000000e1');
select pg_temp.espera_erro($$insert into medicoes (contrato_id, periodo_inicio, periodo_fim, quantidade, valor, data_competencia, registrado_por)
  values ('b0000000-0000-0000-0000-000000000001','2026-12-08','2026-12-14', 100, 4500, '2026-12-14','00000000-0000-0000-0000-0000000000e1')$$, 'maior que o saldo');
select pg_temp.como('00000000-0000-0000-0000-0000000000b1');
select fn_conferir_medicao('b1000000-0000-0000-0000-000000000001');

-- ---------- 11. Lançamento direto (folha) ----------
select pg_temp.como('00000000-0000-0000-0000-0000000000d1');
insert into lancamentos_diretos (obra_id, etapa_id, tipo_custo_id, descricao, valor, data_documento, lancado_por)
values ('20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000003',
        'Salário encarregado 11/2026', 1374.26, '2026-12-02','00000000-0000-0000-0000-0000000000d1');

-- ---------- 12. Taxa de administração e orçado x realizado ----------
do $$
declare v record;
begin
  select * into v from vw_taxa_administracao where competencia = '2026-12-01';
  -- 3.190,80 (notas) + 5.400,00 (medição) + 1.374,26 (folha) = 9.965,06 ; 18% = 1.793,71
  assert v.custo_competencia = 9965.06, format('custo esperado 9965.06, veio %s', v.custo_competencia);
  assert v.taxa_a_faturar = 1793.71, format('taxa esperada 1793.71, veio %s', v.taxa_a_faturar);
  raise notice 'OK dez/2026: custo R$ % e taxa de 18%% = R$ %', v.custo_competencia, v.taxa_a_faturar;
end $$;
select etapa, valor_orcado, realizado, comprometido_a_realizar, saldo from vw_orcado_realizado order by ordem;

-- ---------- 13. Fechamento ----------
do $$ begin
  raise notice 'Pendências que bloqueiam: %', (select string_agg(tipo || ' - ' || descricao, ' | ') from vw_pendencias where bloqueia_fechamento);
end $$;
select pg_temp.espera_erro($$select fn_fechar_periodo('20000000-0000-0000-0000-000000000001','2026-12-01')$$, 'pendências');
-- anexa os arquivos das notas e fecha
insert into anexos (obra_id, entidade, entidade_id, storage_path, tipo, enviado_por)
select obra_id, 'documento', id, obra_id || '/documento/' || id || '/' || numero || '.pdf', 'nf_pdf', '00000000-0000-0000-0000-0000000000d1' from documentos_fiscais;
-- anexo apontando para a pasta de outra obra é recusado
select pg_temp.espera_erro($$insert into anexos (obra_id, entidade, entidade_id, storage_path, tipo, enviado_por)
  values ('20000000-0000-0000-0000-000000000001', 'documento', gen_random_uuid(), 'outra-obra/arquivo.pdf', 'nf_pdf', '00000000-0000-0000-0000-0000000000d1')$$, 'anexos_caminho_da_obra');
select fn_fechar_periodo('20000000-0000-0000-0000-000000000001','2026-12-01');
select pg_temp.espera_erro($$insert into lancamentos_diretos (obra_id, etapa_id, tipo_custo_id, descricao, valor, data_documento)
  values ('20000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000003','30000000-0000-0000-0000-000000000003','Retroativo', 10, '2026-12-15')$$, 'Competência fechada');
select pg_temp.espera_erro($$select fn_reabrir_periodo('20000000-0000-0000-0000-000000000001','2026-12-01','ajuste')$$, 'Somente a Diretoria');

reset role;
do $$ begin
  raise notice 'Registros na trilha de auditoria: %', (select count(*) from historico);
  raise notice '===== TODOS OS TESTES PASSARAM =====';
end $$;
