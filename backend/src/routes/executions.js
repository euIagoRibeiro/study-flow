import { Router } from 'express'
import { z } from 'zod'
import { recordEvent } from '../activity.js'
import { pool } from '../db.js'
import {
  inFuture,
  isoDateTime,
  isUuid,
  urlField,
  validate,
} from '../validation.js'
import {
  checkChoices,
  lockSelectionRows,
  SELECTION_MISMATCH,
  SelectionError,
} from '../selectionChoices.js'
import { TIME_ENTRY_COLUMNS } from './timeEntries.js'

export const executionsRouter = Router()

// tagIds = o que está gravado (o fechamento); quem mostra só as folhas é a tela
const SELECT_EXECUTION = `SELECT e.id,
  e.task_id AS "taskId",
  e.description,
  e.completed_at AS "completedAt",
  e.task_title_at_time AS "taskTitleAtTime",
  e.task_frequency_at_time AS "taskFrequencyAtTime",
  e.root_tag_id AS "rootTagId",
  e.phase,
  e.work_id AS "workId",
  e.link_url AS "linkUrl",
  COALESCE(
    array_agg(et.tag_id ORDER BY et.tag_id) FILTER (WHERE et.tag_id IS NOT NULL),
    '{}'
  ) AS "tagIds",
  (SELECT json_build_object(
     'measureId', em.measure_id,
     'values', COALESCE(
       -- Pelo nome do tipo (o desempate por created_at caía no uuid aleatório:
       -- valores do mesmo pedido têm o mesmo now()). A tela reordena com a
       -- regra dela, sem depender da collation do banco
       (SELECT json_agg(json_build_object('kindId', v.kind_id, 'quantity', v.quantity::float8)
                        ORDER BY lower(k.name), v.kind_id)
        FROM execution_measure_values v
        LEFT JOIN measure_kinds k ON k.id = v.kind_id
        WHERE v.task_execution_id = e.id),
       '[]'))
   FROM execution_measures em WHERE em.task_execution_id = e.id) AS measure,
  (SELECT json_agg(json_build_object(
     'exerciseId', x.exercise_id,
     'sets', (SELECT json_agg(json_build_object('reps', s.reps, 'weightKg', s.weight_kg::float8)
                              ORDER BY s.position)
              FROM exercise_sets s WHERE s.execution_exercise_id = x.id))
     ORDER BY x.position)
   FROM execution_exercises x WHERE x.task_execution_id = e.id) AS workout,
  -- Escolhas agrupadas por seleção, opções na ordem de cadastro
  COALESCE(
    (SELECT json_agg(json_build_object('selectionId', g.selection_id,
                                       'optionIds', g.option_ids)
                     ORDER BY lower(g.name), g.selection_id)
     FROM (SELECT es.selection_id, s.name,
                  array_agg(es.option_id ORDER BY o.position) AS option_ids
           FROM execution_selections es
           JOIN selections s ON s.id = es.selection_id
           JOIN selection_options o ON o.id = es.option_id
           WHERE es.task_execution_id = e.id
           GROUP BY es.selection_id, s.name) g),
    '[]') AS selections
FROM task_executions e
LEFT JOIN task_execution_tags et ON et.task_execution_id = e.id`

async function findExecution(db, id) {
  const result = await db.query(
    `${SELECT_EXECUTION} WHERE e.id = $1 GROUP BY e.id`,
    [id],
  )
  return result.rows[0]
}

// O registro como o evento o vê: o que a resposta traz e a duração da estimada (a sessão estimada é filha do registro e nunca
// gera evento de sessão). A higiene do recordEvent troca a descrição pela contagem e o link pelo domínio
const RECORD_FIELDS = [
  'taskId',
  'completedAt',
  'description',
  'rootTagId',
  'tagIds',
  'phase',
  'workId',
  'linkUrl',
  'estimatedSeconds',
  'measure',
  'selections',
  'workout',
]

// A duração da estimada sai das sessões que a rota já leu (a estimativa é exata em segundos)
function viewOf(execution, entries) {
  const estimate = entries.find((entry) => entry.estimated)
  return {
    ...execution,
    estimatedSeconds: estimate
      ? Math.round(
          (new Date(estimate.endedAt) - new Date(estimate.startedAt)) / 1000,
        )
      : null,
  }
}

// O que o pedido do registro mudou nas sessões reais dele, cada uma com evento próprio: a rodando que o Finalizar fechou e as
// escolhas próprias que a troca de caminho apagou (mesmo pedido, mesmo par tx/occurred_at)
async function sessionCascades(client, executionId, before, after, label) {
  const old = new Map(before.map((entry) => [entry.id, entry]))
  for (const entry of after.filter((x) => !x.estimated)) {
    const prev = old.get(entry.id)
    if (!prev) continue
    if (prev.endedAt === null && entry.endedAt !== null) {
      await recordEvent(client, {
        action: 'sessao.pausada',
        entity: 'sessao',
        entityId: entry.id,
        executionId,
        before: prev,
        after: entry,
        fields: ['endedAt'],
        label,
      })
    }
    await recordEvent(client, {
      action: 'sessao.selecoes_editadas',
      entity: 'sessao',
      entityId: entry.id,
      executionId,
      before: prev,
      after: entry,
      fields: ['selections'],
      label,
    })
  }
}

function recordAction(before, after) {
  if (before.completedAt === null && after.completedAt !== null)
    return 'registro.finalizado'
  if (before.completedAt !== null && after.completedAt === null)
    return 'registro.reaberto'
  return 'registro.editado'
}

const description = z
  .string('description precisa ser um texto ou null')
  .trim()
  .transform((text) => (text === '' ? null : text))
  .nullable()

