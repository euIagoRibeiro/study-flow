-- Casos das seleções POR SESSÃO (migration 0017, passo 1; 2026-12-07). Rodam contra a 0017 aplicada, em
-- transação desfeita (nada sobra). Também rodam no ensaio da migração (ops/ensaio-migracao.sh, CASES_FILE),
-- sobre a cópia restaurada do backup: por isso usam só ids e nomes próprios ("s0-"), nunca dado do banco.
-- Dados inventados, nada das anotações.
SET client_min_messages = notice;
CREATE TEMP TABLE resultado (caso text, ok boolean, detalhe text) ON COMMIT DROP;

CREATE FUNCTION pg_temp.aceita(caso text, sql text) RETURNS void AS $$
DECLARE c text;
BEGIN
  EXECUTE sql;
  INSERT INTO resultado VALUES (caso, true, 'aceito');
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS c = CONSTRAINT_NAME;
  INSERT INTO resultado VALUES (caso, false, 'recusado por ' || coalesce(nullif(c, ''), SQLERRM));
END $$ LANGUAGE plpgsql;

-- Recusado por UMA das constraints esperadas (mais de uma pode recusar a mesma operação)
CREATE FUNCTION pg_temp.recusa(caso text, sql text, esperadas text[]) RETURNS void AS $$
DECLARE c text;
BEGIN
  EXECUTE sql;
  INSERT INTO resultado VALUES (caso, false, 'aceito, esperava ' || array_to_string(esperadas, ' ou '));
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS c = CONSTRAINT_NAME;
  INSERT INTO resultado VALUES (caso, c = ANY (esperadas), 'recusado por ' || coalesce(nullif(c, ''), SQLERRM));
END $$ LANGUAGE plpgsql;

