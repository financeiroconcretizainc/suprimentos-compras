-- Teste do planejamento (migração 0010). Rodar depois de scripts/teste_fluxo.sql, no mesmo banco.
-- Usa uma segunda obra para não interferir no caso Ferbom.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
set search_path = suprimentos, public;
create or replace function pg_temp.como(p uuid) returns void language sql as
$$ select set_config('request.jwt.claim.sub', p::text, false) $$;
create or replace function pg_temp.espera_erro(p_sql text, p_trecho text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_trecho in sqlerrm) = 0 then raise exception 'ERRO INESPERADO: "%" (esperava "%")', sqlerrm, p_trecho; end if;
    raise notice 'OK bloqueado: %', sqlerrm;
    return;
  end;
  raise exception 'FALHA: deveria ter bloqueado -> %', p_sql;
end $$;
set client_min_messages = notice;

reset role;
insert into obras (id, codigo, nome, cliente_id, taxa_adm_pct, engenheiro_id) values
 ('20000000-0000-0000-0000-000000000002','OB2','OBRA NOVA','10000000-0000-0000-0000-000000000001', 0.18, '00000000-0000-0000-0000-0000000000e1');
insert into usuario_obra values
 ('00000000-0000-0000-0000-0000000000c1','20000000-0000-0000-0000-000000000002','CAMPO'),
 ('00000000-0000-0000-0000-0000000000e1','20000000-0000-0000-0000-000000000002','ENGENHARIA'),
 ('00000000-0000-0000-0000-0000000000b1','20000000-0000-0000-0000-000000000002','SUPRIMENTOS'),
 ('00000000-0000-0000-0000-0000000000d1','20000000-0000-0000-0000-000000000002','ADMINISTRATIVO');
insert into etapas (obra_id, nome, valor_orcado) values ('20000000-0000-0000-0000-000000000002', 'FUNDAÇÃO', 0);
set role authenticated;

-- ---------- 1. Importação: só a Engenharia ----------
select pg_temp.como('00000000-0000-0000-0000-0000000000b1');
select pg_temp.espera_erro($$select fn_importar_estrutura('20000000-0000-0000-0000-000000000002', '{}')$$, 'Somente a Engenharia');

select pg_temp.como('00000000-0000-0000-0000-0000000000e1');
do $$
declare r jsonb;
begin
  r := fn_importar_estrutura('20000000-0000-0000-0000-000000000002', $j${
    "etapas": [
      {"codigo":"1","nome":"Serviços preliminares","valor_orcado":10000,"data_inicio":"2027-01-04","data_fim":"2027-02-26"},
      {"codigo":"1.1","nome":"Limpeza do terreno","pai_codigo":"1","unidade":"m²","peso":0.4,"data_inicio":"2027-01-04","data_fim":"2027-01-29"},
      {"codigo":"1.2","nome":"Barracão","pai_codigo":"1","unidade":"vb","peso":0.6},
      {"codigo":"2","nome":"Fundação"},
      {"codigo":"2.1","nome":"Brocas","pai_codigo":"2","valor_orcado":30000},
      {"codigo":"2.2","nome":"Baldrames","pai_codigo":"2","valor_orcado":20000},
      {"codigo":"3","nome":"Mão de obra (testes)","valor_orcado":0}
    ],
    "desembolso": [{"competencia":"2027-01-01","valor":25000},{"competencia":"2027-02-01","valor":35000}],
    "contratacoes": [
      {"grupo":"INFRA","servico":"Perfuração de brocas","atividades":"2.1","etapa_codigo":"2","cotar_ate":"2020-01-01","contratar_ate":"2020-02-01"},
      {"grupo":"INFRA","servico":"Caçambas","contratar_ate":"2999-01-01"},
      {"servico":"Topografia","status":"CONCLUIDO","contratar_ate":"2020-01-01"}
    ]}$j$);
  assert r->>'etapas_incluidas' = '6' and r->>'etapas_atualizadas' = '1', r::text;  -- "FUNDAÇÃO" sem código recebeu o código 2
  assert (select count(*) from etapas where obra_id = '20000000-0000-0000-0000-000000000002' and lower(nome) = 'fundação') = 1;
  assert r->>'meses_incluidos' = '2' and r->>'contratacoes_incluidas' = '3', r::text;
  raise notice 'OK importação: %', r;
