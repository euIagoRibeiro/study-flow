-- Eventos da Atividade (migration 0018, activity_events): só inserção em três camadas, cada uma provada SOZINHA (privilégios,
-- trigger, RLS), como a API e o backup enxergam a tabela e a sequência (a primeira do schema), a hora e o tx forçados pelo banco, o
-- agrupamento de um pedido pelo par (tx, occurred_at), e cada CHECK recusando o seu caso e aceitando o vizinho certo. Roda como o
-- dono (superusuário aqui) e troca de papel com SET LOCAL ROLE dentro de cada caso. Transação desfeita (o run.mjs): nada sobra.
-- Antes da migration, falha (a tabela não existe): é o controle. 0019: a entidade acesso (login, saída, senha errada), com o UUID
-- nulo como id (e só ela pode usá-lo); antes da 0019, os casos AC e K3/K4/K11 falham.
SET client_min_messages = warning;
CREATE TEMP TABLE resultado (caso text, ok boolean, detalhe text) ON COMMIT DROP;

CREATE FUNCTION pg_temp.como(papel text, sql text) RETURNS text AS $$
DECLARE n bigint;
BEGIN
  EXECUTE format('SET LOCAL ROLE %I', papel);
  EXECUTE sql;
  GET DIAGNOSTICS n = ROW_COUNT;
  RESET ROLE;
  RETURN 'ok ' || n;
EXCEPTION WHEN OTHERS THEN
  RETURN 'erro: ' || SQLERRM;
END $$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.espera(caso text, papel text, sql text, padrao text) RETURNS void AS $$
DECLARE r text := pg_temp.como(papel, sql);
BEGIN
  INSERT INTO resultado VALUES (caso, r ~ padrao, r);
END $$ LANGUAGE plpgsql;

-- Um evento válido de tarefa (o vizinho certo de cada CHECK), com o que se quiser trocar
CREATE FUNCTION pg_temp.evento(action text DEFAULT 'tarefa.criada', entity text DEFAULT 'tarefa',
  entity_id text DEFAULT 'gen_random_uuid()', execution_id text DEFAULT 'NULL', before text DEFAULT 'NULL',
  after text DEFAULT $j$'{"title": "inventada"}'$j$, undo_of text DEFAULT 'NULL') RETURNS text AS $$
  SELECT format('INSERT INTO activity_events (action, entity, entity_id, execution_id, before, after, undo_of) VALUES (%L, %L, %s, %s, %s::jsonb, %s::jsonb, %s)',
    action, entity, entity_id, execution_id, before, after, undo_of)
$$ LANGUAGE sql;

SELECT set_config('teste.dono', current_user, true);

-- ---- catálogo
INSERT INTO resultado
SELECT 'K1. colunas (nome:tipo:nulo:identity)',
  string_agg(column_name || ':' || data_type || ':' || is_nullable || ':' || is_identity, ',' ORDER BY ordinal_position) =
  'id:bigint:NO:YES,occurred_at:timestamp with time zone:NO:NO,tx:bigint:NO:NO,action:text:NO:NO,entity:text:NO:NO,entity_id:uuid:NO:NO,execution_id:uuid:YES:NO,before:jsonb:YES:NO,after:jsonb:YES:NO,undo_of:bigint:YES:NO',
  string_agg(column_name || ':' || data_type || ':' || is_nullable || ':' || is_identity, ',' ORDER BY ordinal_position)
FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'activity_events';

INSERT INTO resultado
SELECT 'K2. identity GENERATED ALWAYS', bool_and(identity_generation = 'ALWAYS'), string_agg(identity_generation, ',')
FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'activity_events' AND column_name = 'id';

INSERT INTO resultado
SELECT 'K3. constraints pelo nome (validadas)',
  string_agg(conname || ':' || contype::text || ':' || convalidated::int::text, ',' ORDER BY conname COLLATE "C") =
  'activity_events_access_id:c:1,activity_events_action_entity:c:1,activity_events_action_valid:c:1,activity_events_after_object:c:1,activity_events_before_object:c:1,activity_events_entity_valid:c:1,activity_events_execution:c:1,activity_events_no_text:c:1,activity_events_pkey:p:1,activity_events_sides:c:1,activity_events_size:c:1,activity_events_undo_of:f:1,activity_events_undo_order:c:1',
  string_agg(conname || ':' || contype::text || ':' || convalidated::int::text, ',' ORDER BY conname COLLATE "C")
