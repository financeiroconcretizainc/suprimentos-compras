-- =====================================================================
-- 0010: Planejamento por obra (estrutura flexível — nada é fixo no código)
--  * Etapas com subitens (2 níveis), código livre (1, 1.1 …), unidade, peso físico e datas.
--  * Orçamento em UM nível por etapa: na etapa principal OU nos subitens (soma sobe para a etapa).
--  * Datas e desembolso guardam a linha de base (prometida) e a revisão.
--  * Desembolso previsto mensal × realizado (mesma base da taxa de administração).
--  * Plano de contratação de terceirizados com prazos de cotar e contratar.
--  * Contrato com rateio por etapa; cada medição informa a etapa (empreitada global).
--  * Importação da estrutura por planilha e cópia de estrutura entre obras.
-- =====================================================================
set search_path = suprimentos, public;

-- ---------- Etapas: hierarquia, cronograma e linha de base ----------
alter table etapas
  add column codigo           text,
  add column etapa_pai_id     uuid,
  add column unidade          text,
  add column peso             numeric(9,6) check (peso is null or (peso >= 0 and peso <= 1)),
  add column data_inicio      date,
  add column data_fim         date,
  add column data_inicio_base date,
  add column data_fim_base    date,
  add constraint etapa_pai_mesma_obra foreign key (etapa_pai_id, obra_id) references etapas(id, obra_id),
  add constraint etapa_pai_diferente check (etapa_pai_id is null or etapa_pai_id <> id),
  add constraint etapa_datas check (data_inicio is null or data_fim is null or data_fim >= data_inicio),
  add constraint etapa_datas_base check (data_inicio_base is null or data_fim_base is null or data_fim_base >= data_inicio_base);

