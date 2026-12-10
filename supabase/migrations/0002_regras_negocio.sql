-- =====================================================================
-- Regras de negócio: o dado é validado na origem.
-- =====================================================================

set search_path = suprimentos, public;


-- ---------- Funções auxiliares de permissão ----------
create or replace function fn_eh_admin() returns boolean
language sql stable security definer set search_path = suprimentos, public as $$
  select coalesce((select is_admin from usuarios where id = auth.uid() and ativo), false)
$$;

create or replace function fn_tem_perfil(p_obra uuid, p_perfis perfil_usuario[]) returns boolean
language sql stable security definer set search_path = suprimentos, public as $$
  select fn_eh_admin() or exists (
    select 1 from usuario_obra uo join usuarios u on u.id = uo.usuario_id
    where uo.usuario_id = auth.uid() and u.ativo and uo.obra_id = p_obra and uo.perfil = any(p_perfis))
$$;

create or replace function fn_membro_obra(p_obra uuid) returns boolean
language sql stable security definer set search_path = suprimentos, public as $$
  select fn_eh_admin() or exists (select 1 from usuario_obra where usuario_id = auth.uid() and obra_id = p_obra)
$$;

create or replace function fn_alcada_obra(p_obra uuid) returns numeric
language sql stable security definer set search_path = suprimentos, public as $$
  select coalesce(o.alcada_oc, p.alcada_oc) from obras o cross join parametros p where o.id = p_obra
$$;

create or replace function fn_somente_digitos(t text) returns text
language sql immutable set search_path = suprimentos, public
as $$ select nullif(regexp_replace(coalesce(t,''), '\D', '', 'g'), '') $$;

-- ---------- Normalização de CPF/CNPJ ----------
create or replace function trg_normaliza_doc() returns trigger language plpgsql set search_path = suprimentos, public
as $$
begin
  if tg_table_name = 'documentos_fiscais' then
    new.destinatario_doc := fn_somente_digitos(new.destinatario_doc);
    new.chave_acesso := fn_somente_digitos(new.chave_acesso);
  else
    new.cpf_cnpj := fn_somente_digitos(new.cpf_cnpj);
  end if;
  return new;
end $$;
create trigger normaliza_doc before insert or update on clientes for each row execute function trg_normaliza_doc();
create trigger normaliza_doc before insert or update on fornecedores for each row execute function trg_normaliza_doc();
create trigger normaliza_doc before insert or update on documentos_fiscais for each row execute function trg_normaliza_doc();

-- ---------- Itens herdam a obra do documento pai ----------
create or replace function trg_herda_obra() returns trigger language plpgsql security definer set search_path = suprimentos, public as $$
begin
  if tg_table_name = 'requisicao_itens' then
    select r.obra_id, coalesce(new.etapa_id, r.etapa_padrao_id) into new.obra_id, new.etapa_id
      from requisicoes r where r.id = new.requisicao_id;
  elsif tg_table_name = 'oc_itens' then
    select obra_id into new.obra_id from ordens_compra where id = new.oc_id;
  elsif tg_table_name = 'medicoes' then
    select obra_id into new.obra_id from contratos where id = new.contrato_id;
  end if;
  return new;
end $$;
create trigger herda_obra before insert or update on requisicao_itens for each row execute function trg_herda_obra();
create trigger herda_obra before insert or update on oc_itens for each row execute function trg_herda_obra();
create trigger herda_obra before insert or update on medicoes for each row execute function trg_herda_obra();

-- ---------- Etapa encerrada exige justificativa ----------
alter table requisicao_itens add column justificativa_etapa text;
alter table lancamentos_diretos add column justificativa_etapa text;

create or replace function trg_etapa_encerrada() returns trigger language plpgsql security definer set search_path = suprimentos, public as $$
begin
  if (tg_op = 'INSERT' or new.etapa_id is distinct from old.etapa_id)
     and exists (select 1 from etapas where id = new.etapa_id and encerrada)
     and coalesce(btrim(new.justificativa_etapa), '') = '' then
    raise exception 'A etapa selecionada está encerrada. Informe a justificativa para lançar nela.'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger etapa_encerrada before insert or update on requisicao_itens for each row execute function trg_etapa_encerrada();
