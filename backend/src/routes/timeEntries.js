import { Router } from 'express'
import { z } from 'zod'
import { recordEvent } from '../activity.js'
import { pool, withTransaction } from '../db.js'
import {
  checkChoices,
  lockSelectionRows,
  SELECTION_MISMATCH,
  SelectionError,
} from '../selectionChoices.js'
import { inFuture, isoDateTime, isUuid, validate } from '../validation.js'

export const timeEntriesRouter = Router()

// Exportado: a resposta de execuções traz as sessões do registro no mesmo formato.
// selections = só as escolhas próprias da sessão, no formato e na ordem das do registro;
// [] = herda tudo do registro. Lê outra tabela, então vale também dentro do RETURNING
export const TIME_ENTRY_COLUMNS = `id,
  task_execution_id AS "taskExecutionId",
  started_at AS "startedAt",
  ended_at AS "endedAt",
  estimated,
  note,
  COALESCE(
    (SELECT json_agg(json_build_object('selectionId', g.selection_id,
                                       'optionIds', g.option_ids)
                     ORDER BY lower(g.name), g.selection_id)
     FROM (SELECT tes.selection_id, s.name,
                  array_agg(tes.option_id ORDER BY o.position) AS option_ids
           FROM time_entry_selections tes
           JOIN selections s ON s.id = tes.selection_id
           JOIN selection_options o ON o.id = tes.option_id
           WHERE tes.time_entry_id = time_entries.id
           GROUP BY tes.selection_id, s.name) g),
    '[]') AS selections`
const COLUMNS = TIME_ENTRY_COLUMNS

// A sessão antes do pedido (com a trava que a escrita pegaria) e o título do registro dela, o nome legível do evento
async function entryBefore(client, id, lock) {
  const result = await client.query(
    `SELECT ${COLUMNS}, (SELECT task_title_at_time FROM task_executions e
                         WHERE e.id = time_entries.task_execution_id) AS "taskTitle"
     FROM time_entries WHERE id = $1 ${lock}`,
    [id],
  )
  return result.rows[0] ?? null
}

function entryAction(before, after) {
  if (before.endedAt === null && after.endedAt !== null) return 'sessao.pausada'
  if (before.endedAt !== null && after.endedAt === null)
    return 'sessao.reaberta'
  return 'sessao.editada'
}

const startedAt = isoDateTime('startedAt precisa ser uma data ISO')

const newTimeEntrySchema = z.object({
  taskExecutionId: z.uuid('taskExecutionId precisa ser um uuid'),
  startedAt,
})

// Comparar as strings funciona porque as duas já saem normalizadas pelo
// toISOString(), no mesmo formato e em UTC
const timeEntryChangesSchema = z
  .object({
    startedAt,
    endedAt: isoDateTime('endedAt precisa ser uma data ISO ou null').nullable(),
  })
  .refine(
    ({ startedAt, endedAt }) => endedAt === null || endedAt >= startedAt,
    'O fim da sessão precisa ser depois do início.',
  )

// A nota é obrigatória no corpo (null apaga); vazio vira null. As mensagens nunca citam o texto
const noteChangeSchema = z.object({
  note: z
    .string('note precisa ser um texto ou null')
    .trim()
    .max(2000, 'note pode ter no máximo 2000 caracteres')
    .transform((text) => (text === '' ? null : text))
    .nullable(),
})

// Escolhas próprias da sessão: a lista substitui todas, [] volta a herdar tudo do registro. Sem o campo, a
// mensagem diz que ele é obrigatório (não há "ausente mantém" numa rota que só serve pra isso)
const sessionSelectionsSchema = z.object({
  selectionOptionIds: z
    .array(z.uuid('selectionOptionIds precisa ser uma lista de uuids'), {
      error: (issue) =>
        issue.input === undefined
          ? 'selectionOptionIds é obrigatório'
          : 'selectionOptionIds precisa ser uma lista de uuids',
    })
    .max(50, 'No máximo 50 opções por sessão')
    .refine(
      (ids) => new Set(ids).size === ids.length,
      'Opção repetida em selectionOptionIds',
    ),
})

function isRunningConflict(err) {
  return err.code === '23505' && err.constraint === 'time_entries_one_running'
}

const CONFLICT_ERROR = 'Já existe um cronômetro rodando'
const FUTURE_START = 'A sessão não pode começar no futuro.'
const FUTURE_END = 'A sessão não pode terminar no futuro.'
// No Pausar (fechar a sessão rodando) o fim é o "agora" do aparelho
const CHECK_CLOCK = ' Confira o horário do aparelho.'

