#!/usr/bin/env bash
# Ensaio de uma migration sobre a RESTAURAÇÃO do backup mais recente, num Postgres 17 descartável (nunca no Supabase).
# Num postgres:17.11 com o age. Ambiente:
#   BACKUP_DIR    pasta dos studyflow-*.dump.age (pega o mais recente pelo nome, que leva a data UTC); ou
#   BACKUP_FILE   um arquivo específico (vale mais que BACKUP_DIR)
#   AGE_IDENTITY  o arquivo da chave PRIVADA age
#   RESTORE_URL   o servidor descartável (banco de manutenção; o ensaio cria um banco novo e o apaga no fim)
#   MIGRATION_FILE  a migration (padrão: a 0016). O nome escolhe o PERFIL das checagens (0016, 0017, 0018 ou 0019); outro nome é recusado
#   EXPECT_RLS / EXPECT_RLS_AFTER  tabelas, com RLS, políticas antes e depois (0016: 17 17 34 nos dois; 0017: 17 17 34 e 18 18 36;
#                 0018: 18 18 36 e 19 19 39; 0019: 19 19 39 nos dois)
#   CASES_FILE    opcional: casos de banco que rodam em BEGIN ... ROLLBACK depois da migration
#   ENSAIO_ACEITA_ANTIGO=1  aceita backup com mais de 48 h;  KEEP_DB=1  não apaga o banco do ensaio
# Confere, cada checagem com o próprio rótulo (todas rodam, e o fim lista as reprovadas):
#   perfil 0016: coluna note, 3 CHECKs pelo nome, 0 notas, privilégio do studyflow_backup, leitura do studyflow_api sob RLS,
#   privilégio de gravar do studyflow_api, RLS e políticas iguais, contagem e md5 por tabela iguais antes e depois
#   (o md5 ignora a coluna note, então uma coluna a mais em QUALQUER outra tabela também reprova)
#   perfil 0017 (tabela time_entry_selections): colunas, constraints pelo nome (validadas, ações de apagar e atualizar, a adiável),
#   índices, unicidade em time_entries, RLS e as 2 políticas, privilégios (API lê e grava, backup só lê, ninguém mais),
#   sonda de escrita da API (chega até a FK) e do backup (recusada), tabela nova vazia, RLS 18 18 36, e contagem e md5
#   das 17 tabelas antigas iguais antes e depois (sem filtrar coluna nenhuma)
#   perfil 0018 (tabela activity_events, só inserção): colunas (identity), constraints pelo nome (validadas, a lista de 50 ações, a FK
#   do undo_of), índices e definições, os 2 triggers, RLS e as 3 políticas, privilégios da tabela (API lê e insere, backup lê) e da
#   sequência (API nada, backup lê), ninguém mais nas duas ACLs, sondas (a API insere e é recusada em UPDATE e DELETE; o backup é
#   recusado no INSERT e lê a sequência; o dono recebe o erro do trigger), tabela vazia, RLS 19 19 39, e as 18 tabelas antigas iguais
#   perfil 0019 (acesso na Atividade, só CHECKs): constraints pelo nome (a nova activity_events_access_id), 53 ações, as 11 entidades,
#   a definição da regra do UUID nulo, sondas da API (acesso com o UUID nulo entra; acesso com outro id e tarefa com o UUID nulo são
#   recusados pela regra nova), RLS 19 19 39 antes e depois, e as 19 tabelas iguais (activity_events inclusive: a migração não escreve)
# Nada aqui imprime dado do banco: só nomes de tabela, contagens, e linhas "ERROR:" (nunca DETAIL nem CONTEXT)
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source "$here/restauro-comum.sh"

need AGE_IDENTITY RESTORE_URL
[ -s "$AGE_IDENTITY" ] || fail "AGE_IDENTITY não aponta pra um arquivo"
MIGRATION_FILE=${MIGRATION_FILE:-/migrations/0016_add_note_to_time_entries.sql}
[ -s "$MIGRATION_FILE" ] || fail "MIGRATION_FILE não aponta pra um arquivo"
# O perfil: o que a migration acrescenta e, portanto, o que se confere. IGNORE_KEY = a chave que o md5 não olha
# (a coluna que a própria migration acrescenta); NEW_TABLES = tabelas que só existem depois
case "$(basename "$MIGRATION_FILE")" in
  0016_*) PROFILE=0016; IGNORE_KEY=note; NEW_TABLES=''; EXPECT_RLS=${EXPECT_RLS:-17 17 34}; EXPECT_RLS_AFTER=${EXPECT_RLS_AFTER:-$EXPECT_RLS} ;;
  0017_*) PROFILE=0017; IGNORE_KEY=''; NEW_TABLES='time_entry_selections'; EXPECT_RLS=${EXPECT_RLS:-17 17 34}; EXPECT_RLS_AFTER=${EXPECT_RLS_AFTER:-18 18 36} ;;
  0018_*) PROFILE=0018; IGNORE_KEY=''; NEW_TABLES='activity_events'; EXPECT_RLS=${EXPECT_RLS:-18 18 36}; EXPECT_RLS_AFTER=${EXPECT_RLS_AFTER:-19 19 39} ;;
  0019_*) PROFILE=0019; IGNORE_KEY=''; NEW_TABLES=''; EXPECT_RLS=${EXPECT_RLS:-19 19 39}; EXPECT_RLS_AFTER=${EXPECT_RLS_AFTER:-$EXPECT_RLS} ;;
  *) fail "sem perfil de checagem pra essa migration (só 0016, 0017, 0018 e 0019): $(basename "$MIGRATION_FILE")" ;;
