-- =====================================================================
-- Segurança: cada usuário vê apenas as obras em que atua, conforme o perfil.
-- Mudanças de status, aprovações e liberações só acontecem pelas funções
-- (colunas sensíveis não têm permissão de escrita direta).
-- =====================================================================

set search_path = suprimentos, public;


create or replace function fn_perfil_em_alguma_obra(p_perfis perfil_usuario[]) returns boolean
language sql stable security definer set search_path = suprimentos, public as $$
  select fn_eh_admin() or exists (select 1 from usuario_obra where usuario_id = auth.uid() and perfil = any(p_perfis))
$$;

-- Função auxiliar: o Campo não lê ordens_compra, então a checagem roda com privilégio do dono
create or replace function fn_pode_receber(p_oc uuid) returns boolean
language sql stable security definer set search_path = suprimentos, public as $$
  select exists (select 1 from ordens_compra o where o.id = p_oc
                  and fn_tem_perfil(o.obra_id, array['CAMPO','ENGENHARIA']::perfil_usuario[])
                  and o.emitida_por is distinct from auth.uid())
$$;
create or replace function fn_obra_da_oc(p_oc uuid) returns uuid
language sql stable security definer set search_path = suprimentos, public as $$ select obra_id from ordens_compra where id = p_oc $$;


-- Funções complementares de fluxo
create or replace function fn_status_requisicao_suprimentos(p_req uuid, p_status status_requisicao) returns void
language plpgsql security definer set search_path = suprimentos, public as $$
declare r requisicoes;
begin
  select * into r from requisicoes where id = p_req for update;
  if not fn_tem_perfil(r.obra_id, array['SUPRIMENTOS']::perfil_usuario[]) then
    raise exception 'Somente Suprimentos.' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('EM_COTACAO','ATENDIDA','CANCELADA') or r.status not in ('APROVADA','EM_COTACAO') then
    raise exception 'Mudança de status inválida.';
  end if;
  update requisicoes set status = p_status where id = p_req;
end $$;

create or replace function fn_enviar_oc(p_oc uuid) returns void
language plpgsql security definer set search_path = suprimentos, public as $$
declare o ordens_compra;
begin
  select * into o from ordens_compra where id = p_oc for update;
  if not fn_tem_perfil(o.obra_id, array['SUPRIMENTOS']::perfil_usuario[]) then
    raise exception 'Somente Suprimentos.' using errcode = 'insufficient_privilege';
  end if;
  if o.status <> 'APROVADA' then raise exception 'Só OC aprovada pode ser enviada ao fornecedor.'; end if;
  update ordens_compra set status = 'ENVIADA' where id = p_oc;
end $$;

create or replace function fn_cancelar_oc(p_oc uuid, p_motivo text) returns void
language plpgsql security definer set search_path = suprimentos, public as $$
declare o ordens_compra;
begin
  select * into o from ordens_compra where id = p_oc for update;
  if not fn_tem_perfil(o.obra_id, array['SUPRIMENTOS','DIRETORIA']::perfil_usuario[]) then
    raise exception 'Sem permissão.' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from recebimento_itens ri join oc_itens i on i.id = ri.oc_item_id where i.oc_id = p_oc)
     or exists (select 1 from documento_itens di join oc_itens i on i.id = di.oc_item_id where i.oc_id = p_oc) then
    raise exception 'OC com recebimento ou nota não pode ser cancelada.';
  end if;
  if coalesce(btrim(p_motivo),'') = '' then raise exception 'Informe o motivo.'; end if;
  update ordens_compra set status = 'CANCELADA', observacao = concat_ws(' | ', observacao, 'Cancelada: ' || p_motivo) where id = p_oc;
end $$;

create or replace function fn_conferir_medicao(p_medicao uuid) returns void
language plpgsql security definer set search_path = suprimentos, public as $$
declare m medicoes;
begin
  select * into m from medicoes where id = p_medicao for update;
  if not fn_tem_perfil(m.obra_id, array['SUPRIMENTOS']::perfil_usuario[]) then
    raise exception 'Somente Suprimentos confere medições.' using errcode = 'insufficient_privilege';
  end if;
  if m.status <> 'REGISTRADA' then raise exception 'Medição já conferida ou cancelada.'; end if;
  update medicoes set status = 'CONFERIDA', conferido_por = auth.uid(), conferido_em = now() where id = p_medicao;
end $$;

