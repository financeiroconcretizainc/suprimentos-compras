-- Depois da carga da obra: perfis e etapas abertas para teste
insert into suprimentos.usuarios (id, nome, email) values
 ('11111111-1111-1111-1111-111111111111', 'Eng Teste', 'eng@teste.local'),
 ('22222222-2222-2222-2222-222222222222', 'Sup Teste', 'sup@teste.local'),
 ('33333333-3333-3333-3333-333333333333', 'Campo Teste', 'campo@teste.local'),
 ('44444444-4444-4444-4444-444444444444', 'Adm Teste', 'adm@teste.local'),
 ('55555555-5555-5555-5555-555555555555', 'Dir Teste', 'dir@teste.local')
on conflict do nothing;
insert into suprimentos.usuario_obra (usuario_id, obra_id, perfil)
select u, o.id, p::suprimentos.perfil_usuario from suprimentos.obras o,
 (values ('11111111-1111-1111-1111-111111111111'::uuid,'ENGENHARIA'),('22222222-2222-2222-2222-222222222222'::uuid,'SUPRIMENTOS'),
         ('33333333-3333-3333-3333-333333333333'::uuid,'CAMPO'),('44444444-4444-4444-4444-444444444444'::uuid,'ADMINISTRATIVO'),
         ('55555555-5555-5555-5555-555555555555'::uuid,'DIRETORIA')) v(u,p)
on conflict do nothing;
insert into suprimentos.etapas (obra_id, nome, ordem, valor_orcado)
select o.id, e.nome, e.ordem, e.valor from suprimentos.obras o,
 (values ('FUNDAÇÃO',1,80000),('ESTRUTURA',2,150000),('ALVENARIA',3,60000)) e(nome,ordem,valor);