esac
MAX_AGE_HOURS=48

# 1. O backup: o mais recente da pasta, e recente de verdade
if [ -n "${BACKUP_FILE:-}" ]; then
  backup=$BACKUP_FILE
else
  need BACKUP_DIR
  backup=$(ls "$BACKUP_DIR"/studyflow-*.dump.age 2>/dev/null | sort | tail -n 1 || true)
  [ -n "$backup" ] || fail "nenhum studyflow-*.dump.age em BACKUP_DIR"
fi
[ -s "$backup" ] || fail "o backup não existe"
base=$(basename "$backup")
[[ "$base" =~ ^studyflow-([0-9]{8})-([0-9]{6})\.dump\.age$ ]] || fail "o nome do backup não tem a data UTC (studyflow-AAAAMMDD-HHMMSS.dump.age)"
d=${BASH_REMATCH[1]}
t=${BASH_REMATCH[2]}
made=$(date -u -d "${d:0:4}-${d:4:2}-${d:6:2} ${t:0:2}:${t:2:2}:${t:4:2}" +%s) || fail "data do backup ilegível"
age_h=$((($(date -u +%s) - made) / 3600))
echo "backup: $base (feito há ${age_h} h)"
if [ "$age_h" -gt "$MAX_AGE_HOURS" ] && [ "${ENSAIO_ACEITA_ANTIGO:-}" != 1 ]; then
  fail "o backup tem mais de $MAX_AGE_HOURS h: faça um novo (ou ENSAIO_ACEITA_ANTIGO=1)"
fi