create trigger etapa_encerrada before insert or update on lancamentos_diretos for each row execute function trg_etapa_encerrada();

-- ---------- Correção de etapa pela Engenharia guarda a etapa original ----------
create or replace function trg_guarda_etapa_informada() returns trigger language plpgsql set search_path = suprimentos, public
as $$
begin
  if new.etapa_id is distinct from old.etapa_id and old.etapa_informada_id is null then
    new.etapa_informada_id := old.etapa_id;
  end if;
  return new;
end $$;
create trigger guarda_etapa_informada before update of etapa_id on requisicao_itens
  for each row execute function trg_guarda_etapa_informada();

-- ---------- Requisição: envio e aprovação ----------
create or replace function fn_enviar_requisicao(p_req uuid) returns void
language plpgsql security definer set search_path = suprimentos, public as $$
declare r requisicoes;
begin
  select * into r from requisicoes where id = p_req for update;
  if not found then raise exception 'Requisição não encontrada.'; end if;
  if not fn_tem_perfil(r.obra_id, array['CAMPO','ENGENHARIA']::perfil_usuario[]) then
    raise exception 'Sem permissão para enviar requisições desta obra.' using errcode = 'insufficient_privilege';
  end if;
  if r.status not in ('RASCUNHO','DEVOLVIDA') then raise exception 'Requisição já enviada.'; end if;
  if not exists (select 1 from requisicao_itens where requisicao_id = p_req) then
    raise exception 'Inclua ao menos um item na requisição.';
  end if;
  update requisicoes set status = 'ENVIADA' where id = p_req;
end $$;

create or replace function fn_decidir_requisicao(p_req uuid, p_decisao status_requisicao, p_motivo text default null)
returns void language plpgsql security definer set search_path = suprimentos, public as $$
declare r requisicoes;
begin
  select * into r from requisicoes where id = p_req for update;
  if not fn_tem_perfil(r.obra_id, array['ENGENHARIA','DIRETORIA']::perfil_usuario[]) then
    raise exception 'Somente a Engenharia ou a Diretoria aprovam requisições desta obra.' using errcode = 'insufficient_privilege';
  end if;
  if r.status <> 'ENVIADA' then raise exception 'A requisição não está aguardando aprovação.'; end if;
  if p_decisao not in ('APROVADA','REPROVADA','DEVOLVIDA') then raise exception 'Decisão inválida.'; end if;
  if p_decisao <> 'APROVADA' and coalesce(btrim(p_motivo),'') = '' then raise exception 'Informe o motivo.'; end if;
  update requisicoes set status = p_decisao, aprovador_id = auth.uid(), aprovado_em = now(),
         motivo_devolucao = case when p_decisao = 'APROVADA' then null else p_motivo end
   where id = p_req;
end $$;

-- ---------- OC: total sempre recalculado ----------
create or replace function fn_recalcula_oc(p_oc uuid) returns void language sql security definer set search_path = suprimentos, public as $$
  update ordens_compra o
     set valor_total = coalesce((select sum(total) from oc_itens where oc_id = p_oc), 0) + o.frete
   where o.id = p_oc
$$;

create or replace function trg_oc_itens_total() returns trigger language plpgsql security definer set search_path = suprimentos, public as $$
begin
  if tg_op in ('INSERT','UPDATE') then
    if (select status from ordens_compra where id = new.oc_id) not in ('RASCUNHO','REPROVADA') then
      raise exception 'OC já emitida: itens não podem ser alterados. Cancele e emita uma nova OC.';
    end if;
    perform fn_recalcula_oc(new.oc_id);
  end if;
  if tg_op in ('DELETE','UPDATE') then
    if tg_op = 'DELETE' and (select status from ordens_compra where id = old.oc_id) not in ('RASCUNHO','REPROVADA') then
      raise exception 'OC já emitida: itens não podem ser removidos.';
    end if;
    perform fn_recalcula_oc(old.oc_id);
  end if;
  return null;
end $$;
create trigger oc_itens_total after insert or update or delete on oc_itens for each row execute function trg_oc_itens_total();

