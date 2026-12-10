-- =====================================================================
-- Sistema de Suprimentos e Compras — estrutura base (fase 1)
-- Obras por administração: o cliente paga o fornecedor diretamente e a
-- construtora fatura taxa de administração sobre o custo por competência.
-- Valores monetários em numeric(14,2): sempre em centavos exatos.
-- =====================================================================

create schema if not exists suprimentos;
comment on schema suprimentos is 'Sistema de Suprimentos e Compras';
set search_path = suprimentos, public;

-- ---------- Tipos ----------
create type perfil_usuario   as enum ('CAMPO','ENGENHARIA','SUPRIMENTOS','ADMINISTRATIVO','DIRETORIA');
create type natureza_custo   as enum ('MATERIAL','SERVICO');
create type status_obra      as enum ('ATIVA','PAUSADA','ENCERRADA');
create type status_requisicao as enum ('RASCUNHO','ENVIADA','DEVOLVIDA','APROVADA','REPROVADA','EM_COTACAO','ATENDIDA','CANCELADA');
create type status_oc        as enum ('RASCUNHO','AGUARDANDO_APROVACAO','APROVADA','REPROVADA','ENVIADA','RECEBIDA_PARCIAL','RECEBIDA','CANCELADA');
create type status_recebimento as enum ('TOTAL','PARCIAL','RECUSADO');
create type tipo_documento   as enum ('NFE','NFSE','RECIBO','GUIA','FATURA','SEM_DOCUMENTO');
create type origem_documento as enum ('MANUAL','XML','OMIE');
create type status_conciliacao as enum ('PENDENTE','CONCILIADO','DIVERGENTE','LIBERADO_COM_JUSTIFICATIVA');
create type tipo_contrato    as enum ('EMPREITADA','MAO_DE_OBRA');
create type status_contrato  as enum ('RASCUNHO','AGUARDANDO_APROVACAO','VIGENTE','ENCERRADO','CANCELADO');
create type status_medicao   as enum ('REGISTRADA','CONFERIDA','CANCELADA');
create type status_solicitacao as enum ('RASCUNHO','ENVIADA','PAGA_PARCIAL','PAGA','CANCELADA');
create type status_item_pagamento as enum ('A_ENVIAR','ENVIADO','PAGO','CANCELADO');
create type forma_pagamento  as enum ('PIX','BOLETO','TRANSFERENCIA','CARTAO','DINHEIRO','OUTRO');
create type status_periodo   as enum ('ABERTO','FECHADO');

-- ---------- Parâmetros globais (linha única) ----------
create table parametros (
  id                    boolean primary key default true check (id),
  alcada_oc             numeric(14,2) not null default 5000.00,  -- aprovação da Diretoria acima deste valor, por OC
  tolerancia_conciliacao numeric(6,4) not null default 0.0200,   -- 2% entre OC x NF
  dias_uteis_nf_antecipado int not null default 5,                -- alerta de NF após pagamento antecipado
  janela_fracionamento_dias int not null default 7,               -- alerta de OCs fracionadas
  minimo_cotacoes       int not null default 3,
  atualizado_em         timestamptz not null default now()
);
insert into parametros default values;

-- ---------- Pessoas ----------
create table usuarios (
  id         uuid primary key references auth.users(id) on delete cascade,
  nome       text not null,
  email      text not null unique,
  telefone   text,
  is_admin   boolean not null default false,
  ativo      boolean not null default true,
  criado_em  timestamptz not null default now()
);

-- ---------- Clientes e obras ----------
create table clientes (
  id         uuid primary key default gen_random_uuid(),
  razao_social text not null,
  cpf_cnpj   text not null unique,      -- só dígitos
  email      text,
  telefone   text,
  criado_em  timestamptz not null default now(),
  constraint cpf_cnpj_digitos check (cpf_cnpj ~ '^[0-9]{11}$|^[0-9]{14}$')
);