create or replace function fn_aprovar_aditivo(p_aditivo uuid) returns void
language plpgsql security definer set search_path = suprimentos, public as $$
declare v_obra uuid;
begin
  select c.obra_id into v_obra from contrato_aditivos a join contratos c on c.id = a.contrato_id where a.id = p_aditivo;
  if not fn_tem_perfil(v_obra, array['DIRETORIA']::perfil_usuario[]) then
    raise exception 'Somente a Diretoria aprova aditivos.' using errcode = 'insufficient_privilege';
  end if;
  update contrato_aditivos set aprovado_por = auth.uid(), aprovado_em = now() where id = p_aditivo and aprovado_em is null;
end $$;

-- Itens da OC para o recebimento em campo, sem preços
create or replace function fn_itens_para_receber(p_oc uuid)
returns table (oc_item_id uuid, descricao text, unidade text, quantidade numeric, ja_recebido numeric)
language sql stable security definer set search_path = suprimentos, public as $$
  select i.id, i.descricao, i.unidade, i.quantidade,
         coalesce((select sum(qtd_recebida) from recebimento_itens ri where ri.oc_item_id = i.id), 0)
    from oc_itens i join ordens_compra o on o.id = i.oc_id
   where i.oc_id = p_oc and fn_tem_perfil(o.obra_id, array['CAMPO','ENGENHARIA']::perfil_usuario[])
$$;

-- OCs a receber na obra, sem valores
create or replace function fn_ocs_a_receber(p_obra uuid)
returns table (oc_id uuid, numero bigint, fornecedor text, previsao_entrega date, status status_oc)
language sql stable security definer set search_path = suprimentos, public as $$
  select o.id, o.numero, coalesce(f.nome_fantasia, f.razao_social), o.previsao_entrega, o.status
    from ordens_compra o join fornecedores f on f.id = o.fornecedor_id
   where o.obra_id = p_obra and o.status in ('APROVADA','ENVIADA','RECEBIDA_PARCIAL')
     and fn_tem_perfil(p_obra, array['CAMPO','ENGENHARIA']::perfil_usuario[])
   order by o.previsao_entrega nulls last
$$;

-- ---------- Liga RLS em todas as tabelas ----------
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'suprimentos' loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- Privilégios base: leitura e escrita controladas pelas políticas e por coluna
grant usage on schema suprimentos to authenticated, service_role;
grant all on all tables in schema suprimentos to service_role;
grant all on all sequences in schema suprimentos to service_role;
grant select on all tables in schema suprimentos to authenticated;
grant usage on all sequences in schema suprimentos to authenticated;
revoke all on all tables in schema suprimentos from anon;

-- Cadastros
create policy sel on parametros for select to authenticated using (true);
create policy upd on parametros for update to authenticated using (fn_eh_admin()) with check (fn_eh_admin());
grant update on parametros to authenticated;

create policy sel on usuarios for select to authenticated using (true);
create policy adm on usuarios for all to authenticated using (fn_eh_admin()) with check (fn_eh_admin());
grant insert, update on usuarios to authenticated;

create policy sel on usuario_obra for select to authenticated using (usuario_id = auth.uid() or fn_eh_admin());
create policy adm on usuario_obra for all to authenticated using (fn_eh_admin()) with check (fn_eh_admin());
grant insert, update, delete on usuario_obra to authenticated;

create policy sel on clientes for select to authenticated
  using (fn_eh_admin() or exists (select 1 from obras o where o.cliente_id = clientes.id and fn_membro_obra(o.id)));
create policy adm on clientes for all to authenticated using (fn_eh_admin()) with check (fn_eh_admin());
grant insert, update on clientes to authenticated;

create policy sel on obras for select to authenticated using (fn_membro_obra(id));
create policy adm on obras for all to authenticated using (fn_eh_admin()) with check (fn_eh_admin());
grant insert, update on obras to authenticated;

create policy sel on etapas for select to authenticated using (fn_membro_obra(obra_id));
create policy eng on etapas for all to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA']::perfil_usuario[]))
  with check (fn_tem_perfil(obra_id, array['ENGENHARIA']::perfil_usuario[]));
grant insert, update, delete on etapas to authenticated;

create policy sel on tipos_custo for select to authenticated using (true);
create policy adm on tipos_custo for all to authenticated using (fn_eh_admin()) with check (fn_eh_admin());
grant insert, update on tipos_custo to authenticated;

create policy sel on fornecedores for select to authenticated using (true);
create policy sup on fornecedores for all to authenticated
  using (fn_perfil_em_alguma_obra(array['SUPRIMENTOS']::perfil_usuario[]))
  with check (fn_perfil_em_alguma_obra(array['SUPRIMENTOS']::perfil_usuario[]));
grant insert, update on fornecedores to authenticated;