const completedAt = isoDateTime(
  'completedAt precisa ser uma data ISO ou null',
).nullable()

// Opcionais: ausentes, as tags não mudam (finalizar/desfazer não mandam)
const tagFields = {
  rootTagId: z
    .uuid('rootTagId precisa ser um uuid ou null')
    .nullable()
    .optional(),
  tagIds: z
    .array(
      z.uuid('tagIds precisa ser uma lista de uuids'),
      'tagIds precisa ser uma lista de uuids',
    )
    .max(20, 'No máximo 20 tags por execução')
    .optional(),
}

const PHASES = ['requisitos', 'prototipo', 'validacao', 'implementacao']

// Ausente: no POST, sem fase; no PUT, mantém. null limpa
const phase = z
  .enum(PHASES, `phase precisa ser um de: ${PHASES.join(', ')}, ou null`)
  .nullable()
  .optional()

// Duração estimada em minutos inteiros. Ausente: no POST, sem estimativa;
// no PUT, mantém (e acompanha o "Quando"). null remove
const estimatedMinutes = z
  .number('estimatedMinutes precisa ser um número de minutos ou null')
  .int('estimatedMinutes precisa ser um número inteiro de minutos')
  .min(1, 'estimatedMinutes precisa ser de 1 a 1440')
  .max(1440, 'estimatedMinutes precisa ser de 1 a 1440')
  .nullable()
  .optional()

// A mesma estimativa em segundos (até 24 h), pra durações como "1:22". Um ou
// outro no pedido, nunca os dois
const estimatedSeconds = z
  .number('estimatedSeconds precisa ser um número de segundos ou null')
  .int('estimatedSeconds precisa ser um número inteiro de segundos')
  .min(1, 'estimatedSeconds precisa ser de 1 a 86400')
  .max(86400, 'estimatedSeconds precisa ser de 1 a 86400')
  .nullable()
  .optional()

// A estimativa do pedido em segundos: undefined = ausente, null = remover
function estimateOf(data) {
  if (data.estimatedSeconds !== undefined) return data.estimatedSeconds
  if (data.estimatedMinutes == null) return data.estimatedMinutes
  return data.estimatedMinutes * 60
}

// Medida por contexto: o servidor descobre QUAL medida pelo caminho; a
// tela manda só os valores. No PUT, ausente mantém e [] remove
const measureValues = z
  .array(
    z.object({
      kindId: z.uuid('kindId precisa ser um uuid ou null').nullable(),
      quantity: z
        .number('quantity precisa ser um número')
        .positive('quantity precisa ser maior que zero')
        .max(99999999.99, 'quantity pode ir até 99.999.999,99'),
    }),
    'measureValues precisa ser uma lista',
  )
  .max(20, 'No máximo 20 valores por registro')
  .optional()

// Seleções: as opções escolhidas, numa lista plana (o servidor descobre a
// seleção de cada uma). No PUT, ausente mantém, [] limpa, lista substitui
const selectionOptionIds = z
  .array(
    z.uuid('selectionOptionIds precisa ser uma lista de uuids'),
    'selectionOptionIds precisa ser uma lista de uuids',
  )
  .max(50, 'No máximo 50 opções por registro')
  .refine(
    (ids) => new Set(ids).size === ids.length,
    'Opção repetida em selectionOptionIds',
  )
  .optional()

// Treino (A3): a lista inteira, em ordem. Ausente mantém, [] remove, lista
// substitui tudo. Os tetos são de garantia, não regra de tela. O banco
// arredondaria a 3ª casa do peso em silêncio: recusar antes
const workout = z
  .array(
    z.object({
      exerciseId: z.uuid('exerciseId precisa ser um uuid'),
      sets: z
        .array(
          z.object({
            reps: z
              .number('reps precisa ser um número')
              .int('reps precisa ser um número inteiro')
              .min(1, 'reps precisa ser pelo menos 1')
              .max(1000, 'reps pode ir até 1000'),
            weightKg: z
              .number('weightKg precisa ser um número ou null')
              .positive(
                'weightKg precisa ser maior que zero (peso do corpo = null)',
              )
              .max(9999.99, 'weightKg pode ir até 9999,99')
              .refine(
                (kg) => Math.abs(kg * 100 - Math.round(kg * 100)) < 1e-6,
                'weightKg pode ter no máximo 2 casas decimais',
              )
              .nullable()
              .default(null),
          }),
          'sets precisa ser uma lista',
        )
        .min(1, 'Cada exercício precisa de pelo menos uma série')
        .max(50, 'No máximo 50 séries por exercício'),
    }),
    'workout precisa ser uma lista',
  )
  .max(30, 'No máximo 30 exercícios por registro')

const workoutSchema = z.object({ workout })

// Obra e link: ausente mantém, null limpa (link vazio também). O servidor NÃO
// preenche o caminho a partir da obra: quem preenche é a tela, e o caminho do
// registro é livre
const workId = z.uuid('workId precisa ser um uuid').nullable().optional()
const linkUrl = urlField('linkUrl').optional()

function withTagRule(schema) {
  return schema
    .refine(
      (data) => !(data.tagIds?.length > 0 && !data.rootTagId),
      'tagIds precisa de rootTagId',
    )
    .refine(
      (data) =>
        !(
          data.estimatedMinutes !== undefined &&
          data.estimatedSeconds !== undefined
        ),
      'Mande estimatedMinutes ou estimatedSeconds, não os dois',
    )
    .refine(
      (data) => !(estimateOf(data) && data.completedAt === null),
      'Duração estimada só em registro concluído',
    )
}

function hasTags(data) {
  return data.rootTagId !== undefined || data.tagIds !== undefined
}