create table obras (
  id              uuid primary key default gen_random_uuid(),
  codigo          text not null unique,
  nome            text not null,
  cliente_id      uuid not null references clientes(id),
  endereco        text,
  link_mapa       text,
  contato_entrega text,
  horario_entrega text,
  contato_nf      text,                  -- quem recebe NF e boleto
  taxa_adm_pct    numeric(6,4) not null check (taxa_adm_pct >= 0 and taxa_adm_pct < 1),  -- 0.18 = 18%
  alcada_oc       numeric(14,2),         -- nulo = usa o padrão de parametros
  integra_omie    boolean not null default false,
  omie_app_key_ref text,                 -- referência ao segredo (nunca a chave em si)
  engenheiro_id   uuid references usuarios(id),
  status          status_obra not null default 'ATIVA',
  data_inicio     date,
  criado_em       timestamptz not null default now()
);

-- Etapas montadas pelo engenheiro em cada obra
create table etapas (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references obras(id) on delete cascade,
  nome         text not null,
  ordem        int not null default 0,
  valor_orcado numeric(14,2) not null default 0 check (valor_orcado >= 0),
  indireta     boolean not null default false,   -- Administração e indiretos
  encerrada    boolean not null default false,
  criado_em    timestamptz not null default now(),
  unique (obra_id, nome),
  unique (id, obra_id)
);

-- Perfil de cada usuário em cada obra
create table usuario_obra (
  usuario_id uuid not null references usuarios(id) on delete cascade,
  obra_id    uuid not null references obras(id) on delete cascade,
  perfil     perfil_usuario not null,
  primary key (usuario_id, obra_id, perfil)
);

-- ---------- Catálogos ----------
create table tipos_custo (
  id        uuid primary key default gen_random_uuid(),
  nome      text not null unique,                -- ex.: MATERIAL - TELHADO
  natureza  natureza_custo not null,
  grupo     text not null,                       -- ex.: MATERIAL, MÃO DE OBRA, D.PESSOAL
  ativo     boolean not null default true
);

create table fornecedores (
  id            uuid primary key default gen_random_uuid(),
  cpf_cnpj      text unique,                     -- identificação única (nulo só para casos sem documento, ex.: funcionário)
  razao_social  text not null,
  nome_fantasia text,
  email         text,
  telefone      text,
  chave_pix     text,
  banco         text,
  agencia       text,
  conta         text,
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  constraint fornecedor_doc_digitos check (cpf_cnpj is null or cpf_cnpj ~ '^[0-9]{11}$|^[0-9]{14}$')
);

create table insumos (
  id            uuid primary key default gen_random_uuid(),
  descricao     text not null,
  unidade       text not null,                   -- m³, t, sc, un, m², m, kg...
  tipo_custo_id uuid not null references tipos_custo(id),
  ativo         boolean not null default true,
  unique (descricao, unidade)
);

-- ---------- Requisição ----------
create sequence requisicao_numero_seq;
create table requisicoes (
  id               uuid primary key default gen_random_uuid(),
  numero           bigint not null unique default nextval('requisicao_numero_seq'),
  obra_id          uuid not null references obras(id),
  solicitante_id   uuid not null references usuarios(id),
  etapa_padrao_id  uuid,                         -- herdada pelos itens
  data_necessidade date not null,
  urgente          boolean not null default false,
  motivo_urgencia  text,
  observacao       text,
  status           status_requisicao not null default 'RASCUNHO',
  aprovador_id     uuid references usuarios(id),
  aprovado_em      timestamptz,
  motivo_devolucao text,
  criado_em        timestamptz not null default now(),
  foreign key (etapa_padrao_id, obra_id) references etapas(id, obra_id),
  constraint urgencia_com_motivo check (not urgente or coalesce(btrim(motivo_urgencia),'') <> '')
);

create table requisicao_itens (
  id             uuid primary key default gen_random_uuid(),
  requisicao_id  uuid not null references requisicoes(id) on delete cascade,
  obra_id        uuid not null references obras(id),
  insumo_id      uuid references insumos(id),
  descricao      text not null,
  unidade        text not null,
  quantidade     numeric(14,3) not null check (quantidade > 0),
  etapa_id       uuid not null,                  -- etapa OBRIGATÓRIA por item
  etapa_informada_id uuid,                       -- etapa original, se a Engenharia corrigir
  foreign key (etapa_id, obra_id) references etapas(id, obra_id),
  foreign key (etapa_informada_id, obra_id) references etapas(id, obra_id)
);

