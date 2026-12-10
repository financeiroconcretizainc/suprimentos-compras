# Sistema de Suprimentos e Compras — Concretiza

Do pedido da obra ao recebimento e à nota, com a base da taxa de administração por competência.

- **Banco:** PostgreSQL no Supabase, schema `suprimentos` (pasta `supabase/migrations`).
- **Aplicativo:** página estática instalável no celular (PWA), pasta `app/`. Sem etapa de build: HTML, CSS e JavaScript puro, com a biblioteca do Supabase copiada em `app/js/vendor`.

## Arquivos

| Arquivo | Conteúdo |
| --- | --- |
| `supabase/migrations/0001_estrutura.sql` | Tabelas: obras, etapas, usuários e perfis, fornecedores, tipos de custo, requisições, cotações, OCs, recebimentos, notas, contratos, medições, lançamentos diretos, solicitações de pagamento, fechamento e auditoria |
| `supabase/migrations/0002_regras_negocio.sql` | Regras: etapa obrigatória, alçada de R$ 5.000 por OC, conciliação de 3 vias, saldo de contrato, trava de período fechado, trilha de auditoria |
| `supabase/migrations/0003_relatorios_fechamento.sql` | Custo por competência, taxa de administração, orçado × realizado por etapa, pendências, alerta de fracionamento, fechar e reabrir período |
| `supabase/migrations/0004_seguranca.sql` | Acesso por obra e perfil (RLS); campo não vê preços; status e aprovações só pelas funções |
| `supabase/migrations/0005_contratos_sem_alcada.sql` | Contratos e aditivos ativados por Suprimentos, sem alçada; o controle é o saldo do contrato |
| `supabase/migrations/0006_taxa_visibilidade_perfis.sql` | Relatório de taxa de administração visível só para Diretoria, Administrativo/Financeiro, Engenharia e Suprimentos (Campo não vê) |
| `supabase/migrations/0007_storage_anexos.sql` | Pasta privada de anexos no Storage, separada por obra; só membros da obra leem e enviam; ninguém apaga |
| `supabase/migrations/0008_admin_usuarios.sql` | Administrador inclui pela tela, em uma obra, quem já tem login no Supabase |
| `supabase/migrations/0009_compradores_lancam_notas.sql` | Compradores (Suprimentos) também lançam notas e recibos; liberação de divergência continua só com a Diretoria |
| `supabase/migrations/0010_planejamento.sql` | Planejamento por obra: etapas com subitens, cronograma com linha de base, desembolso previsto × realizado, plano de contratação, rateio de contrato por etapa, importação de planilha e cópia de estrutura entre obras |
| `scripts/teste_planejamento.sql` | Teste das regras do planejamento (rodar depois do `teste_fluxo.sql`) |
| `app/modelos/modelo-estrutura-obra.xlsx` | Modelo padrão para importar a estrutura de uma obra nova |
| `scripts/supabase_stub.sql` | Simula o login do Supabase para testes locais (não aplicar no Supabase) |
| `scripts/teste_fluxo.sql` | Teste ponta a ponta com o caso real da Ferbom (orçamento 440409) |

## Testar localmente

```bash
createdb teste
psql -d teste -f scripts/supabase_stub.sql
for f in supabase/migrations/000*.sql; do psql -d teste -v ON_ERROR_STOP=1 -f "$f"; done
psql -d teste -f scripts/teste_fluxo.sql
psql -d teste -f scripts/teste_planejamento.sql
```

## Fora do Supabase

As migrations usam `auth.uid()` e a tabela `auth.users` do Supabase para identificar o usuário. Em outro PostgreSQL, essas duas peças precisam ser fornecidas pelo serviço de login escolhido.

## Aplicativo (pasta `app/`)

| Tela | Quem usa | O que faz |
| --- | --- | --- |
| Início | todos | tarefas pendentes do perfil, taxa de administração dos últimos meses, pendências da obra |
| Requisições | Campo e Engenharia abrem; Engenharia/Diretoria aprovam; Suprimentos compra | pedido com itens e etapa; aprovar, devolver ou reprovar; corrigir etapa |
| Compras | Suprimentos emite e envia; Diretoria aprova acima da alçada | OC a partir da requisição ou avulsa; aviso de alçada; impressão/PDF com "faturar em nome de" |
| Receber | Campo e Engenharia (quem comprou não recebe) | quantidades recebidas e recusadas, foto do material e do canhoto |
| Notas | Compradores (Suprimentos) e Financeiro lançam; Diretoria libera divergência | importa XML da NF-e, sugere só o que foi recebido, concilia em 3 vias |
| Relatórios | Engenharia, Suprimentos, Financeiro, Diretoria | taxa por competência, orçado × realizado, custo por tipo, pendências, fracionamento; exporta CSV |
| Etapas / Fornecedores / Usuários | Engenharia / Suprimentos / administrador | cadastros |

O endereço do Supabase e a chave publicável ficam em `app/js/config.js`. A chave publicável é feita para ficar no navegador: quem protege os dados é o login e as regras de acesso (RLS) do banco.

Para o app funcionar, o schema `suprimentos` precisa estar na lista **Exposed schemas** do Supabase (Project Settings → Data API).

## Ambiente local de testes do app (pasta `dev/`)

Imita o Supabase (REST pelo PostgREST, login e Storage por um gateway em Node) sobre um PostgreSQL local, para testar sem tocar a produção.

```bash
dev/reset_local.sh [carga.sql]                     # recria o banco "app" com migrations, usuários fictícios e carga opcional
./postgrest dev/postgrest.conf                     # PostgREST 12 em 127.0.0.1:3001
node dev/gateway.mjs                               # app + API em http://localhost:8080 (pacote "pg" necessário)
node dev/teste_app.mjs                             # fluxo completo no navegador (Playwright)
```

Usuários do ambiente local (senha `teste123`): `admin@teste.local`, `eng@teste.local`, `sup@teste.local`, `campo@teste.local`, `adm@teste.local`, `dir@teste.local`.

## Planejamento da obra (estrutura flexível)

Cada obra tem a sua estrutura; nada fica fixo no código.

- **Etapas e subitens** (2 níveis, código livre: 1, 1.1…). Requisições e OCs podem ser lançadas na etapa ou no subitem.
- **Orçamento em um nível**: na etapa principal *ou* nos subitens (a soma sobe). O banco bloqueia os dois ao mesmo tempo.
- **Cronograma**: datas opcionais; a primeira gravação vira a linha de base, as seguintes são replanejamento (base só o administrador altera).
- **Desembolso previsto** mensal (original e revisado) × realizado na mesma base da taxa de administração.
- **Plano de contratação** com prazos de cotar/contratar e alerta de atraso no início.
- **Empreitada global**: o contrato pode ter rateio por etapa e cada medição informa a etapa.
- **Entrada dos dados**: importação de planilha (modelo padrão ou planilha da engenharia, reconhecida pelos cabeçalhos), cadastro na tela ou cópia de outra obra.
