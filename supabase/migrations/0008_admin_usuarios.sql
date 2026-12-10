-- 0008: o administrador inclui pela tela uma pessoa que já tem login no Supabase em uma obra.
create or replace function suprimentos.fn_admin_vincular_usuario(p_email text, p_nome text, p_obra uuid, p_perfil suprimentos.perfil_usuario)
returns void language plpgsql security definer set search_path = suprimentos, public as $$
declare v_id uuid;
begin
  if not fn_eh_admin() then raise exception 'Somente o administrador inclui usuários.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(btrim(p_nome), '') = '' then raise exception 'Informe o nome.'; end if;
  select id into v_id from auth.users where lower(email) = lower(btrim(p_email));
  if v_id is null then
    raise exception 'Não existe login com o e-mail %. Envie primeiro o convite pelo painel do Supabase (Authentication → Users → Invite user).', p_email;
  end if;
  if not exists (select 1 from obras where id = p_obra) then raise exception 'Obra não encontrada.'; end if;
  insert into usuarios (id, nome, email, ativo) values (v_id, btrim(p_nome), lower(btrim(p_email)), true)
  on conflict (id) do update set ativo = true, nome = coalesce(nullif(usuarios.nome, ''), excluded.nome);
  insert into usuario_obra (usuario_id, obra_id, perfil) values (v_id, p_obra, p_perfil) on conflict do nothing;
end $$;
revoke all on function suprimentos.fn_admin_vincular_usuario(text, text, uuid, suprimentos.perfil_usuario) from public, anon;
grant execute on function suprimentos.fn_admin_vincular_usuario(text, text, uuid, suprimentos.perfil_usuario) to authenticated;