create or replace function trg_oc_frete() returns trigger language plpgsql set search_path = suprimentos, public
as $$
begin
  if new.frete is distinct from old.frete then
    new.valor_total := new.valor_total - old.frete + new.frete;
  end if;
  return new;
end $$;
create trigger oc_frete before update of frete on ordens_compra for each row execute function trg_oc_frete();

-- ---------- OC: emissão com alçada (R$ 5.000 por OC) ----------
create or replace function fn_emitir_oc(p_oc uuid) returns status_oc
language plpgsql security definer set search_path = suprimentos, public as $$
declare o ordens_compra; v_status status_oc;
begin
  select * into o from ordens_compra where id = p_oc for update;
  if not found then raise exception 'OC não encontrada.'; end if;
  if not fn_tem_perfil(o.obra_id, array['SUPRIMENTOS']::perfil_usuario[]) then
    raise exception 'Somente Suprimentos emite OC.' using errcode = 'insufficient_privilege';
  end if;
  if o.status not in ('RASCUNHO','REPROVADA') then raise exception 'OC já emitida.'; end if;
  if not exists (select 1 from oc_itens where oc_id = p_oc) then raise exception 'OC sem itens.'; end if;
  v_status := case when o.valor_total > fn_alcada_obra(o.obra_id) then 'AGUARDANDO_APROVACAO' else 'APROVADA' end;
  update ordens_compra set status = v_status, emitida_por = auth.uid(), emitida_em = now(),
         aprovada_por = null, aprovada_em = null, motivo_reprovacao = null
   where id = p_oc;
  return v_status;
end $$;

create or replace function fn_decidir_oc(p_oc uuid, p_aprovar boolean, p_motivo text default null)
returns void language plpgsql security definer set search_path = suprimentos, public as $$
declare o ordens_compra;
begin
  select * into o from ordens_compra where id = p_oc for update;
  if not fn_tem_perfil(o.obra_id, array['DIRETORIA']::perfil_usuario[]) then
    raise exception 'Somente a Diretoria aprova OC acima da alçada.' using errcode = 'insufficient_privilege';
  end if;
  if o.status <> 'AGUARDANDO_APROVACAO' then raise exception 'A OC não está aguardando aprovação.'; end if;
  if o.emitida_por = auth.uid() then raise exception 'Quem emitiu a OC não pode aprová-la.'; end if;
  if not p_aprovar and coalesce(btrim(p_motivo),'') = '' then raise exception 'Informe o motivo da reprovação.'; end if;
  update ordens_compra
     set status = case when p_aprovar then 'APROVADA'::status_oc else 'REPROVADA'::status_oc end,
         aprovada_por = case when p_aprovar then auth.uid() end,
         aprovada_em  = case when p_aprovar then now() end,
         motivo_reprovacao = case when p_aprovar then null else p_motivo end
   where id = p_oc;
end $$;

-- Trava: nenhuma OC acima da alçada sai sem aprovação, mesmo por fora das funções
create or replace function trg_oc_trava_alcada() returns trigger language plpgsql security definer set search_path = suprimentos, public as $$
begin
  if new.status in ('APROVADA','ENVIADA','RECEBIDA_PARCIAL','RECEBIDA')
     and new.valor_total > fn_alcada_obra(new.obra_id)
     and new.aprovada_por is null then
    raise exception 'OC de % acima da alçada precisa de aprovação da Diretoria.', new.valor_total;
  end if;
  return new;
end $$;
create trigger oc_trava_alcada before update on ordens_compra for each row execute function trg_oc_trava_alcada();

-- ---------- Recebimento: não recebe mais do que o pedido; atualiza status da OC ----------
create or replace function trg_recebimento_itens() returns trigger language plpgsql security definer set search_path = suprimentos, public as $$
declare v_pedido numeric; v_recebido numeric; v_oc uuid;
begin
  select quantidade, oc_id into v_pedido, v_oc from oc_itens where id = new.oc_item_id;
  select coalesce(sum(qtd_recebida), 0) into v_recebido from recebimento_itens where oc_item_id = new.oc_item_id;
  if v_recebido > v_pedido then
    raise exception 'Quantidade recebida (%) maior que a pedida (%).', v_recebido, v_pedido;
  end if;
  update ordens_compra o set status = case
      when not exists (
        select 1 from oc_itens i
         where i.oc_id = v_oc
           and i.quantidade > coalesce((select sum(qtd_recebida) from recebimento_itens ri where ri.oc_item_id = i.id), 0))
      then 'RECEBIDA'::status_oc else 'RECEBIDA_PARCIAL'::status_oc end
   where o.id = v_oc and o.status in ('APROVADA','ENVIADA','RECEBIDA_PARCIAL');
  return null;
