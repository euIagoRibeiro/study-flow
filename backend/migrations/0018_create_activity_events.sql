-- 0018 (Atividade, fatia 1a; 2026-12-28). O registro de eventos: uma linha por ação da API, gravada na mesma transação da ação.
-- SÓ ACRESCENTA: nenhuma rota lê nem grava a tabela ainda (o backend no ar não a conhece). Só inserção, em três camadas que se
-- sustentam sozinhas: privilégios (a API lê e insere), trigger (ninguém altera nem apaga, nem o dono) e RLS (sem política de
-- alterar nem de apagar). O texto de nota e de descrição nunca entra: o evento guarda só a contagem de caracteres.
-- Um pedido = os eventos com o mesmo par (tx, occurred_at): o txid recomeça num banco restaurado.

CREATE TABLE activity_events (
  id bigint GENERATED ALWAYS AS IDENTITY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  tx bigint NOT NULL DEFAULT txid_current(),
  action text NOT NULL,
  entity text NOT NULL,
  entity_id uuid NOT NULL,
  execution_id uuid,
  before jsonb,
  after jsonb,
  undo_of bigint,
  CONSTRAINT activity_events_pkey PRIMARY KEY (id),
  CONSTRAINT activity_events_undo_of FOREIGN KEY (undo_of) REFERENCES activity_events (id) ON DELETE RESTRICT,
  CONSTRAINT activity_events_entity_valid CHECK (entity IN (
    'tarefa', 'tag', 'exercicio', 'medida', 'tipo_medida', 'selecao', 'opcao', 'obra', 'registro', 'sessao')),
  CONSTRAINT activity_events_action_valid CHECK (action IN (
    'tarefa.criada', 'tarefa.editada', 'tarefa.arquivada', 'tarefa.reativada',
    'tag.criada', 'tag.editada', 'tag.arquivada', 'tag.reativada', 'tag.apagada',
    'exercicio.criado', 'exercicio.editado', 'exercicio.arquivado', 'exercicio.reativado', 'exercicio.apagado',
    'medida.criada', 'medida.editada', 'medida.arquivada', 'medida.reativada', 'medida.apagada',
    'tipo_medida.criado', 'tipo_medida.editado', 'tipo_medida.arquivado', 'tipo_medida.reativado', 'tipo_medida.apagado',
    'selecao.criada', 'selecao.editada', 'selecao.arquivada', 'selecao.reativada', 'selecao.apagada',
    'opcao.criada', 'opcao.editada', 'opcao.arquivada', 'opcao.reativada', 'opcao.apagada',
    'obra.criada', 'obra.editada', 'obra.apagada',
    'registro.criado', 'registro.iniciado', 'registro.finalizado', 'registro.reaberto', 'registro.editado', 'registro.treino_salvo',
    'sessao.iniciada', 'sessao.pausada', 'sessao.reaberta', 'sessao.editada', 'sessao.nota_editada', 'sessao.selecoes_editadas',
    'sessao.excluida')),
  CONSTRAINT activity_events_action_entity CHECK (split_part(action, '.', 1) = entity),
  -- O registro aponta para si mesmo; a sessão, para o registro dela; o resto não tem registro
  CONSTRAINT activity_events_execution CHECK (CASE entity
    WHEN 'registro' THEN execution_id IS NOT NULL AND execution_id = entity_id
    WHEN 'sessao' THEN execution_id IS NOT NULL
    ELSE execution_id IS NULL END),
  CONSTRAINT activity_events_sides CHECK (before IS NOT NULL OR after IS NOT NULL),
  CONSTRAINT activity_events_before_object CHECK (before IS NULL OR jsonb_typeof(before) = 'object'),
  CONSTRAINT activity_events_after_object CHECK (after IS NULL OR jsonb_typeof(after) = 'object'),
  -- Nenhuma chave note nem description em profundidade nenhuma (objetos e listas aninhados)
  CONSTRAINT activity_events_no_text CHECK (
    NOT jsonb_path_exists(coalesce(before, '{}'), 'lax $.**.note')
    AND NOT jsonb_path_exists(coalesce(before, '{}'), 'lax $.**.description')
    AND NOT jsonb_path_exists(coalesce(after, '{}'), 'lax $.**.note')
    AND NOT jsonb_path_exists(coalesce(after, '{}'), 'lax $.**.description')),
  -- Teto de segurança; quem grava resume o diff em contagens bem antes disso
  CONSTRAINT activity_events_size CHECK (
    octet_length(coalesce(before::text, '')) <= 32768 AND octet_length(coalesce(after::text, '')) <= 32768),
  CONSTRAINT activity_events_undo_order CHECK (undo_of IS NULL OR undo_of < id)
);

CREATE INDEX activity_events_occurred_idx ON activity_events (occurred_at DESC, id DESC);
CREATE INDEX activity_events_entity_idx ON activity_events (entity, entity_id, occurred_at DESC);
-- Um evento se desfaz uma vez só
CREATE UNIQUE INDEX activity_events_undo_once ON activity_events (undo_of) WHERE undo_of IS NOT NULL;

-- A hora e o pedido são do banco: quem insere não escolhe
CREATE FUNCTION activity_events_fill() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.occurred_at := now();
  NEW.tx := txid_current();
  RETURN NEW;
END $$;
CREATE TRIGGER activity_events_fill BEFORE INSERT ON activity_events
  FOR EACH ROW EXECUTE FUNCTION activity_events_fill();

-- Ninguém altera nem apaga (o dono também não). TRUNCATE fica só com o dono, que trunca só no dev_unseed
CREATE FUNCTION activity_events_insert_only() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'activity_events só aceita inserção';
END $$;
CREATE TRIGGER activity_events_insert_only BEFORE UPDATE OR DELETE ON activity_events
  FOR EACH ROW EXECUTE FUNCTION activity_events_insert_only();

-- RLS com políticas próprias (não a api_todas): a API lê e insere, o backup lê
ALTER TABLE activity_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY api_leitura ON activity_events FOR SELECT TO studyflow_api USING (true);
CREATE POLICY api_insercao ON activity_events FOR INSERT TO studyflow_api WITH CHECK (true);
CREATE POLICY backup_leitura ON activity_events FOR SELECT TO studyflow_backup USING (true);

-- Privilégios: primeiro desfaz o padrão da 0015 (que daria à API alterar e apagar na tabela, e usar a sequência), depois concede
-- só o necessário. A identity chama a sequência por dentro: a API insere sem privilégio nela. O backup lê a sequência (o pg_dump
-- grava a posição dela)
REVOKE ALL ON activity_events FROM studyflow_api, studyflow_backup;
REVOKE ALL ON SEQUENCE activity_events_id_seq FROM studyflow_api, studyflow_backup;
GRANT SELECT, INSERT ON activity_events TO studyflow_api;
GRANT SELECT ON activity_events TO studyflow_backup;
GRANT SELECT ON SEQUENCE activity_events_id_seq TO studyflow_backup;

-- Os papéis da Data API do Supabase não tocam em nada (no banco local não existem)
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON activity_events FROM %I', r);
      EXECUTE format('REVOKE ALL ON SEQUENCE activity_events_id_seq FROM %I', r);
    END IF;
  END LOOP;
END $$;
