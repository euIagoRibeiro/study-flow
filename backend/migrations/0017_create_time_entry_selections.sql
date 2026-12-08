-- 0017 (seleções por sessão, passo 1; 2026-12-07). A sessão pode ter escolhas próprias de seleção; a que ela
-- escolhe vale no lugar da do registro (por seleção; a regra é da leitura, nada se copia nem se reescreve).
-- SÓ ACRESCENTA: uma tabela nova e uma unicidade em time_entries (alvo da FK). O backend que está no ar
-- não conhece a tabela e continua igual. Mesmas garantias do banco das escolhas do registro (0013).
-- Sem id próprio nem updated_at: as linhas entram e saem, nunca mudam (como execution_selections).

-- Alvo da FK composta: a sessão existe, é DAQUELE registro e NÃO é estimada (como o "estimada nunca tem nota" da 0016)
ALTER TABLE time_entries
  ADD CONSTRAINT time_entries_id_execution_estimated_key UNIQUE (id, task_execution_id, estimated);

CREATE TABLE time_entry_selections (
  time_entry_id uuid NOT NULL,
  -- Cópias conferidas por FK (não podem mentir)
  task_execution_id uuid NOT NULL,
  entry_estimated boolean NOT NULL DEFAULT false,
  selection_id uuid NOT NULL,
  option_id uuid NOT NULL,
  selection_multiple boolean NOT NULL,
  selection_global boolean NOT NULL,
  tag_id uuid,                -- a declarante; NULL só na global
  root_tag_id uuid,           -- a raiz do registro; NULL só na global
  -- Declarante abaixo da raiz: tem que estar nas tags do registro. NULL quando a declarante é a raiz
  -- (a FK da raiz basta) ou global
  branch_tag_id uuid GENERATED ALWAYS AS
    (CASE WHEN tag_id <> root_tag_id THEN tag_id END) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT time_entry_selections_pkey PRIMARY KEY (time_entry_id, option_id),
  -- FK composta com NULL não é conferida (MATCH SIMPLE): global ⇔ sem declarante ⇔ sem raiz
  CONSTRAINT time_entry_selections_global_iff_no_tag CHECK (
    selection_global = (tag_id IS NULL) AND (tag_id IS NULL) = (root_tag_id IS NULL)
  ),
  -- Sessão estimada nunca tem escolha própria: este CHECK barra a cópia verdadeira, e a FK abaixo
  -- barra a cópia falsa sobre uma sessão que de fato é estimada
  CONSTRAINT time_entry_selections_not_estimated CHECK (NOT entry_estimated),
  CONSTRAINT time_entry_selections_entry FOREIGN KEY (time_entry_id, task_execution_id, entry_estimated)
    REFERENCES time_entries (id, task_execution_id, estimated) ON DELETE RESTRICT,
  -- A opção é daquela seleção
  CONSTRAINT time_entry_selections_option_in_selection FOREIGN KEY (option_id, selection_id)
    REFERENCES selection_options (id, selection_id) ON DELETE RESTRICT,
  -- As cópias batem com a seleção. ON UPDATE CASCADE só no "múltipla" (a mesma exceção da 0013): trocar
  -- única ↔ múltipla depois de usada; múltipla → única é recusada pelo índice abaixo quando alguma
  -- sessão tem duas opções (a API traduz em 409)
  CONSTRAINT time_entry_selections_multiple FOREIGN KEY (selection_id, selection_multiple)
    REFERENCES selections (id, multiple) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT time_entry_selections_global FOREIGN KEY (selection_id, selection_global)
    REFERENCES selections (id, is_global) ON DELETE RESTRICT,
  -- A declarante é a da seleção
  CONSTRAINT time_entry_selections_selection_tag FOREIGN KEY (selection_id, tag_id)
    REFERENCES selections (id, tag_id) ON DELETE RESTRICT,
  -- A raiz é a do registro
  CONSTRAINT time_entry_selections_execution_root FOREIGN KEY (task_execution_id, root_tag_id)
    REFERENCES task_executions (id, root_tag_id) ON DELETE RESTRICT,
  -- A declarante é da árvore dessa raiz
  CONSTRAINT time_entry_selections_tag_in_root FOREIGN KEY (tag_id, root_tag_id)
    REFERENCES tags (id, effective_root) ON DELETE RESTRICT,
  -- A declarante está no caminho do registro. Adiável (NO ACTION, nunca RESTRICT, que não se adia):
  -- trocar o caminho apaga e regrava as ligações na mesma transação
  CONSTRAINT time_entry_selections_tag_on_path FOREIGN KEY (task_execution_id, branch_tag_id)
    REFERENCES task_execution_tags (task_execution_id, tag_id)
    DEFERRABLE INITIALLY DEFERRED
);
-- Escolha única = no máximo uma opção por SESSÃO e seleção (duas sessões do mesmo registro podem diferir)
CREATE UNIQUE INDEX time_entry_selections_one_per_single
  ON time_entry_selections (time_entry_id, selection_id) WHERE NOT selection_multiple;
CREATE INDEX time_entry_selections_execution_idx ON time_entry_selections (task_execution_id);
CREATE INDEX time_entry_selections_selection_id_idx ON time_entry_selections (selection_id);
CREATE INDEX time_entry_selections_option_id_idx ON time_entry_selections (option_id);

-- Tabela nova: RLS e as duas políticas na mesma migration (tests/banco/papeis-cases.sql falha sem elas)
ALTER TABLE time_entry_selections ENABLE ROW LEVEL SECURITY;
CREATE POLICY api_todas ON time_entry_selections FOR ALL TO studyflow_api USING (true) WITH CHECK (true);
CREATE POLICY backup_leitura ON time_entry_selections FOR SELECT TO studyflow_backup USING (true);

-- Privilégios explícitos: o padrão da 0015 só vale pro papel que rodou a 0015 (esta é a primeira tabela
-- criada depois dela), então não dependemos dele
GRANT SELECT, INSERT, UPDATE, DELETE ON time_entry_selections TO studyflow_api;
GRANT SELECT ON time_entry_selections TO studyflow_backup;

-- Os papéis da Data API do Supabase não tocam em nada (no banco local não existem)
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON time_entry_selections FROM %I', r);
    END IF;
  END LOOP;
END $$;