tmp=$(mktemp -d)
db=
admin_url=$RESTORE_URL
cleanup() {
  if [ -n "$db" ] && [[ "$db" == studyflow_restauro_* ]]; then
    if [ "${KEEP_DB:-}" = 1 ]; then
      echo "KEEP_DB=1: o banco $db ficou"
    else
      psql "$admin_url" -X -q -c "DROP DATABASE IF EXISTS $db WITH (FORCE)" >/dev/null 2>&1 && echo "banco do ensaio descartado: $db"
    fi
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT

problems=()
problem() {
  problems+=("$*")
  echo "REPROVADO: $*" >&2
}

# Só as linhas ERROR: de um arquivo de erros (o DETAIL e o CONTEXT podem trazer uma linha de dado)
only_errors() { grep -E 'ERROR:' "$1" | grep -vE '^(DETAIL|CONTEXT|HINT)' || true; }

# 2. Restauração
db=$(prepare_target "$RESTORE_URL")
target=$(db_url "$RESTORE_URL" "$db")
age -d -i "$AGE_IDENTITY" "$backup" |
  pg_restore --exit-on-error --single-transaction -d "$target" 2>"$tmp/restore.err" || {
  only_errors "$tmp/restore.err" >&2
  explain_restore_failure "$tmp/restore.err"
  fail "a restauração falhou (a chave abre este arquivo?)"
}
echo "backup restaurado em $db"

q() { psql "$target" -X -q -A -t -v ON_ERROR_STOP=1 "$@"; }

# Mesmas somas do restauro-comum, mas sobre o jsonb SEM a chave IGNORE_KEY (a coluna que a migration acrescenta; vazia = nenhuma)
note_sums() {
  psql "$target" -X -q -A -t -F ' ' -v ON_ERROR_STOP=1 -v "ignore=$IGNORE_KEY" <<'SQL'
SET TIME ZONE 'UTC'; SET datestyle = ISO; SET extra_float_digits = 3;
SELECT format('SELECT %L, count(*), md5(coalesce(string_agg((to_jsonb(t) - %L)::text, %L ORDER BY (to_jsonb(t) - %L)::text COLLATE "C"), %L)) FROM public.%I t', c.relname, :'ignore', E'\n', :'ignore', '', c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY c.relname \gexec
SQL
}

# "C tabela" = a contagem difere; "M tabela" = a contagem é igual e o md5 difere (uma checagem não cobre a outra)
diff_sums() {
  awk -v new="$NEW_TABLES" 'BEGIN { n = split(new, a, " "); for (i = 1; i <= n; i++) isnew[a[i]] = 1 }
    NR == FNR { c[$1] = $2; m[$1] = $3; next }
    { seen[$1] = 1; if ($1 in isnew) next; if (!($1 in c) || c[$1] != $2) print "C " $1; else if (m[$1] != $3) print "M " $1 }
    END { for (t in c) if (!(t in seen)) print "C " t }' "$1" "$2" | sort -u
}

rls_counts() { check_restored "$target" | sed 's/.*= //'; }

# 3. Antes
has_note=$(q -c "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'time_entries' AND column_name = 'note'")
if [ "$PROFILE" = 0016 ]; then
  [ "$has_note" = 0 ] || fail "o backup já tem a coluna note: a migration já foi aplicada no banco de origem"
else
  [ "$has_note" = 1 ] || fail "o backup é anterior à 0016 (sem a coluna note): aplique a 0016 antes"
  has_table=$(q -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'time_entry_selections'")
  if [ "$PROFILE" = 0017 ]; then
    [ "$has_table" = 0 ] || fail "o backup já tem a tabela time_entry_selections: a migration já foi aplicada no banco de origem"
  else
    [ "$has_table" = 1 ] || fail "o backup é anterior à 0017 (sem a tabela time_entry_selections): aplique a 0017 antes"
    has_events=$(q -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'activity_events'")
    if [ "$PROFILE" = 0018 ]; then
      [ "$has_events" = 0 ] || fail "o backup já tem a tabela activity_events: a migration já foi aplicada no banco de origem"
    else
      [ "$has_events" = 1 ] || fail "o backup é anterior à 0018 (sem a tabela activity_events): aplique a 0018 antes"
      has_access=$(q -c "SELECT count(*) FROM pg_constraint WHERE conname = 'activity_events_access_id'")
      [ "$has_access" = 0 ] || fail "o backup já tem a regra activity_events_access_id: a migration já foi aplicada no banco de origem"
    fi
  fi
fi
rls_before=$(rls_counts)
[ "$rls_before" = "$EXPECT_RLS" ] || fail "antes: tabelas, com RLS, políticas = $rls_before (esperado $EXPECT_RLS)"
note_sums >"$tmp/antes.txt"
echo "antes: $(wc -l <"$tmp/antes.txt") tabelas, $(awk '{s += $2} END {print s + 0}' "$tmp/antes.txt") linhas, RLS e políticas = $rls_before"
sessions_before=$(awk '$1 == "time_entries" { print $2 }' "$tmp/antes.txt")

# 4. A migration, como o roteiro: uma transação, para no primeiro erro
if ! psql "$target" -X -q -1 -v ON_ERROR_STOP=1 -f "$MIGRATION_FILE" >/dev/null 2>"$tmp/mig.err"; then
  only_errors "$tmp/mig.err" >&2
  if [ "$PROFILE" = 0016 ]; then
    left=$(q -c "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'time_entries' AND column_name = 'note'")
    [ "$left" = 0 ] || problem "migration não atômica: a coluna note ficou depois do erro"
  elif [ "$PROFILE" = 0017 ]; then
    left=$(q -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'time_entry_selections'")
    [ "$left" = 0 ] || problem "migration não atômica: a tabela time_entry_selections ficou depois do erro"
    left=$(q -c "SELECT count(*) FROM pg_constraint WHERE conname = 'time_entries_id_execution_estimated_key'")
    [ "$left" = 0 ] || problem "migration não atômica: a unicidade em time_entries ficou depois do erro"
  elif [ "$PROFILE" = 0019 ]; then
    left=$(q -c "SELECT count(*) FROM pg_constraint WHERE conname = 'activity_events_access_id'")
    [ "$left" = 0 ] || problem "migration não atômica: a regra activity_events_access_id ficou depois do erro"
    left=$(q -c "SELECT count(*) FROM pg_constraint WHERE conname = 'activity_events_action_valid' AND pg_get_constraintdef(oid) LIKE '%acesso.%'")
    [ "$left" = 0 ] || problem "migration não atômica: a lista de ações ficou com as de acesso depois do erro"
  else
    left=$(q -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'activity_events'")
    [ "$left" = 0 ] || problem "migration não atômica: a tabela activity_events ficou depois do erro"
    left=$(q -c "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('activity_events_fill', 'activity_events_insert_only')")
    [ "$left" = 0 ] || problem "migration não atômica: as funções dos triggers de activity_events ficaram depois do erro"
  fi
  [ "${#problems[@]}" -eq 0 ] || fail "A migration falhou e deixou rastro"
  fail "A migration falhou: nada foi aplicado (a transação do -1 desfez tudo)"
fi
echo "migration aplicada: $(basename "$MIGRATION_FILE")"

# 5. Depois, uma checagem por rótulo
if [ "$PROFILE" = 0016 ]; then
col=$(q -c "SELECT data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '-') FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'time_entries' AND column_name = 'note'")
[ "$col" = 'text YES -' ] || problem "tipo da coluna note: '${col:-ausente}' (esperado: text YES -)"

checks=$(q -c "SELECT coalesce(string_agg(conname, ',' ORDER BY conname), '') FROM pg_constraint WHERE conrelid = 'public.time_entries'::regclass AND convalidated AND conname IN ('time_entries_note_not_blank', 'time_entries_note_length', 'time_entries_note_not_estimated')")
[ "$checks" = 'time_entries_note_length,time_entries_note_not_blank,time_entries_note_not_estimated' ] ||
  problem "CHECKs pelo nome: '${checks:-nenhuma}' (esperadas as 3, validadas)"

notes=$(q -c "SELECT count(note) FROM public.time_entries" 2>/dev/null || echo ERRO)
[ "$notes" = 0 ] || problem "notas: $notes (esperado 0 notas)"

backup_read=$(q -c "SELECT has_column_privilege('studyflow_backup', 'public.time_entries', 'note', 'SELECT')")
[ "$backup_read" = t ] || problem "privilégio do studyflow_backup para ler note: $backup_read"

api_write=$(q -c "SELECT has_column_privilege('studyflow_api', 'public.time_entries', 'note', 'UPDATE')")
[ "$api_write" = t ] || problem "privilégio do studyflow_api para gravar note: $api_write"

# Como o backend novo lê: o papel da API, sob RLS, vê todas as sessões e lê a coluna
api_read=$(q -c "SET ROLE studyflow_api; SELECT count(*) || ' ' || count(note) FROM public.time_entries" 2>/dev/null | tail -n 1 || true)
# (só o 1º número conta aqui: quantas notas há é a checagem "notas", e uma não pode reprovar a outra)
[ "${api_read%% *}" = "$sessions_before" ] || problem "leitura de note pelo studyflow_api sob RLS: '${api_read:-erro}' (esperado $sessions_before sessões visíveis)"
elif [ "$PROFILE" = 0017 ]; then
# ---- perfil 0017: a tabela time_entry_selections
T=public.time_entry_selections
cols=$(q -c "SELECT coalesce(string_agg(column_name || ':' || data_type || ':' || is_nullable || ':' || is_generated, ',' ORDER BY ordinal_position), '') FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'time_entry_selections'")
want_cols='time_entry_id:uuid:NO:NEVER,task_execution_id:uuid:NO:NEVER,entry_estimated:boolean:NO:NEVER,selection_id:uuid:NO:NEVER,option_id:uuid:NO:NEVER,selection_multiple:boolean:NO:NEVER,selection_global:boolean:NO:NEVER,tag_id:uuid:YES:NEVER,root_tag_id:uuid:YES:NEVER,branch_tag_id:uuid:YES:ALWAYS,created_at:timestamp with time zone:NO:NEVER'
[ "$cols" = "$want_cols" ] || problem "colunas de time_entry_selections: '${cols:-ausente}'"

# nome:tipo:validada:apagar+atualizar+adiável+adiada (as FKs): RESTRICT = r, NO ACTION = a, CASCADE = c
cons=$(q -c "SELECT coalesce(string_agg(conname || ':' || contype::text || ':' || convalidated::int::text || ':' || CASE WHEN contype = 'f' THEN confdeltype::text || confupdtype::text || condeferrable::int::text || condeferred::int::text ELSE '-' END, ',' ORDER BY conname COLLATE \"C\"), '') FROM pg_constraint WHERE conrelid = 'public.time_entry_selections'::regclass")
want_cons='time_entry_selections_entry:f:1:ra00,time_entry_selections_execution_root:f:1:ra00,time_entry_selections_global:f:1:ra00,time_entry_selections_global_iff_no_tag:c:1:-,time_entry_selections_multiple:f:1:rc00,time_entry_selections_not_estimated:c:1:-,time_entry_selections_option_in_selection:f:1:ra00,time_entry_selections_pkey:p:1:-,time_entry_selections_selection_tag:f:1:ra00,time_entry_selections_tag_in_root:f:1:ra00,time_entry_selections_tag_on_path:f:1:aa11'
[ "$cons" = "$want_cons" ] || problem "constraints de time_entry_selections (nome, tipo, validada, apagar/atualizar/adiável): '${cons:-nenhuma}'"

idx=$(q -c "SELECT coalesce(string_agg(indexname, ',' ORDER BY indexname COLLATE \"C\"), '') FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'time_entry_selections'")
[ "$idx" = 'time_entry_selections_execution_idx,time_entry_selections_one_per_single,time_entry_selections_option_id_idx,time_entry_selections_pkey,time_entry_selections_selection_id_idx' ] ||
  problem "índices de time_entry_selections: '${idx:-nenhum}'"
single=$(q -c "SELECT count(*) FROM pg_indexes WHERE indexname = 'time_entry_selections_one_per_single' AND indexdef ~ 'UNIQUE.*\(time_entry_id, selection_id\).*WHERE \(NOT selection_multiple\)'")
[ "$single" = 1 ] || problem "índice da escolha única por sessão: não é único parcial em (time_entry_id, selection_id) WHERE NOT selection_multiple"
unique=$(q -c "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.time_entries'::regclass AND conname = 'time_entries_id_execution_estimated_key' AND convalidated")
[ "$unique" = 'UNIQUE (id, task_execution_id, estimated)' ] || problem "unicidade em time_entries: '${unique:-ausente}'"

rls=$(q -c "SELECT c.relrowsecurity::int || ' ' || coalesce((SELECT string_agg(polname, ',' ORDER BY polname COLLATE \"C\") FROM pg_policy WHERE polrelid = c.oid), '') FROM pg_class c WHERE c.oid = '$T'::regclass")
[ "$rls" = '1 api_todas,backup_leitura' ] || problem "RLS e políticas de time_entry_selections: '${rls:-ausente}' (esperado: ligado, api_todas e backup_leitura)"
pol=$(q -c "SELECT count(*) FROM pg_policy p WHERE p.polrelid = '$T'::regclass AND ((p.polname = 'api_todas' AND p.polcmd = '*' AND p.polroles = ARRAY['studyflow_api'::regrole::oid] AND pg_get_expr(p.polqual, p.polrelid) = 'true' AND pg_get_expr(p.polwithcheck, p.polrelid) = 'true') OR (p.polname = 'backup_leitura' AND p.polcmd = 'r' AND p.polroles = ARRAY['studyflow_backup'::regrole::oid] AND pg_get_expr(p.polqual, p.polrelid) = 'true'))")
[ "$pol" = 2 ] || problem "políticas de time_entry_selections: só $pol das 2 têm o papel, o comando e o predicado esperados"

priv=$(q -c "SELECT has_table_privilege('studyflow_api', '$T', 'SELECT')::int::text || has_table_privilege('studyflow_api', '$T', 'INSERT')::int::text || has_table_privilege('studyflow_api', '$T', 'UPDATE')::int::text || has_table_privilege('studyflow_api', '$T', 'DELETE')::int::text || has_table_privilege('studyflow_api', '$T', 'TRUNCATE')::int::text || ' ' || has_table_privilege('studyflow_backup', '$T', 'SELECT')::int::text || has_table_privilege('studyflow_backup', '$T', 'INSERT')::int::text || has_table_privilege('studyflow_backup', '$T', 'UPDATE')::int::text || has_table_privilege('studyflow_backup', '$T', 'DELETE')::int::text")
[ "$priv" = '11110 1000' ] || problem "privilégios de time_entry_selections (API: ler, inserir, alterar, apagar, truncar; backup: ler, inserir, alterar, apagar): '$priv' (esperado 11110 1000)"
others=$(q -c "SELECT count(*) FROM aclexplode((SELECT relacl FROM pg_class WHERE oid = '$T'::regclass)) a WHERE a.grantee NOT IN ((SELECT relowner FROM pg_class WHERE oid = '$T'::regclass), 'studyflow_api'::regrole::oid, 'studyflow_backup'::regrole::oid)")
[ "$others" = 0 ] || problem "time_entry_selections dá privilégio a outro papel (PUBLIC, anon, authenticated, service_role...): $others"

# Sonda de escrita: ids falsos que satisfazem as CHECKs, então o erro tem que vir da FK (23503), nunca de privilégio, RLS ou CHECK.
# Só a linha ERROR: aparece (nunca DETAIL nem dado)
probe() {
  psql "$target" -X -q -A -t -v ON_ERROR_STOP=0 <<SQL 2>&1 | grep -E 'ERROR:' | head -n 1 || true
BEGIN;
SET LOCAL ROLE $1;
INSERT INTO public.time_entry_selections (time_entry_id, task_execution_id, entry_estimated, selection_id, option_id, selection_multiple, selection_global, tag_id, root_tag_id)
VALUES (gen_random_uuid(), gen_random_uuid(), false, gen_random_uuid(), gen_random_uuid(), false, false, gen_random_uuid(), gen_random_uuid());
ROLLBACK;
SQL
}
api_probe=$(probe studyflow_api)
case "$api_probe" in
  *'violates foreign key constraint'*) ;;
  *) problem "sonda de escrita do studyflow_api: '${api_probe:-sem erro}' (esperado: chegar até a FK, com violates foreign key constraint)" ;;
esac
backup_probe=$(probe studyflow_backup)
case "$backup_probe" in
  *'permission denied'*) ;;
  *) problem "sonda de escrita do studyflow_backup: '${backup_probe:-sem erro}' (esperado: permission denied)" ;;
esac
api_read=$(q -c "SET ROLE studyflow_api; SELECT count(*) FROM public.time_entry_selections" 2>/dev/null | tail -n 1 || true)
[ "$api_read" = 0 ] || problem "leitura de time_entry_selections pelo studyflow_api sob RLS: '${api_read:-erro}' (esperado 0 linhas)"
backup_read=$(q -c "SET ROLE studyflow_backup; SELECT count(*) FROM public.time_entry_selections" 2>/dev/null | tail -n 1 || true)
[ "$backup_read" = 0 ] || problem "leitura de time_entry_selections pelo studyflow_backup: '${backup_read:-erro}' (esperado 0 linhas)"
rows=$(q -c "SELECT count(*) FROM public.time_entry_selections" 2>/dev/null || echo ERRO)
[ "$rows" = 0 ] || problem "time_entry_selections nasce com $rows linhas (esperado 0)"
elif [ "$PROFILE" = 0019 ]; then
# ---- perfil 0019: acesso na Atividade (só as CHECKs de activity_events)
T=public.activity_events
cons=$(q -c "SELECT coalesce(string_agg(conname || ':' || contype::text || ':' || convalidated::int::text, ',' ORDER BY conname COLLATE \"C\"), '') FROM pg_constraint WHERE conrelid = '$T'::regclass")
want_cons='activity_events_access_id:c:1,activity_events_action_entity:c:1,activity_events_action_valid:c:1,activity_events_after_object:c:1,activity_events_before_object:c:1,activity_events_entity_valid:c:1,activity_events_execution:c:1,activity_events_no_text:c:1,activity_events_pkey:p:1,activity_events_sides:c:1,activity_events_size:c:1,activity_events_undo_of:f:1,activity_events_undo_order:c:1'
[ "$cons" = "$want_cons" ] || problem "constraints de activity_events (nome, tipo, validada): '${cons:-nenhuma}'"
actions=$(q -c "SELECT count(*) FROM regexp_matches((SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = '$T'::regclass AND conname = 'activity_events_action_valid'), '''([a-z_]+\.[a-z_]+)''', 'g')")
[ "$actions" = 53 ] || problem "lista de ações de activity_events: $actions (esperado 53)"
access_actions=$(q -c "SELECT coalesce(string_agg(m[1], ',' ORDER BY m[1]), '') FROM regexp_matches((SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = '$T'::regclass AND conname = 'activity_events_action_valid'), '''(acesso\.[a-z_]+)''', 'g') AS m")
[ "$access_actions" = 'acesso.aberto,acesso.encerrado,acesso.recusado' ] || problem "ações de acesso: '${access_actions:-nenhuma}'"
ents=$(q -c "SELECT coalesce(string_agg(m[1], ',' ORDER BY m[1] COLLATE \"C\"), '') FROM regexp_matches((SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = '$T'::regclass AND conname = 'activity_events_entity_valid'), '''([a-z_]+)''', 'g') AS m")
[ "$ents" = 'acesso,exercicio,medida,obra,opcao,registro,selecao,sessao,tag,tarefa,tipo_medida' ] || problem "entidades de activity_events: '${ents:-nenhuma}'"
rule=$(q -c "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = '$T'::regclass AND conname = 'activity_events_access_id'")
[ "$rule" = "CHECK (((entity = 'acesso'::text) = (entity_id = '00000000-0000-0000-0000-000000000000'::uuid)))" ] || problem "regra do UUID nulo: '${rule:-ausente}'"
# Sondas do papel da API, cada uma numa transação desfeita; só a linha ERROR: aparece (nunca DETAIL nem dado)
probe19() {
  psql "$target" -X -q -A -t -v ON_ERROR_STOP=0 <<SQL 2>&1 | grep -E 'ERROR:' | head -n 1 || true
BEGIN;
SET LOCAL ROLE studyflow_api;
INSERT INTO public.activity_events (action, entity, entity_id, after) VALUES ('$1', '$2', $3, '{"expiresAt": "2027-01-31T12:00:00.000Z"}');
ROLLBACK;
SQL
}
NIL="'00000000-0000-0000-0000-000000000000'"
p=$(probe19 acesso.aberto acesso "$NIL")
[ -z "$p" ] || problem "sonda: a API insere acesso.aberto com o UUID nulo: '$p' (esperado: sem erro)"
p=$(probe19 acesso.aberto acesso 'gen_random_uuid()')
case "$p" in *activity_events_access_id*) ;; *) problem "sonda: acesso com outro id: '${p:-sem erro}' (esperado: recusado pela activity_events_access_id)" ;; esac
p=$(probe19 tarefa.criada tarefa "$NIL")
case "$p" in *activity_events_access_id*) ;; *) problem "sonda: tarefa com o UUID nulo: '${p:-sem erro}' (esperado: recusado pela activity_events_access_id)" ;; esac
else
# ---- perfil 0018: a tabela activity_events (só inserção)
T=public.activity_events
S=public.activity_events_id_seq
cols=$(q -c "SELECT coalesce(string_agg(column_name || ':' || data_type || ':' || is_nullable || ':' || is_identity || ':' || coalesce(identity_generation, '-'), ',' ORDER BY ordinal_position), '') FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'activity_events'")
want_cols='id:bigint:NO:YES:ALWAYS,occurred_at:timestamp with time zone:NO:NO:-,tx:bigint:NO:NO:-,action:text:NO:NO:-,entity:text:NO:NO:-,entity_id:uuid:NO:NO:-,execution_id:uuid:YES:NO:-,before:jsonb:YES:NO:-,after:jsonb:YES:NO:-,undo_of:bigint:YES:NO:-'
[ "$cols" = "$want_cols" ] || problem "colunas de activity_events: '${cols:-ausente}'"

