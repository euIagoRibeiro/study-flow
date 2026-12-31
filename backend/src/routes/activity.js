import { Router } from 'express'
import { z } from 'zod'
import { ACTIONS, ENTITIES } from '../activity.js'
import { pool } from '../db.js'
import { isoDateTime, validate } from '../validation.js'
import { knownZone } from './dashboard.js'

// Atividade (leitura): os eventos da 0018, um grupo por pedido (o par tx, occurred_at), do mais novo ao mais velho; dentro do
// grupo, por id (a de cima da cascata primeiro). Paginação por cursor: o id do último evento da página anterior
export const activityRouter = Router()

const ONE_YEAR_MS = 366 * 24 * 60 * 60 * 1000
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

const querySchema = z
  .object({
    fuso: z
      .string('fuso é obrigatório (ex.: America/Sao_Paulo)')
      .min(1, 'fuso é obrigatório (ex.: America/Sao_Paulo)'),
    de: isoDateTime(
      'de precisa ser uma data ISO com fuso (ex.: 2025-03-24T00:00:00-03:00)',
    ).optional(),
    ate: isoDateTime(
      'ate precisa ser uma data ISO com fuso (ex.: 2025-03-31T00:00:00-03:00)',
    ).optional(),
    entidade: z
      .enum(ENTITIES, `entidade precisa ser uma destas: ${ENTITIES.join(', ')}`)
      .optional(),
    acao: z.enum(ACTIONS, 'acao desconhecida').optional(),
    antes: z
      .string()
      .regex(/^[1-9]\d{0,15}$/, 'antes precisa ser o id de um evento')
      .transform(Number)
      .optional(),
    limite: z
      .string()
      .regex(/^\d{1,4}$/, `limite precisa ser um número de 1 a ${MAX_LIMIT}`)
      .transform(Number)
      .refine(
        (n) => n >= 1 && n <= MAX_LIMIT,
        `limite precisa ser um número de 1 a ${MAX_LIMIT}`,
      )
      .optional(),
  })
  .refine(
    (q) => (q.de === undefined) === (q.ate === undefined),
    'de e ate vão juntos (os dois ou nenhum)',
  )
  .refine(
    (q) => q.de === undefined || q.de < q.ate,
    'de precisa ser antes de ate',
  )
  .refine(
    (q) =>
      q.de === undefined || new Date(q.ate) - new Date(q.de) <= ONE_YEAR_MS,
    'O intervalo pode ter no máximo 1 ano',
  )

const COLUMNS = `id, action, entity, entity_id AS "entityId", execution_id AS "executionId", before, after,
  tx::text || '-' || floor(extract(epoch FROM occurred_at) * 1000000)::bigint::text AS key, occurred_at AS "occurredAt",
  to_char(occurred_at AT TIME ZONE $1, 'YYYY-MM-DD') AS day`

// Os filtros do pedido, com os parâmetros acrescentados a `values` (o fuso é o $1 das consultas que devolvem colunas)
function conditions(data, values) {
  const conds = []
  const add = (sql, value) => conds.push(`${sql} $${values.push(value)}`)
  if (data.de !== undefined) {
    add('occurred_at >=', data.de)
    add('occurred_at <', data.ate)
  }
  if (data.entidade !== undefined) add('entity =', data.entidade)
  if (data.acao !== undefined) add('action =', data.acao)
  return conds
}

// Antes do evento, pela ordem da página (o par occurred_at, id: a ordem do índice)
const beforeEvent = (ref) =>
  `(occurred_at, id) < (SELECT occurred_at, id FROM activity_events WHERE id = ${ref})`
const where = (conds) => conds.join(' AND ') || 'true'

activityRouter.get('/', async (req, res) => {
  const { error, data } = validate(querySchema, req.query)
  if (error) return res.status(400).json({ error })
  if (!(await knownZone(data.fuso))) {
    return res.status(400).json({ error: `Fuso desconhecido: ${data.fuso}` })
  }
  if (data.antes !== undefined) {
    const known = await pool.query(
      'SELECT 1 FROM activity_events WHERE id = $1',
      [data.antes],
    )
    if (known.rowCount === 0)
      return res.status(400).json({ error: 'antes não é um evento conhecido' })
  }

  const pageValues = [data.fuso]
  const pageConds = conditions(data, pageValues)
  if (data.antes !== undefined)
    pageConds.push(beforeEvent(`$${pageValues.push(data.antes)}`))
  const limit = `$${pageValues.push(data.limite ?? DEFAULT_LIMIT)}`
  const rows = (
    await pool.query(
      `SELECT ${COLUMNS} FROM activity_events WHERE ${where(pageConds)}
       ORDER BY occurred_at DESC, id DESC LIMIT ${limit}`,
      pageValues,
    )
  ).rows
  let next = null
  if (rows.length > 0) {
    // A página não corta um grupo: entram os eventos que faltam no mesmo instante do último (todos os pedidos dele)
    const restValues = [data.fuso]
    const restConds = conditions(data, restValues)
    const ref = `$${restValues.push(rows.at(-1).id)}`
    restConds.push(
      `occurred_at = (SELECT occurred_at FROM activity_events WHERE id = ${ref})`,
      `id < ${ref}`,
    )
    const rest = await pool.query(
      `SELECT ${COLUMNS} FROM activity_events WHERE ${where(restConds)} ORDER BY id DESC`,
      restValues,
    )
    rows.push(...rest.rows)
    const last = rows.at(-1).id
    const moreValues = []
    const moreConds = conditions(data, moreValues)
    moreConds.push(beforeEvent(`$${moreValues.push(last)}`))
    const more = await pool.query(
      `SELECT EXISTS (SELECT 1 FROM activity_events WHERE ${where(moreConds)}) AS more`,
      moreValues,
    )
    if (more.rows[0].more) next = Number(last)
  }

  const groups = new Map()
  for (const row of rows) {
    if (!groups.has(row.key)) {
      groups.set(row.key, {
        key: row.key,
        day: row.day,
        occurredAt: row.occurredAt,
        events: [],
      })
    }
    groups.get(row.key).events.push({
      id: Number(row.id),
      action: row.action,
      entity: row.entity,
      entityId: row.entityId,
      executionId: row.executionId,
      before: row.before,
      after: row.after,
    })
  }
  for (const group of groups.values()) group.events.sort((a, b) => a.id - b.id)
  res.json({ groups: [...groups.values()], next })
})
