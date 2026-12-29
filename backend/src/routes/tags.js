import { Router } from 'express'
import { z } from 'zod'
import { changeAction, recordEvent } from '../activity.js'
import { pool, withTransaction } from '../db.js'
import { isUuid, validate } from '../validation.js'

export const tagsRouter = Router()

const COLUMNS =
  'id, name, parent_id AS "parentId", level, active, tracks_phase AS "tracksPhase", tracks_workout AS "tracksWorkout"'
const NOT_FOUND = 'Tag não encontrada'
const FIELDS = [
  'name',
  'parentId',
  'level',
  'active',
  'tracksPhase',
  'tracksWorkout',
]
const created = (client, row) =>
  recordEvent(client, {
    action: 'tag.criada',
    entity: 'tag',
    entityId: row.id,
    after: row,
    fields: ['name', 'parentId', 'level'],
  })
const DUPLICATE = 'Já existe uma tag com esse nome aqui'

const name = z
  .string('name é obrigatório e não pode ser vazio')
  .trim()
  .min(1, 'name é obrigatório e não pode ser vazio')
  .max(50, 'name pode ter no máximo 50 caracteres')

const newTagSchema = z.object({
  name,
  parentId: z.uuid('parentId precisa ser um id válido').nullable().optional(),
})

const tagChangesSchema = z
  .object({
    name: name.optional(),
    active: z.boolean('active precisa ser true ou false').optional(),
    tracksPhase: z.boolean('tracksPhase precisa ser true ou false').optional(),
    tracksWorkout: z
      .boolean('tracksWorkout precisa ser true ou false')
      .optional(),
  })
  .refine(
    (changes) => Object.keys(changes).length > 0,
    'Nenhum campo pra atualizar (name, active, tracksPhase, tracksWorkout)',
  )

function isDuplicateName(err) {
  return (
    err.code === '23505' &&
    ['tags_root_name_unique', 'tags_sibling_name_unique'].includes(
      err.constraint,
    )
  )
}

// Contexto com registros que têm fase (migration 0007)
function isPhaseInUse(err) {
  return (
    err.code === '23503' &&
    err.constraint === 'task_executions_phase_root_tracks'
  )
}

// Tag marcadora de registros com treino (migration 0012). A FK da marca
// recusa desmarcar; as outras, apagar (junto com as das ligações, 0005)
function isWorkoutInUse(err) {
  return (
    err.code === '23503' && err.constraint?.startsWith('execution_workouts_')
  )
}

// Árvore achatada: cada raiz, logo depois os filhos dela, e depois de cada
// filho os netos — ordem feita aqui, o frontend só monta. Profundidade
// fixa (3): dois LEFT JOIN bastam, sem WITH RECURSIVE
tagsRouter.get('/', async (req, res) => {
  const result = await pool.query(
    `SELECT t.id, t.name, t.parent_id AS "parentId", t.level, t.active,
            t.tracks_phase AS "tracksPhase", t.tracks_workout AS "tracksWorkout"
     FROM tags t
     LEFT JOIN tags p ON p.id = t.parent_id
     LEFT JOIN tags g ON g.id = p.parent_id
     ORDER BY
       lower(CASE t.level WHEN 1 THEN t.name WHEN 2 THEN p.name ELSE g.name END),
       lower(CASE t.level WHEN 1 THEN '' WHEN 2 THEN t.name ELSE p.name END),
       lower(CASE t.level WHEN 3 THEN t.name ELSE '' END)`,
  )
  res.json(result.rows)
})