cons=$(q -c "SELECT coalesce(string_agg(conname || ':' || contype::text || ':' || convalidated::int::text || ':' || CASE WHEN contype = 'f' THEN confdeltype::text || confupdtype::text || condeferrable::int::text || condeferred::int::text ELSE '-' END, ',' ORDER BY conname COLLATE \"C\"), '') FROM pg_constraint WHERE conrelid = '$T'::regclass")
want_cons='activity_events_action_entity:c:1:-,activity_events_action_valid:c:1:-,activity_events_after_object:c:1:-,activity_events_before_object:c:1:-,activity_events_entity_valid:c:1:-,activity_events_execution:c:1:-,activity_events_no_text:c:1:-,activity_events_pkey:p:1:-,activity_events_sides:c:1:-,activity_events_size:c:1:-,activity_events_undo_of:f:1:ra00,activity_events_undo_order:c:1:-'
[ "$cons" = "$want_cons" ] || problem "constraints de activity_events (nome, tipo, validada, apagar/atualizar/adiável): '${cons:-nenhuma}'"
actions=$(q -c "SELECT count(*) FROM regexp_matches((SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = '$T'::regclass AND conname = 'activity_events_action_valid'), '''([a-z_]+\.[a-z_]+)''', 'g')")
[ "$actions" = 50 ] || problem "lista de ações de activity_events: $actions (esperado 50)"

