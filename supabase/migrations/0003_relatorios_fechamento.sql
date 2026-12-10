-- =====================================================================
-- Relatórios, pendências, alertas e fechamento
-- =====================================================================

set search_path = suprimentos, public;


create or replace function fn_dias_uteis(p_inicio date, p_fim date) returns int
language sql immutable set search_path = suprimentos, public
as $$
  select count(*)::int from generate_series(p_inicio + 1, p_fim, interval '1 day') d
   where extract(isodow from d) < 6
$$;

-- ---------- Custo por competência (base da taxa de administração) ----------
-- Notas: valor integral pela data de emissão; diferença entre total da nota e itens (ex.: frete)
-- rateada proporcionalmente entre os itens. Medições pela data de competência. Lançamentos diretos
-- pela data do documento.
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
       -- rateio em centavos; o arredondamento residual fica no maior item
       case when soma_itens = 0 then 0
            else round(valor * valor_total / soma_itens, 2)
                 + case when ordem = 1 then valor_total - sum(round(valor * valor_total / soma_itens, 2)) over (partition by documento_id) else 0 end
       end::numeric(14,2) as valor
  from itens_nota
union all
select 'MEDICAO', m.id, m.obra_id, date_trunc('month', m.data_competencia)::date, c.etapa_id, c.tipo_custo_id, c.fornecedor_id, m.valor
  from medicoes m join contratos c on c.id = m.contrato_id
 where m.status <> 'CANCELADA'
union all
select 'LANCAMENTO', l.id, l.obra_id, l.competencia, l.etapa_id, l.tipo_custo_id, l.fornecedor_id, l.valor
  from lancamentos_diretos l;

-- ---------- Taxa de administração por obra e competência ----------
create or replace view vw_taxa_administracao with (security_invoker = true) as
select c.obra_id, o.nome as obra, c.competencia,
       sum(c.valor)::numeric(14,2) as custo_competencia,
       o.taxa_adm_pct,
       round(sum(c.valor) * o.taxa_adm_pct, 2)::numeric(14,2) as taxa_a_faturar
  from vw_custo_competencia c join obras o on o.id = c.obra_id
 group by c.obra_id, o.nome, c.competencia, o.taxa_adm_pct;

-- ---------- Orçado x comprometido x realizado por etapa ----------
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
  select etapa_id, sum(fn_saldo_contrato(id)) as valor from contratos where status = 'VIGENTE' group by etapa_id
)
select e.obra_id, e.id as etapa_id, e.nome as etapa, e.ordem, e.indireta, e.encerrada,
       e.valor_orcado,
       coalesce(r.valor, 0)::numeric(14,2) as realizado,
       (coalesce(oa.valor, 0) + coalesce(ca.valor, 0))::numeric(14,2) as comprometido_a_realizar,
       (e.valor_orcado - coalesce(r.valor, 0) - coalesce(oa.valor, 0) - coalesce(ca.valor, 0))::numeric(14,2) as saldo,
       case when e.valor_orcado > 0
            then round((coalesce(r.valor, 0) + coalesce(oa.valor, 0) + coalesce(ca.valor, 0)) / e.valor_orcado, 4) end as consumo_pct
  from etapas e
  left join realizado r on r.etapa_id = e.id
  left join oc_aberto oa on oa.etapa_id = e.id
  left join contrato_aberto ca on ca.etapa_id = e.id;

-- ---------- Pendências (o que impede ou ameaça o fechamento) ----------
create or replace view vw_pendencias with (security_invoker = true) as
with p as (select * from parametros),
faturado as (
  select di.oc_item_id, sum(di.quantidade) as qtd
    from documento_itens di join documentos_fiscais df on df.id = di.documento_id
   where df.status_conciliacao <> 'DIVERGENTE'
   group by di.oc_item_id
),
recebido as (
  select oc_item_id, sum(qtd_recebida) as qtd, max(r.recebido_em) as ultimo
    from recebimento_itens ri join recebimentos r on r.id = ri.recebimento_id
   group by oc_item_id
)
-- 1. Material recebido sem nota
select o.obra_id, 'RECEBIDO_SEM_NOTA'::text as tipo, true as bloqueia_fechamento,
       date_trunc('month', rc.ultimo)::date as competencia,
       format('OC %s - %s: recebido %s, faturado %s', o.numero, i.descricao, rc.qtd, coalesce(f.qtd, 0)) as descricao,
       o.id as referencia_id, 'SUPRIMENTOS'::text as responsavel
  from oc_itens i join ordens_compra o on o.id = i.oc_id
  join recebido rc on rc.oc_item_id = i.id
  left join faturado f on f.oc_item_id = i.id
 where rc.qtd > coalesce(f.qtd, 0) and not o.pagamento_antecipado
union all
-- 2. Nota divergente ou não conciliada
select df.obra_id, case df.status_conciliacao when 'DIVERGENTE' then 'NOTA_DIVERGENTE' else 'NOTA_NAO_CONCILIADA' end, true,
       df.competencia, format('%s %s: %s', df.tipo, df.numero, coalesce(df.motivo_divergencia, 'aguardando conciliação')),
       df.id, 'ADMINISTRATIVO'
  from documentos_fiscais df
 where df.status_conciliacao in ('PENDENTE','DIVERGENTE')