// Nível e raiz saem do pai, calculados aqui — o cliente nunca manda
tagsRouter.post('/', async (req, res) => {
  const { error, data: tag } = validate(newTagSchema, req.body)
  if (error) return res.status(400).json({ error })

  try {
    const outcome = await withTransaction(async (client) => {
      if (!tag.parentId) {
        const result = await client.query(
          `INSERT INTO tags (name, level) VALUES ($1, 1) RETURNING ${COLUMNS}`,
          [tag.name],
        )
        await created(client, result.rows[0])
        return { status: 201, body: result.rows[0] }
      }

      const parent = await client.query(
        'SELECT level, active FROM tags WHERE id = $1',
        [tag.parentId],
      )
      if (parent.rowCount === 0) {
        return { status: 400, body: { error: 'parentId não existe' } }
      }
      if (!parent.rows[0].active) {
        return {
          status: 400,
          body: { error: 'Não dá pra criar subtag de uma tag arquivada' },
        }
      }

      const result = await client.query(
        `INSERT INTO tags (name, level, parent_id, root_id)
         SELECT $1, level + 1, id, effective_root FROM tags WHERE id = $2
         RETURNING ${COLUMNS}`,
        [tag.name, tag.parentId],
      )
      await created(client, result.rows[0])
      return { status: 201, body: result.rows[0] }
    })
    res.status(outcome.status).json(outcome.body)
  } catch (err) {
    if (isDuplicateName(err)) return res.status(409).json({ error: DUPLICATE })
    if (err.code === '23514' && err.constraint === 'tags_level_range') {
      return res
        .status(400)
        .json({ error: 'O terceiro nível não pode ter subtag' })
    }
    throw err
  }
})

// Renomear, arquivar, reativar. Mover não existe: conceito novo = tag nova
// + arquivar a antiga. Arquivar desce pra subárvore inteira (nunca sobra
// filho ativo sob pai arquivado); reativar vale só pra própria tag, e só
// com o pai ativo
tagsRouter.patch('/:id', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: NOT_FOUND })
  }
  if (req.body && 'parentId' in req.body) {
    return res.status(400).json({
      error: 'Tag não muda de lugar: crie uma nova e arquive a antiga',
    })
  }
  const { error, data: changes } = validate(tagChangesSchema, req.body)
  if (error) return res.status(400).json({ error })

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const current = await client.query(
      `SELECT t.id, t.name, t.parent_id AS "parentId", t.level, t.active,
              t.tracks_phase AS "tracksPhase", t.tracks_workout AS "tracksWorkout",
              p.active AS "parentActive"
       FROM tags t LEFT JOIN tags p ON p.id = t.parent_id
       WHERE t.id = $1
       FOR UPDATE OF t`,
      [req.params.id],
    )
    if (current.rowCount === 0) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: NOT_FOUND })
    }
    if (changes.active === true && current.rows[0].parentActive === false) {
      await client.query('ROLLBACK')
      return res
        .status(400)
        .json({ error: 'Reative a tag-pai antes de reativar esta' })
    }
    // Tag arquivada não aparece nos formulários: marcar não teria efeito
    const activeAfter = changes.active ?? current.rows[0].active
    if (changes.tracksWorkout === true && !activeAfter) {
      await client.query('ROLLBACK')
      return res
        .status(400)
        .json({ error: 'Só uma tag ativa pode passar a usar treino' })
    }
    if (changes.tracksPhase === true && current.rows[0].level !== 1) {
      await client.query('ROLLBACK')
      return res.status(400).json({ error: 'Só um contexto pode usar fase' })
    }

    const result = await client.query(
      `UPDATE tags
       SET name         = COALESCE($1, name),
           active       = COALESCE($2, active),
           tracks_phase = COALESCE($3, tracks_phase),
           tracks_workout = COALESCE($4, tracks_workout)
       WHERE id = $5
       RETURNING ${COLUMNS}`,
      [
        changes.name ?? null,
        changes.active ?? null,
        changes.tracksPhase ?? null,
        changes.tracksWorkout ?? null,
        req.params.id,
      ],
    )

    const after = result.rows[0]
    await recordEvent(client, {
      action: changeAction('tag', current.rows[0], after),
      entity: 'tag',
      entityId: after.id,
      before: current.rows[0],
      after,
      fields: FIELDS,
      label: after.name,
    })

    let archivedDescendants = []
    if (changes.active === false) {
      // Profundidade fixa: filhos (pai = ela) e netos (avô = ela)
      const cascade = await client.query(
        `UPDATE tags SET active = false
         WHERE active
           AND (parent_id = $1
                OR parent_id IN (SELECT id FROM tags WHERE parent_id = $1))
         RETURNING id, name, level`,
        [req.params.id],
      )
      archivedDescendants = cascade.rows.map((row) => row.id)
      // Cada descendente é uma tag: evento próprio, ligado à de cima (filhos antes dos netos)
      const ordered = [...cascade.rows].sort(
        (a, b) => a.level - b.level || (a.id < b.id ? -1 : 1),
      )
      for (const row of ordered) {
        await recordEvent(client, {
          action: 'tag.arquivada',
          entity: 'tag',
          entityId: row.id,
          before: { active: true },
          after: { active: false },
          fields: ['active'],
          label: row.name,
          extra: { cascadeOf: req.params.id },
        })
      }
    }

    await client.query('COMMIT')
    res.json({ ...result.rows[0], archivedDescendants })
  } catch (err) {
    await client.query('ROLLBACK')
    if (isDuplicateName(err)) return res.status(409).json({ error: DUPLICATE })
    if (isPhaseInUse(err)) {
      return res.status(409).json({
        error:
          'Há registros com fase neste contexto: tire a fase deles antes de desligar',
      })
    }
    if (isWorkoutInUse(err)) {
      return res.status(409).json({
        error:
          'Há registros com treino nesta tag: tire o treino deles antes de desligar',
      })
    }
    throw err
  } finally {
    client.release()
  }
})

