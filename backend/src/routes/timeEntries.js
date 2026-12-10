import { Router } from 'express'
import { z } from 'zod'
import { pool } from '../db.js'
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
    const result = await pool.query(
      `INSERT INTO time_entries (task_execution_id, started_at)
       SELECT id, $2
       FROM task_executions
       WHERE id = $1 AND completed_at IS NULL
       FOR SHARE
       RETURNING ${COLUMNS}`,
      [entry.taskExecutionId, entry.startedAt],
    )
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
    const result = await pool.query(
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
    if (result.rowCount === 0) {
      const exists = await pool.query(
        'SELECT estimated FROM time_entries WHERE id = $1',
        [req.params.id],
      )
      if (exists.rowCount === 0) {
        return res.status(404).json({ error: 'Sessão não encontrada' })
      }
      if (exists.rows[0].estimated) {
        return res.status(400).json({
          error: 'Sessão estimada: ajuste a duração no registro',
        })
      }
      return res.status(400).json({
        error: 'Só dá pra reabrir sessão de uma execução em andamento',
      })
    }
    res.json(result.rows[0])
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
  const result = await pool.query(
    `UPDATE time_entries SET note = $1
     WHERE id = $2 AND NOT estimated
     RETURNING ${COLUMNS}`,
    [data.note, req.params.id],
  )
  if (result.rowCount === 0) {
    const exists = await pool.query(
      'SELECT 1 FROM time_entries WHERE id = $1',
      [req.params.id],
    )
    if (exists.rowCount === 0) {
      return res.status(404).json({ error: 'Sessão não encontrada' })
    }
    return res.status(400).json({
      error: 'Sessão estimada não tem nota: use a descrição do registro',
    })
  }
  res.json(result.rows[0])
})

const NOT_FOUND = 'Sessão não encontrada'
const SOLE_ENTRY = 'Esta é a única sessão do registro.'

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
    await client.query('DELETE FROM time_entries WHERE id = $1', [
      req.params.id,
    ])
    const left = await client.query(
      `SELECT ${COLUMNS} FROM time_entries
       WHERE task_execution_id = $1 ORDER BY started_at, id`,
      [executionId],
    )
    await client.query('COMMIT')
    res.json({ taskExecutionId: executionId, timeEntries: left.rows })
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
})