end $$;

-- ---------- 2. Regras da hierarquia ----------
-- orçamento em dois níveis
select pg_temp.espera_erro($$update etapas set valor_orcado = 1 where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '1.1'$$, 'dois níveis');
select pg_temp.espera_erro($$update etapas set valor_orcado = 1 where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '2'$$, 'dois níveis');
-- terceiro nível
select pg_temp.espera_erro($$insert into etapas (obra_id, codigo, nome, etapa_pai_id)
  select obra_id, '1.1.1', 'Neto', id from etapas where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '1.1'$$, 'máximo de 2 níveis');
-- subitem de outra obra
select pg_temp.espera_erro($$insert into etapas (obra_id, codigo, nome, etapa_pai_id)
  values ('20000000-0000-0000-0000-000000000002', '9.1', 'X', '50000000-0000-0000-0000-000000000001')$$, 'etapa_pai_mesma_obra');
-- mesmo nome em etapas diferentes é permitido; repetido na mesma etapa não
insert into etapas (obra_id, codigo, nome, etapa_pai_id)
  select obra_id, '2.3', 'Limpeza do terreno', id from etapas where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '2';
select pg_temp.espera_erro($$insert into etapas (obra_id, codigo, nome, etapa_pai_id)
  select obra_id, '1.9', 'limpeza do terreno', id from etapas where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '1'$$, 'duplicate key');
-- Campo e Suprimentos não alteram estrutura
select pg_temp.como('00000000-0000-0000-0000-0000000000b1');
select pg_temp.espera_erro($$insert into etapas (obra_id, codigo, nome) values ('20000000-0000-0000-0000-000000000002','8','X')$$, 'row-level security');

-- ---------- 3. Linha de base das datas ----------
select pg_temp.como('00000000-0000-0000-0000-0000000000e1');
update etapas set data_inicio = '2027-02-01', data_fim = '2027-03-31', data_inicio_base = '2000-01-01'
 where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '1';
do $$ declare e etapas; begin
  select * into e from etapas where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '1';
  assert e.data_inicio = '2027-02-01' and e.data_inicio_base = '2027-01-04' and e.data_fim_base = '2027-02-26', format('%s', row_to_json(e));
  raise notice 'OK replanejamento mantém a linha de base (início base %, revisado %)', e.data_inicio_base, e.data_inicio;
end $$;

-- ---------- 4. Reimportação: atualiza sem duplicar e grava revisão do desembolso ----------
do $$ declare r jsonb; begin
  r := fn_importar_estrutura('20000000-0000-0000-0000-000000000002', $j${
    "etapas": [{"codigo":"1","nome":"Serviços preliminares (revisado)","valor_orcado":12000,"data_inicio":"2027-01-04","data_fim":"2027-02-26"}],
    "desembolso": [{"competencia":"2027-01-01","valor":25000},{"competencia":"2027-02-01","valor":40000},{"competencia":"2027-03-01","valor":5000}],
    "contratacoes": [{"servico":"perfuração de brocas","status":"CONCLUIDO","contratar_ate":"2020-03-01"}]}$j$);
  assert r->>'etapas_atualizadas' = '1' and r->>'etapas_incluidas' = '0', r::text;
  assert r->>'meses_incluidos' = '1' and r->>'meses_revisados' = '2' and r->>'contratacoes_atualizadas' = '1', r::text;
  assert (select valor_base from desembolso_previsto where obra_id = '20000000-0000-0000-0000-000000000002' and competencia = '2027-02-01') = 35000;
  assert (select valor_revisado from desembolso_previsto where obra_id = '20000000-0000-0000-0000-000000000002' and competencia = '2027-02-01') = 40000;
  assert (select valor_revisado from desembolso_previsto where obra_id = '20000000-0000-0000-0000-000000000002' and competencia = '2027-01-01') is null;
  assert (select status from plano_contratacao where obra_id = '20000000-0000-0000-0000-000000000002' and servico = 'Perfuração de brocas') = 'NAO_INICIADO',
         'status digitado na reimportação não pode sobrescrever o do sistema';
  raise notice 'OK reimportação: %', r;