create policy sel on insumos for select to authenticated using (true);
create policy sup on insumos for all to authenticated
  using (fn_perfil_em_alguma_obra(array['SUPRIMENTOS']::perfil_usuario[]))
  with check (fn_perfil_em_alguma_obra(array['SUPRIMENTOS']::perfil_usuario[]));
grant insert, update on insumos to authenticated;

-- Requisição: Campo e Engenharia abrem; status só pelas funções
create policy sel on requisicoes for select to authenticated using (fn_membro_obra(obra_id));
create policy ins on requisicoes for insert to authenticated
  with check (solicitante_id = auth.uid() and status = 'RASCUNHO'
              and fn_tem_perfil(obra_id, array['CAMPO','ENGENHARIA']::perfil_usuario[]));
create policy upd on requisicoes for update to authenticated
  using ((solicitante_id = auth.uid() and status in ('RASCUNHO','DEVOLVIDA'))
         or fn_tem_perfil(obra_id, array['ENGENHARIA']::perfil_usuario[]))
  with check (fn_membro_obra(obra_id));
grant insert (id, obra_id, solicitante_id, etapa_padrao_id, data_necessidade, urgente, motivo_urgencia, observacao, status)
  on requisicoes to authenticated;
grant update (etapa_padrao_id, data_necessidade, urgente, motivo_urgencia, observacao) on requisicoes to authenticated;

create policy sel on requisicao_itens for select to authenticated using (fn_membro_obra(obra_id));
create policy esc on requisicao_itens for all to authenticated
  using (exists (select 1 from requisicoes r where r.id = requisicao_id
                  and ((r.solicitante_id = auth.uid() and r.status in ('RASCUNHO','DEVOLVIDA'))
                       or (r.status = 'ENVIADA' and fn_tem_perfil(r.obra_id, array['ENGENHARIA']::perfil_usuario[])))))
  with check (exists (select 1 from requisicoes r where r.id = requisicao_id
                  and ((r.solicitante_id = auth.uid() and r.status in ('RASCUNHO','DEVOLVIDA'))
                       or (r.status = 'ENVIADA' and fn_tem_perfil(r.obra_id, array['ENGENHARIA']::perfil_usuario[])))));
grant insert (id, requisicao_id, insumo_id, descricao, unidade, quantidade, etapa_id, justificativa_etapa),
      update (insumo_id, descricao, unidade, quantidade, etapa_id, justificativa_etapa), delete
  on requisicao_itens to authenticated;

-- Preços: Campo não lê cotações, OCs, notas, contratos nem solicitações
create policy sel on cotacoes for select to authenticated
  using (exists (select 1 from requisicoes r where r.id = requisicao_id
                  and fn_tem_perfil(r.obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[])));
create policy sup on cotacoes for all to authenticated
  using (exists (select 1 from requisicoes r where r.id = requisicao_id and fn_tem_perfil(r.obra_id, array['SUPRIMENTOS']::perfil_usuario[])))
  with check (exists (select 1 from requisicoes r where r.id = requisicao_id and fn_tem_perfil(r.obra_id, array['SUPRIMENTOS']::perfil_usuario[])));
grant insert, update, delete on cotacoes to authenticated;

create policy sel on cotacao_itens for select to authenticated
  using (exists (select 1 from cotacoes c join requisicoes r on r.id = c.requisicao_id where c.id = cotacao_id
                  and fn_tem_perfil(r.obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[])));
create policy sup on cotacao_itens for all to authenticated
  using (exists (select 1 from cotacoes c join requisicoes r on r.id = c.requisicao_id where c.id = cotacao_id
                  and fn_tem_perfil(r.obra_id, array['SUPRIMENTOS']::perfil_usuario[])))
  with check (exists (select 1 from cotacoes c join requisicoes r on r.id = c.requisicao_id where c.id = cotacao_id
                  and fn_tem_perfil(r.obra_id, array['SUPRIMENTOS']::perfil_usuario[])));
grant insert, update, delete on cotacao_itens to authenticated;

create policy sel on ordens_compra for select to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[]));
create policy sup on ordens_compra for insert to authenticated
  with check (status = 'RASCUNHO' and fn_tem_perfil(obra_id, array['SUPRIMENTOS']::perfil_usuario[]));
create policy supu on ordens_compra for update to authenticated
  using (fn_tem_perfil(obra_id, array['SUPRIMENTOS']::perfil_usuario[]))
  with check (fn_tem_perfil(obra_id, array['SUPRIMENTOS']::perfil_usuario[]));
grant insert (id, obra_id, fornecedor_id, requisicao_id, cotacao_id, numero_orcamento, frete, forma_pagamento,
              condicao_pagamento, pagamento_antecipado, previsao_entrega, observacao),
      update (numero_orcamento, frete, forma_pagamento, condicao_pagamento, pagamento_antecipado, previsao_entrega, observacao)
  on ordens_compra to authenticated;

