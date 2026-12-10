#!/bin/bash
# Recria o banco local "app" a partir das migrations + carga de teste (rodar como root; usa o usuário postgres).
# Uso: dev/reset_local.sh [arquivo_de_carga.sql]
set -e
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
CARGA="${1:-}"
TMP=/var/tmp/sc; mkdir -p $TMP
cp "$RAIZ"/scripts/supabase_stub.sql "$RAIZ"/supabase/migrations/*.sql "$RAIZ"/dev/seed_local*.sql $TMP/
# A carga gerada por scripts/gera_importacao_planilha.py usa o uuid do admin passado na geração;
# aqui ele é trocado pelo admin fictício do seed local.
if [ -n "$CARGA" ]; then
  ADM=$(grep -oP "pg_temp.me\(\).*?select '\K[0-9a-f-]{36}" "$CARGA" | head -1)
  sed "s/$ADM/99999999-9999-9999-9999-999999999999/g" "$CARGA" > $TMP/carga.sql
fi
chmod -R a+r $TMP
su postgres -c "
P='psql -h /var/tmp/pgtest -p 54329 -v ON_ERROR_STOP=1 -q'
\$P -d postgres -c \"select pg_terminate_backend(pid) from pg_stat_activity where datname='app' and pid<>pg_backend_pid()\" >/dev/null
dropdb -h /var/tmp/pgtest -p 54329 --if-exists app
createdb -h /var/tmp/pgtest -p 54329 app
cd $TMP
for f in supabase_stub.sql 0*.sql seed_local.sql; do \$P -d app -f \$f >/dev/null 2>&1 || { echo FALHA \$f; exit 1; }; done
[ -n '$CARGA' ] && { \$P -1 -d app -f carga.sql >/dev/null 2>&1 || { echo FALHA carga; exit 1; }; }
\$P -d app -f seed_local_perfis.sql >/dev/null
\$P -d app -c \"do \\\$\\\$ begin if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator login password 'dev' noinherit; end if; end \\\$\\\$; grant anon, authenticated to authenticator;\" >/dev/null
"
echo "banco local recriado"