FROM pg_constraint WHERE conrelid = to_regclass('public.activity_events');

INSERT INTO resultado
SELECT 'K4. a lista fechada tem as 53 ações', array_length(acoes, 1) = 53, array_length(acoes, 1) || ' ações'
FROM (SELECT (SELECT array_agg(m[1]) FROM regexp_matches(pg_get_constraintdef(oid), '''([a-z_]+\.[a-z_]+)''', 'g') AS m) AS acoes
      FROM pg_constraint WHERE conname = 'activity_events_action_valid') a;

INSERT INTO resultado
SELECT 'K11. a lista fechada de entidades (as 11, com acesso)',
  ents = 'acesso,exercicio,medida,obra,opcao,registro,selecao,sessao,tag,tarefa,tipo_medida', ents
FROM (SELECT (SELECT string_agg(m[1], ',' ORDER BY m[1] COLLATE "C") FROM regexp_matches(pg_get_constraintdef(oid), '''([a-z_]+)''', 'g') AS m) AS ents
      FROM pg_constraint WHERE conname = 'activity_events_entity_valid') e;

INSERT INTO resultado
SELECT 'K5. índices e as definições',
  count(*) FILTER (WHERE indexname = 'activity_events_occurred_idx' AND indexdef ~ '\(occurred_at DESC, id DESC\)') = 1
  AND count(*) FILTER (WHERE indexname = 'activity_events_entity_idx' AND indexdef ~ '\(entity, entity_id, occurred_at DESC\)') = 1
  AND count(*) FILTER (WHERE indexname = 'activity_events_undo_once' AND indexdef ~ '^CREATE UNIQUE INDEX .*\(undo_of\) WHERE \(undo_of IS NOT NULL\)$') = 1
  AND count(*) = 4,
  string_agg(indexname, ',' ORDER BY indexname)
FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'activity_events';

-- tgtype: linha 1, antes 2, insert 4, delete 8, update 16
INSERT INTO resultado
SELECT 'K6. triggers: força hora e tx no INSERT; recusa UPDATE e DELETE (habilitados)',
  string_agg(tgname || ':' || tgtype || ':' || tgenabled::text, ',' ORDER BY tgname) = 'activity_events_fill:7:O,activity_events_insert_only:27:O',
  string_agg(tgname || ':' || tgtype || ':' || tgenabled::text, ',' ORDER BY tgname)
FROM pg_trigger WHERE tgrelid = to_regclass('public.activity_events') AND NOT tgisinternal;