create policy sel on oc_itens for select to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[]));
create policy sup on oc_itens for all to authenticated
  using (exists (select 1 from ordens_compra o where o.id = oc_id and fn_tem_perfil(o.obra_id, array['SUPRIMENTOS']::perfil_usuario[])))
  with check (exists (select 1 from ordens_compra o where o.id = oc_id and fn_tem_perfil(o.obra_id, array['SUPRIMENTOS']::perfil_usuario[])));
grant insert (id, oc_id, requisicao_item_id, insumo_id, descricao, unidade, quantidade, preco_unitario, desconto, etapa_id, tipo_custo_id, contrato_id),
      update (insumo_id, descricao, unidade, quantidade, preco_unitario, desconto, etapa_id, tipo_custo_id, contrato_id), delete
  on oc_itens to authenticated;

-- Recebimento: Campo e Engenharia; quem compra não recebe
create policy sel on recebimentos for select to authenticated
  using (fn_membro_obra(fn_obra_da_oc(oc_id)));
create policy ins on recebimentos for insert to authenticated
  with check (recebido_por = auth.uid() and fn_pode_receber(oc_id));
grant insert on recebimentos to authenticated;

create policy sel on recebimento_itens for select to authenticated
  using (exists (select 1 from recebimentos r where r.id = recebimento_id and fn_membro_obra(fn_obra_da_oc(r.oc_id))));
create policy ins on recebimento_itens for insert to authenticated
  with check (exists (select 1 from recebimentos r where r.id = recebimento_id and r.recebido_por = auth.uid()));
grant insert on recebimento_itens to authenticated;

-- Notas: Administrativo lança; conciliação e liberação só pelas funções
create policy sel on documentos_fiscais for select to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[]));
create policy adm on documentos_fiscais for all to authenticated
  using (fn_tem_perfil(obra_id, array['ADMINISTRATIVO']::perfil_usuario[]))
  with check (fn_tem_perfil(obra_id, array['ADMINISTRATIVO']::perfil_usuario[]));
grant insert (id, obra_id, fornecedor_id, tipo, numero, serie, chave_acesso, data_emissao, destinatario_doc, valor_total,
              origem, omie_id, medicao_id, lancado_por),
      update (fornecedor_id, tipo, numero, serie, chave_acesso, data_emissao, destinatario_doc, valor_total, medicao_id),
      delete
  on documentos_fiscais to authenticated;

create policy sel on documento_itens for select to authenticated
  using (exists (select 1 from documentos_fiscais d where d.id = documento_id
                  and fn_tem_perfil(d.obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[])));
create policy adm on documento_itens for all to authenticated
  using (exists (select 1 from documentos_fiscais d where d.id = documento_id and fn_tem_perfil(d.obra_id, array['ADMINISTRATIVO']::perfil_usuario[])))
  with check (exists (select 1 from documentos_fiscais d where d.id = documento_id and fn_tem_perfil(d.obra_id, array['ADMINISTRATIVO']::perfil_usuario[])));
grant insert, update, delete on documento_itens to authenticated;

create policy sel on documento_parcelas for select to authenticated
  using (exists (select 1 from documentos_fiscais d where d.id = documento_id
                  and fn_tem_perfil(d.obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[])));
create policy adm on documento_parcelas for all to authenticated
  using (exists (select 1 from documentos_fiscais d where d.id = documento_id and fn_tem_perfil(d.obra_id, array['ADMINISTRATIVO']::perfil_usuario[])))
  with check (exists (select 1 from documentos_fiscais d where d.id = documento_id and fn_tem_perfil(d.obra_id, array['ADMINISTRATIVO']::perfil_usuario[])));
grant insert, update, delete on documento_parcelas to authenticated;

-- Contratos: Suprimentos contrata; aprovação pelas funções
create policy sel on contratos for select to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[]));
create policy sup on contratos for all to authenticated
  using (status = 'RASCUNHO' and fn_tem_perfil(obra_id, array['SUPRIMENTOS']::perfil_usuario[]))
  with check (status = 'RASCUNHO' and fn_tem_perfil(obra_id, array['SUPRIMENTOS']::perfil_usuario[]));
grant insert (id, obra_id, fornecedor_id, etapa_id, tipo_custo_id, tipo, escopo, unidade_medicao, preco_unitario, valor_total,
              retencao_pct, data_inicio, data_fim, criado_por),
      update (fornecedor_id, etapa_id, tipo_custo_id, tipo, escopo, unidade_medicao, preco_unitario, valor_total,
              retencao_pct, data_inicio, data_fim)
  on contratos to authenticated;