-- ---------- Cotação ----------
create table cotacoes (
  id                 uuid primary key default gen_random_uuid(),
  requisicao_id      uuid not null references requisicoes(id) on delete cascade,
  fornecedor_id      uuid not null references fornecedores(id),
  numero_orcamento   text,                       -- nº do orçamento do fornecedor (ex.: 440409)
  frete              numeric(14,2) not null default 0,
  prazo_entrega_dias int,
  condicao_pagamento text,
  validade           date,
  escolhida          boolean not null default false,
  justificativa_escolha text,
  criado_em          timestamptz not null default now(),
  unique (requisicao_id, fornecedor_id)
);

create table cotacao_itens (
  cotacao_id         uuid not null references cotacoes(id) on delete cascade,
  requisicao_item_id uuid not null references requisicao_itens(id) on delete cascade,
  preco_unitario     numeric(14,4) not null check (preco_unitario >= 0),
  desconto           numeric(14,2) not null default 0,
  primary key (cotacao_id, requisicao_item_id)
);

-- ---------- Ordem de compra ----------
create sequence oc_numero_seq;
create table ordens_compra (
  id                    uuid primary key default gen_random_uuid(),
  numero                bigint not null unique default nextval('oc_numero_seq'),
  obra_id               uuid not null references obras(id),
  fornecedor_id         uuid not null references fornecedores(id),
  requisicao_id         uuid references requisicoes(id),
  cotacao_id            uuid references cotacoes(id),
  numero_orcamento      text,
  frete                 numeric(14,2) not null default 0,
  valor_total           numeric(14,2) not null default 0,   -- mantido por trigger
  forma_pagamento       forma_pagamento,
  condicao_pagamento    text,
  pagamento_antecipado  boolean not null default false,     -- paga antes da NF
  previsao_entrega      date,
  status                status_oc not null default 'RASCUNHO',
  emitida_por           uuid references usuarios(id),
  emitida_em            timestamptz,
  aprovada_por          uuid references usuarios(id),
  aprovada_em           timestamptz,
  motivo_reprovacao     text,
  observacao            text,
  criado_em             timestamptz not null default now()
);

create table oc_itens (
  id                 uuid primary key default gen_random_uuid(),
  oc_id              uuid not null references ordens_compra(id) on delete cascade,
  obra_id            uuid not null references obras(id),
  requisicao_item_id uuid references requisicao_itens(id),
  insumo_id          uuid references insumos(id),
  descricao          text not null,
  unidade            text not null,
  quantidade         numeric(14,3) not null check (quantidade > 0),
  preco_unitario     numeric(14,4) not null check (preco_unitario >= 0),
  desconto           numeric(14,2) not null default 0 check (desconto >= 0),
  total              numeric(14,2) generated always as (round(quantidade * preco_unitario, 2) - desconto) stored,
  etapa_id           uuid not null,
  tipo_custo_id      uuid not null references tipos_custo(id),
  contrato_id        uuid,                       -- material de serviço de mão de obra pura
  foreign key (etapa_id, obra_id) references etapas(id, obra_id),
  constraint total_nao_negativo check (round(quantidade * preco_unitario, 2) - desconto >= 0)
);

-- ---------- Recebimento ----------
create table recebimentos (
  id            uuid primary key default gen_random_uuid(),
  oc_id         uuid not null references ordens_compra(id),
  recebido_por  uuid not null references usuarios(id),
  recebido_em   timestamptz not null default now(),
  status        status_recebimento not null,
  observacao    text
);

create table recebimento_itens (
  recebimento_id uuid not null references recebimentos(id) on delete cascade,
  oc_item_id     uuid not null references oc_itens(id),
  qtd_recebida   numeric(14,3) not null default 0 check (qtd_recebida >= 0),
  qtd_recusada   numeric(14,3) not null default 0 check (qtd_recusada >= 0),
  motivo_recusa  text,
  primary key (recebimento_id, oc_item_id),
  constraint recusa_com_motivo check (qtd_recusada = 0 or coalesce(btrim(motivo_recusa),'') <> '')
);

