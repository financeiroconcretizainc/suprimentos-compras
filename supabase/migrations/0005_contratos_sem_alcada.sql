-- =====================================================================
-- 0005 - Contratos e aditivos sem alçada (decisão da gestão em 10/12/2026)
-- Suprimentos ativa o contrato e aprova aditivos diretamente.
-- O controle passa a ser o saldo do contrato: medição acima do saldo
-- continua bloqueada (trg_medicao_saldo).
-- =====================================================================
set search_path = suprimentos, public;

create or replace function fn_ativar_contrato(p_contrato uuid) returns status_contrato
language plpgsql security definer set search_path = suprimentos, public as $$
declare c contratos;
begin
  select * into c from contratos where id = p_contrato for update;
  if not found then raise exception 'Contrato não encontrado.'; end if;
  if c.status not in ('RASCUNHO','AGUARDANDO_APROVACAO') then raise exception 'Contrato já ativado.'; end if;
  if not fn_tem_perfil(c.obra_id, array['SUPRIMENTOS','DIRETORIA']::perfil_usuario[]) then
    raise exception 'Somente Suprimentos ativa contratos.' using errcode = 'insufficient_privilege';
  end if;
  update contratos
     set status = 'VIGENTE', criado_por = coalesce(criado_por, auth.uid()),
         aprovado_por = auth.uid(), aprovado_em = now()
   where id = p_contrato;
  return 'VIGENTE';
end $$;

create or replace function fn_aprovar_aditivo(p_aditivo uuid) returns void
language plpgsql security definer set search_path = suprimentos, public as $$
declare v_obra uuid;
begin
  select c.obra_id into v_obra from contrato_aditivos a join contratos c on c.id = a.contrato_id where a.id = p_aditivo;
  if v_obra is null then raise exception 'Aditivo não encontrado.'; end if;
  if not fn_tem_perfil(v_obra, array['SUPRIMENTOS','DIRETORIA']::perfil_usuario[]) then
    raise exception 'Somente Suprimentos registra aditivos.' using errcode = 'insufficient_privilege';
  end if;
  update contrato_aditivos set aprovado_por = auth.uid(), aprovado_em = now() where id = p_aditivo and aprovado_em is null;
end $$;

revoke execute on function fn_ativar_contrato(uuid), fn_aprovar_aditivo(uuid) from public, anon;
grant execute on function fn_ativar_contrato(uuid), fn_aprovar_aditivo(uuid) to authenticated;