end $$;
create trigger recebimento_itens_check after insert or update on recebimento_itens
  for each row execute function trg_recebimento_itens();

create or replace function trg_recebimento_oc_valida() returns trigger language plpgsql security definer set search_path = suprimentos, public as $$
begin
  if (select status from ordens_compra where id = new.oc_id) not in ('APROVADA','ENVIADA','RECEBIDA_PARCIAL') then
    raise exception 'Só é possível receber OC aprovada.';
  end if;
  return new;
end $$;
create trigger recebimento_oc_valida before insert on recebimentos for each row execute function trg_recebimento_oc_valida();

-- ---------- Conciliação de 3 vias: OC x recebimento x nota ----------
create or replace function fn_conciliar_documento(p_doc uuid) returns status_conciliacao
language plpgsql security definer set search_path = suprimentos, public as $$
declare
  d documentos_fiscais; v_cliente text; v_tol numeric; v_motivos text[] := '{}';
  v_soma_itens numeric; r record; v_status status_conciliacao;
begin
  select * into d from documentos_fiscais where id = p_doc for update;
  if not found then raise exception 'Documento não encontrado.'; end if;
  select tolerancia_conciliacao into v_tol from parametros;
  select c.cpf_cnpj into v_cliente from obras o join clientes c on c.id = o.cliente_id where o.id = d.obra_id;

  -- 1. Destinatário da nota = cliente da obra
  if d.tipo in ('NFE','NFSE') and d.destinatario_doc is distinct from v_cliente then
    v_motivos := v_motivos || format('Destinatário %s diferente do cliente da obra %s', coalesce(d.destinatario_doc,'(vazio)'), v_cliente);
  end if;

  -- Notas de medição e lançamentos diretos não passam pela OC
  if d.medicao_id is null and exists (select 1 from documento_itens where documento_id = p_doc) then
    -- 2. Soma dos itens confere com o total da nota
    select coalesce(sum(valor), 0) into v_soma_itens from documento_itens where documento_id = p_doc;
    if abs(v_soma_itens - d.valor_total) > greatest(0.05, d.valor_total * v_tol) then
      v_motivos := v_motivos || format('Itens somam %s e a nota totaliza %s', v_soma_itens, d.valor_total);
    end if;

    -- 3. Por item da OC: preço e quantidade (acumulando todas as notas da OC)
    for r in
      select i.id, i.descricao, i.quantidade, i.preco_unitario, i.total, o.pagamento_antecipado, o.fornecedor_id,
             coalesce((select sum(qtd_recebida) from recebimento_itens ri where ri.oc_item_id = i.id), 0) as recebido,
             (select sum(di.quantidade) from documento_itens di join documentos_fiscais df on df.id = di.documento_id
               where di.oc_item_id = i.id and df.status_conciliacao <> 'DIVERGENTE' or di.documento_id = p_doc and di.oc_item_id = i.id) as faturado_qtd,
             (select sum(di.valor) from documento_itens di join documentos_fiscais df on df.id = di.documento_id
               where di.oc_item_id = i.id and df.status_conciliacao <> 'DIVERGENTE' or di.documento_id = p_doc and di.oc_item_id = i.id) as faturado_valor
        from oc_itens i join ordens_compra o on o.id = i.oc_id
       where i.id in (select oc_item_id from documento_itens where documento_id = p_doc)
    loop
      if r.fornecedor_id <> d.fornecedor_id then
        v_motivos := v_motivos || format('Item "%s" pertence a OC de outro fornecedor', r.descricao);
      end if;
      if r.faturado_valor > r.total * (1 + v_tol) + 0.05 then
        v_motivos := v_motivos || format('Item "%s": faturado %s acima do valor da OC %s', r.descricao, r.faturado_valor, r.total);
      end if;
      if r.faturado_qtd > r.quantidade * (1 + v_tol) then
        v_motivos := v_motivos || format('Item "%s": quantidade faturada %s acima da pedida %s', r.descricao, r.faturado_qtd, r.quantidade);
      elsif not r.pagamento_antecipado and r.faturado_qtd > r.recebido * (1 + v_tol) then
        v_motivos := v_motivos || format('Item "%s": quantidade faturada %s acima da recebida %s', r.descricao, r.faturado_qtd, r.recebido);
      end if;
    end loop;
  end if;

  v_status := case when cardinality(v_motivos) = 0 then 'CONCILIADO' else 'DIVERGENTE' end;
  update documentos_fiscais
     set status_conciliacao = v_status,
         motivo_divergencia = nullif(array_to_string(v_motivos, '; '), '')
   where id = p_doc;
  return v_status;