-- ---------- Contratos e medições ----------
create sequence contrato_numero_seq;
create table contratos (
  id             uuid primary key default gen_random_uuid(),
  numero         bigint not null unique default nextval('contrato_numero_seq'),
  obra_id        uuid not null references obras(id),
  fornecedor_id  uuid not null references fornecedores(id),
  etapa_id       uuid not null,
  tipo_custo_id  uuid not null references tipos_custo(id),
  tipo           tipo_contrato not null,
  escopo         text not null,
  unidade_medicao text not null,                 -- m², ponto, un, diária, %, global
  preco_unitario numeric(14,4),
  valor_total    numeric(14,2) not null check (valor_total > 0),
  retencao_pct   numeric(6,4) not null default 0,
  data_inicio    date,
  data_fim       date,
  status         status_contrato not null default 'RASCUNHO',
  criado_por     uuid references usuarios(id),
  aprovado_por   uuid references usuarios(id),
  aprovado_em    timestamptz,
  criado_em      timestamptz not null default now(),
  foreign key (etapa_id, obra_id) references etapas(id, obra_id)
);
alter table oc_itens add foreign key (contrato_id) references contratos(id);

create table contrato_aditivos (
  id          uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  valor       numeric(14,2) not null,            -- positivo amplia, negativo reduz
  motivo      text not null,
  aprovado_por uuid references usuarios(id),
  aprovado_em timestamptz,
  criado_em   timestamptz not null default now()
);

create table medicoes (
  id             uuid primary key default gen_random_uuid(),
  contrato_id    uuid not null references contratos(id),
  obra_id        uuid not null references obras(id),
  periodo_inicio date not null,
  periodo_fim    date not null,
  quantidade     numeric(14,3),
  valor          numeric(14,2) not null check (valor > 0),
  retencao       numeric(14,2) not null default 0,
  data_competencia date not null,                -- data do documento da medição (base da taxa)
  registrado_por uuid not null references usuarios(id),
  conferido_por  uuid references usuarios(id),
  conferido_em   timestamptz,
  status         status_medicao not null default 'REGISTRADA',
  observacao     text,
  criado_em      timestamptz not null default now(),
  check (periodo_fim >= periodo_inicio)
);

-- ---------- Documentos fiscais ----------
create table documentos_fiscais (
  id                 uuid primary key default gen_random_uuid(),
  obra_id            uuid not null references obras(id),
  fornecedor_id      uuid not null references fornecedores(id),
  tipo               tipo_documento not null,
  numero             text,
  serie              text,
  chave_acesso       text unique,
  data_emissao       date not null,              -- define a competência
  competencia        date generated always as (date_trunc('month', data_emissao::timestamp)::date) stored,
  destinatario_doc   text,                       -- CNPJ/CPF do destinatário, para validar contra o cliente
  valor_total        numeric(14,2) not null check (valor_total >= 0),
  origem             origem_documento not null default 'MANUAL',
  omie_id            text,
  medicao_id         uuid references medicoes(id),
  status_conciliacao status_conciliacao not null default 'PENDENTE',
  motivo_divergencia text,
  justificativa_liberacao text,
  lancado_por        uuid references usuarios(id),
  criado_em          timestamptz not null default now(),
  constraint numero_obrigatorio check (tipo = 'SEM_DOCUMENTO' or coalesce(btrim(numero),'') <> ''),
  unique (fornecedor_id, tipo, serie, numero)
);

-- Itens da nota ligados aos itens da OC (1 OC aceita N notas; 1 nota pode atender N OCs)
create table documento_itens (
  id           uuid primary key default gen_random_uuid(),
  documento_id uuid not null references documentos_fiscais(id) on delete cascade,
  oc_item_id   uuid not null references oc_itens(id),
  quantidade   numeric(14,3) not null check (quantidade > 0),
  valor        numeric(14,2) not null check (valor >= 0)
);

create table documento_parcelas (
  id           uuid primary key default gen_random_uuid(),
  documento_id uuid not null references documentos_fiscais(id) on delete cascade,
  vencimento   date not null,
  valor        numeric(14,2) not null check (valor > 0)
);

