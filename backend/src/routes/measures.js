import { Router } from 'express'
import { z } from 'zod'
import { changeAction, recordEvent } from '../activity.js'
import { pool, withTransaction } from '../db.js'
import { isUuid, validate } from '../validation.js'

// Medidas por contexto: a tag declara o que se mede nos registros dela
// (descendentes herdam; subtag substitui). Treino fica fora (A3)
export const measuresRouter = Router()
export const measureKindsRouter = Router()

const NOT_FOUND = 'Medida não encontrada'
const KIND_NOT_FOUND = 'Tipo não encontrado'

const label = (field) =>
  z
    .string(`${field} é obrigatório`)
    .trim()
    .min(1, `${field} não pode ser vazio`)
    .max(30, `${field} pode ter no máximo 30 caracteres`)

const newMeasureSchema = z.object({
  tagId: z.uuid('tagId precisa ser um id válido'),
  name: label('name'),
  singular: label('singular'),
  allowsDecimal: z
    .boolean('allowsDecimal precisa ser true ou false')
    .default(false),
  kinds: z
    .array(label('kinds'), 'kinds precisa ser uma lista')
    .max(20)
    .default([]),
})

const measureChangesSchema = z
  .object({
    name: label('name').optional(),
    singular: label('singular').optional(),
    allowsDecimal: z
      .boolean('allowsDecimal precisa ser true ou false')
      .optional(),
    active: z.boolean('active precisa ser true ou false').optional(),
  })
  .refine(
    (changes) => Object.keys(changes).length > 0,
    'Nenhum campo pra atualizar (name, singular, allowsDecimal, active)',
  )

const kindSchema = z.object({ name: label('name') })

const kindChangesSchema = z
  .object({
    name: label('name').optional(),
    active: z.boolean('active precisa ser true ou false').optional(),
  })
  .refine(
    (changes) => Object.keys(changes).length > 0,
    'Nenhum campo pra atualizar (name, active)',
  )

// Tipos em ordem alfabética (a tela ordena em português; aqui é estável)
const SELECT_MEASURE = `SELECT m.id, m.tag_id AS "tagId", m.name, m.singular,
  m.allows_decimal AS "allowsDecimal", m.active,
  COALESCE(
    (SELECT json_agg(json_build_object('id', k.id, 'name', k.name, 'active', k.active)
                     ORDER BY lower(k.name))
     FROM measure_kinds k WHERE k.measure_id = m.id),
    '[]'
  ) AS kinds
FROM measures m`

async function findMeasure(db, id) {
  const result = await db.query(`${SELECT_MEASURE} WHERE m.id = $1`, [id])
  return result.rows[0]
}

const KIND_COLUMNS = 'id, name, active'
const FIELDS = ['tagId', 'name', 'singular', 'allowsDecimal', 'active', 'kinds']
const KIND_FIELDS = ['measureId', 'name', 'active']
// A medida no evento: os tipos pelo nome (fazem parte dela)
const view = (m) => ({ ...m, kinds: m.kinds.map((k) => k.name) })

function isDuplicate(err, constraint) {
  return err.code === '23505' && err.constraint === constraint
}

measuresRouter.get('/', async (req, res) => {
  const result = await pool.query(`${SELECT_MEASURE} ORDER BY lower(m.name)`)
  res.json(result.rows)
})