-- O nome passa a ser único dentro da mesma etapa principal (subitens de etapas diferentes podem repetir nome)
alter table etapas drop constraint if exists etapas_obra_id_nome_key;
create unique index etapas_nome_por_pai on etapas (obra_id, coalesce(etapa_pai_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(nome));
create unique index etapas_codigo_por_obra on etapas (obra_id, codigo) where codigo is not null;
create index etapas_pai on etapas (etapa_pai_id);

create or replace function trg_etapa_hierarquia() returns trigger
language plpgsql security definer set search_path = suprimentos, public as $$
declare p etapas;
begin
  new.codigo := nullif(btrim(new.codigo), '');
  -- Linha de base: gravada na primeira vez; depois só o administrador altera
  if tg_op = 'UPDATE' and not fn_eh_admin() then
    if old.data_inicio_base is not null then new.data_inicio_base := old.data_inicio_base; end if;
    if old.data_fim_base is not null then new.data_fim_base := old.data_fim_base; end if;
  end if;
  new.data_inicio_base := coalesce(new.data_inicio_base, new.data_inicio);
  new.data_fim_base := coalesce(new.data_fim_base, new.data_fim);

  if new.etapa_pai_id is not null then
    select * into p from etapas where id = new.etapa_pai_id;
    if p.etapa_pai_id is not null then
      raise exception 'Subitem só pode ficar abaixo de uma etapa principal (máximo de 2 níveis).';
    end if;
    if tg_op = 'UPDATE' and exists (select 1 from etapas where etapa_pai_id = new.id) then
      raise exception 'A etapa "%" tem subitens e não pode virar subitem de outra.', new.nome;
    end if;
    if new.valor_orcado > 0 and p.valor_orcado > 0 then
      raise exception 'Orçamento em dois níveis: a etapa "%" já tem valor orçado. Lance o valor na etapa ou nos subitens, não nos dois.', p.nome;
    end if;
    if p.encerrada then new.encerrada := true; end if;
  elsif new.valor_orcado > 0 and tg_op = 'UPDATE'
        and exists (select 1 from etapas where etapa_pai_id = new.id and valor_orcado > 0) then
    raise exception 'Orçamento em dois níveis: há subitens de "%" com valor orçado. Lance o valor na etapa ou nos subitens, não nos dois.', new.nome;
  end if;
  return new;
end $$;
create trigger hierarquia before insert or update on etapas for each row execute function trg_etapa_hierarquia();

-- Encerrar a etapa principal encerra os subitens
create or replace function trg_etapa_encerra_subitens() returns trigger
language plpgsql security definer set search_path = suprimentos, public as $$
begin
  if new.encerrada and not old.encerrada and new.etapa_pai_id is null then
    update etapas set encerrada = true where etapa_pai_id = new.id and not encerrada;
  end if;
  return null;
end $$;
create trigger encerra_subitens after update of encerrada on etapas for each row execute function trg_etapa_encerra_subitens();

-- ---------- Desembolso previsto mensal ----------
create table desembolso_previsto (
  id             uuid not null default gen_random_uuid() unique,   -- usado pela trilha de auditoria
  obra_id        uuid not null references obras(id) on delete cascade,
  competencia    date not null check (competencia = date_trunc('month', competencia)::date),
  valor_base     numeric(14,2) not null default 0 check (valor_base >= 0),   -- previsão original (linha de base)
  valor_revisado numeric(14,2) check (valor_revisado >= 0),                  -- reprevisão (vazio = igual à base)
  atualizado_em  timestamptz not null default now(),
  primary key (obra_id, competencia)
);
create or replace function trg_desembolso_base() returns trigger
language plpgsql security definer set search_path = suprimentos, public as $$
begin
  if tg_op = 'UPDATE' and not fn_eh_admin() then new.valor_base := old.valor_base; end if;
  new.atualizado_em := now();
  return new;
end $$;
create trigger base before insert or update on desembolso_previsto for each row execute function trg_desembolso_base();

-- ---------- Plano de contratação de terceirizados ----------
create table plano_contratacao (
  id                 uuid primary key default gen_random_uuid(),
  obra_id            uuid not null references obras(id) on delete cascade,
  ordem              int,
  grupo              text,
  servico            text not null check (btrim(servico) <> ''),
  escopo             text,
  atividades         text,                 -- códigos das etapas/subitens envolvidos, ex.: "2.5, 2.6, 3.1"
  etapa_id           uuid,
  mobilizacao        date,
  desmobilizacao     date,
  cotar_ate          date,
  contratar_ate      date,
  status             text not null default 'NAO_INICIADO'
                     check (status in ('NAO_INICIADO','EM_COTACAO','CONTRATADO','EM_EXECUCAO','CONCLUIDO','CANCELADO')),
  cotacoes_recebidas int not null default 0 check (cotacoes_recebidas >= 0),
  fornecedor_id      uuid references fornecedores(id),
  contrato_id        uuid references contratos(id),
  observacao         text,
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now(),
  foreign key (etapa_id, obra_id) references etapas(id, obra_id)
);
create unique index plano_contratacao_servico on plano_contratacao (obra_id, lower(servico));
create or replace function trg_toca_atualizado() returns trigger language plpgsql set search_path = suprimentos, public as $$
begin new.atualizado_em := now(); return new; end $$;
create trigger toca before update on plano_contratacao for each row execute function trg_toca_atualizado();

create or replace view vw_plano_contratacao with (security_invoker = true) as
select p.*,
       case when p.status in ('CONTRATADO','EM_EXECUCAO','CONCLUIDO','CANCELADO') then 'OK'
            when p.contratar_ate < current_date then 'CONTRATACAO_ATRASADA'
            when p.status = 'NAO_INICIADO' and p.cotar_ate < current_date then 'COTACAO_ATRASADA'
            when p.contratar_ate <= current_date + 30 then 'PROXIMOS_30_DIAS'
            else 'NO_PRAZO' end as situacao,
       p.contratar_ate - current_date as dias_para_contratar
  from plano_contratacao p;

-- ---------- Contrato com rateio por etapa e medição apropriada por etapa ----------
create table contrato_rateio (
  id          uuid not null default gen_random_uuid() unique,      -- usado pela trilha de auditoria
  contrato_id uuid not null references contratos(id) on delete cascade,
  obra_id     uuid not null,
  etapa_id    uuid not null,
  valor       numeric(14,2) not null check (valor > 0),
  primary key (contrato_id, etapa_id),
  foreign key (etapa_id, obra_id) references etapas(id, obra_id)
);
create or replace function trg_contrato_rateio() returns trigger
language plpgsql security definer set search_path = suprimentos, public as $$
declare v_limite numeric; v_soma numeric;
begin
  select obra_id into new.obra_id from contratos where id = new.contrato_id;
  select c.valor_total + coalesce((select sum(valor) from contrato_aditivos a where a.contrato_id = c.id and a.aprovado_em is not null), 0)
    into v_limite from contratos c where c.id = new.contrato_id;
  select coalesce(sum(valor), 0) into v_soma from contrato_rateio
   where contrato_id = new.contrato_id and etapa_id <> new.etapa_id;
  if v_soma + new.valor > v_limite then
    raise exception 'O rateio por etapa (R$ %) passa do valor do contrato (R$ %).', v_soma + new.valor, v_limite;
  end if;
  return new;
end $$;
create trigger rateio before insert or update on contrato_rateio for each row execute function trg_contrato_rateio();

alter table medicoes add column etapa_id uuid,
  add constraint medicao_etapa_mesma_obra foreign key (etapa_id, obra_id) references etapas(id, obra_id);
update medicoes m set etapa_id = c.etapa_id from contratos c where c.id = m.contrato_id and m.etapa_id is null;

create or replace function trg_medicao_etapa() returns trigger
language plpgsql security definer set search_path = suprimentos, public as $$
begin
  if new.etapa_id is null then select etapa_id into new.etapa_id from contratos where id = new.contrato_id; end if;
  if exists (select 1 from contrato_rateio where contrato_id = new.contrato_id)
     and not exists (select 1 from contrato_rateio where contrato_id = new.contrato_id and etapa_id = new.etapa_id) then
    raise exception 'A etapa da medição não está no rateio deste contrato.';
  end if;
  return new;
end $$;
create trigger medicao_etapa before insert or update on medicoes for each row execute function trg_medicao_etapa();

-- Custo por competência: a medição vai para a etapa informada nela
create or replace view vw_custo_competencia with (security_invoker = true) as
with itens_nota as (
  select df.id as documento_id, df.obra_id, df.competencia, df.fornecedor_id, df.valor_total,
         i.etapa_id, i.tipo_custo_id, di.valor,
         sum(di.valor) over (partition by df.id) as soma_itens,
         row_number() over (partition by df.id order by di.valor desc, di.id) as ordem
    from documentos_fiscais df
    join documento_itens di on di.documento_id = df.id
    join oc_itens i on i.id = di.oc_item_id
   where df.medicao_id is null
)
select 'NOTA'::text as origem, documento_id as origem_id, obra_id, competencia, etapa_id, tipo_custo_id, fornecedor_id,
       case when soma_itens = 0 then 0
            else round(valor * valor_total / soma_itens, 2)
                 + case when ordem = 1 then valor_total - sum(round(valor * valor_total / soma_itens, 2)) over (partition by documento_id) else 0 end
       end::numeric(14,2) as valor
  from itens_nota
union all
select 'MEDICAO', m.id, m.obra_id, date_trunc('month', m.data_competencia)::date, coalesce(m.etapa_id, c.etapa_id), c.tipo_custo_id, c.fornecedor_id, m.valor
  from medicoes m join contratos c on c.id = m.contrato_id
 where m.status <> 'CANCELADA'
union all
select 'LANCAMENTO', l.id, l.obra_id, l.competencia, l.etapa_id, l.tipo_custo_id, l.fornecedor_id, l.valor
  from lancamentos_diretos l;

-- ---------- Orçado × comprometido × realizado com subitens ----------
-- Etapa principal: soma dela + subitens. Subitem: só ele. Se o orçamento está na etapa principal,
-- o subitem mostra onde o dinheiro foi gasto, sem saldo próprio.
create or replace view vw_orcado_realizado with (security_invoker = true) as
with realizado as (
  select etapa_id, sum(valor) as valor from vw_custo_competencia group by etapa_id
), oc_aberto as (
  select i.etapa_id,
         sum(greatest(i.total - coalesce((select sum(di.valor) from documento_itens di
                                            join documentos_fiscais df on df.id = di.documento_id
                                           where di.oc_item_id = i.id and df.status_conciliacao <> 'DIVERGENTE'), 0), 0)) as valor
    from oc_itens i join ordens_compra o on o.id = i.oc_id
   where o.status in ('AGUARDANDO_APROVACAO','APROVADA','ENVIADA','RECEBIDA_PARCIAL','RECEBIDA')
   group by i.etapa_id
), contrato_aberto as (
  select coalesce(cr.etapa_id, c.etapa_id) as etapa_id,
         sum(case when cr.contrato_id is null then fn_saldo_contrato(c.id)
                  else greatest(cr.valor - coalesce((select sum(m.valor) from medicoes m
                                                      where m.contrato_id = c.id and m.etapa_id = cr.etapa_id
                                                        and m.status <> 'CANCELADA'), 0), 0) end) as valor
    from contratos c left join contrato_rateio cr on cr.contrato_id = c.id
   where c.status = 'VIGENTE'
   group by 1
), proprio as (
  select e.*, coalesce(e.etapa_pai_id, e.id) as raiz_id,
         coalesce(r.valor, 0) as v_real, coalesce(oa.valor, 0) + coalesce(ca.valor, 0) as v_comp
    from etapas e
    left join realizado r on r.etapa_id = e.id
    left join oc_aberto oa on oa.etapa_id = e.id
    left join contrato_aberto ca on ca.etapa_id = e.id
), arvore as (
  select p.*,
         case when p.etapa_pai_id is null then sum(p.valor_orcado) over (partition by p.raiz_id) else p.valor_orcado end as orc,
         case when p.etapa_pai_id is null then sum(p.v_real) over (partition by p.raiz_id) else p.v_real end as rea,
         case when p.etapa_pai_id is null then sum(p.v_comp) over (partition by p.raiz_id) else p.v_comp end as comp,
         max(case when p.etapa_pai_id is null then p.valor_orcado end) over (partition by p.raiz_id) as orc_raiz,
         max(case when p.etapa_pai_id is null then p.ordem end) over (partition by p.raiz_id) as ord_raiz
    from proprio p
)
select a.obra_id, a.id as etapa_id,
       case when a.codigo is null then a.nome else a.codigo || ' · ' || a.nome end as etapa,
       a.ordem, a.indireta, a.encerrada,
       a.orc::numeric(14,2) as valor_orcado,
       a.rea::numeric(14,2) as realizado,
       a.comp::numeric(14,2) as comprometido_a_realizar,
       case when a.etapa_pai_id is not null and a.orc_raiz > 0 then null
            else (a.orc - a.rea - a.comp) end::numeric(14,2) as saldo,
       case when a.orc > 0 then round((a.rea + a.comp) / a.orc, 4) end as consumo_pct,
       a.codigo, a.etapa_pai_id,
       case when a.etapa_pai_id is null then 1 else 2 end as nivel,
       a.ord_raiz as ordem_raiz
  from arvore a;

-- ---------- Desembolso previsto × realizado por mês ----------
create or replace view vw_desembolso with (security_invoker = true) as
with prev as (
  select obra_id, competencia, valor_base, coalesce(valor_revisado, valor_base) as valor_revisado from desembolso_previsto
), real as (
  select obra_id, competencia, sum(valor) as valor from vw_custo_competencia group by obra_id, competencia
), meses as (
  select obra_id, competencia from prev union select obra_id, competencia from real
)
select m.obra_id, m.competencia,
       coalesce(p.valor_base, 0)::numeric(14,2) as previsto_base,
       coalesce(p.valor_revisado, 0)::numeric(14,2) as previsto_revisado,
       coalesce(r.valor, 0)::numeric(14,2) as realizado,
       (sum(coalesce(p.valor_base, 0)) over w)::numeric(14,2) as previsto_base_acum,
       (sum(coalesce(p.valor_revisado, 0)) over w)::numeric(14,2) as previsto_revisado_acum,
       (sum(coalesce(r.valor, 0)) over w)::numeric(14,2) as realizado_acum
  from meses m
  left join prev p on p.obra_id = m.obra_id and p.competencia = m.competencia
  left join real r on r.obra_id = m.obra_id and r.competencia = m.competencia
window w as (partition by m.obra_id order by m.competencia);

-- ---------- Importação da estrutura (planilha) ----------
-- p_dados: { etapas:[{codigo,nome,pai_codigo,unidade,peso,valor_orcado,data_inicio,data_fim,indireta}],
--            desembolso:[{competencia,valor}],
--            contratacoes:[{grupo,servico,escopo,atividades,etapa_codigo,mobilizacao,desmobilizacao,cotar_ate,contratar_ate,status}] }
-- Atualiza pelo código (etapas), pelo mês (desembolso) e pelo nome do serviço (contratações). Nada é apagado.
create or replace function fn_importar_estrutura(p_obra uuid, p_dados jsonb) returns jsonb
language plpgsql security definer set search_path = suprimentos, public as $$
declare
  rec record; v_id uuid; v_pai uuid; v_etapa uuid; v_novo boolean; v_cod text;
  e_ins int := 0; e_upd int := 0; d_ins int := 0; d_rev int := 0; c_ins int := 0; c_upd int := 0;
begin
  if not fn_tem_perfil(p_obra, array['ENGENHARIA']::perfil_usuario[]) then
    raise exception 'Somente a Engenharia importa a estrutura da obra.' using errcode = 'insufficient_privilege';
  end if;

  -- Etapas principais primeiro, depois subitens; a ordem segue a planilha
  for rec in
    select x, n from jsonb_array_elements(coalesce(p_dados->'etapas', '[]'::jsonb)) with ordinality t(x, n)
     order by (nullif(x->>'pai_codigo', '') is not null), n
  loop
    v_cod := nullif(btrim(rec.x->>'codigo'), '');
    if v_cod is null or coalesce(btrim(rec.x->>'nome'), '') = '' then
      raise exception 'Linha % da estrutura sem código ou sem nome.', rec.n;
    end if;
    v_pai := null;
    if nullif(btrim(rec.x->>'pai_codigo'), '') is not null then
      select id into v_pai from etapas where obra_id = p_obra and codigo = btrim(rec.x->>'pai_codigo');
      if v_pai is null then raise exception 'O subitem % não tem a etapa principal % na planilha.', v_cod, rec.x->>'pai_codigo'; end if;
    end if;
    select id into v_id from etapas where obra_id = p_obra and codigo = v_cod;
    if v_id is null then
      -- etapa já cadastrada à mão, sem código e com o mesmo nome no mesmo nível: recebe o código em vez de duplicar
      select id into v_id from etapas
       where obra_id = p_obra and codigo is null and lower(nome) = lower(btrim(rec.x->>'nome'))
         and etapa_pai_id is not distinct from v_pai;
    end if;
    if v_id is null then
      insert into etapas (obra_id, codigo, nome, etapa_pai_id, ordem, unidade, peso, valor_orcado, data_inicio, data_fim, indireta)
      values (p_obra, v_cod, btrim(rec.x->>'nome'), v_pai, rec.n, nullif(rec.x->>'unidade', ''), (rec.x->>'peso')::numeric,
              coalesce((rec.x->>'valor_orcado')::numeric, 0), (rec.x->>'data_inicio')::date, (rec.x->>'data_fim')::date,
              coalesce((rec.x->>'indireta')::boolean, false));
      e_ins := e_ins + 1;
    else
      update etapas set codigo = v_cod, nome = btrim(rec.x->>'nome'), etapa_pai_id = v_pai, ordem = rec.n, unidade = nullif(rec.x->>'unidade', ''),
             peso = (rec.x->>'peso')::numeric, valor_orcado = coalesce((rec.x->>'valor_orcado')::numeric, 0),
             data_inicio = (rec.x->>'data_inicio')::date, data_fim = (rec.x->>'data_fim')::date,
             indireta = coalesce((rec.x->>'indireta')::boolean, indireta)
       where id = v_id;
      e_upd := e_upd + 1;
    end if;
  end loop;

  -- Desembolso: mês novo grava a linha de base; mês existente com valor diferente vira revisão
  for rec in select x from jsonb_array_elements(coalesce(p_dados->'desembolso', '[]'::jsonb)) t(x) loop
    insert into desembolso_previsto (obra_id, competencia, valor_base)
    values (p_obra, date_trunc('month', (rec.x->>'competencia')::date)::date, coalesce((rec.x->>'valor')::numeric, 0))
    on conflict (obra_id, competencia) do update
      set valor_revisado = case when desembolso_previsto.valor_base = excluded.valor_base then desembolso_previsto.valor_revisado
                                else excluded.valor_base end
    returning (xmax = 0) into v_novo;
    if v_novo then d_ins := d_ins + 1; else d_rev := d_rev + 1; end if;
  end loop;

  -- Contratações: o status digitado na planilha só vale na inclusão; depois quem manda é o sistema
  for rec in select x, n from jsonb_array_elements(coalesce(p_dados->'contratacoes', '[]'::jsonb)) with ordinality t(x, n) loop
    if coalesce(btrim(rec.x->>'servico'), '') = '' then continue; end if;
    select id into v_etapa from etapas where obra_id = p_obra and codigo = nullif(btrim(rec.x->>'etapa_codigo'), '');
    select id into v_id from plano_contratacao where obra_id = p_obra and lower(servico) = lower(btrim(rec.x->>'servico'));
    if v_id is null then
      insert into plano_contratacao (obra_id, ordem, grupo, servico, escopo, atividades, etapa_id, mobilizacao, desmobilizacao,
                                     cotar_ate, contratar_ate, status)
      values (p_obra, rec.n, nullif(rec.x->>'grupo', ''), btrim(rec.x->>'servico'), nullif(rec.x->>'escopo', ''), nullif(rec.x->>'atividades', ''),
              v_etapa, (rec.x->>'mobilizacao')::date, (rec.x->>'desmobilizacao')::date, (rec.x->>'cotar_ate')::date,
              (rec.x->>'contratar_ate')::date, coalesce(nullif(rec.x->>'status', ''), 'NAO_INICIADO'));
      c_ins := c_ins + 1;
    else
      update plano_contratacao set ordem = rec.n, grupo = nullif(rec.x->>'grupo', ''), escopo = nullif(rec.x->>'escopo', ''),
             atividades = nullif(rec.x->>'atividades', ''), etapa_id = v_etapa, mobilizacao = (rec.x->>'mobilizacao')::date,
             desmobilizacao = (rec.x->>'desmobilizacao')::date, cotar_ate = (rec.x->>'cotar_ate')::date,
             contratar_ate = (rec.x->>'contratar_ate')::date
       where id = v_id;
      c_upd := c_upd + 1;
    end if;
  end loop;

  return jsonb_build_object('etapas_incluidas', e_ins, 'etapas_atualizadas', e_upd,
                            'meses_incluidos', d_ins, 'meses_revisados', d_rev,
                            'contratacoes_incluidas', c_ins, 'contratacoes_atualizadas', c_upd);
end $$;

-- ---------- Copiar a estrutura de outra obra (sem datas: cada obra tem seu cronograma) ----------
create or replace function fn_copiar_estrutura(p_origem uuid, p_destino uuid, p_com_valores boolean default false) returns int
language plpgsql security definer set search_path = suprimentos, public as $$
declare n int; m int;
begin
  if not fn_tem_perfil(p_destino, array['ENGENHARIA']::perfil_usuario[]) or not fn_membro_obra(p_origem) then
    raise exception 'Somente a Engenharia da obra de destino copia a estrutura (e precisa ter acesso à obra de origem).' using errcode = 'insufficient_privilege';
  end if;
  if p_origem = p_destino then raise exception 'Escolha uma obra de origem diferente.'; end if;
  if exists (select 1 from etapas where obra_id = p_destino and codigo is not null) then
    raise exception 'Esta obra já tem estrutura com códigos. Para alterar, use a importação ou edite as etapas.';
  end if;
  insert into etapas (obra_id, codigo, nome, ordem, unidade, peso, valor_orcado, indireta)
  select p_destino, codigo, nome, ordem, unidade, peso, case when p_com_valores then valor_orcado else 0 end, indireta
    from etapas where obra_id = p_origem and codigo is not null and etapa_pai_id is null and not encerrada;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'A obra de origem não tem etapas com código para copiar.'; end if;
  insert into etapas (obra_id, codigo, nome, etapa_pai_id, ordem, unidade, peso, valor_orcado, indireta)
  select p_destino, s.codigo, s.nome, d.id, s.ordem, s.unidade, s.peso, case when p_com_valores then s.valor_orcado else 0 end, s.indireta
    from etapas s
    join etapas po on po.id = s.etapa_pai_id
    join etapas d on d.obra_id = p_destino and d.codigo = po.codigo
   where s.obra_id = p_origem and s.codigo is not null and not s.encerrada;
  get diagnostics m = row_count;
  return n + m;
end $$;

-- ---------- Segurança ----------
alter table desembolso_previsto enable row level security;
alter table plano_contratacao enable row level security;
alter table contrato_rateio enable row level security;

create policy sel on desembolso_previsto for select to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[]));
create policy plan on desembolso_previsto for all to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA','ADMINISTRATIVO']::perfil_usuario[]))
  with check (fn_tem_perfil(obra_id, array['ENGENHARIA','ADMINISTRATIVO']::perfil_usuario[]));