// completedAt sem .optional(): pra iniciar aberta, o null tem que vir explícito
const newExecutionSchema = withTagRule(
  z.object({
    taskId: z.uuid('taskId precisa ser um uuid'),
    description: description.default(null),
    completedAt,
    phase,
    estimatedMinutes,
    estimatedSeconds,
    measureValues,
    selectionOptionIds,
    workId,
    linkUrl,
    ...tagFields,
  }),
)

const executionChangesSchema = withTagRule(
  z.object({
    description,
    completedAt,
    phase,
    estimatedMinutes,
    estimatedSeconds,
    measureValues,
    workout: workout.optional(),
    selectionOptionIds,
    workId,
    linkUrl,
    ...tagFields,
  }),
)

class MeasureError extends Error {}
class WorkoutError extends Error {}

// A marcadora do caminho GRAVADO: a tag mais funda que usa treino
async function nearestMarker(client, executionId) {
  const result = await client.query(
    `SELECT t.id FROM tags t
     WHERE t.tracks_workout AND t.id IN (
       SELECT root_tag_id FROM task_executions WHERE id = $1
       UNION SELECT tag_id FROM task_execution_tags WHERE task_execution_id = $1)
     ORDER BY t.level DESC, t.id
     LIMIT 1`,
    [executionId],
  )
  return result.rows[0]?.id ?? null
}

// Grava o treino inteiro (dentro de uma transação, com o caminho gravado e
// a linha do registro travada). [] remove. Arquivado: só se já estava
async function setWorkout(client, executionId, exercises) {
  const previous = await client.query(
    'SELECT exercise_id FROM execution_exercises WHERE task_execution_id = $1',
    [executionId],
  )
  const kept = new Set(previous.rows.map((row) => row.exercise_id))
  await dropWorkout(client, executionId)
  if (exercises.length === 0) return

  const marker = await nearestMarker(client, executionId)
  if (!marker) throw new WorkoutError('Este caminho não usa treino')
  const ids = exercises.map((item) => item.exerciseId)
  if (new Set(ids).size !== ids.length) {
    throw new WorkoutError(
      'Exercício repetido no mesmo registro: junte as séries num só',
    )
  }
  const found = new Map(
    (
      await client.query(
        'SELECT id, active FROM exercises WHERE id = ANY($1::uuid[])',
        [ids],
      )
    ).rows.map((row) => [row.id, row.active]),
  )
  for (const id of ids) {
    if (!found.has(id)) throw new WorkoutError('Exercício não encontrado')
    if (!found.get(id) && !kept.has(id)) {
      throw new WorkoutError('Exercício arquivado não pode ser adicionado')
    }
  }

  await client.query(
    `INSERT INTO execution_workouts (task_execution_id, tag_id, root_tag_id)
     SELECT id, $2, root_tag_id FROM task_executions WHERE id = $1`,
    [executionId, marker],
  )
  for (const [index, item] of exercises.entries()) {
    const inserted = await client.query(
      `INSERT INTO execution_exercises (task_execution_id, exercise_id, position)
       VALUES ($1, $2, $3) RETURNING id`,
      [executionId, item.exerciseId, index + 1],
    )
    for (const [setIndex, set] of item.sets.entries()) {
      await client.query(
        `INSERT INTO exercise_sets (execution_exercise_id, position, reps, weight_kg)
         VALUES ($1, $2, $3, $4)`,
        [inserted.rows[0].id, setIndex + 1, set.reps, set.weightKg],
      )
    }
  }
}

async function dropWorkout(client, executionId) {
  await client.query(
    `DELETE FROM exercise_sets WHERE execution_exercise_id IN
       (SELECT id FROM execution_exercises WHERE task_execution_id = $1)`,
    [executionId],
  )
  await client.query(
    'DELETE FROM execution_exercises WHERE task_execution_id = $1',
    [executionId],
  )
  await client.query(
    'DELETE FROM execution_workouts WHERE task_execution_id = $1',
    [executionId],
  )
}

// Caminho trocado sem mandar o treino: sai o treino cuja marcadora deixou
// o caminho (a tela avisa antes; aqui é a garantia)
async function dropWorkoutIfOffPath(client, executionId) {
  const off = await client.query(
    `SELECT 1 FROM execution_workouts w
     WHERE w.task_execution_id = $1
       AND w.tag_id <> w.root_tag_id
       AND NOT EXISTS (SELECT 1 FROM task_execution_tags et
                       WHERE et.task_execution_id = w.task_execution_id
                         AND et.tag_id = w.tag_id)`,
    [executionId],
  )
  if (off.rowCount > 0) await dropWorkout(client, executionId)
}

// Rede de segurança: recusas do banco (migration 0012), pelo nome
function workoutConstraintError(err) {
  return (
    ['23503', '23505', '23514'].includes(err.code) &&
    ['execution_workouts_', 'execution_exercises_', 'exercise_sets_'].some(
      (prefix) => err.constraint?.startsWith(prefix),
    )
  )
}

// A medida que vale pro caminho GRAVADO: a da tag mais funda que declara
// uma. Arquivada continua sendo a mais próxima (não volta pro ancestral:
// a subtag substituiu de propósito)
async function nearestMeasure(client, executionId) {
  const result = await client.query(
    `SELECT m.id, m.tag_id AS "tagId", m.active, m.allows_decimal AS "allowsDecimal", t.level
     FROM measures m JOIN tags t ON t.id = m.tag_id
     WHERE m.tag_id IN (
       SELECT root_tag_id FROM task_executions WHERE id = $1
       UNION SELECT tag_id FROM task_execution_tags WHERE task_execution_id = $1)
     ORDER BY t.level DESC`,
    [executionId],
  )
  const [first, second] = result.rows
  // Registro antigo com 2 temas no mesmo nível, cada um com medida
  if (second && second.level === first.level) {
    throw new MeasureError('Registro com mais de um tema não tem medida')
  }
  return first ?? null
}