end $$;
select pg_temp.espera_erro($$select fn_importar_estrutura('20000000-0000-0000-0000-000000000002', '{"etapas":[{"codigo":"5.1","nome":"Órfão","pai_codigo":"5"}]}')$$, 'não tem a etapa principal');

-- ---------- 5. Plano de contratação: situação ----------
do $$ begin
  assert (select situacao from vw_plano_contratacao where obra_id = '20000000-0000-0000-0000-000000000002' and servico = 'Perfuração de brocas') = 'CONTRATACAO_ATRASADA';
  assert (select situacao from vw_plano_contratacao where obra_id = '20000000-0000-0000-0000-000000000002' and servico = 'Caçambas') = 'NO_PRAZO';
  assert (select situacao from vw_plano_contratacao where obra_id = '20000000-0000-0000-0000-000000000002' and servico = 'Topografia') = 'OK';
  raise notice 'OK situação do plano de contratação (atrasada / no prazo / concluída)';
end $$;
select pg_temp.como('00000000-0000-0000-0000-0000000000b1');
update plano_contratacao set status = 'EM_COTACAO', cotacoes_recebidas = 2 where obra_id = '20000000-0000-0000-0000-000000000002' and servico = 'Caçambas';
select pg_temp.como('00000000-0000-0000-0000-0000000000c1');
do $$ begin
  assert (select count(*) from plano_contratacao) = 0, 'Campo não vê o plano de contratação';
  assert (select count(*) from desembolso_previsto) = 0, 'Campo não vê o desembolso';
  raise notice 'OK Campo não vê plano de contratação nem desembolso';
end $$;

-- ---------- 6. Empreitada com rateio por etapa ----------
select pg_temp.como('00000000-0000-0000-0000-0000000000b1');
insert into contratos (id, obra_id, fornecedor_id, etapa_id, tipo_custo_id, tipo, escopo, unidade_medicao, valor_total)
select 'b0000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002','40000000-0000-0000-0000-000000000002',
       id,'30000000-0000-0000-0000-000000000002','MAO_DE_OBRA','Empreitada global','global', 50000
  from etapas where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '3';
select fn_ativar_contrato('b0000000-0000-0000-0000-000000000002');
insert into contrato_rateio (contrato_id, etapa_id, valor)
select 'b0000000-0000-0000-0000-000000000002', id, v from (values ('1', 10000), ('2.1', 25000)) x(c, v)
  join etapas e on e.obra_id = '20000000-0000-0000-0000-000000000002' and e.codigo = x.c;
select pg_temp.espera_erro($$insert into contrato_rateio (contrato_id, etapa_id, valor)
  select 'b0000000-0000-0000-0000-000000000002', id, 20000 from etapas where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '2.2'$$, 'passa do valor do contrato');

select pg_temp.como('00000000-0000-0000-0000-0000000000e1');
insert into medicoes (contrato_id, etapa_id, periodo_inicio, periodo_fim, valor, data_competencia, registrado_por)
select 'b0000000-0000-0000-0000-000000000002', id, '2027-01-01', '2027-01-31', 8000, '2027-01-31', '00000000-0000-0000-0000-0000000000e1'
  from etapas where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '2.1';
select pg_temp.espera_erro($$insert into medicoes (contrato_id, etapa_id, periodo_inicio, periodo_fim, valor, data_competencia, registrado_por)
  select 'b0000000-0000-0000-0000-000000000002', id, '2027-01-01', '2027-01-31', 100, '2027-01-31', '00000000-0000-0000-0000-0000000000e1'
    from etapas where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '1.2'$$, 'não está no rateio');