INSERT INTO resultado
SELECT 'K7. RLS ligado e exatamente as 3 políticas (comando, papel, predicado)',
  (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.activity_events'))
  AND count(*) = 3
  AND count(*) FILTER (WHERE polname = 'api_leitura' AND polcmd = 'r' AND polroles = ARRAY['studyflow_api'::regrole::oid] AND pg_get_expr(polqual, polrelid) = 'true') = 1
  AND count(*) FILTER (WHERE polname = 'api_insercao' AND polcmd = 'a' AND polroles = ARRAY['studyflow_api'::regrole::oid] AND pg_get_expr(polwithcheck, polrelid) = 'true') = 1
  AND count(*) FILTER (WHERE polname = 'backup_leitura' AND polcmd = 'r' AND polroles = ARRAY['studyflow_backup'::regrole::oid] AND pg_get_expr(polqual, polrelid) = 'true') = 1,
  string_agg(polname || ':' || polcmd::text, ',' ORDER BY polname)
FROM pg_policy WHERE polrelid = to_regclass('public.activity_events');

INSERT INTO resultado
SELECT 'K8. privilégios da tabela (API ler/inserir/alterar/apagar/truncar; backup ler/inserir/alterar/apagar)',
  p = '11000 1000', p
FROM (SELECT has_table_privilege('studyflow_api', 'public.activity_events', 'SELECT')::int::text
  || has_table_privilege('studyflow_api', 'public.activity_events', 'INSERT')::int::text
  || has_table_privilege('studyflow_api', 'public.activity_events', 'UPDATE')::int::text
  || has_table_privilege('studyflow_api', 'public.activity_events', 'DELETE')::int::text
  || has_table_privilege('studyflow_api', 'public.activity_events', 'TRUNCATE')::int::text || ' '
  || has_table_privilege('studyflow_backup', 'public.activity_events', 'SELECT')::int::text
  || has_table_privilege('studyflow_backup', 'public.activity_events', 'INSERT')::int::text
  || has_table_privilege('studyflow_backup', 'public.activity_events', 'UPDATE')::int::text
  || has_table_privilege('studyflow_backup', 'public.activity_events', 'DELETE')::int::text AS p) x;

INSERT INTO resultado
SELECT 'K9. privilégios da sequência (API ler/usar/alterar; backup ler/usar/alterar)', p = '000 100', p
FROM (SELECT has_sequence_privilege('studyflow_api', 'public.activity_events_id_seq', 'SELECT')::int::text
  || has_sequence_privilege('studyflow_api', 'public.activity_events_id_seq', 'USAGE')::int::text
  || has_sequence_privilege('studyflow_api', 'public.activity_events_id_seq', 'UPDATE')::int::text || ' '
  || has_sequence_privilege('studyflow_backup', 'public.activity_events_id_seq', 'SELECT')::int::text
  || has_sequence_privilege('studyflow_backup', 'public.activity_events_id_seq', 'USAGE')::int::text
  || has_sequence_privilege('studyflow_backup', 'public.activity_events_id_seq', 'UPDATE')::int::text AS p) x;

INSERT INTO resultado
SELECT 'K10. nenhum outro papel nas ACLs da tabela e da sequência (PUBLIC, anon, authenticated, service_role...)', count(*) = 0,
  coalesce(string_agg(DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END, ', '), 'nenhum')
FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
WHERE c.oid IN (to_regclass('public.activity_events'), to_regclass('public.activity_events_id_seq'))
  AND a.grantee NOT IN (c.relowner, 'studyflow_api'::regrole::oid, 'studyflow_backup'::regrole::oid);

-- ---- a API insere e lê (sem privilégio na sequência: a identity a chama por dentro)
SELECT pg_temp.espera('A1. api insere um evento', 'studyflow_api',
  pg_temp.evento(entity_id => $q$'00000000-0000-4000-8a00-0000000000a1'$q$), '^ok 1$');
SELECT pg_temp.espera('A2. api lê os eventos', 'studyflow_api', 'SELECT * FROM activity_events', '^ok [1-9]');
SELECT pg_temp.espera('A3. api não lê a sequência (sem privilégio nela)', 'studyflow_api',
  'SELECT last_value FROM activity_events_id_seq', 'permission denied');
-- A hora e o tx são do banco, mesmo quando quem insere manda outros
SELECT pg_temp.espera('A4. api manda hora e tx próprios', 'studyflow_api',
  $q$INSERT INTO activity_events (occurred_at, tx, action, entity, entity_id, after)
     VALUES ('2000-01-01T00:00:00Z', 1, 'tarefa.criada', 'tarefa', '00000000-0000-4000-8a00-0000000000a4', '{"title": "x"}')$q$, '^ok 1$');
INSERT INTO resultado
SELECT 'A5. a hora e o tx gravados são os da transação, não os mandados', count(*) = 1 AND bool_and(occurred_at = now() AND tx = txid_current()),
  string_agg(occurred_at::text || ' ' || tx, ', ')
FROM activity_events WHERE entity_id = '00000000-0000-4000-8a00-0000000000a4';

-- ---- camada 1: privilégios (a API não altera, não apaga, não trunca)
SELECT pg_temp.espera('P1. api: UPDATE recusado por privilégio', 'studyflow_api', 'UPDATE activity_events SET action = action', 'permission denied');
SELECT pg_temp.espera('P2. api: DELETE recusado por privilégio', 'studyflow_api', 'DELETE FROM activity_events', 'permission denied');
SELECT pg_temp.espera('P3. api: TRUNCATE recusado por privilégio', 'studyflow_api', 'TRUNCATE activity_events', 'permission denied');

-- ---- camada 2: trigger (o dono passa por privilégio e RLS, e mesmo assim não altera nem apaga)
SELECT pg_temp.espera('T1. dono: UPDATE recusado pelo trigger', current_setting('teste.dono'),
  'UPDATE activity_events SET action = action', 'activity_events só aceita inserção');
SELECT pg_temp.espera('T2. dono: DELETE recusado pelo trigger', current_setting('teste.dono'),
  'DELETE FROM activity_events', 'activity_events só aceita inserção');

-- ---- camada 3: RLS (com o privilégio concedido de propósito, a API não acha linha pra alterar ou apagar, e o trigger nem dispara)
GRANT UPDATE, DELETE ON activity_events TO studyflow_api;
SELECT pg_temp.espera('R1. api com UPDATE concedido: 0 linhas (sem política de UPDATE)', 'studyflow_api',
  'UPDATE activity_events SET action = action', '^ok 0$');
SELECT pg_temp.espera('R2. api com DELETE concedido: 0 linhas (sem política de DELETE)', 'studyflow_api',
  'DELETE FROM activity_events', '^ok 0$');
REVOKE UPDATE, DELETE ON activity_events FROM studyflow_api;

-- ---- backup
SELECT pg_temp.espera('B1. backup lê os eventos', 'studyflow_backup', 'SELECT * FROM activity_events', '^ok [1-9]');
SELECT pg_temp.espera('B2. backup lê a sequência (o pg_dump precisa)', 'studyflow_backup',
  'SELECT last_value, is_called FROM activity_events_id_seq', '^ok 1$');
SELECT pg_temp.espera('B3. backup: INSERT recusado', 'studyflow_backup', pg_temp.evento(), 'permission denied');
SELECT pg_temp.espera('B4. backup: nextval recusado (só lê a sequência)', 'studyflow_backup',
  $q$SELECT nextval('activity_events_id_seq')$q$, 'permission denied');
SELECT pg_temp.espera('B5. backup: UPDATE recusado', 'studyflow_backup', 'UPDATE activity_events SET action = action', 'permission denied');

-- ---- agrupamento de um pedido: o par (tx, occurred_at). Numa transação, todos os eventos têm o mesmo par; num banco restaurado
-- o txid recomeça e pode repetir um tx antigo, então o tx sozinho juntaria pedidos de horas diferentes
SELECT pg_temp.espera('G1. api insere o 2º evento da mesma transação', 'studyflow_api',
  pg_temp.evento(entity_id => $q$'00000000-0000-4000-8a00-0000000000a5'$q$), '^ok 1$');
INSERT INTO resultado
SELECT 'G2. eventos da mesma transação: um par (tx, occurred_at) só', count(DISTINCT (tx, occurred_at)) = 1 AND count(*) = 3,
  count(*) || ' eventos, ' || count(DISTINCT (tx, occurred_at)) || ' par(es)'
FROM activity_events WHERE entity_id IN ('00000000-0000-4000-8a00-0000000000a1', '00000000-0000-4000-8a00-0000000000a4', '00000000-0000-4000-8a00-0000000000a5');
DO $$
BEGIN
  -- Linhas como as de um dump restaurado: o mesmo tx de outra época (o dono desliga o preenchimento só nesta transação)
  ALTER TABLE activity_events DISABLE TRIGGER activity_events_fill;
  INSERT INTO activity_events (occurred_at, tx, action, entity, entity_id, after) VALUES
    ('2026-01-05T10:00:00Z', 4242, 'tarefa.criada', 'tarefa', '00000000-0000-4000-8a00-0000000000b1', '{"title": "x"}'),
    ('2026-01-05T10:00:00Z', 4242, 'tarefa.editada', 'tarefa', '00000000-0000-4000-8a00-0000000000b1', '{"title": "y"}'),
    ('2026-03-09T21:30:00Z', 4242, 'tarefa.criada', 'tarefa', '00000000-0000-4000-8a00-0000000000b2', '{"title": "z"}');
  ALTER TABLE activity_events ENABLE TRIGGER activity_events_fill;
  INSERT INTO resultado
  SELECT 'G3. tx repetido depois de restaurar: o par separa os dois pedidos', count(DISTINCT tx) = 1 AND count(DISTINCT (tx, occurred_at)) = 2,
    count(DISTINCT tx) || ' tx, ' || count(DISTINCT (tx, occurred_at)) || ' pares'
  FROM activity_events WHERE entity_id IN ('00000000-0000-4000-8a00-0000000000b1', '00000000-0000-4000-8a00-0000000000b2');
EXCEPTION WHEN OTHERS THEN
  INSERT INTO resultado VALUES ('G3. tx repetido depois de restaurar: o par separa os dois pedidos', false, SQLERRM);
END $$;

-- ---- CHECKs: cada uma recusa o seu caso; o vizinho certo passa
-- A lista de entidades decorre da lista de ações mais o prefixo (o banco confere as CHECKs pela ordem do nome): recusa por uma delas
SELECT pg_temp.espera('C1. entidade fora da lista', current_setting('teste.dono'),
  pg_temp.evento(action => 'xyz.criada', entity => 'xyz'), 'activity_events_(entity_valid|action_valid|action_entity)');
SELECT pg_temp.espera('C2. ação fora da lista', current_setting('teste.dono'), pg_temp.evento(action => 'tarefa.voou'), 'activity_events_action_valid');
SELECT pg_temp.espera('C3. ação de outra entidade', current_setting('teste.dono'), pg_temp.evento(action => 'tag.criada'), 'activity_events_action_entity');
SELECT pg_temp.espera('C4. tag com ação de tag passa', current_setting('teste.dono'), pg_temp.evento(action => 'tag.criada', entity => 'tag'), '^ok 1$');
SELECT pg_temp.espera('C5. registro sem execution_id', current_setting('teste.dono'),
  pg_temp.evento(action => 'registro.criado', entity => 'registro'), 'activity_events_execution');
SELECT pg_temp.espera('C6. registro com execution_id de outro', current_setting('teste.dono'),
  pg_temp.evento(action => 'registro.criado', entity => 'registro', execution_id => 'gen_random_uuid()'), 'activity_events_execution');
SELECT pg_temp.espera('C7. registro com execution_id = entity_id passa', current_setting('teste.dono'),
  pg_temp.evento(action => 'registro.criado', entity => 'registro', entity_id => $q$'00000000-0000-4000-8a00-0000000000c7'$q$,
    execution_id => $q$'00000000-0000-4000-8a00-0000000000c7'$q$), '^ok 1$');
SELECT pg_temp.espera('C8. sessão sem execution_id', current_setting('teste.dono'),
  pg_temp.evento(action => 'sessao.pausada', entity => 'sessao'), 'activity_events_execution');
SELECT pg_temp.espera('C9. sessão com execution_id passa', current_setting('teste.dono'),
  pg_temp.evento(action => 'sessao.pausada', entity => 'sessao', execution_id => 'gen_random_uuid()'), '^ok 1$');
SELECT pg_temp.espera('C10. tarefa com execution_id', current_setting('teste.dono'),
  pg_temp.evento(execution_id => 'gen_random_uuid()'), 'activity_events_execution');
SELECT pg_temp.espera('C11. sem antes nem depois', current_setting('teste.dono'), pg_temp.evento(after => 'NULL'), 'activity_events_sides');
SELECT pg_temp.espera('C12. só o antes passa (apagada)', current_setting('teste.dono'),
  pg_temp.evento(action => 'tag.apagada', entity => 'tag', before => $j$'{"name": "x"}'$j$, after => 'NULL'), '^ok 1$');
SELECT pg_temp.espera('C13. antes que não é objeto', current_setting('teste.dono'), pg_temp.evento(before => $j$'[]'$j$), 'activity_events_before_object');
SELECT pg_temp.espera('C14. depois que não é objeto', current_setting('teste.dono'), pg_temp.evento(after => $j$'"x"'$j$), 'activity_events_after_object');

-- Acesso (0019): o evento sem entidade usa o UUID nulo, e só ele; a API grava os três
SELECT pg_temp.espera('AC1. api insere acesso.aberto com o UUID nulo', 'studyflow_api',
  pg_temp.evento(action => 'acesso.aberto', entity => 'acesso', entity_id => $q$'00000000-0000-0000-0000-000000000000'$q$,
    after => $j$'{"expiresAt": "2027-01-31T12:00:00.000Z"}'$j$), '^ok 1$');
SELECT pg_temp.espera('AC2. api insere acesso.encerrado com o UUID nulo', 'studyflow_api',
  pg_temp.evento(action => 'acesso.encerrado', entity => 'acesso', entity_id => $q$'00000000-0000-0000-0000-000000000000'$q$,
    after => $j$'{"expiresAt": "2027-01-31T12:00:00.000Z"}'$j$), '^ok 1$');
SELECT pg_temp.espera('AC3. api insere acesso.recusado com o UUID nulo', 'studyflow_api',
  pg_temp.evento(action => 'acesso.recusado', entity => 'acesso', entity_id => $q$'00000000-0000-0000-0000-000000000000'$q$,
    after => $j$'{"attempts": 3, "firstAt": "2027-01-01T10:00:00.000Z", "lastAt": "2027-01-01T10:04:00.000Z", "windowMinutes": 10}'$j$), '^ok 1$');
SELECT pg_temp.espera('AC4. acesso com outro id', current_setting('teste.dono'),
  pg_temp.evento(action => 'acesso.aberto', entity => 'acesso'), 'activity_events_access_id');
SELECT pg_temp.espera('AC5. tarefa com o UUID nulo', current_setting('teste.dono'),
  pg_temp.evento(entity_id => $q$'00000000-0000-0000-0000-000000000000'$q$), 'activity_events_access_id');
SELECT pg_temp.espera('AC6. acesso com execution_id', current_setting('teste.dono'),
  pg_temp.evento(action => 'acesso.aberto', entity => 'acesso', entity_id => $q$'00000000-0000-0000-0000-000000000000'$q$,
    execution_id => 'gen_random_uuid()'), 'activity_events_execution');
SELECT pg_temp.espera('AC7. acesso com ação fora da lista', current_setting('teste.dono'),
  pg_temp.evento(action => 'acesso.voou', entity => 'acesso', entity_id => $q$'00000000-0000-0000-0000-000000000000'$q$), 'activity_events_action_valid');
SELECT pg_temp.espera('AC8. acesso com ação de tarefa', current_setting('teste.dono'),
  pg_temp.evento(action => 'tarefa.criada', entity => 'acesso', entity_id => $q$'00000000-0000-0000-0000-000000000000'$q$), 'activity_events_action_entity');
SELECT pg_temp.espera('AC9. ação de acesso em outra entidade', current_setting('teste.dono'),
  pg_temp.evento(action => 'acesso.aberto', entity => 'tarefa'), 'activity_events_action_entity');

-- Texto de nota ou descrição em QUALQUER profundidade (objeto, lista, lista de listas), nos dois lados
SELECT pg_temp.espera('X1. chave note no 1º nível', current_setting('teste.dono'), pg_temp.evento(after => $j$'{"note": "x"}'$j$), 'activity_events_no_text');
SELECT pg_temp.espera('X2. chave description no 1º nível do antes', current_setting('teste.dono'),
  pg_temp.evento(before => $j$'{"description": "x"}'$j$), 'activity_events_no_text');
SELECT pg_temp.espera('X3. note dentro de um objeto', current_setting('teste.dono'), pg_temp.evento(after => $j$'{"a": {"note": "x"}}'$j$), 'activity_events_no_text');
SELECT pg_temp.espera('X4. description dentro de uma lista', current_setting('teste.dono'),
  pg_temp.evento(after => $j$'{"a": [{"description": "x"}]}'$j$), 'activity_events_no_text');
SELECT pg_temp.espera('X5. note numa lista de listas, fundo', current_setting('teste.dono'),
  pg_temp.evento(after => $j$'{"a": [[{"b": {"c": [{"note": 1}]}}]]}'$j$), 'activity_events_no_text');
SELECT pg_temp.espera('X6. note no fundo do antes', current_setting('teste.dono'),
  pg_temp.evento(before => $j$'{"s": [{"x": {"note": null}}]}'$j$), 'activity_events_no_text');
SELECT pg_temp.espera('X7. noteChars e a palavra note como VALOR passam', current_setting('teste.dono'),
  pg_temp.evento(after => $j$'{"noteChars": 812, "descriptionChars": 3, "campo": "note", "l": ["description"]}'$j$), '^ok 1$');

-- Tamanho: até 32 KB por lado (o texto do JSON). {"x": "…"} tem 9 bytes além dos n de dentro
SELECT pg_temp.espera('S1. 32768 bytes passa', current_setting('teste.dono'),
  pg_temp.evento(after => format('%L', jsonb_build_object('x', repeat('a', 32759))::text)), '^ok 1$');
SELECT pg_temp.espera('S2. 32769 bytes recusado', current_setting('teste.dono'),
  pg_temp.evento(after => format('%L', jsonb_build_object('x', repeat('a', 32760))::text)), 'activity_events_size');
SELECT pg_temp.espera('S3. 32769 bytes no antes recusado', current_setting('teste.dono'),
  pg_temp.evento(before => format('%L', jsonb_build_object('x', repeat('a', 32760))::text)), 'activity_events_size');
-- Pior caso de treino: 30 exercícios × 50 séries (os tetos da API), inteiro, passa de 32 KB; o resumo em contagens cabe
SELECT set_config('teste.treino', (
  SELECT jsonb_build_object('workout', jsonb_agg(e))::text FROM (
    SELECT jsonb_build_object('exerciseId', gen_random_uuid(), 'sets',
      (SELECT jsonb_agg(jsonb_build_object('reps', 1000, 'weightKg', 9999.99)) FROM generate_series(1, 50))) AS e
    FROM generate_series(1, 30)) x), true);
SELECT pg_temp.espera(format('S4. pior caso de treino inteiro (%s bytes) recusado', octet_length(current_setting('teste.treino'))),
  current_setting('teste.dono'),
  pg_temp.evento(action => 'registro.treino_salvo', entity => 'registro', entity_id => $q$'00000000-0000-4000-8a00-0000000000d1'$q$,
    execution_id => $q$'00000000-0000-4000-8a00-0000000000d1'$q$, after => format('%L', current_setting('teste.treino'))), 'activity_events_size');
SELECT pg_temp.espera('S5. o mesmo treino resumido em contagens passa', current_setting('teste.dono'),
  pg_temp.evento(action => 'registro.treino_salvo', entity => 'registro', entity_id => $q$'00000000-0000-4000-8a00-0000000000d1'$q$,
    execution_id => $q$'00000000-0000-4000-8a00-0000000000d1'$q$, before => $j$'{"exercises": 30, "sets": 1500}'$j$,
    after => $j$'{"exercises": 30, "sets": 1500, "resumido": true}'$j$), '^ok 1$');

-- Desfazer: aponta para um evento que já existe, antes dele, e uma vez só
SELECT pg_temp.espera('U1. undo_of de um evento futuro', current_setting('teste.dono'),
  pg_temp.evento(undo_of => '(SELECT max(id) + 1000 FROM activity_events)'), 'activity_events_undo_order');
SELECT pg_temp.espera('U2. undo_of de um evento que não existe', current_setting('teste.dono'), pg_temp.evento(undo_of => '0'), 'activity_events_undo_of');
SELECT pg_temp.espera('U3. desfazer o evento A1 passa', current_setting('teste.dono'),
  pg_temp.evento(undo_of => $q$(SELECT id FROM activity_events WHERE entity_id = '00000000-0000-4000-8a00-0000000000a1')$q$), '^ok 1$');
SELECT pg_temp.espera('U4. desfazer o mesmo evento outra vez', current_setting('teste.dono'),
  pg_temp.evento(undo_of => $q$(SELECT id FROM activity_events WHERE entity_id = '00000000-0000-4000-8a00-0000000000a1')$q$), 'activity_events_undo_once');

-- ---- o dono trunca (só o dev_unseed faz isso; aqui, desfeito pela transação)
SELECT pg_temp.espera('Z1. dono trunca a tabela', current_setting('teste.dono'), 'TRUNCATE activity_events', '^ok');

SELECT CASE WHEN ok THEN 'OK     ' ELSE 'FALHOU ' END AS status, caso, detalhe FROM resultado ORDER BY caso;
SELECT count(*) FILTER (WHERE ok) || ' de ' || count(*) AS total FROM resultado;