idx=$(q -c "SELECT coalesce(string_agg(indexname, ',' ORDER BY indexname COLLATE \"C\"), '') FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'activity_events'")
[ "$idx" = 'activity_events_entity_idx,activity_events_occurred_idx,activity_events_pkey,activity_events_undo_once' ] || problem "índices de activity_events: '${idx:-nenhum}'"
defs=$(q -c "SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'activity_events' AND ((indexname = 'activity_events_occurred_idx' AND indexdef ~ '\(occurred_at DESC, id DESC\)') OR (indexname = 'activity_events_entity_idx' AND indexdef ~ '\(entity, entity_id, occurred_at DESC\)') OR (indexname = 'activity_events_undo_once' AND indexdef ~ '^CREATE UNIQUE INDEX .*\(undo_of\) WHERE \(undo_of IS NOT NULL\)$'))")
[ "$defs" = 3 ] || problem "definições dos índices de activity_events: só $defs das 3 conferem"
# tgtype: linha 1, antes 2, insert 4, delete 8, update 16
trg=$(q -c "SELECT coalesce(string_agg(tgname || ':' || tgtype || ':' || tgenabled::text, ',' ORDER BY tgname), '') FROM pg_trigger WHERE tgrelid = '$T'::regclass AND NOT tgisinternal")
[ "$trg" = 'activity_events_fill:7:O,activity_events_insert_only:27:O' ] || problem "triggers de activity_events: '${trg:-nenhum}'"