// Só tag sem subtags e nunca usada em execução (o banco recusa as duas);
// o caminho pra tag usada é arquivar
tagsRouter.delete('/:id', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: NOT_FOUND })
  }
  try {
    const result = await withTransaction(async (client) => {
      const result = await client.query(
        `DELETE FROM tags WHERE id = $1 RETURNING ${COLUMNS}`,
        [req.params.id],
      )
      if (result.rowCount > 0) {
        await recordEvent(client, {
          action: 'tag.apagada',
          entity: 'tag',
          entityId: req.params.id,
          before: result.rows[0],
          fields: FIELDS,
        })
      }
      return result
    })
    if (result.rowCount === 0) {
      return res.status(404).json({ error: NOT_FOUND })
    }
    res.status(204).end()
  } catch (err) {
    // Usada: como raiz de uma execução, ligada a uma (0005), com fase (0007),
    // declarante da medida de um registro (0010), marcadora de treino (0012) ou
    // declarante de uma escolha do registro (0013) ou da sessão (0017).
    // Qual FK recusa primeiro muda depois de pg_dump/restore: traduzir todas
    if (
      isPhaseInUse(err) ||
      isWorkoutInUse(err) ||
      (err.code === '23503' &&
        err.constraint?.startsWith('execution_selections_')) ||
      (err.code === '23503' &&
        err.constraint?.startsWith('time_entry_selections_')) ||
      (err.code === '23503' &&
        err.constraint?.startsWith('execution_measures_')) ||
      (err.code === '23503' &&
        (err.constraint === 'task_executions_root_tag_is_root' ||
          err.constraint?.startsWith('task_execution_tags_')))
    ) {
      return res.status(409).json({
        error: 'Esta tag está em uso em execuções: arquive em vez de apagar',
      })
    }
    // Declara medida (migration 0010): a medida sai antes (apagar ou arquivar)
    if (err.code === '23503' && err.constraint === 'measures_tag') {
      return res.status(409).json({
        error:
          'Esta tag declara uma medida: apague a medida antes, ou arquive a tag',
      })
    }
    // Declara seleção (0013): idem
    if (err.code === '23503' && err.constraint === 'selections_tag') {
      return res.status(409).json({
        error:
          'Esta tag declara seleções: apague as seleções antes, ou arquive a tag',
      })
    }
    // Caminho padrão de uma obra (0014): qual FK recusa primeiro também muda
    if (err.code === '23503' && err.constraint === 'works_default_tag') {
      return res.status(409).json({
        error:
          'Esta tag é o caminho padrão de uma obra: troque a tag da obra antes, ou arquive a tag',
      })
    }
    if (err.code === '23503' && err.constraint?.startsWith('tags_')) {
      return res.status(409).json({
        error: 'Esta tag tem subtags: apague ou arquive as subtags antes',
      })
    }
    throw err
  }
})
