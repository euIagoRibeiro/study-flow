-- 0019 (Atividade, acessos; 2027-01-01). A entidade acesso: entrada com a senha certa, saída com sessão válida e as senhas erradas
-- agregadas por janela. SÓ ESTENDE as listas fechadas da 0018 e cria a regra do id: o evento sem entidade usa o UUID nulo, e nenhuma
-- outra entidade pode usá-lo. Nada de tabela, RLS ou privilégio. As linhas que já existem continuam válidas (conferido ao recriar).

ALTER TABLE activity_events
  DROP CONSTRAINT activity_events_entity_valid,
  DROP CONSTRAINT activity_events_action_valid,
  ADD CONSTRAINT activity_events_entity_valid CHECK (entity IN (
    'tarefa', 'tag', 'exercicio', 'medida', 'tipo_medida', 'selecao', 'opcao', 'obra', 'registro', 'sessao', 'acesso')),
  ADD CONSTRAINT activity_events_action_valid CHECK (action IN (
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
    'sessao.excluida',
    'acesso.aberto', 'acesso.encerrado', 'acesso.recusado')),
  -- Nos dois sentidos: acesso usa o UUID nulo, e o UUID nulo é só do acesso
  ADD CONSTRAINT activity_events_access_id CHECK (
    (entity = 'acesso') = (entity_id = '00000000-0000-0000-0000-000000000000'::uuid));
