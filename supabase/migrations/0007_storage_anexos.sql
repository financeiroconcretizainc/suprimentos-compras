-- 0007: armazenamento de anexos (Supabase Storage)
-- Bucket privado "suprimentos-anexos". Caminho obrigatório: <obra_id>/<entidade>/<arquivo>
-- Só membros da obra (ou admin) leem e enviam. Ninguém altera nem apaga pelo app:
-- o anexo é evidência da compra (canhoto, nota, foto do material, comprovante).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('suprimentos-anexos', 'suprimentos-anexos', false, 15728640,
        array['application/pdf','image/jpeg','image/png','image/webp','image/heic','image/heif',
              'text/xml','application/xml'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Obra a partir do caminho do arquivo, sem erro quando a pasta não é um uuid
create or replace function suprimentos.fn_obra_do_caminho(p_nome text) returns uuid
language plpgsql immutable set search_path = suprimentos, public as $$
declare v text := split_part(p_nome, '/', 1);
begin
  if v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return v::uuid; end if;
  return null;
end $$;

create or replace function suprimentos.fn_pode_anexo(p_nome text) returns boolean
language sql stable security definer set search_path = suprimentos, public as $$
  select suprimentos.fn_obra_do_caminho(p_nome) is not null
     and suprimentos.fn_membro_obra(suprimentos.fn_obra_do_caminho(p_nome))
     and exists (select 1 from usuarios where id = auth.uid() and ativo)
$$;
revoke all on function suprimentos.fn_pode_anexo(text) from public, anon;
grant execute on function suprimentos.fn_pode_anexo(text) to authenticated;
grant execute on function suprimentos.fn_obra_do_caminho(text) to authenticated;

drop policy if exists suprimentos_anexos_select on storage.objects;
drop policy if exists suprimentos_anexos_insert on storage.objects;
create policy suprimentos_anexos_select on storage.objects for select to authenticated
  using (bucket_id = 'suprimentos-anexos' and suprimentos.fn_pode_anexo(name));
create policy suprimentos_anexos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'suprimentos-anexos' and suprimentos.fn_pode_anexo(name));

-- O registro do anexo tem que apontar para a pasta da própria obra (exceto links externos)
alter table suprimentos.anexos drop constraint if exists anexos_caminho_da_obra;
alter table suprimentos.anexos add constraint anexos_caminho_da_obra
  check (tipo = 'link_externo' or storage_path like obra_id::text || '/%');