// Grava os valores (já dentro de uma transação, com o caminho gravado).
// [] remove a medida do registro. Tipo/medida arquivados: só se já estavam
async function setMeasure(client, executionId, values) {
  const previous = await client.query(
    `SELECT em.measure_id AS "measureId",
            array_remove(array_agg(v.kind_id), NULL) AS "kindIds"
     FROM execution_measures em
     LEFT JOIN execution_measure_values v ON v.task_execution_id = em.task_execution_id
     WHERE em.task_execution_id = $1
     GROUP BY em.measure_id`,
    [executionId],
  )
  const before = previous.rows[0]
  await dropMeasure(client, executionId)
  if (values.length === 0) return

  const measure = await nearestMeasure(client, executionId)
  if (!measure) throw new MeasureError('Este caminho não tem medida')
  const keeps = before?.measureId === measure.id
  if (!measure.active && !keeps) {
    throw new MeasureError('A medida deste caminho está arquivada')
  }
  const kinds = new Map(
    (
      await client.query(
        'SELECT id, active FROM measure_kinds WHERE measure_id = $1',
        [measure.id],
      )
    ).rows.map((kind) => [kind.id, kind.active]),
  )
  const keptKinds = new Set(keeps ? before.kindIds : [])
  const seen = new Set()
  for (const value of values) {
    if (kinds.size > 0) {
      if (value.kindId === null) {
        throw new MeasureError(
          'Esta medida tem tipos: escolha o tipo de cada valor',
        )
      }
      if (!kinds.has(value.kindId)) {
        throw new MeasureError('Tipo que não é desta medida')
      }
      if (!kinds.get(value.kindId) && !keptKinds.has(value.kindId)) {
        throw new MeasureError('Tipo arquivado não pode ser adicionado')
      }
    } else {
      if (value.kindId !== null) {
        throw new MeasureError('Esta medida não tem tipos')
      }
      if (values.length > 1) {
        throw new MeasureError('Esta medida tem um valor só')
      }
    }
    if (seen.has(value.kindId)) {
      throw new MeasureError('Tipo repetido no mesmo registro')
    }
    seen.add(value.kindId)
    // O banco arredondaria a 3ª casa em silêncio; a tolerância cobre
    // 5,55 * 100 = 554,999… em ponto flutuante
    const hundredths =
      Math.abs(value.quantity * 100 - Math.round(value.quantity * 100)) < 1e-6
    if (
      measure.allowsDecimal ? !hundredths : !Number.isInteger(value.quantity)
    ) {
      throw new MeasureError(
        measure.allowsDecimal
          ? 'Quantidade com no máximo 2 casas decimais'
          : 'Esta medida aceita só números inteiros',
      )
    }
  }

  await client.query(
    `INSERT INTO execution_measures (task_execution_id, measure_id, tag_id, root_tag_id)
     SELECT id, $2, $3, root_tag_id FROM task_executions WHERE id = $1`,
    [executionId, measure.id, measure.tagId],
  )
  for (const value of values) {
    await client.query(
      `INSERT INTO execution_measure_values (task_execution_id, measure_id, kind_id, quantity)
       VALUES ($1, $2, $3, $4)`,
      [executionId, measure.id, value.kindId, value.quantity],
    )
  }
}

async function dropMeasure(client, executionId) {
  await client.query(
    'DELETE FROM execution_measure_values WHERE task_execution_id = $1',
    [executionId],
  )
  await client.query(
    'DELETE FROM execution_measures WHERE task_execution_id = $1',
    [executionId],
  )
}

// Caminho trocado sem mandar medidas: sai a medida cuja declarante deixou
// o caminho (a tela avisa antes; aqui é a garantia)
async function dropMeasureIfOffPath(client, executionId) {
  const off = await client.query(
    `SELECT 1 FROM execution_measures em
     WHERE em.task_execution_id = $1
       AND em.tag_id <> em.root_tag_id
       AND NOT EXISTS (SELECT 1 FROM task_execution_tags et
                       WHERE et.task_execution_id = em.task_execution_id
                         AND et.tag_id = em.tag_id)`,
    [executionId],
  )
  if (off.rowCount > 0) await dropMeasure(client, executionId)
}

// Rede de segurança: recusas do banco (migration 0010), pelo nome
function measureConstraintError(err) {
  return (
    ['23503', '23505', '23514'].includes(err.code) &&
    (err.constraint?.startsWith('execution_measures_') ||
      err.constraint?.startsWith('execution_measure_values_'))
  )
}

async function choicesOf(client, executionId) {
  const result = await client.query(
    'SELECT option_id AS "optionId" FROM execution_selections WHERE task_execution_id = $1',
    [executionId],
  )
  return result.rows.map((row) => row.optionId)
}

// Grava as escolhas (já dentro de uma transação, com o caminho gravado).
// [] limpa. As regras são as de checkChoices (selectionChoices.js); arquivada
// só se já estava no registro
async function setSelections(client, executionId, optionIds, previous) {
  const options = await checkChoices(client, executionId, optionIds, previous)
  await client.query(
    'DELETE FROM execution_selections WHERE task_execution_id = $1',
    [executionId],
  )
  if (options.length > 0) {
    // As cópias saem da própria seleção; a raiz, do registro (NULL na global)
    await client.query(
      `INSERT INTO execution_selections
         (task_execution_id, selection_id, option_id, selection_multiple,
          selection_global, tag_id, root_tag_id)
       SELECT e.id, s.id, o.id, s.multiple, s.is_global, s.tag_id,
              CASE WHEN s.is_global THEN NULL ELSE e.root_tag_id END
       FROM selection_options o
       JOIN selections s ON s.id = o.selection_id
       CROSS JOIN task_executions e
       WHERE o.id = ANY($2) AND e.id = $1`,
      [executionId, optionIds],
    )
  }
}