rls=$(q -c "SELECT c.relrowsecurity::int || ' ' || coalesce((SELECT string_agg(polname, ',' ORDER BY polname COLLATE \"C\") FROM pg_policy WHERE polrelid = c.oid), '') FROM pg_class c WHERE c.oid = '$T'::regclass")
[ "$rls" = '1 api_insercao,api_leitura,backup_leitura' ] || problem "RLS e políticas de activity_events: '${rls:-ausente}' (esperado: ligado, api_insercao, api_leitura e backup_leitura)"
pol=$(q -c "SELECT count(*) FROM pg_policy p WHERE p.polrelid = '$T'::regclass AND ((p.polname = 'api_leitura' AND p.polcmd = 'r' AND p.polroles = ARRAY['studyflow_api'::regrole::oid] AND pg_get_expr(p.polqual, p.polrelid) = 'true') OR (p.polname = 'api_insercao' AND p.polcmd = 'a' AND p.polroles = ARRAY['studyflow_api'::regrole::oid] AND pg_get_expr(p.polwithcheck, p.polrelid) = 'true') OR (p.polname = 'backup_leitura' AND p.polcmd = 'r' AND p.polroles = ARRAY['studyflow_backup'::regrole::oid] AND pg_get_expr(p.polqual, p.polrelid) = 'true'))")
[ "$pol" = 3 ] || problem "políticas de activity_events: só $pol das 3 têm o papel, o comando e o predicado esperados"

