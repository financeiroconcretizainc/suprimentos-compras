-- Usuários fictícios para o ambiente local de testes (não aplicar no Supabase).
-- Senha de todos no gateway local: teste123
insert into auth.users (id, email) values
 ('99999999-9999-9999-9999-999999999999', 'admin@teste.local'),
 ('11111111-1111-1111-1111-111111111111', 'eng@teste.local'),
 ('22222222-2222-2222-2222-222222222222', 'sup@teste.local'),
 ('33333333-3333-3333-3333-333333333333', 'campo@teste.local'),
 ('44444444-4444-4444-4444-444444444444', 'adm@teste.local'),
 ('55555555-5555-5555-5555-555555555555', 'dir@teste.local')
on conflict do nothing;
insert into suprimentos.usuarios (id, nome, email, is_admin) values
 ('99999999-9999-9999-9999-999999999999', 'Admin Teste', 'admin@teste.local', true)
on conflict do nothing;