-- ---------- Lançamentos diretos (folha, impostos, tarifas, recorrentes) ----------
create table lancamentos_diretos (
  id             uuid primary key default gen_random_uuid(),
  obra_id        uuid not null references obras(id),
  etapa_id       uuid not null,
  tipo_custo_id  uuid not null references tipos_custo(id),
  fornecedor_id  uuid references fornecedores(id),
  descricao      text not null,
  valor          numeric(14,2) not null check (valor > 0),
  data_documento date not null,
  competencia    date generated always as (date_trunc('month', data_documento::timestamp)::date) stored,
  documento_id   uuid references documentos_fiscais(id),
  recorrente     boolean not null default false,
  vencimento     date,
  lancado_por    uuid references usuarios(id),
  aprovado_por   uuid references usuarios(id),
  criado_em      timestamptz not null default now(),
  foreign key (etapa_id, obra_id) references etapas(id, obra_id)
);

-- ---------- Solicitação de pagamento ao cliente ----------
create sequence solicitacao_numero_seq;
create table solicitacoes_pagamento (
  id          uuid primary key default gen_random_uuid(),
  numero      bigint not null unique default nextval('solicitacao_numero_seq'),
  obra_id     uuid not null references obras(id),
  status      status_solicitacao not null default 'RASCUNHO',
  emitida_por uuid references usuarios(id),
  emitida_em  timestamptz,
  observacao  text,
  criado_em   timestamptz not null default now()
);

create table solicitacao_itens (
  id               uuid primary key default gen_random_uuid(),
  solicitacao_id   uuid not null references solicitacoes_pagamento(id) on delete cascade,
  fornecedor_id    uuid not null references fornecedores(id),
  -- origem do valor (exatamente uma)
  parcela_id       uuid references documento_parcelas(id),
  oc_id            uuid references ordens_compra(id),        -- pagamento antecipado (NF a emitir)
  medicao_id       uuid references medicoes(id),
  lancamento_id    uuid references lancamentos_diretos(id),
  valor            numeric(14,2) not null check (valor > 0),
  vencimento       date not null,
  forma_pagamento  forma_pagamento not null,
  dados_pagamento  text,                         -- chave PIX / linha digitável
  status           status_item_pagamento not null default 'A_ENVIAR',
  pago_em          date,
  comprovante_path text,
  constraint uma_origem check (num_nonnulls(parcela_id, oc_id, medicao_id, lancamento_id) = 1),
  constraint pago_com_comprovante check (status <> 'PAGO' or (pago_em is not null and comprovante_path is not null))
);

-- ---------- Anexos (fotos, PDFs, XML, comprovantes) ----------
create table anexos (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references obras(id),
  entidade     text not null,                    -- 'recebimento','documento','medicao','oc','contrato','lancamento'
  entidade_id  uuid not null,
  storage_path text not null,
  nome_arquivo text,
  tipo         text,                             -- foto_material, canhoto, nf_pdf, nf_xml, boleto, comprovante...
  enviado_por  uuid references usuarios(id),
  criado_em    timestamptz not null default now()
);
create index on anexos (entidade, entidade_id);

-- ---------- Fechamento por obra e competência ----------
create table periodos_fechamento (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references obras(id),
  competencia  date not null check (competencia = date_trunc('month', competencia)::date),
  status       status_periodo not null default 'ABERTO',
  fechado_por  uuid references usuarios(id),
  fechado_em   timestamptz,
  reaberto_por uuid references usuarios(id),
  reaberto_em  timestamptz,
  motivo_reabertura text,
  enviado_omie_em timestamptz,
  unique (obra_id, competencia)
);

-- ---------- Trilha de auditoria ----------
create table historico (
  id          bigint generated always as identity primary key,
  tabela      text not null,
  registro_id uuid,
  acao        text not null,                     -- INSERT / UPDATE / DELETE
  usuario_id  uuid,
  antes       jsonb,
  depois      jsonb,
  ocorrido_em timestamptz not null default now()
);

-- ---------- Índices ----------
create index on requisicoes (obra_id, status);
create index on requisicao_itens (requisicao_id);
create index on ordens_compra (obra_id, status);
create index on ordens_compra (fornecedor_id, emitida_em);
create index on oc_itens (oc_id);
create index on recebimentos (oc_id);
create index on documentos_fiscais (obra_id, competencia);
create index on documento_itens (oc_item_id);
create index on documento_itens (documento_id);
create index on lancamentos_diretos (obra_id, competencia);
create index on medicoes (contrato_id);
create index on solicitacao_itens (solicitacao_id);
create index on historico (tabela, registro_id);