end $$;

create or replace function fn_liberar_divergencia(p_doc uuid, p_justificativa text) returns void
language plpgsql security definer set search_path = suprimentos, public as $$
declare d documentos_fiscais;
begin
  select * into d from documentos_fiscais where id = p_doc for update;
  if not fn_tem_perfil(d.obra_id, array['DIRETORIA']::perfil_usuario[]) then
    raise exception 'Somente a Diretoria libera nota com divergência.' using errcode = 'insufficient_privilege';
  end if;
  if d.status_conciliacao <> 'DIVERGENTE' then raise exception 'A nota não está divergente.'; end if;
  if coalesce(btrim(p_justificativa),'') = '' then raise exception 'Informe a justificativa.'; end if;
  update documentos_fiscais set status_conciliacao = 'LIBERADO_COM_JUSTIFICATIVA', justificativa_liberacao = p_justificativa
   where id = p_doc;
end $$;

-- ---------- Contratos: aprovação no contrato; medição só abate saldo ----------
create or replace function fn_saldo_contrato(p_contrato uuid) returns numeric
language sql stable security definer set search_path = suprimentos, public as $$
  select c.valor_total
       + coalesce((select sum(valor) from contrato_aditivos a where a.contrato_id = c.id and a.aprovado_em is not null), 0)
       - coalesce((select sum(valor) from medicoes m where m.contrato_id = c.id and m.status <> 'CANCELADA'), 0)
    from contratos c where c.id = p_contrato
$$;

create or replace function fn_ativar_contrato(p_contrato uuid) returns status_contrato
language plpgsql security definer set search_path = suprimentos, public as $$
declare c contratos; v_status status_contrato;
begin
  select * into c from contratos where id = p_contrato for update;
  if c.status not in ('RASCUNHO','AGUARDANDO_APROVACAO') then raise exception 'Contrato já ativado.'; end if;
  if c.status = 'RASCUNHO' then
    if not fn_tem_perfil(c.obra_id, array['SUPRIMENTOS']::perfil_usuario[]) then
      raise exception 'Somente Suprimentos submete contratos.' using errcode = 'insufficient_privilege';
    end if;
    v_status := case when c.valor_total > fn_alcada_obra(c.obra_id) then 'AGUARDANDO_APROVACAO' else 'VIGENTE' end;
    update contratos set status = v_status, criado_por = coalesce(criado_por, auth.uid()),
           aprovado_por = case when v_status = 'VIGENTE' then auth.uid() end,
           aprovado_em  = case when v_status = 'VIGENTE' then now() end
     where id = p_contrato;
  else
    if not fn_tem_perfil(c.obra_id, array['DIRETORIA']::perfil_usuario[]) then
      raise exception 'Contrato acima da alçada precisa da Diretoria.' using errcode = 'insufficient_privilege';
    end if;
    v_status := 'VIGENTE';
    update contratos set status = v_status, aprovado_por = auth.uid(), aprovado_em = now() where id = p_contrato;
  end if;
  return v_status;
end $$;