do $$
declare f record; b1 record; b2 record; s11 record;
begin
  select * into f  from vw_orcado_realizado where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '2';
  select * into b1 from vw_orcado_realizado where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '2.1';
  select * into b2 from vw_orcado_realizado where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '1';
  select * into s11 from vw_orcado_realizado where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '1.1';
  -- Fundação (orçamento nos subitens): 30.000 + 20.000; medição de 8.000 em 2.1; saldo do rateio de 2.1 = 17.000
  assert f.valor_orcado = 50000 and f.realizado = 8000 and f.comprometido_a_realizar = 17000 and f.saldo = 25000, format('fundação %s', row_to_json(f));
  assert b1.valor_orcado = 30000 and b1.realizado = 8000 and b1.saldo = 5000 and b1.nivel = 2, format('brocas %s', row_to_json(b1));
  -- Serviços preliminares (orçamento na etapa): 12.000; rateio de 10.000 ainda não medido
  assert b2.valor_orcado = 12000 and b2.comprometido_a_realizar = 10000 and b2.saldo = 2000, format('preliminares %s', row_to_json(b2));
  -- Subitem de etapa orçada no nível principal não tem saldo próprio
  assert s11.saldo is null, format('subitem %s', row_to_json(s11));
  raise notice 'OK orçado × realizado com subitens e empreitada rateada';
end $$;

-- ---------- 7. Desembolso previsto × realizado ----------
do $$ declare d record; begin
  select * into d from vw_desembolso where obra_id = '20000000-0000-0000-0000-000000000002' and competencia = '2027-01-01';
  assert d.previsto_base = 25000 and d.realizado = 8000 and d.realizado_acum = 8000, format('%s', row_to_json(d));
  select * into d from vw_desembolso where obra_id = '20000000-0000-0000-0000-000000000002' and competencia = '2027-02-01';
  assert d.previsto_base = 35000 and d.previsto_revisado = 40000 and d.previsto_base_acum = 60000 and d.previsto_revisado_acum = 65000, format('%s', row_to_json(d));
  raise notice 'OK desembolso: previsto base, revisado e realizado acumulados';
end $$;
-- Linha de base do desembolso só o administrador altera
select pg_temp.como('00000000-0000-0000-0000-0000000000d1');
update desembolso_previsto set valor_base = 1 where obra_id = '20000000-0000-0000-0000-000000000002' and competencia = '2027-01-01';
do $$ begin
  assert (select valor_base from desembolso_previsto where obra_id = '20000000-0000-0000-0000-000000000002' and competencia = '2027-01-01') = 25000;
  raise notice 'OK linha de base do desembolso protegida';
end $$;

-- ---------- 8. Encerrar etapa encerra os subitens ----------
select pg_temp.como('00000000-0000-0000-0000-0000000000e1');
update etapas set encerrada = true where obra_id = '20000000-0000-0000-0000-000000000002' and codigo = '1';
do $$ begin
  assert (select bool_and(encerrada) from etapas where obra_id = '20000000-0000-0000-0000-000000000002' and codigo like '1.%');
  raise notice 'OK subitens encerrados junto com a etapa';
end $$;

-- ---------- 9. Copiar estrutura para outra obra ----------
reset role;
insert into obras (id, codigo, nome, cliente_id, taxa_adm_pct) values
 ('20000000-0000-0000-0000-000000000003','OB3','OBRA COPIADA','10000000-0000-0000-0000-000000000001', 0.18);
insert into usuario_obra values ('00000000-0000-0000-0000-0000000000e1','20000000-0000-0000-0000-000000000003','ENGENHARIA');
set role authenticated;
select pg_temp.como('00000000-0000-0000-0000-0000000000e1');
do $$ declare n int; begin
  n := fn_copiar_estrutura('20000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003', true);
  -- etapa 1 encerrada não vai; copia 2, 2.1, 2.2, 2.3 e 3
  assert n = 5, format('copiou %s', n);
  assert (select valor_orcado from etapas where obra_id = '20000000-0000-0000-0000-000000000003' and codigo = '2.1') = 30000;
  assert (select count(*) from etapas where obra_id = '20000000-0000-0000-0000-000000000003' and data_inicio is not null) = 0;
  raise notice 'OK estrutura copiada (% etapas/subitens, sem datas)', n;
end $$;
select pg_temp.espera_erro($$select fn_copiar_estrutura('20000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000003')$$, 'já tem estrutura');

reset role;
do $$ begin raise notice '===== TESTES DO PLANEJAMENTO PASSARAM ====='; end $$;