priv=$(q -c "SELECT has_table_privilege('studyflow_api', '$T', 'SELECT')::int::text || has_table_privilege('studyflow_api', '$T', 'INSERT')::int::text || has_table_privilege('studyflow_api', '$T', 'UPDATE')::int::text || has_table_privilege('studyflow_api', '$T', 'DELETE')::int::text || has_table_privilege('studyflow_api', '$T', 'TRUNCATE')::int::text || ' ' || has_table_privilege('studyflow_backup', '$T', 'SELECT')::int::text || has_table_privilege('studyflow_backup', '$T', 'INSERT')::int::text || has_table_privilege('studyflow_backup', '$T', 'UPDATE')::int::text || has_table_privilege('studyflow_backup', '$T', 'DELETE')::int::text")
[ "$priv" = '11000 1000' ] || problem "privilégios de activity_events (API: ler, inserir, alterar, apagar, truncar; backup: ler, inserir, alterar, apagar): '$priv' (esperado 11000 1000)"
seqpriv=$(q -c "SELECT has_sequence_privilege('studyflow_api', '$S', 'SELECT')::int::text || has_sequence_privilege('studyflow_api', '$S', 'USAGE')::int::text || has_sequence_privilege('studyflow_api', '$S', 'UPDATE')::int::text || ' ' || has_sequence_privilege('studyflow_backup', '$S', 'SELECT')::int::text || has_sequence_privilege('studyflow_backup', '$S', 'USAGE')::int::text || has_sequence_privilege('studyflow_backup', '$S', 'UPDATE')::int::text")
[ "$seqpriv" = '000 100' ] || problem "privilégios da sequência de activity_events (API: ler, usar, alterar; backup: ler, usar, alterar): '$seqpriv' (esperado 000 100)"
others=$(q -c "SELECT count(*) FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE c.oid IN ('$T'::regclass, '$S'::regclass) AND a.grantee NOT IN (c.relowner, 'studyflow_api'::regrole::oid, 'studyflow_backup'::regrole::oid)")
[ "$others" = 0 ] || problem "activity_events ou a sequência dá privilégio a outro papel (PUBLIC, anon, authenticated, service_role...): $others"