-- Ids curtos: t('r1') = tag, s('nat') = seleção, o('estudo') = opção, e(1) = registro, te(1) = sessão
CREATE FUNCTION pg_temp.t(k text) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('00000000-0000-4000-f000-' || substr(md5('ss' || k), 1, 12))::uuid $$;
CREATE FUNCTION pg_temp.s(k text) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('00000000-0000-4000-f100-' || substr(md5('ss' || k), 1, 12))::uuid $$;
CREATE FUNCTION pg_temp.o(k text) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('00000000-0000-4000-f200-' || substr(md5('ss' || k), 1, 12))::uuid $$;
CREATE FUNCTION pg_temp.e(n int) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('00000000-0000-4000-f300-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.te(n int) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('00000000-0000-4000-f400-' || lpad(n::text, 12, '0'))::uuid $$;
-- Uma escolha de SESSÃO, como a API vai gravar: (sessão, registro, a sessão é estimada?, seleção, opção,
-- declarante, raiz, múltipla?, global?)
CREATE FUNCTION pg_temp.esc(te int, e int, est boolean, sel text, opt text, tag text, raiz text, mult boolean, glob boolean) RETURNS text
LANGUAGE sql AS $$
  SELECT format('INSERT INTO time_entry_selections (time_entry_id, task_execution_id, entry_estimated, selection_id, option_id, tag_id, root_tag_id, selection_multiple, selection_global) VALUES (%L, %L, %L, %L, %L, %L, %L, %L, %L)',
    pg_temp.te(te), pg_temp.e(e), est, pg_temp.s(sel), pg_temp.o(opt),
    CASE WHEN tag IS NULL THEN NULL ELSE pg_temp.t(tag) END,
    CASE WHEN raiz IS NULL THEN NULL ELSE pg_temp.t(raiz) END, mult, glob) $$;
-- A escolha do REGISTRO (a tabela de sempre), pra provar que as duas convivem
CREATE FUNCTION pg_temp.escreg(e int, sel text, opt text, tag text, raiz text, mult boolean, glob boolean) RETURNS text
LANGUAGE sql AS $$
  SELECT format('INSERT INTO execution_selections (task_execution_id, selection_id, option_id, tag_id, root_tag_id, selection_multiple, selection_global) VALUES (%L, %L, %L, %L, %L, %L, %L)',
    pg_temp.e(e), pg_temp.s(sel), pg_temp.o(opt),
    CASE WHEN tag IS NULL THEN NULL ELSE pg_temp.t(tag) END,
    CASE WHEN raiz IS NULL THEN NULL ELSE pg_temp.t(raiz) END, mult, glob) $$;
-- Confere agora a FK adiável do caminho (e volta a adiar)
CREATE FUNCTION pg_temp.confere() RETURNS void AS $$
BEGIN
  SET CONSTRAINTS time_entry_selections_tag_on_path IMMEDIATE;
  SET CONSTRAINTS time_entry_selections_tag_on_path DEFERRED;
END $$ LANGUAGE plpgsql;

-- Árvore: R1 (desenho) › C1 (inktober) › G1 (retrato), R1 › C2 (fundamentos); R2 (tecnologia); R3 (sem seleção)
INSERT INTO tags (id, name, level, parent_id, root_id) VALUES
  (pg_temp.t('r1'), 's0-desenho', 1, NULL, NULL),
  (pg_temp.t('r2'), 's0-tecnologia', 1, NULL, NULL),
  (pg_temp.t('r3'), 's0-avulsa', 1, NULL, NULL);
INSERT INTO tags (id, name, level, parent_id, root_id) VALUES
  (pg_temp.t('c1'), 's0-inktober', 2, pg_temp.t('r1'), pg_temp.t('r1')),
  (pg_temp.t('c2'), 's0-fundamentos', 2, pg_temp.t('r1'), pg_temp.t('r1'));
INSERT INTO tags (id, name, level, parent_id, root_id) VALUES
  (pg_temp.t('g1'), 's0-retrato', 3, pg_temp.t('c1'), pg_temp.t('r1'));

-- Registros: E1 R1›C1›G1, E2 R2, E3 só R1, E4 sem tag, E5 R1›C2, E6 só R1
INSERT INTO tasks (id, title) VALUES (pg_temp.e(900), 's0-tarefa');
INSERT INTO task_executions (id, task_id, task_title_at_time, task_frequency_at_time, completed_at, root_tag_id)
SELECT pg_temp.e(n), pg_temp.e(900), 's0-tarefa', 'none', now(), CASE WHEN r IS NULL THEN NULL ELSE pg_temp.t(r) END
FROM (VALUES (1, 'r1'), (2, 'r2'), (3, 'r1'), (4, NULL), (5, 'r1'), (6, 'r1')) v(n, r);
INSERT INTO task_execution_tags VALUES
  (pg_temp.e(1), pg_temp.t('c1'), pg_temp.t('r1'), pg_temp.t('r1')),
  (pg_temp.e(1), pg_temp.t('g1'), pg_temp.t('c1'), pg_temp.t('r1')),
  (pg_temp.e(5), pg_temp.t('c2'), pg_temp.t('r1'), pg_temp.t('r1'));

-- Sessões (todas encerradas; a rodando é uma só no app inteiro): T1 e T2 em E1; T3, T4 e T7 (a ESTIMADA) em E3;
-- T5 em E2; T6 em E4; T8 em E5; T9 em E6
INSERT INTO time_entries (id, task_execution_id, started_at, ended_at, estimated)
SELECT pg_temp.te(n), pg_temp.e(e), now() - interval '10 days' + n * interval '1 hour',
       now() - interval '10 days' + n * interval '1 hour' + interval '20 minutes', est
FROM (VALUES (1, 1, false), (2, 1, false), (3, 3, false), (4, 3, false), (5, 2, false), (6, 4, false),
             (7, 3, true), (8, 5, false), (9, 6, false)) v(n, e, est);

-- Seleções: natureza (global, única); meio (R1, única); ferramentas (R1, múltipla); técnica (C1, única);
-- detalhe (G1, única); habilidade (R2, múltipla)
INSERT INTO selections (id, tag_id, name, multiple) VALUES
  (pg_temp.s('nat'), NULL, 's0-natureza', false),
  (pg_temp.s('meio'), pg_temp.t('r1'), 's0-meio', false),
  (pg_temp.s('ferr'), pg_temp.t('r1'), 's0-ferramentas', true),
  (pg_temp.s('tec'), pg_temp.t('c1'), 's0-técnica', false),
  (pg_temp.s('det'), pg_temp.t('g1'), 's0-detalhe', false),
  (pg_temp.s('hab'), pg_temp.t('r2'), 's0-habilidade', true);
INSERT INTO selection_options (id, selection_id, name, position) VALUES
  (pg_temp.o('estudo'), pg_temp.s('nat'), 'estudo', 1), (pg_temp.o('pesquisa'), pg_temp.s('nat'), 'pesquisa', 2),
  (pg_temp.o('digital'), pg_temp.s('meio'), 'digital', 1), (pg_temp.o('tradic'), pg_temp.s('meio'), 'tradicional', 2),
  (pg_temp.o('lapis'), pg_temp.s('ferr'), 'lápis', 1), (pg_temp.o('caneta'), pg_temp.s('ferr'), 'caneta', 2),
  (pg_temp.o('tecx'), pg_temp.s('tec'), 'linha', 1), (pg_temp.o('detz'), pg_temp.s('det'), 'olhos', 1),
  (pg_temp.o('escuta'), pg_temp.s('hab'), 'escuta', 1);

\o /dev/null
-- ---- escolhas aceitas
SELECT pg_temp.aceita('B1. escolha GLOBAL numa sessão de registro SEM TAG (T6: natureza = estudo)',
  pg_temp.esc(6, 4, false, 'nat', 'estudo', NULL, NULL, false, true));
SELECT pg_temp.aceita('B2. escolha global numa sessão de registro com tag (T5: natureza = pesquisa)',
  pg_temp.esc(5, 2, false, 'nat', 'pesquisa', NULL, NULL, false, true));
SELECT pg_temp.aceita('B3. seleção da raiz (T3: meio = digital)',
  pg_temp.esc(3, 3, false, 'meio', 'digital', 'r1', 'r1', false, false));
SELECT pg_temp.aceita('B4. seleção de nível 2 no caminho (T1: técnica, declarada no Inktober)',
  pg_temp.esc(1, 1, false, 'tec', 'tecx', 'c1', 'r1', false, false));
SELECT pg_temp.aceita('B5. seleção de nível 3 no caminho (T1: detalhe, declarada no Retrato)',
  pg_temp.esc(1, 1, false, 'det', 'detz', 'g1', 'r1', false, false));
SELECT pg_temp.aceita('B6. a FK adiável do caminho confere T1 (técnica e detalhe no caminho)', 'SELECT pg_temp.confere()');
SELECT pg_temp.aceita('B7. múltipla com duas opções na mesma sessão (T3: lápis)',
  pg_temp.esc(3, 3, false, 'ferr', 'lapis', 'r1', 'r1', true, false));
SELECT pg_temp.aceita('B8. múltipla com duas opções na mesma sessão (T3: caneta)',
  pg_temp.esc(3, 3, false, 'ferr', 'caneta', 'r1', 'r1', true, false));
SELECT pg_temp.aceita('B9. OUTRA sessão do MESMO registro com outra opção da mesma seleção única (T4: meio = tradicional)',
  pg_temp.esc(4, 3, false, 'meio', 'tradic', 'r1', 'r1', false, false));
SELECT pg_temp.aceita('B10. a escolha do REGISTRO (E1: meio = digital)',
  pg_temp.escreg(1, 'meio', 'digital', 'r1', 'r1', false, false));
SELECT pg_temp.aceita('B11. a mesma opção na SESSÃO do mesmo registro convive com a do registro (T2 de E1: meio = digital)',
  pg_temp.esc(2, 1, false, 'meio', 'digital', 'r1', 'r1', false, false));
SELECT pg_temp.aceita('B12. a mesma opção em sessões de registros diferentes (T9 de E6 e T3 de E3: meio = digital)',
  pg_temp.esc(9, 6, false, 'meio', 'digital', 'r1', 'r1', false, false));

-- ---- escolhas recusadas
SELECT pg_temp.recusa('C1. duas opções numa seleção ÚNICA da MESMA sessão (T3 já tem meio = digital)',
  pg_temp.esc(3, 3, false, 'meio', 'tradic', 'r1', 'r1', false, false), ARRAY['time_entry_selections_one_per_single']);
SELECT pg_temp.recusa('C2. opção de OUTRA seleção (T8: meio = "estudo", que é da natureza)',
  pg_temp.esc(8, 5, false, 'meio', 'estudo', 'r1', 'r1', false, false), ARRAY['time_entry_selections_option_in_selection']);
SELECT pg_temp.recusa('C3. a mesma opção duas vezes na sessão (T3: lápis de novo)',
  pg_temp.esc(3, 3, false, 'ferr', 'lapis', 'r1', 'r1', true, false), ARRAY['time_entry_selections_pkey']);
SELECT pg_temp.recusa('C4. "múltipla" mentida (T8: meio, que é única, dita múltipla)',
  pg_temp.esc(8, 5, false, 'meio', 'tradic', 'r1', 'r1', true, false), ARRAY['time_entry_selections_multiple']);
SELECT pg_temp.recusa('C5. "global" mentida (T8: meio, que é do Desenho, dita global e sem declarante)',
  pg_temp.esc(8, 5, false, 'meio', 'tradic', NULL, NULL, false, true), ARRAY['time_entry_selections_global']);
SELECT pg_temp.recusa('C6. seleção NÃO global com declarante NULL (o furo do MATCH SIMPLE)',
  pg_temp.esc(8, 5, false, 'meio', 'tradic', NULL, NULL, false, false), ARRAY['time_entry_selections_global_iff_no_tag']);
SELECT pg_temp.recusa('C7. global COM declarante',
  pg_temp.esc(8, 5, false, 'nat', 'estudo', 'r1', 'r1', false, true), ARRAY['time_entry_selections_global_iff_no_tag']);
SELECT pg_temp.recusa('C8. declarante que não é a da seleção (meio é do Desenho, dita do Inktober)',
  pg_temp.esc(8, 5, false, 'meio', 'tradic', 'c1', 'r1', false, false), ARRAY['time_entry_selections_selection_tag']);
SELECT pg_temp.recusa('C9. raiz mentida (T5 é de E2, Tecnologia; dita Desenho)',
  pg_temp.esc(5, 2, false, 'meio', 'tradic', 'r1', 'r1', false, false), ARRAY['time_entry_selections_execution_root']);
SELECT pg_temp.recusa('C10. declarante de outra árvore (habilidade, da Tecnologia, numa sessão de E3, do Desenho)',
  pg_temp.esc(3, 3, false, 'hab', 'escuta', 'r2', 'r1', true, false), ARRAY['time_entry_selections_tag_in_root']);
SELECT pg_temp.recusa('C11. escolha em tag FORA do caminho (E5 é Desenho › Fundamentos; técnica é do Inktober)',
  pg_temp.esc(8, 5, false, 'tec', 'tecx', 'c1', 'r1', false, false) || '; SELECT pg_temp.confere()', ARRAY['time_entry_selections_tag_on_path']);
-- A sessão ESTIMADA nunca tem escolha própria: o CHECK barra a cópia verdadeira e a FK barra a falsa
SELECT pg_temp.recusa('C12. sessão estimada, cópia dita estimada (T7)',
  pg_temp.esc(7, 3, true, 'meio', 'digital', 'r1', 'r1', false, false), ARRAY['time_entry_selections_not_estimated']);
SELECT pg_temp.recusa('C13. sessão estimada, cópia dita NÃO estimada (T7 é estimada de verdade)',
  pg_temp.esc(7, 3, false, 'meio', 'digital', 'r1', 'r1', false, false), ARRAY['time_entry_selections_entry']);
SELECT pg_temp.recusa('C14. o registro não é o da sessão (T2 é de E1; dita E6)',
  pg_temp.esc(2, 6, false, 'ferr', 'lapis', 'r1', 'r1', true, false), ARRAY['time_entry_selections_entry']);
SELECT pg_temp.recusa('C15. sessão que não existe',
  format('INSERT INTO time_entry_selections (time_entry_id, task_execution_id, selection_id, option_id, tag_id, root_tag_id, selection_multiple, selection_global) VALUES (%L, %L, %L, %L, %L, %L, false, false)',
    pg_temp.te(99), pg_temp.e(3), pg_temp.s('meio'), pg_temp.o('tradic'), pg_temp.t('r1'), pg_temp.t('r1')),
  ARRAY['time_entry_selections_entry']);

-- ---- apagar o que está em uso
SELECT pg_temp.recusa('E1. apagar opção usada por sessão (tradicional, de T4)',
  format('DELETE FROM selection_options WHERE id = %L', pg_temp.o('tradic')), ARRAY['time_entry_selections_option_in_selection']);
SELECT pg_temp.recusa('E2. apagar seleção usada por sessão (meio)',
  format('DELETE FROM selections WHERE id = %L', pg_temp.s('meio')),
  ARRAY['selection_options_selection', 'time_entry_selections_multiple', 'time_entry_selections_global', 'time_entry_selections_selection_tag',
        'execution_selections_multiple', 'execution_selections_global', 'execution_selections_selection_tag']);
SELECT pg_temp.recusa('E3. apagar tag que declara seleção usada por sessão (Retrato, que T1 usa)',
  format('DELETE FROM task_execution_tags WHERE tag_id = %L; DELETE FROM tags WHERE id = %L', pg_temp.t('g1'), pg_temp.t('g1')),
  ARRAY['selections_tag', 'time_entry_selections_tag_in_root']);
SELECT pg_temp.recusa('E4. apagar SESSÃO que tem escolha própria (T3)',
  format('DELETE FROM time_entries WHERE id = %L', pg_temp.te(3)), ARRAY['time_entry_selections_entry']);
SELECT pg_temp.recusa('E5. apagar REGISTRO com sessões que têm escolha (E3)',
  format('DELETE FROM task_executions WHERE id = %L', pg_temp.e(3)),
  ARRAY['time_entries_task_execution_id_fkey', 'time_entry_selections_execution_root', 'time_entry_selections_entry']);
SELECT pg_temp.recusa('E6. virar ESTIMADA uma sessão que tem escolha (T1)',
  format('UPDATE time_entries SET estimated = true WHERE id = %L', pg_temp.te(1)), ARRAY['time_entry_selections_entry']);
SELECT pg_temp.recusa('E7. mover a sessão com escolha pra outro registro (T4: E3 → E6)',
  format('UPDATE time_entries SET task_execution_id = %L WHERE id = %L', pg_temp.e(6), pg_temp.te(4)), ARRAY['time_entry_selections_entry']);

-- ---- trocar o caminho e a raiz do registro
SELECT pg_temp.recusa('F1. tirar a declarante do caminho SEM apagar a escolha da sessão (E1 perde Inktober › Retrato)',
  format('DELETE FROM task_execution_tags WHERE task_execution_id = %L; SELECT pg_temp.confere()', pg_temp.e(1)),
  ARRAY['time_entry_selections_tag_on_path']);
SELECT pg_temp.aceita('F2. trocar o caminho apagando, NA MESMA TRANSAÇÃO, as escolhas de sessão que saíram (E1: técnica e detalhe)',
  format('DELETE FROM time_entry_selections WHERE task_execution_id = %L AND tag_id IN (%L, %L); DELETE FROM task_execution_tags WHERE task_execution_id = %L; INSERT INTO task_execution_tags VALUES (%L, %L, %L, %L); SELECT pg_temp.confere()',
    pg_temp.e(1), pg_temp.t('c1'), pg_temp.t('g1'), pg_temp.e(1), pg_temp.e(1), pg_temp.t('c2'), pg_temp.t('r1'), pg_temp.t('r1')));
SELECT pg_temp.recusa('F3. trocar a RAIZ de registro com escolha de sessão da raiz, sem apagar (E3: Desenho → Tecnologia)',
  format('UPDATE task_executions SET root_tag_id = %L WHERE id = %L', pg_temp.t('r2'), pg_temp.e(3)), ARRAY['time_entry_selections_execution_root']);
SELECT pg_temp.aceita('F4. trocar a raiz apagando, na mesma transação, as escolhas de sessão da raiz antiga (E6: Desenho → Tecnologia)',
  format('DELETE FROM time_entry_selections WHERE task_execution_id = %L AND root_tag_id IS NOT NULL; UPDATE task_executions SET root_tag_id = %L WHERE id = %L',
    pg_temp.e(6), pg_temp.t('r2'), pg_temp.e(6)));
SELECT pg_temp.aceita('F5. trocar a raiz de registro cuja sessão só tem escolha GLOBAL (E2: Tecnologia → Desenho; a natureza de T5 fica)',
  format('UPDATE task_executions SET root_tag_id = %L WHERE id = %L', pg_temp.t('r1'), pg_temp.e(2)));

-- ---- única ↔ múltipla
SELECT pg_temp.aceita('G1. única → múltipla depois de usada pela sessão (meio): a cópia acompanha',
  format('UPDATE selections SET multiple = true WHERE id = %L', pg_temp.s('meio')));
SELECT pg_temp.aceita('G2. e de volta a única, com no máximo uma opção por sessão (T3 e T4 têm uma cada)',
  format('UPDATE selections SET multiple = false WHERE id = %L', pg_temp.s('meio')));
SELECT pg_temp.recusa('G3. múltipla → única RECUSADA quando alguma sessão tem duas (ferramentas: T3 com lápis e caneta)',
  format('UPDATE selections SET multiple = false WHERE id = %L', pg_temp.s('ferr')), ARRAY['time_entry_selections_one_per_single']);
SELECT pg_temp.recusa('G4. mover a seleção usada só por sessão pra outra tag (ferramentas: Desenho → Inktober)',
  format('UPDATE selections SET tag_id = %L WHERE id = %L', pg_temp.t('c1'), pg_temp.s('ferr')), ARRAY['time_entry_selections_selection_tag']);

-- ---- apagar, na ordem certa, o que a sessão tem
SELECT pg_temp.aceita('H1. apagar as escolhas e depois a sessão (T4)',
  format('DELETE FROM time_entry_selections WHERE time_entry_id = %L; DELETE FROM time_entries WHERE id = %L', pg_temp.te(4), pg_temp.te(4)));
SELECT pg_temp.aceita('H2. apagar tudo de E3: escolhas das sessões, a do registro, as sessões, o registro',
  format('DELETE FROM time_entry_selections WHERE task_execution_id = %L; DELETE FROM execution_selections WHERE task_execution_id = %L; DELETE FROM time_entries WHERE task_execution_id = %L; DELETE FROM task_executions WHERE id = %L',
    pg_temp.e(3), pg_temp.e(3), pg_temp.e(3), pg_temp.e(3)));
\o

-- ---- conferências do estado final
INSERT INTO resultado SELECT 'I1. G1/G2: as cópias de "múltipla" do meio voltaram a false (a de T2 que sobrou)',
  bool_and(NOT selection_multiple), count(*) || ' escolhas' FROM time_entry_selections WHERE selection_id = pg_temp.s('meio');
INSERT INTO resultado SELECT 'I2. F2 tirou só as escolhas de sessão do Inktober/Retrato de E1 (T1 ficou sem nenhuma; T2 manteve o meio)',
  count(*) FILTER (WHERE time_entry_id = pg_temp.te(1)) = 0 AND count(*) FILTER (WHERE time_entry_id = pg_temp.te(2)) = 1,
  count(*) || ' escolha(s)' FROM time_entry_selections WHERE task_execution_id = pg_temp.e(1);
INSERT INTO resultado SELECT 'I3. F5: a natureza de T5 continua depois de trocar a raiz de E2',
  count(*) = 1, count(*) || ' escolha(s)' FROM time_entry_selections WHERE time_entry_id = pg_temp.te(5) AND selection_id = pg_temp.s('nat');
-- A estrutura da migration, pelo catálogo (nome, validada, ação de apagar/atualizar, adiável)
INSERT INTO resultado
SELECT 'J1. a tabela tem a PK, as 2 CHECKs e as 8 FKs pelo nome, todas validadas',
  string_agg(conname, ',' ORDER BY conname) = 'time_entry_selections_entry,time_entry_selections_execution_root,time_entry_selections_global,time_entry_selections_global_iff_no_tag,time_entry_selections_multiple,time_entry_selections_not_estimated,time_entry_selections_option_in_selection,time_entry_selections_pkey,time_entry_selections_selection_tag,time_entry_selections_tag_in_root,time_entry_selections_tag_on_path'
    AND bool_and(convalidated),
  count(*) || ' constraints'
FROM pg_constraint WHERE conrelid = 'public.time_entry_selections'::regclass;
INSERT INTO resultado
SELECT 'J2. apagar é RESTRICT em todas as FKs (menos a adiável, NO ACTION) e só "múltipla" atualiza em cascata',
  bool_and(CASE WHEN conname = 'time_entry_selections_tag_on_path' THEN confdeltype = 'a' ELSE confdeltype = 'r' END)
    AND bool_and(CASE WHEN conname = 'time_entry_selections_multiple' THEN confupdtype = 'c' ELSE confupdtype = 'a' END),
  string_agg(conname || ':' || confdeltype::text || confupdtype::text, ' ' ORDER BY conname)
FROM pg_constraint WHERE conrelid = 'public.time_entry_selections'::regclass AND contype = 'f';
INSERT INTO resultado
SELECT 'J3. só a FK do caminho é adiável (e adiada de início)',
  string_agg(conname, ',') FILTER (WHERE condeferrable) = 'time_entry_selections_tag_on_path'
    AND bool_and(condeferred = (conname = 'time_entry_selections_tag_on_path')),
  coalesce(string_agg(conname, ',') FILTER (WHERE condeferrable), 'nenhuma')
FROM pg_constraint WHERE conrelid = 'public.time_entry_selections'::regclass AND contype = 'f';
INSERT INTO resultado
SELECT 'J4. os índices pelo nome: o único parcial (escolha única por sessão) e os 3 das FKs, mais a unicidade em time_entries',
  (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname IN
     ('time_entry_selections_one_per_single', 'time_entry_selections_execution_idx', 'time_entry_selections_selection_id_idx',
      'time_entry_selections_option_id_idx', 'time_entry_selections_pkey', 'time_entries_id_execution_estimated_key')) = 6
  AND (SELECT indexdef FROM pg_indexes WHERE indexname = 'time_entry_selections_one_per_single')
      ~ 'UNIQUE.*\(time_entry_id, selection_id\).*WHERE \(NOT selection_multiple\)',
  'índices';
INSERT INTO resultado
SELECT 'J5. RLS ligado e as duas políticas exatas',
  c.relrowsecurity
  AND (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) = 2
  AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'api_todas' AND p.polcmd = '*'
      AND p.polroles = ARRAY['studyflow_api'::regrole::oid] AND pg_get_expr(p.polqual, p.polrelid) = 'true'
      AND pg_get_expr(p.polwithcheck, p.polrelid) = 'true')
  AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = 'backup_leitura' AND p.polcmd = 'r'
      AND p.polroles = ARRAY['studyflow_backup'::regrole::oid] AND pg_get_expr(p.polqual, p.polrelid) = 'true'),
  'RLS e políticas'
