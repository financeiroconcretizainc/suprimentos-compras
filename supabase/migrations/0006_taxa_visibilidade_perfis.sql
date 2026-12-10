-- 0006: relatório de taxa de administração visível apenas para
-- Diretoria, Administrativo (Financeiro), Engenharia e Suprimentos (gestor).
-- Perfil CAMPO não vê. Admin vê tudo (fn_tem_perfil já considera fn_eh_admin).
create or replace view suprimentos.vw_taxa_administracao
with (security_invoker = true) as
select c.obra_id,
       o.nome as obra,
       c.competencia,
       sum(c.valor)::numeric(14,2) as custo_competencia,
       o.taxa_adm_pct,
       round(sum(c.valor) * o.taxa_adm_pct, 2)::numeric(14,2) as taxa_a_faturar
  from suprimentos.vw_custo_competencia c
  join suprimentos.obras o on o.id = c.obra_id
 where suprimentos.fn_tem_perfil(c.obra_id,
         array['DIRETORIA','ADMINISTRATIVO','ENGENHARIA','SUPRIMENTOS']::suprimentos.perfil_usuario[])
 group by c.obra_id, o.nome, c.competencia, o.taxa_adm_pct;