union all
-- 3. Pagamento antecipado sem nota: alerta após N dias úteis
select o.obra_id, 'PAGO_SEM_NOTA', fn_dias_uteis(si.pago_em, current_date) >= p.dias_uteis_nf_antecipado,
       date_trunc('month', si.pago_em)::date,
       format('OC %s paga em %s sem nota completa (%s dias úteis)', o.numero, to_char(si.pago_em, 'DD/MM/YYYY'),
              fn_dias_uteis(si.pago_em, current_date)),
       o.id, 'SUPRIMENTOS'
  from solicitacao_itens si join ordens_compra o on o.id = si.oc_id cross join p
 where si.status = 'PAGO'
   and exists (select 1 from oc_itens i left join faturado f on f.oc_item_id = i.id
                where i.oc_id = o.id and coalesce(f.qtd, 0) < i.quantidade)
union all
-- 4. OC com entrega vencida
select o.obra_id, 'ENTREGA_ATRASADA', false, null::date,
       format('OC %s: entrega prevista para %s', o.numero, to_char(o.previsao_entrega, 'DD/MM/YYYY')),
       o.id, 'SUPRIMENTOS'
  from ordens_compra o
 where o.status in ('APROVADA','ENVIADA','RECEBIDA_PARCIAL') and o.previsao_entrega < current_date
union all
-- 5. Medição registrada e não conferida
select m.obra_id, 'MEDICAO_NAO_CONFERIDA', true, date_trunc('month', m.data_competencia)::date,
       format('Contrato %s: medição de %s a conferir', c.numero, m.valor), m.id, 'SUPRIMENTOS'
  from medicoes m join contratos c on c.id = m.contrato_id
 where m.status = 'REGISTRADA'
union all
-- 6. Pagamento do cliente vencido
select sp.obra_id, 'PAGAMENTO_CLIENTE_VENCIDO', false, null::date,
       format('Solicitação %s: %s vencido em %s', sp.numero, si.valor, to_char(si.vencimento, 'DD/MM/YYYY')),
       si.id, 'ADMINISTRATIVO'
  from solicitacao_itens si join solicitacoes_pagamento sp on sp.id = si.solicitacao_id
 where si.status in ('A_ENVIAR','ENVIADO') and si.vencimento < current_date
union all
-- 7. Documento sem anexo
select df.obra_id, 'DOCUMENTO_SEM_ANEXO', true, df.competencia,
       format('%s %s sem arquivo anexado', df.tipo, coalesce(df.numero, '')), df.id, 'ADMINISTRATIVO'
  from documentos_fiscais df
 where df.tipo <> 'SEM_DOCUMENTO'
   and not exists (select 1 from anexos a where a.entidade = 'documento' and a.entidade_id = df.id);

-- ---------- Alerta de fracionamento de OC ----------
create or replace view vw_alerta_fracionamento with (security_invoker = true) as
select a.obra_id, a.fornecedor_id, a.numero as oc_a, b.numero as oc_b,
       a.valor_total + b.valor_total as soma, fn_alcada_obra(a.obra_id) as alcada,
       a.emitida_em as emitida_a, b.emitida_em as emitida_b
  from ordens_compra a
  join ordens_compra b on b.obra_id = a.obra_id and b.fornecedor_id = a.fornecedor_id and b.id <> a.id
                      and b.emitida_em >= a.emitida_em
                      and b.emitida_em <= a.emitida_em + make_interval(days => (select janela_fracionamento_dias from parametros))
                      and (b.emitida_em > a.emitida_em or b.id > a.id)
 where a.status not in ('RASCUNHO','CANCELADA') and b.status not in ('RASCUNHO','CANCELADA')
   and a.valor_total <= fn_alcada_obra(a.obra_id) and b.valor_total <= fn_alcada_obra(a.obra_id)
   and a.valor_total + b.valor_total > fn_alcada_obra(a.obra_id);

-- ---------- Fechamento e reabertura ----------
create or replace function fn_fechar_periodo(p_obra uuid, p_competencia date) returns void
language plpgsql security definer set search_path = suprimentos, public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_qtd int;
begin
  if not fn_tem_perfil(p_obra, array['ADMINISTRATIVO']::perfil_usuario[]) then
    raise exception 'Somente o Administrativo fecha o período.' using errcode = 'insufficient_privilege';
  end if;
  select count(*) into v_qtd from vw_pendencias
   where obra_id = p_obra and bloqueia_fechamento and (competencia is null or competencia <= v_comp);
  if v_qtd > 0 then
    raise exception 'Existem % pendências que impedem o fechamento. Consulte a lista de pendências.', v_qtd;
  end if;
  insert into periodos_fechamento (obra_id, competencia, status, fechado_por, fechado_em)
  values (p_obra, v_comp, 'FECHADO', auth.uid(), now())
  on conflict (obra_id, competencia)
  do update set status = 'FECHADO', fechado_por = auth.uid(), fechado_em = now();
end $$;

create or replace function fn_reabrir_periodo(p_obra uuid, p_competencia date, p_motivo text) returns void
language plpgsql security definer set search_path = suprimentos, public as $$
begin
  if not fn_tem_perfil(p_obra, array['DIRETORIA']::perfil_usuario[]) then
    raise exception 'Somente a Diretoria reabre o período.' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(btrim(p_motivo),'') = '' then raise exception 'Informe o motivo da reabertura.'; end if;
  update periodos_fechamento
     set status = 'ABERTO', reaberto_por = auth.uid(), reaberto_em = now(), motivo_reabertura = p_motivo
   where obra_id = p_obra and competencia = date_trunc('month', p_competencia)::date and status = 'FECHADO';
  if not found then raise exception 'Período não está fechado.'; end if;
end $$;