FROM pg_class c WHERE c.oid = 'public.time_entry_selections'::regclass;
INSERT INTO resultado
SELECT 'J6. privilégios: a API lê e grava, o backup só lê, ninguém mais tem nada',
  has_table_privilege('studyflow_api', 'public.time_entry_selections', 'SELECT')
  AND has_table_privilege('studyflow_api', 'public.time_entry_selections', 'INSERT')
  AND has_table_privilege('studyflow_api', 'public.time_entry_selections', 'UPDATE')
  AND has_table_privilege('studyflow_api', 'public.time_entry_selections', 'DELETE')
  AND has_table_privilege('studyflow_backup', 'public.time_entry_selections', 'SELECT')
  AND NOT has_table_privilege('studyflow_backup', 'public.time_entry_selections', 'INSERT')
  AND NOT has_table_privilege('studyflow_backup', 'public.time_entry_selections', 'UPDATE')
  AND NOT has_table_privilege('studyflow_backup', 'public.time_entry_selections', 'DELETE')
  AND NOT has_table_privilege('studyflow_api', 'public.time_entry_selections', 'TRUNCATE')
  AND NOT EXISTS (SELECT 1 FROM aclexplode((SELECT relacl FROM pg_class WHERE oid = 'public.time_entry_selections'::regclass)) a
                  WHERE a.grantee NOT IN ((SELECT relowner FROM pg_class WHERE oid = 'public.time_entry_selections'::regclass),
                                          'studyflow_api'::regrole::oid, 'studyflow_backup'::regrole::oid)),
  'privilégios';

SELECT CASE WHEN ok THEN 'OK     ' ELSE 'FALHOU ' END AS status, caso, detalhe FROM resultado ORDER BY caso;
SELECT count(*) FILTER (WHERE ok) || ' de ' || count(*) AS total FROM resultado;