create policy sel on contrato_aditivos for select to authenticated
  using (exists (select 1 from contratos c where c.id = contrato_id
                  and fn_tem_perfil(c.obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[])));
create policy sup on contrato_aditivos for insert to authenticated
  with check (exists (select 1 from contratos c where c.id = contrato_id and fn_tem_perfil(c.obra_id, array['SUPRIMENTOS']::perfil_usuario[])));
grant insert (id, contrato_id, valor, motivo) on contrato_aditivos to authenticated;

-- Medições: Engenharia registra; Suprimentos confere pela função
create policy sel on medicoes for select to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[]));
create policy eng on medicoes for insert to authenticated
  with check (registrado_por = auth.uid() and status = 'REGISTRADA'
              and exists (select 1 from contratos c where c.id = contrato_id and fn_tem_perfil(c.obra_id, array['ENGENHARIA']::perfil_usuario[])));
create policy engu on medicoes for update to authenticated
  using (status = 'REGISTRADA' and fn_tem_perfil(obra_id, array['ENGENHARIA']::perfil_usuario[]))
  with check (status = 'REGISTRADA' and fn_tem_perfil(obra_id, array['ENGENHARIA']::perfil_usuario[]));
grant insert (id, contrato_id, periodo_inicio, periodo_fim, quantidade, valor, retencao, data_competencia, registrado_por, status, observacao),
      update (periodo_inicio, periodo_fim, quantidade, valor, retencao, data_competencia, observacao)
  on medicoes to authenticated;

-- Lançamentos diretos: Administrativo
create policy sel on lancamentos_diretos for select to authenticated
  using (fn_tem_perfil(obra_id, array['ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[]));
create policy adm on lancamentos_diretos for all to authenticated
  using (fn_tem_perfil(obra_id, array['ADMINISTRATIVO']::perfil_usuario[]))
  with check (fn_tem_perfil(obra_id, array['ADMINISTRATIVO']::perfil_usuario[]));
grant insert (id, obra_id, etapa_id, tipo_custo_id, fornecedor_id, descricao, valor, data_documento, documento_id, recorrente,
              vencimento, lancado_por, justificativa_etapa),
      update (etapa_id, tipo_custo_id, fornecedor_id, descricao, valor, data_documento, documento_id, recorrente, vencimento, justificativa_etapa),
      delete
  on lancamentos_diretos to authenticated;

-- Solicitações de pagamento: Administrativo
create policy sel on solicitacoes_pagamento for select to authenticated
  using (fn_tem_perfil(obra_id, array['SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[]));
create policy adm on solicitacoes_pagamento for all to authenticated
  using (fn_tem_perfil(obra_id, array['ADMINISTRATIVO']::perfil_usuario[]))
  with check (fn_tem_perfil(obra_id, array['ADMINISTRATIVO']::perfil_usuario[]));
grant insert, update, delete on solicitacoes_pagamento to authenticated;

create policy sel on solicitacao_itens for select to authenticated
  using (exists (select 1 from solicitacoes_pagamento s where s.id = solicitacao_id
                  and fn_tem_perfil(s.obra_id, array['SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA']::perfil_usuario[])));
create policy adm on solicitacao_itens for all to authenticated
  using (exists (select 1 from solicitacoes_pagamento s where s.id = solicitacao_id and fn_tem_perfil(s.obra_id, array['ADMINISTRATIVO']::perfil_usuario[])))
  with check (exists (select 1 from solicitacoes_pagamento s where s.id = solicitacao_id and fn_tem_perfil(s.obra_id, array['ADMINISTRATIVO']::perfil_usuario[])));
grant insert, update, delete on solicitacao_itens to authenticated;

-- Anexos: qualquer membro da obra envia; todos da obra leem
create policy sel on anexos for select to authenticated using (fn_membro_obra(obra_id));
create policy ins on anexos for insert to authenticated with check (enviado_por = auth.uid() and fn_membro_obra(obra_id));
grant insert on anexos to authenticated;

-- Fechamento: leitura para a obra; escrita só pelas funções
create policy sel on periodos_fechamento for select to authenticated using (fn_membro_obra(obra_id));

-- Histórico: Diretoria e administradores
create policy sel on historico for select to authenticated
  using (fn_eh_admin() or (registro_id is not null and fn_perfil_em_alguma_obra(array['DIRETORIA']::perfil_usuario[])));

-- Funções: só usuários autenticados executam
revoke execute on all functions in schema suprimentos from public, anon;
grant execute on all functions in schema suprimentos to authenticated;