// Raiz nova: saem as escolhas presas à raiz antiga ANTES do applyTags (a FK
// da raiz não é adiável), as do registro e as próprias das sessões dele. A
// global não depende da raiz e fica
async function dropRootSelections(client, executionId) {
  await client.query(
    `DELETE FROM execution_selections
     WHERE task_execution_id = $1 AND NOT selection_global`,
    [executionId],
  )
  await client.query(
    `DELETE FROM time_entry_selections
     WHERE task_execution_id = $1 AND NOT selection_global`,
    [executionId],
  )
}

// Caminho trocado: saem SEMPRE as escolhas das sessões cuja declarante deixou o
// caminho (o PUT do registro não traz lista das sessões). Depois do applyTags e
// antes do COMMIT: a FK do caminho é adiável. As da raiz e as globais ficam
async function dropSessionChoicesOffPath(client, executionId) {
  await client.query(
    `DELETE FROM time_entry_selections tes
     WHERE tes.task_execution_id = $1
       AND tes.branch_tag_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM task_execution_tags et
                       WHERE et.task_execution_id = tes.task_execution_id
                         AND et.tag_id = tes.branch_tag_id)`,
    [executionId],
  )
}

// Caminho trocado sem mandar as escolhas: saem, uma a uma, as que a
// declarante deixou o caminho (depois do applyTags e antes do COMMIT: a FK
// do caminho é adiável). As da raiz e a global ficam
async function dropSelectionsOffPath(client, executionId) {
  await client.query(
    `DELETE FROM execution_selections es
     WHERE es.task_execution_id = $1
       AND es.tag_id <> es.root_tag_id
       AND NOT EXISTS (SELECT 1 FROM task_execution_tags et
                       WHERE et.task_execution_id = es.task_execution_id
                         AND et.tag_id = es.tag_id)`,
    [executionId],
  )
}

// Rede de segurança: recusas do banco (migrations 0013 e 0017), pelo nome. As
// das sessões só chegam aqui por uma cascata errada (a FK adiável no COMMIT)
function selectionConstraintError(err) {
  return (
    ['23503', '23505', '23514'].includes(err.code) &&
    (err.constraint?.startsWith('execution_selections_') ||
      err.constraint?.startsWith('time_entry_selections_'))
  )
}

// A estimativa é uma sessão marcada: termina no "Quando" do registro e
// começa X segundos antes. Trocar = apagar e criar (nunca duas ao mesmo tempo)
async function setEstimate(client, executionId, seconds) {
  await client.query(
    'DELETE FROM time_entries WHERE task_execution_id = $1 AND estimated',
    [executionId],
  )
  if (seconds === null) return
  await client.query(
    `INSERT INTO time_entries (task_execution_id, started_at, ended_at, estimated)
     SELECT id, completed_at - make_interval(secs => $2), completed_at, true
     FROM task_executions WHERE id = $1`,
    [executionId, seconds],
  )
}

// "Quando" mudou: a estimativa vai junto, mantendo a duração. As sessões
// de cronômetro não se movem (são horários reais)
async function followCompletedAt(client, executionId) {
  await client.query(
    `UPDATE time_entries te
     SET started_at = e.completed_at - (te.ended_at - te.started_at),
         ended_at = e.completed_at
     FROM task_executions e
     WHERE e.id = te.task_execution_id
       AND te.task_execution_id = $1
       AND te.estimated`,
    [executionId],
  )
}

// A tela guarda as sessões separadas: a resposta leva as do registro
async function entriesOf(client, executionId) {
  const result = await client.query(
    `SELECT ${TIME_ENTRY_COLUMNS} FROM time_entries
     WHERE task_execution_id = $1 ORDER BY started_at`,
    [executionId],
  )
  return result.rows
}

// Recusas da fase (migration 0007), pelo nome da regra
function phaseError(err) {
  if (
    err.code === '23514' &&
    err.constraint === 'task_executions_phase_needs_root'
  ) {
    return 'Fase precisa de um contexto'
  }
  if (
    err.code === '23503' &&
    err.constraint === 'task_executions_phase_root_tracks'
  ) {
    return 'Esse contexto não usa fase'
  }
  return null
}

async function setPhase(client, executionId, newPhase) {
  await client.query('UPDATE task_executions SET phase = $1 WHERE id = $2', [
    newPhase,
    executionId,
  ])
}

function isOpenExecutionConflict(err) {
  return (
    err.code === '23505' &&
    err.constraint === 'task_executions_one_open_per_task'
  )
}

const CONFLICT_ERROR = 'Essa tarefa já tem uma execução em andamento'

class TagError extends Error {}
class WorkError extends Error {}

const WORK_NOT_FOUND = 'Obra não encontrada'
// Registrar, Finalizar e o lápis (o "Quando"): nenhum registro termina no futuro.
// No Finalizar (fechar registro aberto) o fim é o "agora" do aparelho
const FUTURE_END = 'O registro não pode terminar no futuro.'
const CHECK_CLOCK = ' Confira o horário do aparelho.'