grant select, insert, update, delete on desembolso_previsto to authenticated;

create policy sel on plano_contratacao for select to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[]));
create policy plan on plano_contratacao for all to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA','SUPRIMENTOS']::perfil_usuario[]))
  with check (fn_tem_perfil(obra_id, array['ENGENHARIA','SUPRIMENTOS']::perfil_usuario[]));
grant select, insert, update, delete on plano_contratacao to authenticated;

create policy sel on contrato_rateio for select to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[]));
create policy plan on contrato_rateio for all to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA','SUPRIMENTOS']::perfil_usuario[]))
  with check (exists (select 1 from contratos c where c.id = contrato_id
                       and fn_tem_perfil(c.obra_id, array['ENGENHARIA','SUPRIMENTOS']::perfil_usuario[])));
grant select, insert (contrato_id, etapa_id, valor), update (valor), delete on contrato_rateio to authenticated;

grant insert (etapa_id), update (etapa_id) on medicoes to authenticated;
grant select on vw_plano_contratacao, vw_desembolso to authenticated;
revoke all on desembolso_previsto, plano_contratacao, contrato_rateio, vw_plano_contratacao, vw_desembolso from anon;

revoke all on function fn_importar_estrutura(uuid, jsonb) from public, anon;
revoke all on function fn_copiar_estrutura(uuid, uuid, boolean) from public, anon;
grant execute on function fn_importar_estrutura(uuid, jsonb) to authenticated;
grant execute on function fn_copiar_estrutura(uuid, uuid, boolean) to authenticated;
revoke all on function trg_etapa_hierarquia(), trg_etapa_encerra_subitens(), trg_desembolso_base(),
                      trg_contrato_rateio(), trg_medicao_etapa(), trg_toca_atualizado() from public, anon, authenticated;

-- Trilha de auditoria nas novas tabelas
create trigger auditoria after insert or update or delete on desembolso_previsto for each row execute function trg_auditoria();
create trigger auditoria after insert or update or delete on plano_contratacao for each row execute function trg_auditoria();
create trigger auditoria after insert or update or delete on contrato_rateio for each row execute function trg_auditoria();