# Sondas, cada uma numa transação desfeita; só a linha ERROR: aparece (nunca DETAIL nem dado)
EVENT="INSERT INTO public.activity_events (action, entity, entity_id, after) VALUES ('tarefa.criada', 'tarefa', gen_random_uuid(), '{\"title\": \"sonda\"}')"
probe18() {
  psql "$target" -X -q -A -t -v ON_ERROR_STOP=0 <<SQL 2>&1 | grep -E 'ERROR:' | head -n 1 || true
BEGIN;
$1
${2:+SET LOCAL ROLE $2;}
$3;
ROLLBACK;
SQL
}
p=$(probe18 '' studyflow_api "$EVENT")
[ -z "$p" ] || problem "sonda de inserção do studyflow_api: '$p' (esperado: inserir sem erro)"
p=$(probe18 "$EVENT;" studyflow_api 'UPDATE public.activity_events SET action = action')
case "$p" in *'permission denied'*) ;; *) problem "sonda de UPDATE do studyflow_api: '${p:-sem erro}' (esperado: permission denied)" ;; esac
p=$(probe18 "$EVENT;" studyflow_api 'DELETE FROM public.activity_events')
case "$p" in *'permission denied'*) ;; *) problem "sonda de DELETE do studyflow_api: '${p:-sem erro}' (esperado: permission denied)" ;; esac
p=$(probe18 '' studyflow_backup "$EVENT")
case "$p" in *'permission denied'*) ;; *) problem "sonda de inserção do studyflow_backup: '${p:-sem erro}' (esperado: permission denied)" ;; esac
p=$(probe18 '' studyflow_backup 'SELECT last_value, is_called FROM public.activity_events_id_seq')
[ -z "$p" ] || problem "sonda de leitura da sequência pelo studyflow_backup: '$p' (esperado: ler sem erro; o pg_dump precisa)"
p=$(probe18 "$EVENT;" '' 'UPDATE public.activity_events SET action = action')
case "$p" in *'só aceita inserção'*) ;; *) problem "sonda do dono (UPDATE): '${p:-sem erro}' (esperado: o erro do trigger, só aceita inserção)" ;; esac
p=$(probe18 "$EVENT;" '' 'DELETE FROM public.activity_events')
case "$p" in *'só aceita inserção'*) ;; *) problem "sonda do dono (DELETE): '${p:-sem erro}' (esperado: o erro do trigger, só aceita inserção)" ;; esac
api_read=$(q -c "SET ROLE studyflow_api; SELECT count(*) FROM public.activity_events" 2>/dev/null | tail -n 1 || true)
[ "$api_read" = 0 ] || problem "leitura de activity_events pelo studyflow_api sob RLS: '${api_read:-erro}' (esperado 0 linhas)"
backup_read=$(q -c "SET ROLE studyflow_backup; SELECT count(*) FROM public.activity_events" 2>/dev/null | tail -n 1 || true)
[ "$backup_read" = 0 ] || problem "leitura de activity_events pelo studyflow_backup: '${backup_read:-erro}' (esperado 0 linhas)"
rows=$(q -c "SELECT count(*) FROM public.activity_events" 2>/dev/null || echo ERRO)
[ "$rows" = 0 ] || problem "activity_events nasce com $rows linhas (esperado 0)"
fi

rls_after=$(rls_counts)
[ "$rls_after" = "$EXPECT_RLS_AFTER" ] || problem "RLS e políticas depois da migration: $rls_after (antes $rls_before)"

note_sums >"$tmp/depois.txt"
diff_sums "$tmp/antes.txt" "$tmp/depois.txt" >"$tmp/dif.txt"
counts_bad=$(awk '$1 == "C" { print $2 }' "$tmp/dif.txt" | paste -sd, -)
md5_bad=$(awk '$1 == "M" { print $2 }' "$tmp/dif.txt" | paste -sd, -)
[ -z "$counts_bad" ] || problem "contagem de linhas mudou: $counts_bad"
[ -z "$md5_bad" ] || problem "conteúdo (md5${IGNORE_KEY:+, sem a coluna $IGNORE_KEY}) mudou: $md5_bad"

# 6. Casos de banco: BEGIN ... ROLLBACK, saída só ERROR: e o "N de N"; depois, as somas de novo (rollback de verdade)
if [ -n "${CASES_FILE:-}" ]; then
  [ -s "$CASES_FILE" ] || fail "CASES_FILE não aponta pra um arquivo"
  {
    echo 'BEGIN;'
    cat "$CASES_FILE"
    echo 'ROLLBACK;'
  } | psql "$target" -X -q -A -t -v ON_ERROR_STOP=1 >"$tmp/cases.out" 2>"$tmp/cases.err" || {
    only_errors "$tmp/cases.err" >&2
    problem "casos de banco: o psql parou com erro"
  }
  total=$(grep -E '^[0-9]+ de [0-9]+$' "$tmp/cases.out" | tail -n 1 || true)
  failed=$(grep -c '^FALHOU' "$tmp/cases.out" || true)
  echo "casos de banco: ${total:-sem linha N de N} (falharam: $failed)"
  # Só o nome do caso (texto escrito no arquivo de casos, nunca dado do banco), pra saber qual falhou
  grep '^FALHOU' "$tmp/cases.out" | cut -d'|' -f2 | cut -c1-120 | sed 's/^ */  caso reprovado: /' || true
  if [[ "$total" =~ ^([0-9]+)\ de\ ([0-9]+)$ ]] && [ "${BASH_REMATCH[1]}" = "${BASH_REMATCH[2]}" ] && [ "${BASH_REMATCH[2]}" -gt 0 ]; then
    :
  else
    problem "casos de banco: ${total:-sem a linha N de N}"
  fi
  note_sums >"$tmp/depois-casos.txt"
  cmp -s "$tmp/depois.txt" "$tmp/depois-casos.txt" || problem "os casos de banco deixaram resíduo (as somas mudaram depois do ROLLBACK)"
fi

if [ "${#problems[@]}" -gt 0 ]; then
  echo "ERRO: ensaio reprovado em ${#problems[@]} checagem(ns):" >&2
  printf '  - %s\n' "${problems[@]}" >&2
  exit 1
fi
echo "OK: ensaio da migração: $(wc -l <"$tmp/antes.txt") tabelas, $(awk '{s += $2} END {print s + 0}' "$tmp/antes.txt") linhas, contagem e md5 iguais antes e depois, $(case "$PROFILE" in 0016) echo 'nota em 0 linhas' ;; 0019) echo 'nenhuma tabela nova' ;; *) echo 'tabela nova vazia' ;; esac), RLS e políticas = $rls_after"