// Medida e tipos juntos, ou nada
measuresRouter.post('/', async (req, res) => {
  const { error, data: measure } = validate(newMeasureSchema, req.body)
  if (error) return res.status(400).json({ error })

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const tag = await client.query('SELECT active FROM tags WHERE id = $1', [
      measure.tagId,
    ])
    if (tag.rowCount === 0) {
      await client.query('ROLLBACK')
      return res.status(400).json({ error: 'tagId não existe' })
    }
    if (!tag.rows[0].active) {
      await client.query('ROLLBACK')
      return res
        .status(400)
        .json({ error: 'Tag arquivada não recebe medida nova' })
    }
    const result = await client.query(
      `INSERT INTO measures (tag_id, name, singular, allows_decimal)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [measure.tagId, measure.name, measure.singular, measure.allowsDecimal],
    )
    const id = result.rows[0].id
    for (const name of measure.kinds) {
      await client.query(
        'INSERT INTO measure_kinds (measure_id, name) VALUES ($1, $2)',
        [id, name],
      )
    }
    const created = await findMeasure(client, id)
    await recordEvent(client, {
      action: 'medida.criada',
      entity: 'medida',
      entityId: id,
      after: view(created),
      fields: ['tagId', 'name', 'singular', 'allowsDecimal', 'kinds'],
    })
    await client.query('COMMIT')
    res.status(201).json(created)
  } catch (err) {
    await client.query('ROLLBACK')
    if (isDuplicate(err, 'measures_tag_id_key')) {
      return res.status(409).json({ error: 'Esta tag já tem uma medida' })
    }
    if (isDuplicate(err, 'measure_kinds_name_unique')) {
      return res.status(409).json({ error: 'Tipo repetido nesta medida' })
    }
    throw err
  } finally {
    client.release()
  }
})

measuresRouter.patch('/:id', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: NOT_FOUND })
  }
  const { error, data: changes } = validate(measureChangesSchema, req.body)
  if (error) return res.status(400).json({ error })

  const outcome = await withTransaction(async (client) => {
    // O antes, com a trava que o UPDATE pegaria
    await client.query(
      'SELECT 1 FROM measures WHERE id = $1 FOR NO KEY UPDATE',
      [req.params.id],
    )
    const before = await findMeasure(client, req.params.id)
    // Desligar o decimal com valor decimal gravado: recusar, nunca arredondar
    if (changes.allowsDecimal === false) {
      const decimals = await client.query(
        `SELECT 1 FROM execution_measure_values
         WHERE measure_id = $1 AND quantity <> trunc(quantity) LIMIT 1`,
        [req.params.id],
      )
      if (decimals.rowCount > 0) {
        return {
          status: 409,
          body: {
            error: 'Há registros com decimal nesta medida: corrija-os antes',
          },
        }
      }
    }
    const result = await client.query(
      `UPDATE measures
       SET name           = COALESCE($1, name),
           singular       = COALESCE($2, singular),
           allows_decimal = COALESCE($3, allows_decimal),
           active         = COALESCE($4, active)
       WHERE id = $5
       RETURNING id`,
      [
        changes.name ?? null,
        changes.singular ?? null,
        changes.allowsDecimal ?? null,
        changes.active ?? null,
        req.params.id,
      ],
    )
    if (result.rowCount === 0)
      return { status: 404, body: { error: NOT_FOUND } }
    const after = await findMeasure(client, req.params.id)
    await recordEvent(client, {
      action: changeAction('medida', before, after),
      entity: 'medida',
      entityId: req.params.id,
      before: view(before),
      after: view(after),
      fields: FIELDS,
      label: after.name,
    })
    return { status: 200, body: after }
  })
  res.status(outcome.status).json(outcome.body)
})

// Só nunca usada; os tipos (também nunca usados) vão junto. Usada: arquivar
measuresRouter.delete('/:id', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: NOT_FOUND })
  }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const kinds = await client.query(
      'DELETE FROM measure_kinds WHERE measure_id = $1 RETURNING name',
      [req.params.id],
    )
    const result = await client.query(
      `DELETE FROM measures WHERE id = $1
       RETURNING tag_id AS "tagId", name, singular, allows_decimal AS "allowsDecimal", active`,
      [req.params.id],
    )
    if (result.rowCount === 0) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: NOT_FOUND })
    }
    await recordEvent(client, {
      action: 'medida.apagada',
      entity: 'medida',
      entityId: req.params.id,
      before: {
        ...result.rows[0],
        kinds: kinds.rows.map((k) => k.name).sort(),
      },
      fields: FIELDS,
    })
    await client.query('COMMIT')
    res.status(204).end()
  } catch (err) {
    await client.query('ROLLBACK')
    // Usada: pela linha de medida de um registro, ou um tipo dela por um valor
    if (
      err.code === '23503' &&
      [
        'execution_measures_measure_tag',
        'execution_measure_values_kind_of_measure',
      ].includes(err.constraint)
    ) {
      return res.status(409).json({
        error: 'Esta medida está em uso em registros: arquive em vez de apagar',
      })
    }
    if (err.code === '23503' && err.constraint === 'works_measure') {
      return res.status(409).json({
        error:
          'Esta medida soma o progresso de uma obra: arquive em vez de apagar',
      })
    }
    // Um tipo criado depois de os tipos irem embora, antes de a medida ir
    if (err.code === '23503' && err.constraint === 'measure_kinds_measure') {
      return res.status(409).json({
        error: 'Esta medida acabou de ganhar um tipo: confira e tente de novo',
      })
    }
    throw err
  } finally {
    client.release()
  }
})

measuresRouter.post('/:id/kinds', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: NOT_FOUND })
  }
  const { error, data: kind } = validate(kindSchema, req.body)
  if (error) return res.status(400).json({ error })
  try {
    const result = await withTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO measure_kinds (measure_id, name) VALUES ($1, $2)
         RETURNING ${KIND_COLUMNS}`,
        [req.params.id, kind.name],
      )
      await recordEvent(client, {
        action: 'tipo_medida.criado',
        entity: 'tipo_medida',
        entityId: result.rows[0].id,
        after: { ...result.rows[0], measureId: req.params.id },
        fields: ['measureId', 'name'],
      })
      return result
    })
    res.status(201).json(result.rows[0])
  } catch (err) {
    if (isDuplicate(err, 'measure_kinds_name_unique')) {
      return res.status(409).json({ error: 'Tipo repetido nesta medida' })
    }
    if (err.code === '23503' && err.constraint === 'measure_kinds_measure') {
      return res.status(404).json({ error: NOT_FOUND })
    }
    throw err
  }
})