// A obra fica travada (FOR KEY SHARE) antes de ligar: apagá-la no meio espera
// aqui ou chega antes e dá 400. Ordem no PUT: registro, obra, tags. Tem que vir
// antes do applyTags: o UPDATE da raiz trava o registro forte e só depois confere
// as FKs; nesse intervalo, o DELETE da obra a seguraria esperando o registro
async function lockWork(client, id) {
  const found = await client.query(
    'SELECT 1 FROM works WHERE id = $1 FOR KEY SHARE',
    [id],
  )
  if (found.rowCount === 0) throw new WorkError(WORK_NOT_FOUND)
}

async function setWorkAndLink(client, executionId, changes) {
  if (changes.workId === undefined && changes.linkUrl === undefined) return
  await client.query(
    `UPDATE task_executions
     SET work_id = CASE WHEN $1 THEN $2::uuid ELSE work_id END,
         link_url = CASE WHEN $3 THEN $4 ELSE link_url END
     WHERE id = $5`,
    [
      changes.workId !== undefined,
      changes.workId ?? null,
      changes.linkUrl !== undefined,
      changes.linkUrl ?? null,
      executionId,
    ],
  )
}

function workConstraintError(err) {
  if (err.code === '23503' && err.constraint === 'task_executions_work') {
    return WORK_NOT_FOUND
  }
  if (
    err.code === '23514' &&
    err.constraint === 'task_executions_link_url_valid'
  ) {
    return 'linkUrl precisa ser um endereço http ou https'
  }
  return null
}

// Valida e grava as tags de uma execução (já dentro de uma transação).
// Grava o fechamento: cada nível 3 escolhido leva o nível 2 pai junto.
// Tag arquivada só pode continuar se já estava; nova, não.
// A fase troca na mesma instrução que a raiz (o banco recusa separado).
// As tags ficam travadas (FOR KEY SHARE) desde a conferência, antes de soltar
// as ligações: apagar uma delas no meio espera aqui ou chega antes e dá 400
async function applyTags(
  client,
  executionId,
  rootTagId,
  tagIds,
  previous,
  newPhase,
) {
  if (rootTagId) {
    const root = (
      await client.query(
        'SELECT level, active FROM tags WHERE id = $1 FOR KEY SHARE',
        [rootTagId],
      )
    ).rows[0]
    if (!root) throw new TagError('rootTagId não existe')
    if (root.level !== 1) {
      throw new TagError('rootTagId precisa ser uma tag raiz (nível 1)')
    }
    if (!root.active && previous.rootTagId !== rootTagId) {
      throw new TagError('Tag arquivada não pode ser adicionada')
    }
  }

  const ids = [...new Set(tagIds)].filter((id) => id !== rootTagId)
  const found = ids.length
    ? (
        await client.query(
          `SELECT id, level, parent_id AS "parentId",
                  effective_root AS "rootId", active
           FROM tags WHERE id = ANY($1)
           FOR KEY SHARE`,
          [ids],
        )
      ).rows
    : []
  if (found.length !== ids.length) {
    throw new TagError('Uma das tags não existe')
  }

  const before = new Set(previous.tagIds)
  const closure = new Set()
  for (const tag of found) {
    if (tag.rootId !== rootTagId) {
      throw new TagError('Tag não pertence a esse contexto')
    }
    if (!tag.active && !before.has(tag.id)) {
      throw new TagError('Tag arquivada não pode ser adicionada')
    }
    closure.add(tag.id)
    if (tag.level === 3) closure.add(tag.parentId)
  }
  if (closure.size > 20) throw new TagError('No máximo 20 tags por execução')

  // Ordem exigida pelas FKs: soltar as ligações, trocar a raiz, religar
  await client.query(
    'DELETE FROM task_execution_tags WHERE task_execution_id = $1',
    [executionId],
  )
  await client.query(
    'UPDATE task_executions SET root_tag_id = $1, phase = $2 WHERE id = $3',
    [rootTagId, newPhase, executionId],
  )
  if (closure.size > 0) {
    await client.query(
      `INSERT INTO task_execution_tags
         (task_execution_id, tag_id, tag_parent_id, root_tag_id)
       SELECT $1, id, parent_id, $2 FROM tags WHERE id = ANY($3)`,
      [executionId, rootTagId, [...closure]],
    )
  }
}

executionsRouter.get('/', async (req, res) => {
  const result = await pool.query(
    `${SELECT_EXECUTION} GROUP BY e.id ORDER BY e.created_at`,
  )
  res.json(result.rows)
})

