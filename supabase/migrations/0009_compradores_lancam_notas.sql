-- 0009: os compradores (perfil Suprimentos) também lançam notas e recibos, além do Financeiro.
-- Controle compensatório: a conciliação de 3 vias é automática e só a Diretoria libera nota divergente.
alter policy adm on suprimentos.documentos_fiscais
  using (suprimentos.fn_tem_perfil(obra_id, array['ADMINISTRATIVO','SUPRIMENTOS']::suprimentos.perfil_usuario[]))
  with check (suprimentos.fn_tem_perfil(obra_id, array['ADMINISTRATIVO','SUPRIMENTOS']::suprimentos.perfil_usuario[]));
alter policy adm on suprimentos.documento_itens
  using (exists (select 1 from suprimentos.documentos_fiscais d where d.id = documento_id
                  and suprimentos.fn_tem_perfil(d.obra_id, array['ADMINISTRATIVO','SUPRIMENTOS']::suprimentos.perfil_usuario[])))
  with check (exists (select 1 from suprimentos.documentos_fiscais d where d.id = documento_id
                  and suprimentos.fn_tem_perfil(d.obra_id, array['ADMINISTRATIVO','SUPRIMENTOS']::suprimentos.perfil_usuario[])));
alter policy adm on suprimentos.documento_parcelas
  using (exists (select 1 from suprimentos.documentos_fiscais d where d.id = documento_id
                  and suprimentos.fn_tem_perfil(d.obra_id, array['ADMINISTRATIVO','SUPRIMENTOS']::suprimentos.perfil_usuario[])))
  with check (exists (select 1 from suprimentos.documentos_fiscais d where d.id = documento_id
                  and suprimentos.fn_tem_perfil(d.obra_id, array['ADMINISTRATIVO','SUPRIMENTOS']::suprimentos.perfil_usuario[])));