measureKindsRouter.patch('/:id', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: KIND_NOT_FOUND })
  }
  const { error, data: changes } = validate(kindChangesSchema, req.body)
  if (error) return res.status(400).json({ error })
  try {
    const result = await withTransaction(async (client) => {
      const old = await client.query(
        `SELECT ${KIND_COLUMNS}, measure_id AS "measureId"
         FROM measure_kinds WHERE id = $1 FOR NO KEY UPDATE`,
        [req.params.id],
      )
      const result = await client.query(
        `UPDATE measure_kinds
         SET name = COALESCE($1, name), active = COALESCE($2, active)
         WHERE id = $3
         RETURNING ${KIND_COLUMNS}`,
        [changes.name ?? null, changes.active ?? null, req.params.id],
      )
      if (result.rowCount > 0) {
        const before = old.rows[0]
        const after = { ...result.rows[0], measureId: before.measureId }
        await recordEvent(client, {
          action: changeAction('tipo_medida', before, after),
          entity: 'tipo_medida',
          entityId: req.params.id,
          before,
          after,
          fields: KIND_FIELDS,
          label: after.name,
        })
      }
      return result
    })
    if (result.rowCount === 0) {
      return res.status(404).json({ error: KIND_NOT_FOUND })
    }
    res.json(result.rows[0])
  } catch (err) {
    if (isDuplicate(err, 'measure_kinds_name_unique')) {
      return res.status(409).json({ error: 'Tipo repetido nesta medida' })
    }
    throw err
  }
})

measureKindsRouter.delete('/:id', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: KIND_NOT_FOUND })
  }
  try {
    const result = await withTransaction(async (client) => {
      const result = await client.query(
        `DELETE FROM measure_kinds WHERE id = $1
         RETURNING ${KIND_COLUMNS}, measure_id AS "measureId"`,
        [req.params.id],
      )
      if (result.rowCount > 0) {
        await recordEvent(client, {
          action: 'tipo_medida.apagado',
          entity: 'tipo_medida',
          entityId: req.params.id,
          before: result.rows[0],
          fields: KIND_FIELDS,
        })
      }
      return result
    })
    if (result.rowCount === 0) {
      return res.status(404).json({ error: KIND_NOT_FOUND })
    }
    res.status(204).end()
  } catch (err) {
    if (
      err.code === '23503' &&
      err.constraint === 'execution_measure_values_kind_of_measure'
    ) {
      return res.status(409).json({
        error: 'Este tipo está em uso em registros: arquive em vez de apagar',
      })
    }
    throw err
  }
})