timeEntriesRouter.get('/', async (req, res) => {
  const result = await pool.query(
    `SELECT ${COLUMNS} FROM time_entries ORDER BY started_at`,
  )
  res.json(result.rows)
})

// Sessão nova sempre nasce rodando, e só em execução aberta. O FOR SHARE faz o Retomar esperar um
// Finalizar em andamento (a FK sozinha só pega FOR KEY SHARE, que não conflita com o UPDATE dele)
timeEntriesRouter.post('/', async (req, res) => {
  const { error, data: entry } = validate(newTimeEntrySchema, req.body)
  if (error) return res.status(400).json({ error })
  if (inFuture(entry.startedAt)) {
    return res.status(400).json({ error: FUTURE_START })
  }

  try {
    const result = await withTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO time_entries (task_execution_id, started_at)
         SELECT id, $2
         FROM task_executions
         WHERE id = $1 AND completed_at IS NULL
         FOR SHARE
         RETURNING ${COLUMNS}`,
        [entry.taskExecutionId, entry.startedAt],
      )
      if (result.rowCount > 0) {
        const created = await entryBefore(client, result.rows[0].id, '')
        await recordEvent(client, {
          action: 'sessao.iniciada',
          entity: 'sessao',
          entityId: created.id,
          executionId: created.taskExecutionId,
          after: created,
          fields: ['startedAt'],
          label: created.taskTitle,
        })
      }
      return result
    })
    if (result.rowCount === 0) {
      return res
        .status(400)
        .json({ error: 'Execução não encontrada ou já finalizada' })
    }
    res.status(201).json(result.rows[0])
  } catch (err) {
    if (isRunningConflict(err)) {
      return res.status(409).json({ error: CONFLICT_ERROR })
    }
    throw err
  }
})

timeEntriesRouter.put('/:id', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: 'Sessão não encontrada' })
  }
  const { error, data: changes } = validate(timeEntryChangesSchema, req.body)
  if (error) return res.status(400).json({ error })
  if (inFuture(changes.startedAt)) {
    return res.status(400).json({ error: FUTURE_START })
  }
  if (changes.endedAt && inFuture(changes.endedAt)) {
    const running = await pool.query(
      'SELECT 1 FROM time_entries WHERE id = $1 AND ended_at IS NULL',
      [req.params.id],
    )
    const error = FUTURE_END + (running.rowCount > 0 ? CHECK_CLOCK : '')
    return res.status(400).json({ error })
  }

  try {
    // Reabrir (endedAt null) só se a execução dela estiver aberta: senão
    // sobraria uma sessão rodando dentro de uma execução concluída.
    // O cast é obrigatório: sozinho no IS NOT NULL, o Postgres não deduz o
    // tipo de $2 (erro 42P08, testado). Estimada: só pelo registro, que é
    // a âncora dela
    const outcome = await withTransaction(async (client) => {
      const before = await entryBefore(
        client,
        req.params.id,
        'FOR NO KEY UPDATE',
      )
      const result = await client.query(
        `UPDATE time_entries
         SET started_at = $1, ended_at = $2
         WHERE id = $3
           AND NOT estimated
           AND ($2::timestamptz IS NOT NULL OR EXISTS (
             SELECT 1 FROM task_executions
             WHERE id = time_entries.task_execution_id AND completed_at IS NULL
           ))
         RETURNING ${COLUMNS}`,
        [changes.startedAt, changes.endedAt, req.params.id],
      )
      if (result.rowCount > 0) {
        const after = result.rows[0]
        await recordEvent(client, {
          action: entryAction(before, after),
          entity: 'sessao',
          entityId: after.id,
          executionId: after.taskExecutionId,
          before,
          after,
          fields: ['startedAt', 'endedAt'],
          label: before.taskTitle,
        })
        return { status: 200, body: after }
      }
      const exists = await client.query(
        'SELECT estimated FROM time_entries WHERE id = $1',
        [req.params.id],
      )
      if (exists.rowCount === 0) {
        return { status: 404, body: { error: 'Sessão não encontrada' } }
      }
      if (exists.rows[0].estimated) {
        return {
          status: 400,
          body: { error: 'Sessão estimada: ajuste a duração no registro' },
        }
      }
      return {
        status: 400,
        body: {
          error: 'Só dá pra reabrir sessão de uma execução em andamento',
        },
      }
    })
    res.status(outcome.status).json(outcome.body)
  } catch (err) {
    if (isRunningConflict(err)) {
      return res.status(409).json({ error: CONFLICT_ERROR })
    }
    throw err
  }
})

// A nota da sessão (rodando ou concluída), rota própria: o PUT de horários não a toca. Estimada não tem nota
timeEntriesRouter.patch('/:id', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: 'Sessão não encontrada' })
  }
  const { error, data } = validate(noteChangeSchema, req.body)
  if (error) return res.status(400).json({ error })
  const outcome = await withTransaction(async (client) => {
    const before = await entryBefore(client, req.params.id, 'FOR NO KEY UPDATE')
    const result = await client.query(
      `UPDATE time_entries SET note = $1
       WHERE id = $2 AND NOT estimated
       RETURNING ${COLUMNS}`,
      [data.note, req.params.id],
    )
    if (result.rowCount > 0) {
      const after = result.rows[0]
      // A nota entra só pela contagem de caracteres (a higiene do recordEvent); uma por rajada de gravação automática
      await recordEvent(client, {
        action: 'sessao.nota_editada',
        entity: 'sessao',
        entityId: after.id,
        executionId: after.taskExecutionId,
        before,
        after,
        fields: ['note'],
        label: before.taskTitle,
      })
      return { status: 200, body: after }
    }
    const exists = await client.query(
      'SELECT 1 FROM time_entries WHERE id = $1',
      [req.params.id],
    )
    if (exists.rowCount === 0) {
      return { status: 404, body: { error: 'Sessão não encontrada' } }
    }
    return {
      status: 400,
      body: {
        error: 'Sessão estimada não tem nota: use a descrição do registro',
      },
    }
  })
  res.status(outcome.status).json(outcome.body)
})

const NOT_FOUND = 'Sessão não encontrada'
const SOLE_ENTRY = 'Esta é a única sessão do registro.'

// Escolhas próprias da sessão (seleções por sessão). Vale por seleção: a que a sessão escolhe substitui a do
// registro, as outras ela herda (na leitura, nada se copia). Regras do registro (checkChoices), com "arquivada só
// se já estava" contado NESTA sessão. Estimada nunca tem. Ordem de trava, a mesma provada em
// tests/ferramentas/sonda-sessao-selecoes.mjs: registro (FOR SHARE: espera o PUT do registro e o excluir sessão,
// não o Retomar), sessão, tags declarantes, seleções, opções, escolhas
timeEntriesRouter.put('/:id/selections', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: NOT_FOUND })
  }
  const { error, data } = validate(sessionSelectionsSchema, req.body)
  if (error) return res.status(400).json({ error })
  const optionIds = data.selectionOptionIds

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const owner = await client.query(
      `SELECT e.id FROM task_executions e
       JOIN time_entries te ON te.task_execution_id = e.id
       WHERE te.id = $1
       FOR SHARE OF e`,
      [req.params.id],
    )
    if (owner.rowCount === 0) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: NOT_FOUND })
    }
    const executionId = owner.rows[0].id
    const entry = await client.query(
      'SELECT estimated FROM time_entries WHERE id = $1 FOR NO KEY UPDATE',
      [req.params.id],
    )
    if (entry.rowCount === 0) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: NOT_FOUND })
    }
    if (entry.rows[0].estimated) {
      await client.query('ROLLBACK')
      return res.status(400).json({
        error: 'Sessão estimada não tem escolha própria: use as do registro',
      })
    }
    await client.query(
      `SELECT id FROM tags WHERE id IN (
         SELECT s.tag_id FROM selection_options o
         JOIN selections s ON s.id = o.selection_id
         WHERE o.id = ANY($1::uuid[]))
       ORDER BY id FOR KEY SHARE`,
      [optionIds],
    )
    await lockSelectionRows(client, executionId, optionIds)
    await client.query(
      'SELECT id FROM selection_options WHERE id = ANY($1::uuid[]) ORDER BY id FOR KEY SHARE',
      [optionIds],
    )
    const previous = await client.query(
      'SELECT option_id AS "optionId" FROM time_entry_selections WHERE time_entry_id = $1',
      [req.params.id],
    )
    const before = await entryBefore(client, req.params.id, '')
    await checkChoices(
      client,
      executionId,
      optionIds,
      previous.rows.map((row) => row.optionId),
    )
    await client.query(
      'DELETE FROM time_entry_selections WHERE time_entry_id = $1',
      [req.params.id],
    )
    if (optionIds.length > 0) {
      // As cópias saem da própria seleção; a raiz, do registro (NULL na global)
      await client.query(
        `INSERT INTO time_entry_selections
           (time_entry_id, task_execution_id, selection_id, option_id,
            selection_multiple, selection_global, tag_id, root_tag_id)
         SELECT te.id, te.task_execution_id, s.id, o.id, s.multiple,
                s.is_global, s.tag_id,
                CASE WHEN s.is_global THEN NULL ELSE e.root_tag_id END
         FROM selection_options o
         JOIN selections s ON s.id = o.selection_id
         CROSS JOIN time_entries te
         JOIN task_executions e ON e.id = te.task_execution_id
         WHERE o.id = ANY($2::uuid[]) AND te.id = $1`,
        [req.params.id, optionIds],
      )
    }
    // Relida DEPOIS da escrita, na mesma transação
    const saved = await client.query(
      `SELECT ${COLUMNS} FROM time_entries WHERE id = $1`,
      [req.params.id],
    )
    await recordEvent(client, {
      action: 'sessao.selecoes_editadas',
      entity: 'sessao',
      entityId: req.params.id,
      executionId,
      before,
      after: saved.rows[0],
      fields: ['selections'],
      label: before.taskTitle,
    })
    await client.query('COMMIT')
    res.json(saved.rows[0])
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    if (err instanceof SelectionError) {
      return res.status(400).json({ error: err.message })
    }
    // Rede de segurança: recusas do banco (0017), inclusive a adiável do caminho, conferida no COMMIT
    if (
      ['23503', '23505', '23514'].includes(err.code) &&
      err.constraint?.startsWith('time_entry_selections_')
    ) {
      return res.status(400).json({ error: SELECTION_MISMATCH })
    }
    throw err
  } finally {
    client.release()
  }
})

// Excluir sessão. Devolve as que sobraram do registro (a tela troca as dela). Recusa estimada
// (a duração se ajusta no registro), rodando e a única do registro. Trava o registro antes da
// sessão (a ordem do Finalizar), em FOR NO KEY UPDATE pra não barrar a FK do Retomar; a sessão
// é relida já travada, então um Pausar em andamento termina antes de a regra olhar o ended_at
timeEntriesRouter.delete('/:id', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: NOT_FOUND })
  }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const owner = await client.query(
      'SELECT task_execution_id AS "executionId" FROM time_entries WHERE id = $1',
      [req.params.id],
    )
    if (owner.rowCount === 0) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: NOT_FOUND })
    }
    const { executionId } = owner.rows[0]
    await client.query(
      'SELECT id FROM task_executions WHERE id = $1 FOR NO KEY UPDATE',
      [executionId],
    )
    const entry = await client.query(
      'SELECT ended_at AS "endedAt", estimated FROM time_entries WHERE id = $1 FOR UPDATE',
      [req.params.id],
    )
    if (entry.rowCount === 0) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: NOT_FOUND })
    }
    if (entry.rows[0].estimated) {
      await client.query('ROLLBACK')
      return res.status(400).json({
        error: 'Sessão estimada: ajuste a duração no registro',
      })
    }
    if (entry.rows[0].endedAt === null) {
      await client.query('ROLLBACK')
      return res
        .status(409)
        .json({ error: 'Sessão rodando: pause antes de excluir.' })
    }
    const count = await client.query(
      'SELECT count(*)::int AS n FROM time_entries WHERE task_execution_id = $1',
      [executionId],
    )
    if (count.rows[0].n <= 1) {
      await client.query('ROLLBACK')
      return res.status(409).json({ error: SOLE_ENTRY })
    }
    const before = await entryBefore(client, req.params.id, '')
    // As escolhas próprias da sessão saem com ela (a tela avisa antes)
    await client.query(
      'DELETE FROM time_entry_selections WHERE time_entry_id = $1',
      [req.params.id],
    )
    await client.query('DELETE FROM time_entries WHERE id = $1', [
      req.params.id,
    ])
    await recordEvent(client, {
      action: 'sessao.excluida',
      entity: 'sessao',
      entityId: req.params.id,
      executionId,
      before,
      fields: ['startedAt', 'endedAt', 'note', 'selections'],
      label: before.taskTitle,
    })
    const left = await client.query(
      `SELECT ${COLUMNS} FROM time_entries
       WHERE task_execution_id = $1 ORDER BY started_at, id`,
      [executionId],
    )
    await client.query('COMMIT')
    res.json({ taskExecutionId: executionId, timeEntries: left.rows })
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    // Rede de segurança: uma escolha gravada entre a limpeza e o apagar (a trava do registro já impede)
    if (
      err.code === '23503' &&
      err.constraint === 'time_entry_selections_entry'
    ) {
      return res
        .status(409)
        .json({ error: 'A sessão mudou enquanto era excluída. Tente de novo.' })
    }
    throw err
  } finally {
    client.release()
  }
})