create or replace function trg_medicao_saldo() returns trigger language plpgsql security definer set search_path = suprimentos, public as $$
declare v_status status_contrato; v_saldo numeric;
begin
  select status into v_status from contratos where id = new.contrato_id;
  if v_status <> 'VIGENTE' then raise exception 'Só é possível medir contrato vigente.'; end if;
  if new.status <> 'CANCELADA' then
    v_saldo := fn_saldo_contrato(new.contrato_id) + case when tg_op = 'UPDATE' and old.status <> 'CANCELADA' then old.valor else 0 end;
    if new.valor > v_saldo then
      raise exception 'Medição de % maior que o saldo do contrato (%). Registre um aditivo.', new.valor, v_saldo;
    end if;
  end if;
  return new;
end $$;
create trigger medicao_saldo before insert or update on medicoes for each row execute function trg_medicao_saldo();

-- ---------- Pagamento antecipado só para OC marcada como antecipada ----------
create or replace function trg_solicitacao_item_valida() returns trigger language plpgsql security definer set search_path = suprimentos, public as $$
begin
  if new.oc_id is not null and not (select pagamento_antecipado from ordens_compra where id = new.oc_id) then
    raise exception 'Só OC com pagamento antecipado entra na solicitação sem nota.';
  end if;
  if new.parcela_id is not null and (
      select df.status_conciliacao from documento_parcelas p join documentos_fiscais df on df.id = p.documento_id
       where p.id = new.parcela_id) not in ('CONCILIADO','LIBERADO_COM_JUSTIFICATIVA') then
    raise exception 'Nota não conciliada não entra na solicitação de pagamento.';
  end if;
  return new;
end $$;
create trigger solicitacao_item_valida before insert or update on solicitacao_itens
  for each row execute function trg_solicitacao_item_valida();

-- ---------- Período fechado: nada entra, sai ou muda ----------
create or replace function fn_periodo_fechado(p_obra uuid, p_data date) returns boolean
language sql stable set search_path = suprimentos, public
as $$
  select exists (select 1 from periodos_fechamento
                  where obra_id = p_obra and competencia = date_trunc('month', p_data)::date and status = 'FECHADO')
$$;

create or replace function trg_trava_periodo() returns trigger language plpgsql security definer set search_path = suprimentos, public as $$
declare v_data_new date; v_data_old date;
begin
  if tg_table_name = 'documentos_fiscais' then
    v_data_new := case when tg_op <> 'DELETE' then new.data_emissao end;
    v_data_old := case when tg_op <> 'INSERT' then old.data_emissao end;
  elsif tg_table_name = 'lancamentos_diretos' then
    v_data_new := case when tg_op <> 'DELETE' then new.data_documento end;
    v_data_old := case when tg_op <> 'INSERT' then old.data_documento end;
  else -- medicoes
    v_data_new := case when tg_op <> 'DELETE' then new.data_competencia end;
    v_data_old := case when tg_op <> 'INSERT' then old.data_competencia end;
  end if;
  if (tg_op <> 'DELETE' and fn_periodo_fechado(new.obra_id, v_data_new))
     or (tg_op <> 'INSERT' and fn_periodo_fechado(old.obra_id, v_data_old)) then
    raise exception 'Competência fechada para esta obra. Peça à Diretoria a reabertura do período.';
  end if;
  return coalesce(new, old);
end $$;
create trigger trava_periodo before insert or update or delete on documentos_fiscais for each row execute function trg_trava_periodo();
create trigger trava_periodo before insert or update or delete on lancamentos_diretos for each row execute function trg_trava_periodo();
create trigger trava_periodo before insert or update or delete on medicoes for each row execute function trg_trava_periodo();

-- ---------- Auditoria ----------
create or replace function trg_auditoria() returns trigger
language plpgsql security definer set search_path = suprimentos, public as $$
begin
  insert into historico (tabela, registro_id, acao, usuario_id, antes, depois)
  values (tg_table_name,
          case when tg_op = 'DELETE' then old.id else new.id end,
          tg_op, auth.uid(),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['obras','etapas','requisicoes','requisicao_itens','cotacoes','ordens_compra',
                           'oc_itens','recebimentos','documentos_fiscais','documento_itens','documento_parcelas',
                           'contratos','contrato_aditivos','medicoes','lancamentos_diretos','solicitacoes_pagamento',
                           'solicitacao_itens','periodos_fechamento','fornecedores']
  loop
    execute format('create trigger auditoria after insert or update or delete on %I for each row execute function trg_auditoria()', t);
  end loop;
end $$;