executionsRouter.post('/', async (req, res) => {
  const { error, data: execution } = validate(newExecutionSchema, req.body)
  if (error) return res.status(400).json({ error })
  if (execution.completedAt && inFuture(execution.completedAt)) {
    return res.status(400).json({ error: FUTURE_END })
  }

  // Execução + tags juntas, ou nada
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    if (execution.workId) await lockWork(client, execution.workId)
    // Snapshot copiado da própria tarefa, na mesma query — o cliente não manda
    const result = await client.query(
      `INSERT INTO task_executions
         (task_id, description, completed_at, task_title_at_time, task_frequency_at_time,
          work_id, link_url)
       SELECT id, $2, $3, title, frequency, $4::uuid, $5
       FROM tasks
       WHERE id = $1 AND active
       RETURNING id`,
      [
        execution.taskId,
        execution.description,
        execution.completedAt,
        execution.workId ?? null,
        execution.linkUrl ?? null,
      ],
    )
    if (result.rowCount === 0) {
      await client.query('ROLLBACK')
      return res
        .status(400)
        .json({ error: 'Tarefa não encontrada ou arquivada' })
    }
    const id = result.rows[0].id
    if (hasTags(execution)) {
      await applyTags(
        client,
        id,
        execution.rootTagId ?? null,
        execution.tagIds ?? [],
        { rootTagId: null, tagIds: [] },
        execution.phase ?? null,
      )
    } else if (execution.phase) {
      // Sem tag: o banco recusa (fase precisa de contexto)
      await setPhase(client, id, execution.phase)
    }
    if (estimateOf(execution)) {
      await setEstimate(client, id, estimateOf(execution))
    }
    // Depois das tags: a medida sai do caminho já gravado
    if (execution.measureValues?.length) {
      await setMeasure(client, id, execution.measureValues)
    }
    if (execution.selectionOptionIds?.length) {
      await setSelections(client, id, execution.selectionOptionIds, [])
    }
    const created = await findExecution(client, id)
    const timeEntries = await entriesOf(client, id)
    const view = viewOf(created, timeEntries)
    await recordEvent(client, {
      action:
        view.completedAt === null ? 'registro.iniciado' : 'registro.criado',
      entity: 'registro',
      entityId: id,
      executionId: id,
      after: view,
      // Só o que foi preenchido: lista vazia é "nada"
      fields: RECORD_FIELDS.filter(
        (f) => !(Array.isArray(view[f]) && view[f].length === 0),
      ),
      label: view.taskTitleAtTime,
    })
    await client.query('COMMIT')
    res.status(201).json({ ...created, timeEntries })
  } catch (err) {
    await client.query('ROLLBACK')
    if (
      err instanceof TagError ||
      err instanceof MeasureError ||
      err instanceof SelectionError ||
      err instanceof WorkError
    ) {
      return res.status(400).json({ error: err.message })
    }
    if (workConstraintError(err)) {
      return res.status(400).json({ error: workConstraintError(err) })
    }
    if (measureConstraintError(err)) {
      return res.status(400).json({ error: 'Medida não confere com o caminho' })
    }
    if (selectionConstraintError(err)) {
      return res.status(400).json({ error: SELECTION_MISMATCH })
    }
    if (phaseError(err)) return res.status(400).json({ error: phaseError(err) })
    if (isOpenExecutionConflict(err)) {
      return res.status(409).json({ error: CONFLICT_ERROR })
    }
    throw err
  } finally {
    client.release()
  }
})

executionsRouter.put('/:id', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: 'Execução não encontrada' })
  }
  const { error, data: changes } = validate(executionChangesSchema, req.body)
  if (error) return res.status(400).json({ error })
  if (changes.completedAt && inFuture(changes.completedAt)) {
    const open = await pool.query(
      'SELECT 1 FROM task_executions WHERE id = $1 AND completed_at IS NULL',
      [req.params.id],
    )
    const error = FUTURE_END + (open.rowCount > 0 ? CHECK_CLOCK : '')
    return res.status(400).json({ error })
  }

  // Finalizar também fecha a sessão rodando dessa execução, e as tags (se
  // vieram) trocam junto: tudo acontece ou nada acontece. Uma transação só
  // existe dentro de uma conexão, por isso pool.connect() e não pool.query()
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // A fotografia do antes, com a trava que o UPDATE abaixo pega (quem mexe nos filhos do registro trava o registro antes)
    await client.query(
      'SELECT 1 FROM task_executions WHERE id = $1 FOR NO KEY UPDATE',
      [req.params.id],
    )
    const beforeExecution = await findExecution(client, req.params.id)
    const beforeEntries = beforeExecution
      ? await entriesOf(client, req.params.id)
      : []
    const beforeView = beforeExecution && viewOf(beforeExecution, beforeEntries)
    const result = await client.query(
      `UPDATE task_executions
       SET description = $1, completed_at = $2
       WHERE id = $3
       RETURNING id, root_tag_id AS "rootTagId", phase, work_id AS "workId"`,
      [changes.description, changes.completedAt, req.params.id],
    )
    if (result.rowCount === 0) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: 'Execução não encontrada' })
    }
    if (changes.completedAt === null) {
      // Reabrir deixaria a estimativa sem âncora (o "Quando")
      const estimate = await client.query(
        'SELECT 1 FROM time_entries WHERE task_execution_id = $1 AND estimated',
        [req.params.id],
      )
      if (estimate.rowCount > 0) {
        await client.query('ROLLBACK')
        return res.status(400).json({
          error: 'Registro com duração estimada não pode ser reaberto',
        })
      }
    }
    if (changes.completedAt !== null) {
      await client.query(
        `UPDATE time_entries
         SET ended_at = $1
         WHERE task_execution_id = $2 AND ended_at IS NULL`,
        [changes.completedAt, req.params.id],
      )
    }
    const current = result.rows[0]
    // A obra que o registro terá depois do pedido, venha ela no pedido ou não
    const work = changes.workId === undefined ? current.workId : changes.workId
    if (work) await lockWork(client, work)
    await setWorkAndLink(client, req.params.id, changes)
    // Antes de qualquer troca: as arquivadas que podem continuar
    const previousChoices = await choicesOf(client, req.params.id)
    // Só quando o pedido apaga escolhas (lista nova ou caminho trocado)
    if (changes.selectionOptionIds !== undefined || hasTags(changes)) {
      await lockSelectionRows(
        client,
        req.params.id,
        changes.selectionOptionIds ?? [],
      )
    }
    if (hasTags(changes)) {
      const previousTags = await client.query(
        'SELECT tag_id FROM task_execution_tags WHERE task_execution_id = $1',
        [req.params.id],
      )
      const rootTagId = changes.rootTagId ?? null
      // Sem phase no pedido: mantém, a não ser que a raiz troque (a fase era
      // do projeto antigo)
      const newPhase =
        changes.phase !== undefined
          ? changes.phase
          : rootTagId === current.rootTagId
            ? current.phase
            : null
      // Raiz nova: medida e treino saem ANTES (a FK da raiz não é adiável)
      if (rootTagId !== current.rootTagId) {
        await dropMeasure(client, req.params.id)
        await dropWorkout(client, req.params.id)
        await dropRootSelections(client, req.params.id)
      }
      await applyTags(
        client,
        req.params.id,
        rootTagId,
        changes.tagIds ?? [],
        {
          rootTagId: current.rootTagId,
          tagIds: previousTags.rows.map((row) => row.tag_id),
        },
        newPhase,
      )
      // Subtag saiu sem mandar medidas: a medida dela sai junto (a FK do
      // caminho é adiável, então dá pra conferir depois do applyTags)
      if (changes.measureValues === undefined) {
        await dropMeasureIfOffPath(client, req.params.id)
      }
      if (changes.workout === undefined) {
        await dropWorkoutIfOffPath(client, req.params.id)
      }
      if (changes.selectionOptionIds === undefined) {
        await dropSelectionsOffPath(client, req.params.id)
      }
      await dropSessionChoicesOffPath(client, req.params.id)
    } else if (changes.phase !== undefined) {
      await setPhase(client, req.params.id, changes.phase)
    }
    if (estimateOf(changes) !== undefined) {
      await setEstimate(client, req.params.id, estimateOf(changes))
    } else {
      await followCompletedAt(client, req.params.id)
    }
    if (changes.measureValues !== undefined) {
      await setMeasure(client, req.params.id, changes.measureValues)
    }
    if (changes.workout !== undefined) {
      await setWorkout(client, req.params.id, changes.workout)
    }
    if (changes.selectionOptionIds !== undefined) {
      await setSelections(
        client,
        req.params.id,
        changes.selectionOptionIds,
        previousChoices,
      )
    }
    const updated = {
      ...(await findExecution(client, req.params.id)),
      timeEntries: await entriesOf(client, req.params.id),
    }
    // O depois é o que a resposta já leu
    const afterView = viewOf(updated, updated.timeEntries)
    await recordEvent(client, {
      action: recordAction(beforeView, afterView),
      entity: 'registro',
      entityId: req.params.id,
      executionId: req.params.id,
      before: beforeView,
      after: afterView,
      fields: RECORD_FIELDS,
      label: afterView.taskTitleAtTime,
    })
    await sessionCascades(
      client,
      req.params.id,
      beforeEntries,
      updated.timeEntries,
      afterView.taskTitleAtTime,
    )
    await client.query('COMMIT')
    res.json(updated)
  } catch (err) {
    await client.query('ROLLBACK')
    if (
      err instanceof TagError ||
      err instanceof MeasureError ||
      err instanceof WorkoutError ||
      err instanceof SelectionError ||
      err instanceof WorkError
    ) {
      return res.status(400).json({ error: err.message })
    }
    if (workConstraintError(err)) {
      return res.status(400).json({ error: workConstraintError(err) })
    }
    // Inclui as FKs adiáveis do caminho, que só são conferidas no COMMIT
    if (measureConstraintError(err)) {
      return res.status(400).json({ error: 'Medida não confere com o caminho' })
    }
    if (selectionConstraintError(err)) {
      return res.status(400).json({ error: SELECTION_MISMATCH })
    }
    if (workoutConstraintError(err)) {
      return res.status(400).json({ error: 'Treino não confere com o caminho' })
    }
    if (isOpenExecutionConflict(err)) {
      return res.status(409).json({ error: CONFLICT_ERROR })
    }
    if (phaseError(err)) return res.status(400).json({ error: phaseError(err) })
    if (err.code === '23514' && err.constraint === 'time_entries_check') {
      return res.status(400).json({
        error:
          'O registro não pode terminar antes do início da sessão em andamento.',
      })
    }
    throw err
  } finally {
    // Sem isso, cada requisição prenderia uma conexão, e o pool (10) se
    // esgotaria
    client.release()
  }
})

// Treino ao vivo, série a série: só o treino (o PUT do registro regravaria a
// descrição que ainda está sendo digitada). Mesmo contrato: a lista inteira
executionsRouter.put('/:id/workout', async (req, res) => {
  if (!isUuid(req.params.id)) {
    return res.status(404).json({ error: 'Execução não encontrada' })
  }
  const { error, data } = validate(workoutSchema, req.body)
  if (error) return res.status(400).json({ error })

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // Trava a linha: dois salvamentos ao mesmo tempo esperam um o outro, em
    // vez de apagar e regravar juntos
    const locked = await client.query(
      'SELECT id FROM task_executions WHERE id = $1 FOR UPDATE',
      [req.params.id],
    )
    if (locked.rowCount === 0) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: 'Execução não encontrada' })
    }
    const before = await findExecution(client, req.params.id)
    await setWorkout(client, req.params.id, data.workout)
    const updated = {
      ...(await findExecution(client, req.params.id)),
      timeEntries: await entriesOf(client, req.params.id),
    }
    await recordEvent(client, {
      action: 'registro.treino_salvo',
      entity: 'registro',
      entityId: req.params.id,
      executionId: req.params.id,
      before,
      after: updated,
      fields: ['workout'],
      label: updated.taskTitleAtTime,
    })
    await client.query('COMMIT')
    res.json(updated)
  } catch (err) {
    await client.query('ROLLBACK')
    if (err instanceof WorkoutError) {
      return res.status(400).json({ error: err.message })
    }
    if (workoutConstraintError(err)) {
      return res.status(400).json({ error: 'Treino não confere com o caminho' })
    }
    throw err
  } finally {
    client.release()
  }
})
